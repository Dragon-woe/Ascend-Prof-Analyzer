// Worker only. sql.js 1.13 MEMFS stores slice(0,length), then reads via
// subarray or single bytes. Supply a read-only, windowed Blob instead of a second DB copy.
function sqliteSource(file){
  const reader=new FileReaderSync(), blocks=new Map(), size=2**20;
  function read(start,end){
    const base=Math.floor(start/size)*size;
    if(end>base+size)return new Uint8Array(reader.readAsArrayBuffer(file.slice(start,end)));
    let block=blocks.get(base);
    if(!block){
      if(blocks.size>=12)blocks.delete(blocks.keys().next().value);
      block=new Uint8Array(reader.readAsArrayBuffer(file.slice(base,base+size)));
      blocks.set(base,block);
    }
    return block.subarray(start-base,end-base);
  }
  if(new TextDecoder().decode(read(0,16))!=='SQLite format 3\0')throw Error('SQLite 文件头无效');
  return new Proxy({length:file.size,subarray:read,slice(a,b){
    return a===0&&b===file.size?this:read(a,b);
  }},{get(obj,key){
    if(typeof key==='string' && /^\d+$/.test(key))return read(+key,+key+1)[0];
    return obj[key];
  }});
}
function analyzeProfiler(db){
  const scan=(sql,fn)=>{
    const stmt=db.prepare(sql);
    try{while(stmt.step())fn(...stmt.get());}finally{stmt.free();}
  };
  const tables=new Set(), names=new Map(), frames=new Map();
  db.run('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-24576;');
  scan("SELECT upper(name) FROM sqlite_master WHERE type='table'",n=>tables.add(n));
  if(!['TASK','COMPUTE_TASK_INFO','STRING_IDS'].every(t=>tables.has(t)))throw Error('缺少 Ascend 计算任务表或字符串表');
  scan('SELECT id,value FROM STRING_IDS',(id,value)=>{
    names.set(id,value);
    if(!/\.pyx?\s*\(\d+\)\s*:/.test(value))return;
    const path=value.replace(/\\/g,'/');
    const biz=!/(^|\/)(site-packages|dist-packages|torch|torch_npu|mindiesd|python\d+\.\d+)\//i.test(path);
    frames.set(id,{value,biz});
  });
  const hardware={},io=[],ioIds=new Map();
  if(tables.has('NPU_INFO'))scan('SELECT id,name FROM NPU_INFO LIMIT 1',(id,name)=>Object.assign(hardware,{id,name}));
  const columns=new Set();
  scan("PRAGMA table_info(COMPUTE_TASK_INFO)",(_,name)=>columns.add(name.toLowerCase()));
  const output=['outputShapes','outputDataTypes','blockNum'].map(k=>columns.has(k.toLowerCase())?'i.'+k:'NULL').join(',');
  let epoch=0;
  scan('SELECT CAST(min(startNs)/1000000000 AS INTEGER) FROM TASK',sec=>epoch=sec*1000000);
  const offset=col=>'('+col+' - '+epoch+'*1000)/1000.0';
  const variants=new Map(), tasks=new Map(), byConnection=new Map();
  scan('SELECT t.globalTaskId,t.connectionId,(t.endNs-t.startNs)/1000.0,i.name,i.opType,i.taskType,i.inputShapes,i.inputDataTypes,'+offset('t.startNs')+',t.streamId,'+output+' FROM TASK t NOT INDEXED JOIN COMPUTE_TASK_INFO i USING(globalTaskId)',
    (id,conn,us,n,op,core,sh,dt,start,stream,out,ot,blocks)=>{
      if(names.get(core)==='AI_CORE')hardware.blocks=Math.max(hardware.blocks||0,blocks||0);
      const oid=[n,op,core,sh,dt,out,ot].join('/');
      if(!ioIds.has(oid)){
        ioIds.set(oid,io.length);
        io.push({name:names.get(n),op:names.get(op),core:names.get(core),shape:names.get(sh),dtype:names.get(dt),outShape:names.get(out),outType:names.get(ot)});
      }
      const key=[n,op,core,sh,dt].join('/');
      let v=variants.get(key);
      if(!v){
        v={name:names.get(n)||String(n),op:names.get(op)||'',core:names.get(core)||'',
          shape:(names.get(sh)||'').replace(/^"|"$/g,''),dtype:names.get(dt)||'',
          index:variants.size,times:[],maxUs:0,count:0,totUs:0,m:Object.create(null),samples:Object.create(null)};
        variants.set(key,v);
      }
      v.count++;addDuration(v,start,us);
      const task={v,conn,id,start,stream,us,oid:ioIds.get(oid)};
      tasks.set(id,task);
      if(conn>=0&&conn!=null)byConnection.set(conn,true);
    });
  if(!tasks.size)throw Error('未找到计算任务');
  const commTasks=[],commStack=[],host=[],native={};
  if(tables.has('COMMUNICATION_OP')){
    scan('SELECT opName,opType,connectionId,'+offset('startNs')+',(endNs-startNs)/1000.0 FROM COMMUNICATION_OP',
      (n,type,conn,start,us)=>{
        const op=names.get(type)||names.get(n)||'HCCL';
        commTasks.push({conn,start,us,name:names.get(n),op});
        if(conn!=null&&conn>=0)byConnection.set(conn,true);
      });
  }
  if(tables.has('OVERLAP_ANALYSIS')&&tables.has('ENUM_OVERLAP_ANALYSIS_TYPE')){
    scan('SELECT e.name,sum(a.endNs-a.startNs)/1000.0 FROM OVERLAP_ANALYSIS a JOIN ENUM_OVERLAP_ANALYSIS_TYPE e ON a.type=e.id GROUP BY e.name',
      (k,v)=>native[k]=v);
  }
  // Restrict host-correlation candidates to the thread issuing the most linked ops.
  if(tables.has('PYTORCH_API')){
    postMessage({stage:'读取 Host 函数与通信时间窗'});
    scan('SELECT name,'+offset('CAST(startNs AS INTEGER)')+', (endNs-startNs)/1000.0 FROM PYTORCH_API WHERE type=50003 AND endNs-startNs>=1000000 AND globalTid=(SELECT globalTid FROM PYTORCH_API WHERE type=50001 AND connectionId IS NOT NULL GROUP BY globalTid ORDER BY count(*) DESC LIMIT 1)',
      (id,start,dur)=>{
        const frame=frames.get(id)?.value;
        if(frame)host.push({frame,start,dur});
      });
    host.sort((a,b)=>a.dur-b.dur);
  }
  const events=new Float64Array(4*tasks.size); // start µs, duration µs, source row index, stream
  const ioIndex=new Uint32Array(tasks.size),counters={};
  let cursor=0;
  for(const t of tasks.values()){
    t.pos=cursor;ioIndex[cursor/4]=t.oid;
    events[cursor++]=t.start;events[cursor++]=t.us;
    events[cursor++]=-1;events[cursor++]=t.stream;
  }
  const sourceGroups=new Map();
  function addDuration(row,start,us){
    row.times.push(us);row.totUs+=us;
    if(us>row.maxUs){row.maxUs=us;row.worst=start;}
  }
  function summarize(r){
    r.times.sort((a,b)=>a-b);
    r.p95=r.times[Math.ceil(r.times.length*.95)-1];
    r.p50=r.times[Math.ceil(r.times.length*.5)-1];
    delete r.times;
  }
  for(const v of variants.values())summarize(v);

  const pmu=[],opstack=[],issues=[];
  if(tables.has('TASK_PMU_INFO')){
    postMessage({stage:'汇总 PMU 计数器'});
    scan("SELECT globalTaskId,name,value FROM TASK_PMU_INFO WHERE typeof(value) IN ('integer','real')",(id,k,val)=>{
      const v=tasks.get(id)?.v,metric=names.get(k);
      if(!v||!metric||!Number.isFinite(val))return;
      const key=metric.toLowerCase();
      if(['flops','hbm_bytes','hbm_read_bytes','hbm_write_bytes'].includes(key)&&val>=0){
        const idx=tasks.get(id).pos/4;
        if(!counters[idx])counters[idx]={};
        counters[idx][key]=val;
      }
      v.m[metric]=(v.m[metric]||0)+val;
      v.samples[metric]=(v.samples[metric]||0)+1;
    });
    for(const v of variants.values()){
      if(!Object.keys(v.m).length)continue;
      for(const k of Object.keys(v.m))v.m[k]/=v.samples[k];
      v.avgUs=v.totUs/v.count;
      pmu.push(v);
    }
  }
  if(!pmu.length)issues.push('未采集有效的 TASK_PMU_INFO 指标');
  let matched=0,business=0;
  if(['CONNECTION_IDS','PYTORCH_API','PYTORCH_CALLCHAINS'].every(t=>tables.has(t))){
    postMessage({stage:'关联计算任务与 PyTorch 调用链'});
    const links=new Map(),chains=new Map();
    scan('SELECT id,connectionId FROM CONNECTION_IDS',(id,conn)=>{
      if(!byConnection.has(conn))return;
      if(!links.has(id))links.set(id,[]);
      links.get(id).push(conn);
    });
    scan('SELECT connectionId,callchainId FROM PYTORCH_API WHERE type=50001 AND connectionId IS NOT NULL AND callchainId IS NOT NULL',(id,chain)=>{
      for(const conn of links.get(id)||[]){
        const prev=byConnection.get(conn);
        if(prev!==true&&prev!==chain){byConnection.set(conn,null);continue;}
        byConnection.set(conn,chain);
        if(!chains.has(chain))chains.set(chain,{});
      }
    });
    if(chains.size){
      postMessage({stage:'提取直接调用帧与业务调用帧'});
      // Only temporary tables, with integer IDs from the database. No time proximity matching.
      function makeSet(table,ids){
        db.run('CREATE TEMP TABLE '+table+'(id INTEGER PRIMARY KEY)');
        const ins=db.prepare('INSERT INTO '+table+' VALUES (?)');
        try{for(const id of ids)ins.run([id]);}finally{ins.free();}
      }
      makeSet('needed',chains.keys());
      makeSet('sources',frames.keys());
      scan('SELECT c.id,c.stack,c.stackDepth FROM PYTORCH_CALLCHAINS c CROSS JOIN needed n ON n.id=c.id CROSS JOIN sources s ON s.id=c.stack WHERE c.stackDepth>=0',
        (id,k,depth)=>{
          const chain=chains.get(id),f=frames.get(k);
          if(!chain.direct||depth<chain.depth){chain.direct=f;chain.depth=depth;}
          if(f.biz&&(!chain.caller||depth<chain.outer)){chain.caller=f.value;chain.outer=depth;}
        });
    }
    for(const t of tasks.values()){
      const {v,conn,start,us}=t;
      const chain=chains.get(byConnection.get(conn)),f=chain?.direct;
      if(f){matched++;if(chain.caller)business++;}
      const caller=chain?.caller||'',frame=f?.value||'',key=v.index+'\0'+frame+'\0'+caller;
      let row=sourceGroups.get(key);
      if(!row){
        row={name:v.name,op:v.op,core:v.core,shape:v.shape,dtype:v.dtype,
          frame,biz:f?.biz,caller,count:v.count,hits:0,index:opstack.length,totUs:0,maxUs:0,times:[]};
        sourceGroups.set(key,row);opstack.push(row);
      }
      row.hits++;addDuration(row,start,us);
      events[t.pos+2]=row.index;
    }
    for(const row of opstack)summarize(row);
    const commGroups=new Map();
    for(const t of commTasks){
      const chain=chains.get(byConnection.get(t.conn));
      const frame=chain?.direct?.value||'',caller=chain?.caller||'';
      const k=[t.op,frame,caller].join('\0');
      if(!commGroups.has(k)){
        const row={frame,caller,op:t.op,hits:0,totUs:0,maxUs:0,times:[],index:commStack.length};
        commGroups.set(k,row);commStack.push(row);
      }
      const r=commGroups.get(k);t.index=r.index;
      r.hits++;addDuration(r,t.start,t.us);
    }
    for(const row of commStack)summarize(row);
    if(!matched)issues.push('没有可关联的 Python 源码帧，请检查 with_stack 采集和连接 ID');
  }else issues.push('数据库缺少 PyTorch 连接或调用链表');
  return {hardware,io,ioIndex,counters,pmu,opstack,matched,business,total:tasks.size,issues,host,epoch,events,commTasks,commStack,native};
}
self.onmessage=async({data:{file,wasm}})=>{
  try{
    const SQL=await initSqlJs({wasmBinary:Uint8Array.from(atob(wasm),c=>c.charCodeAt(0))});
    const db=new SQL.Database(sqliteSource(file));
    try{const result=analyzeProfiler(db);postMessage({result},[result.events.buffer,result.ioIndex.buffer]);}finally{db.close();}
  }catch(e){postMessage({error:String(e.message||e)});}
};

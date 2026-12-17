/* ---------- 带栈 prof：从 torch.python_tracer_hash 还原真实 Python 模块名 ----------
   msprof 的 with_stack=True 会把调用栈帧写到 FRAMEWORK/torch.python_tracer_hash，
   每帧是「路径(行):函数」的可打印串，之间夹二进制 hash（不可读）。
   注意：这是「出现过的帧的集合」，不是「每个算子→一个栈」的映射（那在 sqlite db 里），
   所以按模块维度统计展示，仅用于定位/解释结构，绝不参与耗时与收益口径。 */
const TRACE_FRAME_RE=/([A-Za-z0-9_./<>\\-]+\.(?:py|pyx))\s*\((\d+)\)\s*:\s*([A-Za-z_][\w<>]*)/g;
function ingestStackFile(file){
  return file.arrayBuffer().then(buf=>{
    const txt=new TextDecoder('utf-8').decode(buf);
    const frames=[];const seen=new Set();
    let m;
    TRACE_FRAME_RE.lastIndex=0;
    while((m=TRACE_FRAME_RE.exec(txt))){
      const file=m[1],line=+m[2],fn=m[3];
      const key=file+':'+line+':'+fn;
      if(seen.has(key))continue;seen.add(key);
      const mod=baseName(file).replace(/\.pyx?$/,'');
      frames.push({file,line,fn,mod});
    }
    /* 归类：业务代码（contrib / vllm_omni / 用户脚本）优先，框架库次之 */
    const biz=/contrib|vllm|model|vae|dit|ops\//i;
    const fw=/^torch|torch_npu|site-packages|<frozen|^_/i;
    for(const f of frames)f.grp=biz.test(f.file)?'biz':fw.test(f.file)?'fw':'other';
    /* 模块聚合：模块名 → 帧数、代表函数、顶层文件 */
    const mm=new Map();
    for(const f of frames){
      let a=mm.get(f.mod);
      if(!a){a={mod:f.mod,file:f.file,grp:f.grp,cnt:0,fns:new Set(),lines:[]};mm.set(f.mod,a);}
      a.cnt++;a.fns.add(f.fn);if(a.lines.length<6)a.lines.push(f.line);
    }
    const mods=[...mm.values()].map(a=>({mod:a.mod,file:a.file,grp:a.grp,cnt:a.cnt,
      fns:[...a.fns].sort(),lines:a.lines})).sort((x,y)=>
      (x.grp==='biz'?0:x.grp==='fw'?1:2)-(y.grp==='biz'?0:y.grp==='fw'?1:2)||y.cnt-x.cnt);
    S.stack={frames,mods,source:file.name};
    return {kind:'stack',rows:frames.length};
  });
}
const STACK_FILE_RE=/python_tracer_hash|python_tracer_func|op_range|op_mark/i;

/* ---------- 流式 CSV ---------- */
async function readCSV(file,onHeader,onRow){
  const reader=file.stream().getReader();
  const dec=new TextDecoder('utf-8');
  const RE=/[,\n\r"]/g;
  let buf='',inQuote=false,field='',row=[],headerSeen=false,read=0,lastYield=performance.now();
  const handle=r=>{
    if(!headerSeen){headerSeen=true;onHeader(r.map(x=>x.trim()));return;}
    onRow(r);
  };
  while(true){
    const {done,value}=await reader.read();
    if(done)break;
    read+=value.length;
    buf+=dec.decode(value,{stream:true});
    let i=0;const n=buf.length;const out=[];
    while(i<n){
      if(inQuote){
        const q=buf.indexOf('"',i);
        if(q===-1){field+=buf.slice(i);i=n;break;}
        field+=buf.slice(i,q);
        if(q+1>=n){i=q;break;}
        if(buf[q+1]==='"'){field+='"';i=q+2;continue;}
        inQuote=false;i=q+1;continue;
      }
      RE.lastIndex=i;const m=RE.exec(buf);
      if(!m){field+=buf.slice(i);i=n;break;}
      const k=m.index;field+=buf.slice(i,k);
      const c=buf[k];
      if(c===','){row.push(field);field='';i=k+1;}
      else if(c==='\n'){row.push(field);field='';out.push(row);row=[];i=k+1;}
      else if(c==='\r'){i=k+1;}
      else{inQuote=true;i=k+1;}
    }
    buf=buf.slice(i);
    for(let j=0;j<out.length;j++)handle(out[j]);
    if(performance.now()-lastYield>40){progress(read/file.size);await new Promise(r=>setTimeout(r,0));lastYield=performance.now();}
  }
  buf+=dec.decode();
  if(field!==''||row.length){row.push(field);handle(row);}
  progress(1);
}

function kindOf(name,header){
  const n=name.toLowerCase();
  if(n.endsWith('.json'))return n.includes('trace_view')?'trace':n.includes('communication')?'commjson':'skip';
  if(!header)return 'skip';
  const h=header.map(x=>String(x).toLowerCase().trim().replace(/\r$/,''));
  const has=x=>h.indexOf(x.toLowerCase().trim())>=0;
  /* mindie 方法论扩展 CSV：PMU 原始指标 / 算子->源码栈映射（由 export_pmu_stack.py 导出）
     注意 kernel_details 也含 aic_mac_ratio/aic_mte2_ratio，必须用 Duration 排除，且 opstack 末列可能带 CRLF。 */
  if(has('SourceFrame')&&has('HitCount')&&has('IsBusiness'))return 'opstack';
  if(has('aic_total_cycles')&&has('Count')&&!has('Duration(us)')&&
     (has('aic_mac_ratio')||has('aic_mte2_ratio')))return 'pmu';
  if(has('Computing')||has('Communication(Not Overlapped)'))return 'step';
  if(has('API Name'))return 'api';
  if(has('OP Type')&&has('Count')&&has('Total Time(us)'))return has('Core Type')?'opstat':'commstat';
  if(has('Duration(us)')||has('Task Duration(us)'))return 'detail';
  return 'skip';
}
const DB_RE=/^ascend_pytorch_profiler(?:_[\w-]+)?\.db$/i;
const entryLimit=name=>DB_RE.test(baseName(name))?2**31-1:MAX_ENTRY_BYTES;
function taskIO(db,i){
  const io=db.io?.[db.ioIndex?.[i]],m=db.counters?.[i];
  if(!m)return io;
  return {...io,flops:m.flops,hbm:m.hbm_bytes??(m.hbm_read_bytes+m.hbm_write_bytes)};
}
function databaseDetail(db){
  const st=new OpStore(db.total+db.commTasks.length);
  st.epoch=db.epoch;
  const metrics=new Map(db.pmu.map(v=>[variantKey(v),v.m]));
  for(let i=0;i<db.events.length;i+=4){
    const [s,d,k,stream]=db.events.subarray(i,i+4),r=db.opstack[k]||taskIO(db,i/4);
    if(!r)continue;
    st.io[st.n]=taskIO(db,i/4);
    const m=metrics.get(variantKey(r));
    st.push(s,d,0,r.op,r.name,r.core,String(stream),r.shape,r.dtype,-1,m?.aic_mac_ratio??-1,m?.aic_mte2_ratio??-1);
  }
  for(const t of db.commTasks)st.push(t.start,t.us,0,t.op,t.name,'COMMUNICATION','','','',-1,-1,-1);
  return {store:st,path:db.path,name:baseName(db.path),rank:+(/_(\d+)\.db$/i.exec(db.path)?.[1]||0),fromDb:true};
}
function selectAuxiliary(){
  const dir=p=>p.slice(0,p.lastIndexOf('/')+1);
  const select=files=>files.find(x=>dir(x.path)===dir(S.primary.path));
  const step=select(S.stepFiles)?.list||[];
  if(step.length){
    const markerCount=new Set(step.map(x=>x.marker).filter(x=>x&&!/^N\/A$/i.test(x))).size;
    const used=markerCount?step.filter(x=>x.marker&&!/^N\/A$/i.test(x.marker)):step;
    S.step={markerCount};
    for(const key of ['comp','cno','ovl','comm','free','stage','bub','prep'])S.step[key]=sum(used.map(x=>x[key]));
  }
  S.primary.hccl=select(S.commFiles)?.items;
  const db=S.primary.fromDb?S.databases.find(d=>d.path===S.primary.path):select(S.databases),st=S.primary.store;
  if(!db)return;
  const shift=db.epoch-st.epoch;
  const at=new Map();
  const key=(s,name)=>Math.round(s*1000)+'|'+name;
  for(let i=0;i<db.events.length;i+=4){
    const io=taskIO(db,i/4);
    if(io)at.set('io'+key(db.events[i]+shift,io.name),io);
    const row=db.opstack[db.events[i+2]];
    if(row)at.set(key(db.events[i]+shift,row.name),row);
  }
  for(const t of db.commTasks)at.set(key(t.start+shift,t.name),db.commStack[t.index]);
  st.sources=new Array(st.n);
  let hits=0;
  for(let i=0;i<st.n;i++){
    const k=key(st.t[i],st.get(i,'name')),row=at.get(k),io=at.get('io'+k);
    if(io && !S.primary.fromDb){
      const prev=st.io[i];
      st.io[i]=prev?{...io,flops:positive(prev.flops)||io.flops,hbm:Number.isFinite(prev.hbm)?prev.hbm:io.hbm}:io;
    }
    if(row){st.sources[i]=row;hits++;}
  }
  if(hits||S.primary.fromDb||st.io.some(x=>x?.name)){S.primary.db=db;st.shift=shift;}
}
let importing=false;
function importStage(text){
  $('#import-stage').textContent=text;
}
async function readProfilerDB(file){
  const code=$('#sql-engine').textContent+'\n'+$('#sql-worker').textContent;
  const url=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
  let w;
  try{
    w=new Worker(url);
    return await new Promise((resolve,reject)=>{
      w.onerror=e=>reject(Error(e.message||'无法启动 SQLite 工作线程'));
      w.onmessage=({data})=>{
        if(data.stage)importStage(file.name+' · '+data.stage);
        else if(data.error)reject(Error(data.error));
        else resolve(data.result);
      };
      w.postMessage({file,wasm:$('#sql-wasm').textContent.trim()});
    });
  }finally{w?.terminate();URL.revokeObjectURL(url);}
}
async function ingestAll(list){
  if(importing){toast('请等待本次解析完成');return;}
  importing=true;
  BIG_SKIPPED.length=0;
  const controls=$$('#btn-add,#btn-dir,#btn-demo,#btn-clear,#btn-export,[data-pick],#drop .ring');
  controls.forEach(b=>b.disabled=true);
  importStage('正在检查文件…');
  try{await importProfile(list);}
  catch(e){toast('导入失败 · '+esc(e.message),'err');console.error(e);}
  finally{
    importing=false;controls.forEach(b=>b.disabled=false);
    progress(null);importStage('');
  }
}
function selectDatabase(index){
  S.db=S.databases[index]||null;
  S.pmu=S.db?.pmu||[];
  S.opstack=S.db?.opstack||[];
}
function finishDatabases(){
  if(S.databases.length){
    const parent=p=>p.slice(0,Math.max(0,p.lastIndexOf('/')));
    const i=S.databases.findIndex(d=>S.primary&&parent(d.path)===parent(S.primary.path));
    selectDatabase(Math.max(0,i));
  }
  pmuFilter={q:'',metric:'aic_mac_ratio',page:0};
  opstackFilter={q:'',page:0};
}

const RELEVANT=/kernel_details|op_summary|op_statistic|api_statistic|step_trace|communication_statistic|trace_view\.json|communication\.json|python_tracer_hash|python_tracer_func|op_range|op_mark|pmu_metrics|op_stack_map/i;
const MAX_ROWS=1600000;
/* 单条目解压后体积上限：超过则在解压阶段直接跳过（不 slice 进内存），
   避免 trace_view.json(数GB)/op_range(GB级) 把浏览器撑爆。核心 kernel_details 通常 <200MB。 */
const MAX_ENTRY_BYTES=300*1024*1024;
const BIG_SKIPPED=[];   // {name,size} 本次导入被跳过的超大文件
const noteBig=(name,size)=>{const b=baseName(name);if(!BIG_SKIPPED.some(x=>x.name===b))BIG_SKIPPED.push({name:b,size});};

async function ingestCSV(file,path){
  let kind='skip',rows=0,handler=null;
  await readCSV(file,(header)=>{
    kind=kindOf(file.name,header);
    if(kind==='skip'){handler=null;return;}
    const hn=h=>String(h).toLowerCase().trim().replace(/\r$/,'');
    const find=(...c)=>{
      for(const x of c){const i=header.findIndex(h=>hn(h)===x.toLowerCase().trim());if(i>=0)return i;}
      for(const x of c){const i=header.findIndex(h=>hn(h).includes(x.toLowerCase().trim()));if(i>=0)return i;}
      return -1;
    };
    if(kind==='detail'){
      const ix={name:find('Name','Op Name'),type:find('Type','OP Type'),core:find('Accelerator Core','Task Type'),
        t:find('Start Time(us)','Task Start Time(us)'),d:find('Duration(us)','Task Duration(us)'),
        w:find('Wait Time(us)','Task Wait Time(us)'),stream:find('Stream ID'),shape:find('Input Shapes'),
        dtype:find('Input Data Types'),cube:find('cube_utilization(%)'),mac:find('aic_mac_ratio'),
        m2a:find('aic_mte2_ratio'),m2v:find('aiv_mte2_ratio')};
      if(ix.d<0||ix.type<0){kind='skip';return;}
      const exact=(...names)=>header.findIndex(h=>names.includes(hn(h)));
      const io={out:exact('output shapes','outputshapes'),ot:exact('output data types','outputdatatypes'),flops:exact('flops','flops(op)'),
        hbm:exact('hbm_bytes','hbm bytes'),read:exact('hbm_read_bytes','hbm read bytes'),write:exact('hbm_write_bytes','hbm write bytes'),
        chip:exact('soc version','soc_version','chip name','chip_name','device name'),blocks:exact('block num'),device:exact('device_id','device id')};
      const st=new OpStore();
      const m=/rank[_-]?(\d+)/i.exec(path||file.name);
      const rec={name:file.name,path:path||file.name,rank:m?+m[1]:null,store:st};
      S.details.push(rec);
      handler=r=>{
        if(st.n>=MAX_ROWS)return;
        const d=num0(r[ix.d]);if(!(d>=0))return;
        const raw=ix.t>=0?String(r[ix.t]||'').trim():'0';
        const val=num0(raw);
        if(st.epoch==null)st.epoch=Math.floor(val/1e6)*1e6;
        const dot=raw.indexOf('.');
        const t=dot>0&&/^\d+\.\d+$/.test(raw)?(Number(raw.slice(0,dot))-st.epoch)+Number(raw.slice(dot)):val-st.epoch;
        const cu=ix.cube>=0?num(r[ix.cube]):NaN,mc=ix.mac>=0?num(r[ix.mac]):NaN;
        const m2=ix.m2a>=0?num(r[ix.m2a]):(ix.m2v>=0?num(r[ix.m2v]):NaN);
        if(!st.n){st.chip=r[io.chip];st.deviceId=r[io.device];}
        if(r[ix.core]==='AI_CORE')st.maxBlocks=Math.max(st.maxBlocks||0,num0(r[io.blocks]));
        const hbm=num(r[io.hbm]),read=num(r[io.read]),write=num(r[io.write]);
        st.io[st.n]={outShape:r[io.out],outType:r[io.ot],flops:num(r[io.flops]),hbm:hbm>=0?hbm:read>=0&&write>=0?read+write:null};
        st.push(t,d,ix.w>=0?num0(r[ix.w]):0,
          (r[ix.type]||'').trim(),(ix.name>=0?r[ix.name]||'':'').trim(),
          (ix.core>=0?r[ix.core]||'':'').trim(),(ix.stream>=0?r[ix.stream]||'':'').trim(),
          (ix.shape>=0?(r[ix.shape]||'').trim():''),(ix.dtype>=0?(r[ix.dtype]||'').trim():''),
          isFinite(cu)?cu:-1,isFinite(mc)?mc:-1,isFinite(m2)?m2:-1);
        rows++;
      };
    }else if(kind==='opstat'||kind==='commstat'){
      const ix={type:find('OP Type'),core:find('Core Type'),cnt:find('Count'),tot:find('Total Time(us)'),
        min:find('Min Time(us)'),avg:find('Avg Time(us)'),max:find('Max Time(us)'),ratio:find('Ratio(%)')};
      const arr=kind==='opstat'?S.opstat:S.commstat;
      handler=r=>{
        const ty=(r[ix.type]||'').trim();if(!ty)return;
        arr.push({type:ty,core:ix.core>=0?(r[ix.core]||'').trim():'',cnt:num0(r[ix.cnt]),tot:num0(r[ix.tot]),
          min:num0(r[ix.min]),avg:num0(r[ix.avg]),max:num0(r[ix.max]),ratio:num0(r[ix.ratio])});
        rows++;
      };
    }else if(kind==='api'){
      const ix={lv:find('Level'),nm:find('API Name'),t:find('Time(us)'),cnt:find('Count'),avg:find('Avg(us)'),max:find('Max(us)')};
      handler=r=>{
        const nm=(r[ix.nm]||'').trim();if(!nm)return;
        S.apistat.push({lv:(r[ix.lv]||'').trim(),name:nm,t:num0(r[ix.t]),cnt:num0(r[ix.cnt]),avg:num0(r[ix.avg]),max:num0(r[ix.max])});
        rows++;
      };
    }else if(kind==='step'){
      const records={path,list:[]};
      S.stepFiles.push(records);
      const ix={dev:find('Device_id'),step:find('Step'),comp:find('Computing'),
        cno:find('Communication(Not Overlapped)'),ovl:find('Overlapped'),comm:find('Communication'),
        free:find('Free'),stage:find('Stage'),bub:find('Bubble'),prep:find('Preparing')};
      handler=r=>{
        const o={};for(const k in ix)o[k]=ix[k]>=0?num0(r[ix[k]]):0;
        o.marker=ix.step>=0?String(r[ix.step]||'').trim():'';
        records.list.push(o);
        rows++;
      };
    }else if(kind==='pmu'){
      /* PMU 原始指标：第 7 列起是指标列，动态读表头名 */
      const iName=find('Name'),iOp=find('OpType'),iShape=find('InputShapes'),iDt=find('InputDataTypes'),
        iCnt=find('Count'),iTot=find('TotalTime(us)'),iAvg=find('AvgTime(us)');
      const mIdx=[];
      header.forEach((h,i)=>{const hn=String(h).trim().replace(/\r$/,'');if(/^aic_|^aiv_/.test(hn))mIdx.push([hn,i]);});
      handler=r=>{
        const nm=(r[iName]||'').trim();if(!nm)return;
        const m={};for(const [h,i] of mIdx){const v=num(r[i]);if(isFinite(v))m[h]=v;}
        S.pmu.push({name:nm,op:(r[iOp]||'').trim(),shape:iShape>=0?(r[iShape]||'').trim():'',
          dtype:iDt>=0?(r[iDt]||'').trim():'',count:num0(r[iCnt]),totUs:num0(r[iTot]),avgUs:num0(r[iAvg]),m});
        rows++;
      };
    }else if(kind==='opstack'){
      const iName=find('Name'),iFrame=find('SourceFrame'),iHits=find('HitCount'),iBiz=find('IsBusiness');
      handler=r=>{
        const nm=(r[iName]||'').trim(),fr=(r[iFrame]||'').trim();if(!nm||!fr)return;
        S.opstack.push({name:nm,frame:fr,hits:num0(r[iHits]),biz:(r[iBiz]||'').trim().toUpperCase()==='Y'});
        rows++;
      };
    }
  },r=>{if(handler)handler(r);});
  return {kind,rows};
}

async function ingestJSON(file,path){
  const txt=await file.text();
  let d;try{d=JSON.parse(txt);}catch(e){return {kind:'skip',rows:0,err:'JSON 解析失败'};}
  if(DEVICE_INFO_FILE.test(file.name)){
    const meta=readDeviceInfo(d,path);S.devices.push(...meta);
    return {kind:'device',rows:meta.length};
  }
  if(/^communication\.json$/i.test(file.name)){
    const items=[];
    for(const section of [d,...Object.values(d)]){
      for(const group of ['collective','p2p']){
        for(const [id,item] of Object.entries(section?.[group]||{})){
          const info=item?.['Communication Time Info'];
          if(!info||/^total\b/i.test(id)||info['Start Timestamp(us)']==null)continue;
          const name=id.split('@')[0];
          items.push({name,op:name.replace(/_\d+(?:_\d+)*$/,''),ms:num0(info['Elapse Time(ms)']),
            wait:num(info['Wait Time(ms)']),sync:num(info['Synchronization Time(ms)']),transit:num(info['Transit Time(ms)'])});
        }
      }
    }
    S.commFiles.push({path,items});
    return {kind:'HCCL',rows:items.length};
  }
  const ev=Array.isArray(d)?d:(d.traceEvents||[]);
  const comm=[],host=[];let n=0;
  for(const e of ev){
    if(!e||e.ph!=='X')continue;
    const a=e.args||{};const ts=num0(e.ts),dur=num0(e.dur);
    const nm=e.name||'';
    if(/notify|hcom|alltoall|allreduce|allgather|broadcast|hccl/i.test(nm)||a['transport type']!==undefined){
      comm.push({name:nm,ts,dur,stream:a['stream id'],size:num0(a['size(Byte)']),bw:num0(a['bandwidth(GB/s)']),
        src:a['src rank'],dst:a['dst rank'],link:a['link type'],ttype:a['transport type']});
      n++;
    }else if(e.cat==='cpu_op'||/^aten::|^npu::|^aclnn/.test(nm)){
      host.push({name:nm,ts,dur});n++;
    }
  }
  S.trace={comm,host,total:ev.length};
  return {kind:'trace',rows:n};
}


/* =====================================================================
   压缩包 / 文件夹支持（零依赖，不引 CDN）
   zip（store/deflate，含 zip64）· tar · tar.gz/tgz
   ===================================================================== */
const ARCHIVE_RE=/\.(zip|tar|tgz|tar\.gz)$/i;
const UNSUPPORTED_RE=/\.(rar|7z|iso|dmg)$/i;
const baseName=p=>String(p||'').split(/[\\/]/).pop();
/* 只取需要的条目，避免把整个包解进内存 */
const wantEntry=p=>{
  const b=baseName(p);
  if(!b||b.startsWith('._')||(!DB_RE.test(b)&&!DEVICE_INFO_FILE.test(b)&&!RELEVANT.test(b)))return false;
  /* 二进制栈映射表页面并不解析（可读帧只在 python_tracer_hash），大包里可达 100MB+，直接跳过省内存 */
  return !/python_tracer_func|op_range|op_mark/i.test(b);
};


/* ---------- zip：只读中央目录，再按需切片解压 ---------- */
async function zipEntries(file){
  const size=file.size;
  const tailLen=Math.min(size,66000);
  const tailBuf=await file.slice(size-tailLen,size).arrayBuffer();
  const tail=new DataView(tailBuf);
  let eocd=-1;
  for(let i=tail.byteLength-22;i>=0;i--){if(tail.getUint32(i,true)===0x06054b50){eocd=i;break;}}
  if(eocd<0)throw new Error('不是有效的 zip（未找到 EOCD）');
  let cnt=tail.getUint16(eocd+10,true),cdSize=tail.getUint32(eocd+12,true),cdOff=tail.getUint32(eocd+16,true);
  if(cnt===0xFFFF||cdSize===0xFFFFFFFF||cdOff===0xFFFFFFFF){      /* zip64 */
    const loc=eocd-20;
    if(loc>=0&&tail.getUint32(loc,true)===0x07064b50){
      const z=tail.getUint32(loc+8,true);
      const dv=new DataView(await file.slice(z,z+56).arrayBuffer());
      if(dv.getUint32(0,true)===0x06064b50){
        cnt=Number(dv.getBigUint64(32,true));cdSize=Number(dv.getBigUint64(40,true));cdOff=Number(dv.getBigUint64(48,true));
      }
    }
  }
  if(cdOff+cdSize>size)throw new Error('zip 中央目录越界，文件可能损坏');
  const cdBuf=await file.slice(cdOff,cdOff+cdSize).arrayBuffer();
  const cd=new DataView(cdBuf);
  const dec=new TextDecoder('utf-8');
  const out=[];let p=0;
  while(p+46<=cd.byteLength&&cd.getUint32(p,true)===0x02014b50){
    const method=cd.getUint16(p+10,true);
    let csize=cd.getUint32(p+20,true),usize=cd.getUint32(p+24,true);
    const nlen=cd.getUint16(p+28,true),xlen=cd.getUint16(p+30,true),clen=cd.getUint16(p+32,true);
    let lho=cd.getUint32(p+42,true);
    const name=dec.decode(new Uint8Array(cdBuf,p+46,nlen));
    if(csize===0xFFFFFFFF||usize===0xFFFFFFFF||lho===0xFFFFFFFF){
      let xp=p+46+nlen;const xe=xp+xlen;
      while(xp+4<=xe){
        const id=cd.getUint16(xp,true),sz=cd.getUint16(xp+2,true);let q=xp+4;
        if(id===1){
          if(usize===0xFFFFFFFF){usize=Number(cd.getBigUint64(q,true));q+=8;}
          if(csize===0xFFFFFFFF){csize=Number(cd.getBigUint64(q,true));q+=8;}
          if(lho===0xFFFFFFFF){lho=Number(cd.getBigUint64(q,true));q+=8;}
        }
        xp+=4+sz;
      }
    }
    p+=46+nlen+xlen+clen;
    if(!name||name.endsWith('/'))continue;
    if(!wantEntry(name))continue;
    if(usize>entryLimit(name)){noteBig(name,usize);continue;}
    out.push({name,method,csize,usize,lho});
  }
  return out;
}
async function zipRead(file,e){
  const lh=new DataView(await file.slice(e.lho,e.lho+30).arrayBuffer());
  if(lh.getUint32(0,true)!==0x04034b50)throw new Error('本地文件头损坏：'+e.name);
  const start=e.lho+30+lh.getUint16(26,true)+lh.getUint16(28,true);
  const part=file.slice(start,start+e.csize);
  if(e.method===0)return part;
  if(e.method===8){
    const blob=await new Response(part.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
    if(blob.size!==e.usize)throw Error('zip 条目大小不符 · '+e.name);
    return blob;
  }
  throw new Error(`不支持的压缩方法 ${e.method}（${e.name}）`);
}

/* ---------- tar：流式走 512 字节头，只留需要的条目 ---------- */
async function tarEntries(readable){
  const reader=readable.getReader();
  let buf=new Uint8Array(1<<20),pos=0,len=0,eof=false;
  const fill=async n=>{
    while(len-pos<n&&!eof){
      const r=await reader.read();
      if(r.done){eof=true;break;}
      const v=r.value;
      if(len+v.length>buf.length){
        const remain=buf.subarray(pos,len);
        const nb=remain.length+v.length<=buf.length?buf:new Uint8Array(Math.max(buf.length*2,remain.length+v.length));
        nb.set(remain,0);buf=nb;len=remain.length;pos=0;
      }
      buf.set(v,len);len+=v.length;
    }
    return len-pos>=n;
  };
  /* 跳过不需要/超大条目：只消费流、不整块缓冲，避免 GB 级 ArrayBuffer 分配失败。
     buf 里已有的未读字节先冲抵，剩余从 reader 分块读；一块大于剩余量时多出的部分留在 buf 供下一头部解析。 */
  const skipBytes=async n=>{
    let left=n;
    while(left>0&&!eof){
      const avail=len-pos;
      if(avail>0){const take=Math.min(avail,left);pos+=take;left-=take;continue;}
      const r=await reader.read();
      if(r.done){eof=true;break;}
      const v=r.value;
      if(v.length>buf.length)buf=v;else{buf.set(v,0);}
      len=v.length;pos=0;
    }
    if(left>0)return false;
    if(pos===len){
      /* 及时释放上一条目撑大的缓冲区 */
      if(buf.length>(1<<20))buf=new Uint8Array(1<<20);
      pos=0;len=0;
    }
    return true;
  };
  const dec=new TextDecoder('utf-8');
  const out=[];let longName=null,paxSize=null;
  while(await fill(512)){
    const h=buf.subarray(pos,pos+512);
    let zero=true;for(let i=0;i<512;i++)if(h[i]!==0){zero=false;break;}
    if(zero)break;
    const nm0=dec.decode(h.subarray(0,100)).replace(/\0[\s\S]*$/,'');
    const size=paxSize??(parseInt(dec.decode(h.subarray(124,136)).replace(/[^0-7]/g,''),8)||0);paxSize=null;
    const type=String.fromCharCode(h[156]);
    const pre=dec.decode(h.subarray(345,500)).replace(/\0[\s\S]*$/,'');
    pos+=512;
    const pad=(512-size%512)%512;
    // POSIX pax records count bytes (not JS characters), including length and LF.
    if(type==='x'){
      if(size>4*1024*1024||!(await fill(size+pad)))throw Error('无效的 PAX 扩展头');
      const data=buf.subarray(pos,pos+size);
      for(let i=0;i<size;){
        const space=data.indexOf(32,i),n=Number(dec.decode(data.subarray(i,space)));
        if(space<=i||!Number.isSafeInteger(n)||i+n<=space+1||i+n>size)throw Error('PAX 记录长度错误');
        const rec=dec.decode(data.subarray(space+1,i+n-1));
        if(rec.startsWith('path='))longName=rec.slice(5);
        if(/^size=\d+$/.test(rec))paxSize=Number(rec.slice(5));
        i+=n;
      }
      pos+=size+pad;continue;
    }
    const name=longName||(pre?pre+'/'+nm0:nm0);
    longName=null;
    const isFile=(type==='0'||type==='\0'||type==='');
    const wanted=isFile&&wantEntry(name);
    if(size>entryLimit(name)&&wanted)noteBig(name,size);
    if(!((wanted||type==='L')&&size<=entryLimit(name))){
      if(!(await skipBytes(size+pad)))throw Error('tar 条目不完整 · '+name);
      continue;
    }
    if(type==='L'){
      if(!(await fill(size+pad)))throw Error('tar 文件名不完整');
      longName=dec.decode(buf.subarray(pos,pos+size)).replace(/\0[\s\S]*$/,'');
      pos+=size+pad;
      continue;
    }
    // Build file-backed Blob parts in bounded chunks. Never fill(size) for a large DB.
    const parts=[];
    for(let left=size;left>0;){
      const n=Math.min(left,4<<20);
      if(!(await fill(n)))throw Error('tar 条目不完整 · '+name);
      parts.push(new Blob([buf.subarray(pos,pos+n)]));
      pos+=n;left-=n;
    }
    if(!(await skipBytes(pad)))throw Error('tar 尾部不完整');
    out.push({name,bytes:new Blob(parts)});
  }
  await reader.cancel();reader.releaseLock();
  return out;
}

async function expandArchive(file){
  const nm=file.name;
  if(typeof DecompressionStream==='undefined')throw new Error('当前浏览器不支持 DecompressionStream，无法解压');
  let ents;
  if(/\.zip$/i.test(nm)){
    const idx=await zipEntries(file);
    ents=[];
    for(const e of idx)ents.push({name:e.name,bytes:await zipRead(file,e)});
  }else{
    let consumed=0,last=0;
    const stream=file.stream().pipeThrough(new TransformStream({transform(chunk,ctl){
      consumed+=chunk.byteLength;ctl.enqueue(chunk);
      if(performance.now()-last>200){
        last=performance.now();progress(.4*consumed/file.size);
        importStage('正在解包 · '+pct(consumed,file.size)+'%');
      }
    }}));
    const src=/\.tar$/i.test(nm)?stream:stream.pipeThrough(new DecompressionStream('gzip'));
    ents=await tarEntries(src);
  }
  return ents.map(e=>({file:new File([e.bytes],baseName(e.name)),path:nm+'!/'+e.name}));
}

async function filesFromDataTransfer(dt){
  const out=[];
  const items=Array.from(dt.items||[]).map(i=>i.webkitGetAsEntry&&i.webkitGetAsEntry()).filter(Boolean);
  if(!items.length)return Array.from(dt.files||[]).map(f=>({file:f,path:f.name}));
  const walk=async entry=>{
    if(entry.isFile){
      if(!wantEntry(entry.name)&&!ARCHIVE_RE.test(entry.name)&&!UNSUPPORTED_RE.test(entry.name))return;
      const f=await new Promise(r=>entry.file(r,()=>r(null)));
      if(f)out.push({file:f,path:entry.fullPath||f.name});
    }else if(entry.isDirectory){
      const rd=entry.createReader();let batch;
      do{batch=await new Promise(r=>rd.readEntries(r,()=>r([])));for(const e of batch)await walk(e);}while(batch.length);
    }
  };
  for(const it of items)await walk(it);
  return out;
}

/* 每次导入都整体替换旧数据（含示例），避免新旧混杂导致主 rank 选错 */
function resetState(){
  S.files=[];S.details=[];S.opstat=[];S.apistat=[];S.commstat=[];S.step=null;S.trace=null;S.commFiles=[];S.stepFiles=[];S.devices=[];
  TL.cache=null;TL.zoom=1;TL.off=0;TL.highlight=null;TL.mx=null;TL.my=null;
  S.primary=null;S.A=null;S.stack=null;S.pmu=[];S.opstack=[];S.databases=[];S.db=null;S.dbErrors=[];
}
async function importProfile(list){
  /* 先把压缩包展开成条目（只取需要的文件，不整包解压） */
  const archives=list.filter(x=>ARCHIVE_RE.test(x.file.name));
  if(archives.length){
    toast(`正在解压 <b>${esc(archives.map(a=>esc(a.file.name)).join('、'))}</b> …`);
    const flat=[];
    for(const it of list){
      if(ARCHIVE_RE.test(it.file.name)){
        try{flat.push(...await expandArchive(it.file));}
        catch(e){
          const mem=/allocat|memory|内存|quota/i.test(e.message||'');
          toast(`${esc(it.file.name)} 解压失败：${esc(e.message)}${mem?'。压缩包过大，请改用精简包或只导入 ASCEND_PROFILER_OUTPUT 里的 CSV':''}`,'err');
        }
      }else flat.push(it);
    }
    list=flat;
  }
  const bad=list.filter(x=>UNSUPPORTED_RE.test(x.file.name));
  if(bad.length)toast(`暂不支持 ${esc(bad.map(x=>esc(x.file.name)).join('、'))}，请先解压成 zip / tar / 文件夹再导入`,'err');
  const picked=list.filter(x=>wantEntry(x.file.name));
  /* 直接拖入的超大单文件：同样跳过，避免 file.text()/JSON.parse 爆内存 */
  const normal=picked.filter(x=>{
    if(x.file.size>entryLimit(x.file.name)){noteBig(x.file.name,x.file.size);return false;}
    return true;
  });
  if(normal.length!==picked.length){
    toast(`已跳过 ${picked.length-normal.length} 个超大文件（>${Math.round(MAX_ENTRY_BYTES/1048576)}MB），避免浏览器卡死`,'err');
  }
  picked.length=0;picked.push(...normal);
  if(!picked.length){
    toast('未识别到 msprof 产物。需要 <b>ascend_pytorch_profiler_*.db / kernel_details.csv / op_summary*.csv / op_statistic.csv / step_trace_time.csv / communication_statistic*.csv / trace_view.json</b>（可直接拖入文件夹或 zip / tar / tar.gz）','err');
    return;
  }
  const backup={files:S.files,details:S.details,opstat:S.opstat,apistat:S.apistat,
    commstat:S.commstat,step:S.step,trace:S.trace,commFiles:S.commFiles,stepFiles:S.stepFiles,devices:S.devices,primary:S.primary,A:S.A,stack:S.stack,
    pmu:S.pmu,opstack:S.opstack,db:S.db,databases:S.databases,dbErrors:S.dbErrors};
  resetState();
  picked.sort((a,b)=>b.file.size-a.file.size);
  let done=0;
  for(const {file,path} of picked){
    try{
      let r;
      importStage('正在解析 · '+file.name);
      if(DB_RE.test(file.name)){
        const result=await readProfilerDB(file);
        S.databases.push({...result,path});
        r={kind:'SQLite',rows:result.total};
      }else if(STACK_FILE_RE.test(file.name)){
        /* 带栈文件：tracer_hash 取可读帧；其余标志文件登记为 stack 类别 */
        r=/python_tracer_hash/i.test(file.name)?await ingestStackFile(file):{kind:'stack',rows:0};
      }
      else r=(DEVICE_INFO_FILE.test(file.name)||file.name.toLowerCase().endsWith('.json'))?await ingestJSON(file,path):await ingestCSV(file,path);
      S.files.push({name:file.name,path,size:file.size,kind:r.kind,rows:r.rows});
      if(r.kind==='skip')toast(`跳过 ${esc(file.name)}（未识别表头）`);
    }catch(e){
      if(DB_RE.test(file.name))S.dbErrors.push(file.name+' · '+e.message);
      toast(`${esc(file.name)} 解析失败：${esc(e.message)}`,'err');}
    done++;progress(.4+.6*done/picked.length);
  }
  progress(null);
  const bigNote=BIG_SKIPPED.length
    ?` · 已跳过 ${BIG_SKIPPED.length} 个超大文件（${esc(BIG_SKIPPED.map(x=>x.name+' '+(x.size/1048576).toFixed(0)+'MB').join('、'))}）`
    :'';

  BIG_SKIPPED.length=0;
  if(!S.details.some(d=>d.store.n)&&S.databases.length){
    for(const d of S.databases)if(d.opstack.length||d.io?.length)S.details.push(databaseDetail(d));
  }
  S.details=S.details.filter(d=>d.store.n>0);
  if(!S.details.length){
    if(S.databases.length||S.pmu.length||S.opstack.length){
      finishDatabases();renderAll();go('inspect');return;
    }
    /* 纯带栈产物：只有 FRAMEWORK/ 栈文件、没有算子明细 CSV。
       不回滚栈数据，直接展示 Python 调用栈，让用户至少能看到真实模块名。 */
    if(S.stack&&S.stack.frames&&S.stack.frames.length){
      S.primary=null;S.A=null;
      stackFilter={q:'',grp:'all'};   /* 纯栈导入默认展示全部模块，避免只看到 2 个业务模块 */
      progress(null);
      renderAll();
      go('structure');
      toast(`已解析 Python 调用栈：<b>${S.stack.frames.length}</b> 帧 / ${S.stack.mods.length} 个模块。该目录没有算子明细 CSV，结构与算子分析不可用；栈信息已在「模型结构」页展示。`,'ok');
      return;
    }
    Object.assign(S,backup);
    toast('没解析出算子明细（需要 <b>kernel_details.csv</b> 或 <b>op_summary*.csv</b>），已保留原数据','err');
    renderAll();
    return;
  }
  pickPrimary();finishDatabases();selectAuxiliary();
  S.A=analyze();
  renderAll();
  const p=S.A;
  if(p&&p.ok){
    go(S.dbErrors.length?'inspect':'overview');
    toast(`解析完成：<b>${fi(p.totalOps)}</b> 条算子记录，识别 <b>${p.steps.length||'?'}</b> 个推断重复段 / 每段 <b>${p.layersPerStep||'?'}</b> 次 attention${bigNote}`,'ok');
  }else{
    go('import');
  }
}

function pickPrimary(){
  if(!S.details.length){S.primary=null;return;}
  const s=[...S.details].sort((a,b)=>{
    if(!!a.demo!==!!b.demo)return a.demo?1:-1;      /* 真实数据永远优先于示例 */
    const ra=a.rank==null?99:a.rank,rb=b.rank==null?99:b.rank;
    if(ra!==rb)return ra-rb;
    return b.store.n-a.store.n;
  });
  S.primary=s[0];
}

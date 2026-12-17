/* =====================================================================
   PART 3 — 渲染：导航 / 导入 / 总览
   ===================================================================== */
const TITLES={import:'导入 prof 数据',overview:'总览',util:'MFU / MBU · 硬件利用率',structure:'模型结构推断',ops:'算子剖析',inspect:'PMU 原始指标与源码映射',
  comm:'通信分析',timeline:'时间轴',opt:'优化推演',gate:'A/B 可比性门禁'};
function go(p){
  if(p!=='timeline')$('#tip').style.opacity=0;
  S.cur=p;
  $$('#nav button').forEach(b=>b.classList.toggle('on',b.dataset.p===p));
  $$('.page').forEach(s=>s.classList.toggle('on',s.id==='p-'+p));
  $('#pg-title').textContent=TITLES[p]||p;
  if(p==='timeline')drawTimeline();
  $('#view').scrollTop=0;
}
/* 联动：把时间轴视窗对准 [t0,t1]，居中并留 8% 边距。off 范围 [1-zoom,0]。 */
function focusTimeRange(t0,t1){
  const A=S.A;
  if(!A||!A.ok||!isFinite(t0)||!isFinite(t1))return;
  const center=(t0+t1)/2;
  const z=clamp(A.spanUs/Math.max(1,(t1-t0)*1.35),1,100000);
  TL.zoom=z;TL.off=clamp(.5-(center-A.t0)*z/A.spanUs,1-z,0);
  TL.highlight=[t0,t1];TL.mode='cat';TL.mx=null;TL.my=null;
  $$('#tl-mode button').forEach(x=>x.classList.toggle('on',x.dataset.m==='cat'));
  go('timeline');
  toast(`时间轴已定位到该段 · 放大 <b>${fx(z,1)}×</b>`);
}
function chip(txt,cls='',sub=''){return `<span class="chip ${cls}">${esc(txt)}${sub?`<i>${esc(sub)}</i>`:''}</span>`;}
function kpi(lab,val,unit,delta,cls,frac){
  return `<div class="card kpi ${cls}"><div class="lab">${lab}</div>
    <div class="val">${val}${unit?`<small>${unit}</small>`:''}</div>
    <div class="bar"><i style="width:${clamp(frac==null?100:frac,0,100)}%"></i></div>
    <div class="delta">${delta||''}</div></div>`;
}
function catPill(k){const m={attention:'c',matmul:'v',conv:'p',quant:'a',rope:'g',norm:'n',move:'r',elem:'n',fused:'g',comm:'a',other:'n'};
  return `<span class="pill ${m[k]||'n'}">${esc(CATS[k]?CATS[k].n:k)}</span>`;}

function renderChips(){
  const A=S.A,c=$('#chips');
  const h=[];
  if(S.primary?.snapshot)h.push(chip('本地快照','','离线数据'));
  if(S.stack&&S.stack.frames.length)h.push(chip('带栈','',S.stack.frames.length+' 帧'));
  if(A&&A.ok){
    if(A.rankName)h.push(chip(A.rankName,'','主分析 rank'));
    if(S.details.length>1)h.push(chip(S.details.length+' rank'));
    if(A.steps&&A.steps.length)h.push(chip(`${A.steps.length} 重复段 × ${A.layersPerStep} attention`,'','推断'));
    if(A.spanUs)h.push(chip(fx(A.spanUs/1e6,2)+'s','','跨度'));
    const pf=S.files.filter(f=>f.kind==='skip').length;
    if(pf)h.push(chip(pf+' 个文件未识别','warn'));
  }else if(S.db)h.push(chip(fi(S.db.total)+' 条计算任务'));
  else if(!S.pmu.length&&!S.opstack.length)h.push('<span class="mini">未载入数据</span>');
  if(S.pmu.length)h.push(chip('PMU · '+fi(S.pmu.length)+' 变体'));
  c.innerHTML=h.join('');
  const db=$('#demo-bar');if(db)db.hidden=!(S.primary&&S.primary.demo);
  $('#b-files').textContent=S.files.length;
  $('#b-comm').textContent=A&&A.comm?fx(A.comm.exposedUs/1e6,1)+'s':'—';
  $('#b-opt').textContent=A&&A.findings?A.findings.length:'—';
  const bg=$('#b-gate');if(bg)bg.textContent=[S.ab.A1,S.ab.A2,S.ab.B].filter(Boolean).length+'/3';
  $('#foot-stat').innerHTML=A&&A.ok
    ?`${fi(A.totalOps||0)} 条记录<br>${S.files.length} 个文件 · ${S.details.length} rank`
    :S.files.length?S.files.length+' 个文件':'等待导入';
}

/* ---------- 导入页 ---------- */
function renderImport(){
  const el=$('#p-import');
  const fl=S.files.slice().sort((a,b)=>b.size-a.size);
  el.innerHTML=`
  <div id="drop">
    <button type="button" class="ring" aria-label="选择导入方式" aria-haspopup="dialog" aria-controls="pick-import"><span>⬆</span></button>
    <h2>导入昇腾性能数据</h2>
    <div class="pick-options">
      <button class="btn primary" data-pick="dir">选择文件夹</button>
      <button class="btn" data-pick="file">选择文件或压缩包</button>
    </div>
    <p>也可直接拖入文件、整个 <code>ASCEND_PROFILER_OUTPUT</code> 或多个 rank 目录<br>
       也支持 <code>.zip</code> / <code>.tar</code> / <code>.tar.gz</code>（只解需要的文件，不整包解压）<br>
       全部在浏览器本地解析，数据不出本机 · <b>每次导入会整体替换已载入的数据</b></p>
    <div class="filetypes">
      <span><b>info.json.*</b> 芯片档位与核数</span>
      <span><b>ascend_pytorch_profiler_*.db</b> PMU / 源码</span>
      <span><b>kernel_details.csv</b> 逐算子明细</span>
      <span><b>op_summary*.csv</b> 逐算子明细</span>
      <span><b>op_statistic.csv</b> 类型聚合</span>
      <span><b>step_trace_time.csv</b> 阶段分解</span>
      <span><b>communication_statistic*.csv</b> 通信</span>
      <span><b>api_statistic.csv</b> host 侧</span>
      <span><b>trace_view.json</b> Chrome trace</span>
    </div>
  </div>
  ${fl.length?`
  <div class="card" style="margin-top:16px">
    <h3><span class="dot"></span>已载入文件<span class="sub">${fl.length} 个</span></h3>
    <div class="tbl-wrap" style="max-height:300px">
      <table><thead><tr><th>文件</th><th>类型</th><th>记录数</th><th>大小</th></tr></thead><tbody>
      ${fl.map(f=>`<tr><td class="name" title="${esc(f.path)}">${esc(f.path)}</td>
        <td>${f.kind==='skip'?'<span class="pill r">未识别</span>':`<span class="pill c">${esc(f.kind)}</span>`}</td>
        <td>${fi(f.rows)}</td><td>${fx(f.size/1048576,2)} MB</td></tr>`).join('')}
      </tbody></table>
    </div>
  </div>`:''}
  <div class="grid g3" style="margin-top:16px">
    <div class="card"><h3><span class="dot"></span>结构推断</h3>
      <p class="mini">这里用 <b style="color:var(--txt)">attention 算子作锚点</b>，按锚点间隔的游程切分阶段，
      推断重复段与 Attention 次数；连续搬运游程用于识别融合机会。</p></div>
    <div class="card"><h3><span class="dot"></span>通信重叠</h3>
      <p class="mini">把计算算子区间合并成忙碌区间，再逐条通信算子求交集，
      得到<b style="color:var(--txt)">未与计算重叠的通信</b>，而不是只看通信总时长。</p></div>
    <div class="card"><h3><span class="dot"></span>收益口径</h3>
      <p class="mini">每条建议都给<b style="color:var(--txt)">两级收益</b>：单次调用（ms）与端到端（s），并写明换算依据。
      全部为静态识别，<b style="color:var(--am)">未实测</b>，入表前需 A/B 验证。</p></div>
  </div>`;
  const d=$('#drop');
  d.onclick=e=>{
    if(importing||e.target.closest('[data-pick]'))return;
    $('#pick-import').showModal();
  };
  d.ondragover=e=>{e.preventDefault();d.classList.add('over');};
  d.ondragleave=()=>d.classList.remove('over');
  d.ondrop=async e=>{
    e.preventDefault();d.classList.remove('over');
    const list=await filesFromDataTransfer(e.dataTransfer);
    await ingestAll(list);
  };
}

/* ---------- 总览 ---------- */
function rangeButton(s,d,label='时间轴'){
  return `<button class="btn range" data-start="${s}" data-dur="${d}">${esc(label)} ↗</button>`;
}
function wallBar(w){
  const labels=['仅计算','通算重叠','仅通信','无计算及通信记录'];
  return `<div class="wall-bar">${[w.compute-w.both,w.both,w.exposed,w.gap].map((t,i)=>
    `<i style="width:${pct(Math.max(t,0),w.d)}%;background:var(--${['cy','vi','am','txt3'][i]})" title="${labels[i]} · ${fx(t/1e6,4)} s"></i>`).join('')}</div>`;
}
function wallCard(A){
  const w=A.wall,n=w.native;
  const dbTotal=n.COMPUTE+n.COMM_NOT_OVERLAP_COMP+n.FREE;
  const stage=S.step?.stage||dbTotal;
  const verified=Number.isFinite(n.COMPUTE)&&Math.abs(n.COMPUTE-w.compute)<1&&Math.abs(n.COMM_NOT_OVERLAP_COMP-w.exposed)<1;
  return `<div class="card analysis">
    <h3><span class="dot"></span>时间花在哪里<span class="sub">算子首尾跨度 · 按时间区间去重</span></h3>
    ${wallBar(w)}
    <div class="legend">${['仅计算','通算重叠','仅通信','无计算及通信记录'].map((label,i)=>{
      const t=[w.compute-w.both,w.both,w.exposed,w.gap][i];
      return `<span><i style="background:var(--${['cy','vi','am','txt3'][i]})"></i>${label} <b>${fx(t/1e6,3)} s</b> · ${pct(t,w.d)}%</span>`;
    }).join('')}</div>
    <div class="mini">${verified?'计算与未重叠通信已对齐 SQLite OVERLAP_ANALYSIS。':''}${stage?`采集窗口 ${fx(stage/1e6,3)} s，算子跨度 ${fx(w.d/1e6,3)} s，两者相差 ${fx(Math.abs(stage-w.d)/1e6,3)} s。`:''} 空档可能涉及同步、调度、CPU 工作或未记录的设备活动，需结合 Host 事件判断。</div>
  </div>`;
}
function phaseWindows(A){
  if(!A.wall.phases.length)return '';
  return `<div class="card analysis">
    <h3><span class="dot"></span>模型阶段实测<span class="sub">Host 调用窗口 · 单位 s</span></h3>
    <div class="tbl-wrap"><table><thead><tr><th>Pipeline 源码</th><th>窗口分布</th><th>Host 时长</th><th>计算含重叠</th><th>仅通信</th><th>记录空档</th><th>定位</th></tr></thead>
    <tbody>${A.wall.phases.map(r=>`<tr><td class="name">${frameLabel(r.frame)}</td><td>${wallBar(r)}</td>
      ${[r.d,r.compute,r.exposed,r.gap].map(x=>`<td>${fx(x/1e6,3)}</td>`).join('')}<td>${rangeButton(r.s,r.d)}</td></tr>`).join('')}</tbody></table></div>
    <div class="mini">从 PYTORCH_API 中取发起算子最多的线程，展示主要 pipeline 函数。按时间相交计算同期设备活动。父子函数存在嵌套，时长不可相加。异步提交可能跨窗口执行。</div>
  </div>`;
}
function gapCard(A){
  const rows=A.wall.gaps;
  if(!rows.length)return '';
  return `<div class="card analysis">
    <h3><span class="dot"></span>最长记录空档<span class="sub">按空档时长降序 · 前 ${rows.length} 段共 ${fx(sum(rows.map(r=>r.d))/1e6,3)} s</span></h3>
    <div class="tbl-wrap"><table><thead><tr><th>起点 s</th><th>空档 ms</th><th>同期 Python 函数</th><th>函数时长 ms</th><th>定位</th></tr></thead>
    <tbody>${rows.map(r=>`<tr><td>${fx((r.s-A.t0)/1e6,4)}</td><td style="color:var(--am)">${fx(r.d/1000,3)}</td><td>${frameLabel(r.host?.frame)}</td><td>${fx(r.host?.dur/1000,3)}</td><td>${rangeButton(r.s,r.d)}</td></tr>`).join('')}</tbody></table></div>
    <div class="mini">从主提交线程中选覆盖空档至少 80%、耗时不超过空档 5 倍的最短 Python 调用（采样下限 1 ms）。时间重合仅用于排查，不能证明因果。</div>
  </div>`;
}
function hotCard(A,comm=false){
  const all=comm?A.wall.comms:A.wall.hot,rows=all.slice(0,12);
  if(!rows.length)return '';
  const total=sum(all.map(r=>r.totUs));
  return `<div class="card analysis">
    <h3><span class="dot"></span>${comm?'通信发起位置':'算子与源码热点'}<span class="sub">按累计耗时排序 · 悬停查看完整路径</span>
      <button class="btn" data-export="${comm?'comm':'source'}">导出全部 CSV</button></h3>
    <div class="tbl-wrap"><table><thead><tr><th>${comm?'通信类型':'算子 / 输入'}</th><th>最近业务帧或直接帧</th><th>调用</th><th>总计 ms</th><th>占比</th><th>P50 µs</th><th>P95 µs</th><th>最大 µs</th><th>定位</th></tr></thead>
    <tbody>${rows.map(r=>`<tr>${comm?`<td>${esc(r.op)}</td>`:variantLabel(r)}
      <td class="source">${frameLabel(r.caller||r.frame)}</td><td>${fi(r.hits)}</td>
      <td style="color:var(--cy)">${fx(r.totUs/1000,2)}</td><td>${pct(r.totUs,total)}%</td>
      ${[r.p50,r.p95,r.maxUs].map(x=>`<td>${fx(x,2)}</td>`).join('')}
      <td>${rangeButton(r.worst+A.store.shift,r.maxUs,'最慢一次')} ${!comm&&S.primary.db.pmu.length?`<button class="btn" data-pmu-row="${r.index}">PMU</button>`:''}</td></tr>`).join('')}</tbody></table></div>
    <div class="mini">按${comm?'通信类型':'算子变体'}和源码帧组合统计，耗时逐次累加。P95 为第 95 百分位，少于 20 次时等于最大值。</div>
  </div>`;
}
function hcclCard(A){
  const rows=A.wall.hccl;
  if(!rows.length)return '';
  return `<div class="card analysis"><h3><span class="dot"></span>通信耗时分布<span class="sub">communication.json · ${fi(sum(rows.map(r=>r.n)))} 次 · 单位 ms</span></h3>
    <div class="tbl-wrap"><table><thead><tr><th>类型</th><th>次数</th><th>总耗时</th><th>等待</th><th>同步</th><th>传输</th><th>P50</th><th>P95</th><th>最大</th></tr></thead>
    <tbody>${rows.map(r=>`<tr><td>${esc(r.op)}</td><td>${fi(r.n)}</td>${[r.ms,r.wait,r.sync,r.transit,r.p50,r.p95,r.max].map(x=>`<td>${fx(x,3)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <div class="mini">逐次累加，排除汇总行。等待和同步可重叠，不能相加。${rows.every(r=>r.transit===0)?'本次传输字段全为零，无法据此判断实际带宽或跨卡负载差异。':''}</div></div>`;
}
function exportTable(name,headers,rows){
  const quote=x=>{let v=String(x??'');if(typeof x==='string'&&/^\s*[=+@-]/.test(v))v="'"+v;return '"'+v.replace(/"/g,'""')+'"';};
  downloadText([headers,...rows].map(a=>a.map(quote).join(',')).join('\r\n'),name+'.csv','text/csv');
}
$('#view').addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  const {start,dur,pmuRow,export:kind}=b.dataset;
  if(start!=null){focusTimeRange(+start,+start+Number(dur));return;}
  if(pmuRow!=null){
    const db=S.primary.db;
    selectDatabase(S.databases.indexOf(db));
    const row=db.opstack[+pmuRow];
    pmuFilter={q:'',metric:'aic_mac_ratio',key:variantKey(row),page:0};
    opstackFilter={q:'',key:pmuFilter.key,page:0};
    renderChips();renderDiagnostics();go('inspect');return;
  }
  if(kind==='pmu'){
    const rows=S.pmu,keys=[...new Set(rows.flatMap(r=>Object.keys(r.m)))];
    exportTable('pmu_metrics',['Name','OpType','InputShapes','InputDataTypes','Count','TotalTime(us)','AvgTime(us)','Core','P50(us)','P95(us)','Max(us)',...keys],
      rows.map(r=>[r.name,r.op,r.shape,r.dtype,r.count,r.totUs,r.avgUs,r.core,r.p50,r.p95,r.maxUs,...keys.map(k=>r.m[k])]));
  }else if(kind==='source'||kind==='comm'){
    const rows=kind==='comm'?S.A.wall.comms:S.A.wall.hot;
    exportTable(kind==='comm'?'communication_sources':'op_stack_map',['Name','OpType','Core','InputShapes','InputDataTypes','SourceFrame','IsBusiness','BusinessCaller','HitCount','TotalTime(us)','P50(us)','P95(us)','Max(us)'],
      rows.map(r=>[r.name||r.op,r.op,r.core,r.shape,r.dtype,r.frame,r.biz==null?'':r.biz?'Y':'N',r.caller,r.hits,r.totUs,r.p50,r.p95,r.maxUs]));
  }
});
function renderOverview(){
  const A=S.A,el=$('#p-overview');
  if(!A||!A.ok){el.innerHTML=emptyBox();return;}
  const dev=A.devTotUs,span=A.spanUs;
  const commExp=A.comm?A.comm.exposedUs:0,commTot=A.comm?A.comm.totalUs:0;
  const top=A.types?A.types.filter(t=>!t.isComm&&!t.isLaunch).slice(0,12):[];
  el.innerHTML=`
  <div class="grid g4">
    ${kpi('总跨度 SPAN',fx(span/1e6,2),'s',`计算忙碌 ${fx(A.busyUs/1e6,2)}s`,  'c1',span?A.busyUs/span*100:0)}
    ${kpi('计算忙碌',fx(A.busyUs/1e6,3),'s',`${fi(A.nComp)} 个算子 · 累计 ${fx(dev/1e6,3)} s`,'c2',A.busyUs/span*100)}
    ${kpi('暴露通信',fx(commExp/1e6,2),'s',`重叠率 ${pct(A.comm?A.comm.hiddenUs:0,commTot)}%`,'c3',commTot?commExp/commTot*100:0)}
    ${kpi('记录空档',fx(A.freeUs/1e6,2),'s',`占跨度 ${pct(A.freeUs,span)}%`,'c5',span?A.freeUs/span*100:0)}
  </div>
  <div id="util-summary"></div>
  ${wallCard(A)}${phaseWindows(A)}${hostPanel(A)}${hotCard(A)}${gapCard(A)}
  <div class="grid g4" style="margin-top:14px">
    ${kpi('算子记录',fi(A.totalOps),'',`${A.types?A.types.length:0} 种算子类型`,'c4')}
    ${kpi('推断结构',A.steps&&A.steps.length?`${A.steps.length}×${A.layersPerStep}`:'—',A.steps&&A.steps.length?'重复段×attention':' ',
      A.steps&&A.steps.length?`锚点间隔中位数 ${A.layerPeriod} 算子`:'未识别 attention 锚点','c6')}
    ${kpi('通信次数',fi(A.comm?A.comm.count:0),'',`launch ${fi(A.launch?A.launch.count:0)} 次`,'c1')}
    ${kpi('优化线索',A.findings.length,'条','收益需实测验证','c4')}
  </div>

  <div class="grid g2" style="margin-top:14px">
    <div class="card">
      <h3><span class="dot"></span>算子类别占比<span class="sub">按 device 耗时</span></h3>
      ${A.cats.filter(c=>!NON_DEV.includes(c.k)).map(c=>`
        <div class="bar-row">
          <div class="nm" title="${esc(c.n)}">${esc(c.n)}</div>
          <div class="tr"><i style="width:${dev?c.tot/dev*100:0}%;background:${c.c}"></i></div>
          <div class="vl">${fx(c.tot/1e6,2)}s</div>
        </div>`).join('')}
      <div class="legend">${A.cats.filter(c=>!NON_DEV.includes(c.k)).map(c=>`<span><i style="background:${c.c}"></i>${esc(c.n)} ${pct(c.tot,dev)}%</span>`).join('')}</div>
    </div>
    <div class="card">
      <h3><span class="dot"></span>Top 算子<span class="sub">Total Time 降序</span></h3>
      <div class="tbl-wrap" style="max-height:330px">
        <table><thead><tr><th>算子类型</th><th>类别</th><th>次数</th><th>总耗时(s)</th><th>单次(ms)</th><th>cube</th></tr></thead><tbody>
        ${top.map(t=>`<tr><td class="name" title="${esc(t.ty)}">${esc(t.ty)}</td><td>${catPill(t.cat)}</td>
          <td>${fi(t.cnt)}</td><td>${fx(t.tot/1e6,3)}</td><td>${fx(t.avg/1000,3)}</td>
          <td>${t.cube>=0?fx(t.cube,1)+'%':'—'}</td></tr>`).join('')}
        </tbody></table>
      </div>
    </div>
  </div>

  <div class="card" style="margin-top:14px">
    <h3><span class="dot"></span>优化建议速览<span class="sub">点击查看完整推演</span></h3>
    ${A.findings.length?A.findings.map((f,i)=>`
      <div class="bar-row" style="grid-template-columns:26px 1fr 90px 80px;cursor:pointer" onclick="go('opt')">
        <div class="nm" style="color:var(--txt3)">${i+1}</div>
        <div class="nm" style="color:var(--txt)">${esc(f.title)}</div>
        <div class="vl" style="color:var(--gr)">${f.e2eS?fx(f.e2eS,2)+'s':'—'}</div>
        <div class="vl" style="color:var(--txt3)">${esc(f.dim)}</div>
      </div>`).join(''):'<p class="mini">未识别到明显优化点。</p>'}
    <div class="note"><b>口径提醒</b>：prof 口径含 profiler 开销，绝对时间不可直接当 E2E 结论；
    所有收益为静态识别，<b>未实测</b>，入表前必须跑交错 A/B/A（warmup ≥2，|收益| > 3×漂移 才算可信）。</div>
  </div>`;
}
function emptyBox(){
  return `<div class="empty"><div><div class="big">还没有数据</div>
    <div>把 msprof 产物拖进「导入」页，或点右上角「载入示例」</div>
    <div style="margin-top:14px"><button class="btn primary" onclick="go('import')">前往导入</button></div></div></div>`;
}
function renderAll(){
  renderChips();renderImport();renderOverview();renderUtil();renderStructure();renderOps();renderDiagnostics();renderComm();renderOpt();renderGate();
  if(S.cur==='timeline')drawTimeline();
}

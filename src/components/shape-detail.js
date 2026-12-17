// Core labels describe complete tasks, not separate cycle counts for mixed kernels.
function coreShares(st,indices){
  const map=new Map();
  let us=0;
  for(const i of indices){
    const core=st.get(i,'core')||'未知';
    if(!map.has(core))map.set(core,{core,n:0,us:0});
    const r=map.get(core);r.n++;r.us+=st.d[i];us+=st.d[i];
  }
  return {rows:[...map.values()].sort((a,b)=>b.us-a.us),total:indices.length,us};
}
function coreShareCard(A){
  const {rows,total,us}=A.coreShares??=coreShares(A.store,A.compIdx);
  const share=(n,d)=>fx(d>0?100*n/d:0,2);
  const labels={AI_CORE:['Cube','cy'],AI_VECTOR_CORE:['Vector','vi'],MIX_AIC:['混合 · AIC','am'],MIX_AIV:['混合 · AIV','gr']};
  const color=c=>`var(--${labels[c]?.[1]||'txt3'})`;
  return `<div class="card core-share">
    <h3><span class="dot"></span>Cube / Vector 算子占比<span class="sub">全程 · ${fi(total)} 次计算 · ${fx(us/1000,2)} ms</span></h3>
    <div class="core-series">${rows.map(r=>`<i style="background:${color(r.core)};flex:${r.us}" title="${esc(r.core)} · ${pct(r.us,us)}%"></i>`).join('')}</div>
    <div class="core-buttons">${rows.map(r=>`<button data-core-jump="${esc(r.core)}" title="按此核类型查看所有 Shape">
      <span>${labels[r.core]?.[0]||'其他'} · ${esc(r.core)} ↗</span>
      <strong style="color:${color(r.core)}">${share(r.us,us)}%</strong> ${fx(r.us/1000,2)} ms
      <small>${fi(r.n)} 次 · 次数占比 ${share(r.n,total)}%</small></button>`).join('')}</div>
    <div class="mini">按计算任务累计耗时统计，排除通信和启动任务。混合核单列，每次调用只计一次。点卡片查看对应 Shape。</div>
  </div>`;
}

function rowRatios(x,r){
  const bytes=r.full?x.measured:x.logicalN?x.logical:null;
  return {bytes,mfu:x.ideal&&x.us>0&&(!x.withOps||x.withOps===x.n)?x.ideal*1e8/x.us:null,
    mbu:bytes!=null&&r.bw>0&&x.us>0?bytes/10/r.bw/x.us:null};
}
function callNumbers(A,v,i){
  const u=A.util,r=u.result,st=A.store,d=st.d[i],io=st.io[i]||{};
  const est=utilTask(st,i,A.workCache.values,A.workCache.sparse);
  const ops=positive(io.flops)||est.work,bytes=r.full?io.hbm:est.bytes;
  const peak=r.peaks[v.precision];
  return {ops,bytes,d,mfu:d>0&&ops&&peak?ops/1e6/peak/d*100:null,
    mbu:bytes!=null&&r.bw&&d>0?bytes/10/r.bw/d:null};
}
function shapeLabel(s){
  return String(s||'').replace(/["']/g,'').replace(/;+$/,'').replace(/;/g,' · ')||'—';
}
function targetResult(v,limit){
  return !limit?'未设目标':v.p95<=limit?'达标':'超时';
}
function shapeState(A){
  return A.shapeUI??={mode:'shape',q:'',core:'',sort:'us',page:0,targets:new Map()};
}
function openShapeTable(core='',op=''){
  const A=S.A;
  if(!A?.util)return;
  if((core||op)&&A.util.options.duration!=='span'){
    A.util.options.duration='span';A.util.options.model='';A.util.options.traffic='';
    renderUtil();
  }
  const state=shapeState(A);
  Object.assign(state,{mode:'shape',core,q:op,page:0});
  go('util');
  bindShapeTable(A);
  $('#shape-card').scrollIntoView({block:'start'});
}
function bindShapeTable(A){
  const r=A.util.result,s=shapeState(A),card=$('#shape-card');
  if(s.core&&!r.cores.some(x=>x.core===s.core))s.core='';
  const byShape=s.mode==='shape',traffic=r.full?'HBM':'逻辑';
  const sorts=[['us','累计耗时'],['n','次数'],['mfu','MFU 从低到高'],['mbu','MBU 从低到高']];
  if(byShape)sorts.push(['avg','均值'],['p95','P95'],['max','最慢一次']);
  if(!sorts.some(([k])=>k===s.sort))s.sort='us';
  const opts=(pairs,value)=>pairs.map(([k,t])=>`<option value="${esc(k)}" ${value===k?'selected':''}>${esc(t)}</option>`).join('');
  card.innerHTML=`<h3><span class="dot"></span>算子明细
      <div class="seg">${[['shape','按 Shape'],['type','按类型汇总']].map(([k,t])=>`<button data-mode="${k}" class="${s.mode===k?'on':''}">${t}</button>`).join('')}</div>
      <span class="sub">${esc(A.util.windowLabel)} · ${r.full?'HBM 计数':'逻辑 I/O 估算'}</span>
      <button class="btn" id="util-export">导出筛选结果</button></h3>
    <div class="util-tools">
      <input id="shape-query" aria-label="搜索算子" value="${esc(s.q)}" placeholder="${byShape?'搜算子 / Shape / 数据类型':'搜算子 / 精度'}">
      ${byShape?`<select id="shape-core" aria-label="核类型">${opts([['','全部核类型'],...r.cores.map(c=>[c.core,c.core])],s.core)}</select>`:''}
      <select id="shape-sort" aria-label="排序">${opts(sorts,s.sort)}</select>
      <span id="shape-pages"></span>
    </div>
    <p class="mini">${byShape?'按算子类型、名称、核类型、输入输出 Shape 和数据类型拆分。缺失维度无法区分。点击「逐次」查看每次耗时、源码和利用率，设置该组的 P95 目标。':'同类算子按峰值精度、计算口径和读写数据可用性汇总，点「拆分」查看该类型全部 Shape。'}
      MFU、MBU 均按该行累计工作量和累计耗时计算，缺少依据显示 —。手填窗口总量不参与明细。</p>
    <div class="tbl-wrap shape-wrap"><table><thead></thead><tbody></tbody></table></div>`;
  const columns=byShape?['算子 / 输入类型','输入 Shape','次数','累计 ms','均值 µs','P50 µs','P95 µs','最大 µs','MFU %','MBU %','P95 判定','查看']:
    ['算子','精度','计算口径','次数','累计 ms','T op','MFU %',traffic+' GB','MBU %','查看'];
  $('thead',card).innerHTML='<tr>'+columns.map(c=>`<th>${c}</th>`).join('')+'</tr>';
  function data(v){
    const a=rowRatios(v,r);
    return byShape?[v.op,v.shape,v.n,v.us/1000,v.avg,v.p50,v.p95,v.max,a.mfu,a.mbu,targetResult(v,s.targets.get(v.key))]:
      [v.op,v.precision,v.method,v.n,v.us/1000,v.work?v.work/1e12:null,a.mfu,a.bytes!=null?a.bytes/1e9:null,a.mbu];
  }
  function refresh(keepScroll=0){
    const q=s.q.trim().toLowerCase().replace(/[\s"']/g,'');
    const rows=(byShape?r.shapes:r.rows).filter(x=>
      (!byShape||!s.core||x.core===s.core)&&(!q||[x.op,x.name,x.precision,x.shape,x.dtype,x.outShape,x.outType].join('|').toLowerCase().replace(/[\s"']/g,'').includes(q)));
    const score=v=>rowRatios(v,r)[s.sort]??Infinity;
    rows.sort((x,y)=>['mfu','mbu'].includes(s.sort)?score(x)-score(y)||y.us-x.us:y[s.sort]-x[s.sort]||y.us-x.us);
    $('#shape-pages').innerHTML=pager(rows.length,s);
    $$('[data-step]',card).forEach(b=>b.onclick=()=>{s.page+=Number(b.dataset.step);refresh();});
    $('tbody',card).innerHTML=rows.slice(s.page*PAGE_ROWS,(s.page+1)*PAGE_ROWS).map(v=>{
      const values=data(v),limit=s.targets.get(v.key);
      const metrics=values.slice(byShape?2:3,byShape?10:9).map((x,j)=>`<td>${j===0?fi(x):utilNum(x,!byShape&&j===2?6:3)}</td>`).join('');
      if(!byShape)return `<tr><td>${esc(v.op)}</td><td>${esc(v.precision||'—')}</td><td>${esc(v.method)}</td>${metrics}<td><button class="btn" data-split="${esc(v.op)}">拆分</button></td></tr>`;
      const title=[v.name,v.core,v.shape,v.dtype,'→ '+v.outShape,v.outType,v.method].map(esc).join('\n');
      return `<tr data-shape-row="${v.index}"><td class="name" title="${title}">${esc(v.op)}<small>${esc(v.core+' · '+(dtypeList(v.dtype)[0]||'—'))}</small></td>
        <td class="shape-cell" title="${title}">${esc(shapeLabel(v.shape))}<small>→ ${esc(shapeLabel(v.outShape))}</small></td>${metrics}
        <td>${limit?`<span class="pill ${v.p95<=limit?'g':'r'}">${targetResult(v,limit)} · ${limit} µs</span>`:'—'}</td>
        <td><button class="btn">逐次 ↗</button></td></tr>`;
    }).join('')||`<tr><td colspan="${columns.length}">没有匹配的算子</td></tr>`;
    $('.shape-wrap',card).scrollTop=keepScroll;
    $('#util-export').onclick=()=>exportTable(byShape?'utilization_shapes':'utilization',columns.slice(0,-1).concat(byShape?['名称','核','输入类型','输出 Shape','输出类型','峰值精度','计算口径','T op',traffic+' GB','P95 目标 µs']:[]),
      rows.map(v=>byShape?[...data(v),v.name,v.core,v.dtype,v.outShape,v.outType,v.precision,v.method,v.work?v.work/1e12:null,rowRatios(v,r).bytes==null?null:rowRatios(v,r).bytes/1e9,s.targets.get(v.key)]:data(v)));
  }
  $('#shape-query').oninput=e=>{s.q=e.target.value;s.page=0;refresh();};
  $('#shape-sort').onchange=e=>{s.sort=e.target.value;s.page=0;refresh();};
  if(byShape)$('#shape-core').onchange=e=>{s.core=e.target.value;s.page=0;refresh();};
  card.onclick=e=>{
    const mode=e.target.closest('[data-mode]'),split=e.target.closest('[data-split]'),row=e.target.closest('[data-shape-row]');
    if(mode||split){Object.assign(s,{mode:mode?.dataset.mode||'shape',core:'',page:0,q:split?.dataset.split??s.q});bindShapeTable(A);}
    if(row)showCalls(A,r.shapes[+row.dataset.shapeRow],()=>refresh($('.shape-wrap',card).scrollTop));
  };
  refresh();
}

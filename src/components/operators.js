function renderOps(){
  const A=S.A,el=$('#p-ops');
  if(!A||!A.ok||!A.types){el.innerHTML=emptyBox();return;}
  const dev=A.devTotUs;
  let rows=A.types.filter(t=>!t.isComm&&!t.isLaunch);
  const commRows=A.types.filter(t=>t.isComm||t.isLaunch);
  if(opsFilter.cat!=='all')rows=rows.filter(t=>t.cat===opsFilter.cat);
  if(opsFilter.q){const q=opsFilter.q.toLowerCase();rows=rows.filter(t=>t.ty.toLowerCase().includes(q));}
  const sk=opsFilter.sort;
  rows=rows.slice().sort((a,b)=>sk==='cnt'?b.cnt-a.cnt:sk==='avg'?b.avg-a.avg:sk==='cube'?b.cube-a.cube:b.tot-a.tot);
  el.innerHTML=`
  ${coreShareCard(A)}
  <div class="card">
    <h3><span class="dot"></span>算子类型明细
      <span class="sub">${rows.length} / ${A.types.length} 种</span>
      <button class="btn" id="exp-ops" style="margin-left:8px">导出算子表 CSV</button></h3>
    <div style="display:flex;gap:10px;margin-bottom:12px;flex-wrap:wrap;align-items:center">
      <input id="ops-q" placeholder="搜索算子类型…" value="${esc(opsFilter.q)}"
        style="background:rgba(0,0,0,.3);border:1px solid var(--line2);color:var(--txt);padding:6px 10px;border-radius:7px;font-family:var(--mono);font-size:11.5px;width:220px">
      <div class="seg" id="ops-cat">
        <button data-c="all" class="${opsFilter.cat==='all'?'on':''}">全部</button>
        ${A.cats.filter(c=>NON_DEV.indexOf(c.k)<0).map(c=>`<button data-c="${c.k}" class="${opsFilter.cat===c.k?'on':''}">${esc(CATS[c.k].n.split(' / ')[0])}</button>`).join('')}
      </div>
      <div class="seg" id="ops-sort">
        <button data-s="tot" class="${sk==='tot'?'on':''}">按总耗时</button>
        <button data-s="cnt" class="${sk==='cnt'?'on':''}">按次数</button>
        <button data-s="avg" class="${sk==='avg'?'on':''}">按单次</button>
        <button data-s="cube" class="${sk==='cube'?'on':''}">按 cube</button>
      </div>
    </div>
    <div class="tbl-wrap" style="max-height:520px">
      <table><thead><tr><th>算子类型</th><th>类别</th><th>次数</th><th>总耗时(s)</th><th>占比</th>
        <th>均值(ms)</th><th>最大(ms)</th><th>cube</th><th>mac</th><th>mte2</th><th>核</th><th>输入 Shape 示例</th></tr></thead><tbody>
      ${rows.map(t=>`<tr>
        <td class="name" title="${esc(t.ty)}"><button class="shape-link" data-op-shapes="${esc(t.ty)}">${esc(t.ty)} ↗</button></td><td>${catPill(t.cat)}</td>
        <td>${fi(t.cnt)}</td><td>${fx(t.tot/1e6,3)}</td><td>${pct(t.tot,dev)}%</td>
        <td>${fx(t.avg/1000,3)}</td><td>${fx(t.max/1000,2)}</td>
        <td>${t.cube>=0?fx(t.cube,1)+'%':'—'}</td><td>${t.mac>=0?fx(t.mac,3):'—'}</td><td>${t.mte2>=0?fx(t.mte2,3):'—'}</td>
        <td>${esc(t.core||'—')}</td>
        <td class="name" style="max-width:200px" title="${esc(t.shape)}">${esc(t.shape||'—')}</td></tr>`).join('')}
      </tbody></table>
    </div>
    <div class="note">点算子名称查看各 Shape 和逐次调用。cube = cube_utilization(%)，mac = aic_mac_ratio，mte2 = 访存占比。
    cube 高 → 算力密集；mte2 高 → 访存密集；单次极短而次数巨大 → launch/同步开销。</div>
  </div>

  <div class="card" style="margin-top:14px">
    <h3><span class="dot"></span>通信 / launch 算子<span class="sub">不计入 device 计算占比</span></h3>
    <div class="tbl-wrap" style="max-height:260px">
      <table><thead><tr><th>算子类型</th><th>次数</th><th>总耗时(s)</th><th>均值(ms)</th><th>最大(ms)</th><th>核</th></tr></thead><tbody>
      ${commRows.map(t=>`<tr><td class="name">${esc(t.ty)}</td><td>${fi(t.cnt)}</td><td>${fx(t.tot/1e6,3)}</td>
        <td>${fx(t.avg/1000,3)}</td><td>${fx(t.max/1000,2)}</td><td>${esc(t.core||'—')}</td></tr>`).join('')}
      </tbody></table>
    </div>
    <div class="note"><b>口径</b>：<code>HcclLaunchAicpuKernel</code>（AI_CPU launch）与 <code>hcom_*</code>（通信实体）是同一批通信的两面，
    <b>不可相加</b>。判断通信是否裸露请看「通信」页的重叠分析。</div>
  </div>`;
  $('#p-ops').insertAdjacentHTML('beforeend',variantCard(A));
  if(S.pmu.length||S.opstack.length){
    el.insertAdjacentHTML('afterbegin','<button class="btn" id="to-inspect" style="margin-bottom:12px">查看 PMU 原始指标与源码映射 →</button>');
    $('#to-inspect').onclick=()=>go('inspect');
  }
  $$('#var-dim button').forEach(b=>b.onclick=()=>{variantDim=b.dataset.d;renderOps();});
  $('#ops-q').oninput=e=>{opsFilter.q=e.target.value;const p=e.target.selectionStart;renderOps();const n=$('#ops-q');n.focus();n.setSelectionRange(p,p);};
  $$('#ops-cat button').forEach(b=>b.onclick=()=>{opsFilter.cat=b.dataset.c;renderOps();});
  $$('#ops-sort button').forEach(b=>b.onclick=()=>{opsFilter.sort=b.dataset.s;renderOps();});
  $$('[data-core-jump]',el).forEach(b=>b.onclick=()=>openShapeTable(b.dataset.coreJump));
  $$('[data-op-shapes]',el).forEach(b=>b.onclick=()=>openShapeTable('',b.dataset.opShapes));
  const eo=$('#exp-ops');if(eo)eo.onclick=exportOpsCSV;
}

/* ---------- 通信 ---------- */
function renderComm(){
  const A=S.A,el=$('#p-comm');
  if(!A||!A.ok){el.innerHTML=emptyBox();return;}
  const C=A.comm||{totalUs:0,exposedUs:0,hiddenUs:0,count:0,overlapRatio:0,rows:[]};
  const byType=new Map();
  for(const r of C.rows){
    let a=byType.get(r.ty);if(!a){a={ty:r.ty,cnt:0,tot:0,exp:0,hid:0,max:0};byType.set(r.ty,a);}
    a.cnt++;a.tot+=r.d;a.exp+=r.exp;a.hid+=r.ov;if(r.d>a.max)a.max=r.d;
  }
  const list=[...byType.values()].sort((a,b)=>b.exp-a.exp);
  const stepRow=S.step;
  el.innerHTML=`
  <div class="grid g4">
    ${kpi('通信总时长',fx(C.totalUs/1e6,2),'s',`${fi(C.count)} 次通信`,'c1')}
    ${kpi('已重叠',fx(C.hiddenUs/1e6,2),'s',`重叠率 ${pct(C.hiddenUs,C.totalUs)}%`,'c4',C.overlapRatio*100)}
    ${kpi('未与计算重叠',fx(C.exposedUs/1e6,2),'s',`占跨度 ${pct(C.exposedUs,A.spanUs)}%`,'c6',C.totalUs?C.exposedUs/C.totalUs*100:0)}
    ${kpi('AI_CPU launch',fx((A.launch?A.launch.totalUs:0)/1e6,2),'s',`${fi(A.launch?A.launch.count:0)} 次`,'c5')}
  </div>

  <div class="card" style="margin-top:14px">
    <h3><span class="dot"></span>重叠分解<span class="sub">计算忙碌区间 ∩ 通信区间</span></h3>
    <div style="display:flex;height:34px;border-radius:8px;overflow:hidden;margin-bottom:8px">
      <div style="width:${C.totalUs?C.hiddenUs/C.totalUs*100:0}%;background:var(--gr);display:grid;place-items:center;font-size:11px;color:#04130d;font-weight:600"
        title="已重叠 ${fx(C.hiddenUs/1e6,2)}s">已重叠 ${pct(C.hiddenUs,C.totalUs)}%</div>
      <div style="width:${C.totalUs?C.exposedUs/C.totalUs*100:0}%;background:var(--rd);display:grid;place-items:center;font-size:11px;color:#2a0610;font-weight:600"
        title="暴露 ${fx(C.exposedUs/1e6,2)}s">暴露 ${pct(C.exposedUs,C.totalUs)}%</div>
    </div>
    <p class="mini">分别合并计算和通信区间，再计算两组区间的交集。未与计算重叠的通信仍可能与 Host 活动并行。下表按类型逐次累加，存在并发时可能大于去重后的时间。</p>
  </div>

  ${hcclCard(A)}${hotCard(A,true)}
  <div class="grid g2" style="margin-top:14px">
    <div class="card">
      <h3><span class="dot"></span>按通信类型<span class="sub">按暴露时长降序</span></h3>
      <div class="tbl-wrap" style="max-height:320px">
        <table><thead><tr><th>通信算子</th><th>次数</th><th>总(s)</th><th>暴露(s)</th><th>重叠率</th><th>单次(ms)</th></tr></thead><tbody>
        ${list.map(t=>`<tr><td class="name">${esc(t.ty)}</td><td>${fi(t.cnt)}</td><td>${fx(t.tot/1e6,3)}</td>
          <td style="color:var(--rd)">${fx(t.exp/1e6,3)}</td><td>${pct(t.hid,t.tot)}%</td><td>${fx(t.tot/1000/t.cnt,3)}</td></tr>`).join('')}
        </tbody></table>
      </div>
    </div>
    <div class="card">
      <h3><span class="dot"></span>多 rank 对比<span class="sub">${S.details.length} rank</span></h3>
      ${A.ranks&&A.ranks.length>1?`
      <div class="tbl-wrap" style="max-height:320px">
        <table><thead><tr><th>rank</th><th>算子数</th><th>跨度(s)</th><th>计算(s)</th><th>通信(s)</th><th>launch(s)</th></tr></thead><tbody>
        ${A.ranks.map(r=>`<tr><td>${r.rank==null?'—':r.rank}</td><td>${fi(r.ops)}</td><td>${fx(r.span,3)}</td>
          <td>${fx(r.comp,3)}</td><td>${fx(r.comm,3)}</td><td>${fx(r.launch,3)}</td></tr>`).join('')}
        </tbody></table>
      </div>
      <div class="note">各 rank 跨度差异反映负载不均；通信时长差异大通常指向 all-to-all 等待（skew），而非带宽瓶颈。</div>`
      :'<p class="mini">只载入了一个 rank。拖入多个 rank 目录可对比负载均衡与通信 skew。</p>'}
    </div>
  </div>

  ${stepRow?`
  <div class="card" style="margin-top:14px">
    <h3><span class="dot"></span>step_trace_time.csv 分解<span class="sub">msprof 原生口径</span></h3>
    <div class="grid g4">
      ${kpi('Computing',fx(stepRow.comp/1e6,2),'s','','c2')}
      ${kpi('通信(未重叠)',fx(stepRow.cno/1e6,2),'s','','c6')}
      ${kpi('已重叠',fx(stepRow.ovl/1e6,2),'s','','c4')}
      ${kpi('Free',fx(stepRow.free/1e6,2),'s','','c5')}
    </div>
    <div class="note">step_trace 的 Stage = <b>${fx(stepRow.stage/1e6,2)}s</b>。
    这是 prof 口径（含 profiler 开销），与本页时间轴重叠分析可互相印证。</div>
  </div>`:''}

  ${S.trace&&S.trace.comm.length?`
  <div class="card" style="margin-top:14px">
    <h3><span class="dot"></span>trace_view.json 通信事件<span class="sub">${fi(S.trace.comm.length)} 条</span></h3>
    <div class="tbl-wrap" style="max-height:260px">
      <table><thead><tr><th>事件</th><th>时长(µs)</th><th>size(B)</th><th>带宽(GB/s)</th><th>src→dst</th><th>链路</th></tr></thead><tbody>
      ${S.trace.comm.slice(0,300).map(c=>`<tr><td class="name">${esc(c.name)}</td><td>${fx(c.dur,1)}</td>
        <td>${fi(c.size)}</td><td>${fx(c.bw,2)}</td><td>${c.src==null?'—':esc(c.src)+'→'+esc(c.dst)}</td><td>${esc(c.link||'—')}</td></tr>`).join('')}
      </tbody></table>
    </div>
  </div>`:''}`;
}

/* =====================================================================
   PART 4 — 渲染：模型结构 / 算子剖析 / 通信
   ===================================================================== */
/* mindie 方法论卡片：step_source 三态 + phases 阶段识别 */
function stepSourceCard(A){
  if(!A||!A.ok)return '';
  const s=stepSourceOf(A);
  const pill=`<span class="srcbadge ${s.source}">${esc(s.label)}</span>`;
  return `<div class="card" style="margin-top:14px">
    <h3><span class="dot"></span>Step 边界可信度<span class="sub">step_source · mindie-profiler 口径</span></h3>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
      ${pill}
      <span class="mini">来源：<b style="color:var(--txt2)">${esc(s.source)}</b></span>
      <span class="mini">重复段或标记数：<b style="color:var(--txt2)">${fi(s.completeForwards)}</b></span>
      ${s.nativeStepCount?`<span class="mini">原生 step 记录：<b style="color:var(--txt2)">${s.nativeStepCount}</b></span>`:''}
    </div>
    <div class="note ${s.source==='none'?'bad':s.source==='inferred_forwards'?'':'ok'}">${esc(s.reason)}
    <br><b>只作解读辅助</b>：step_source 标注边界从哪来，不改变任何耗时或收益数值。</div>
  </div>`;
}
function phaseCard(A){
  if(!A||!A.ok||!A.steps||A.steps.length<2)return '';
  const p=phaseDetect(A);
  if(p.kind==='none')return '';
  const colors={ramp:'var(--am)',plateau:'var(--cy)',tail:'var(--vi)'};
  const names={ramp:'爬坡',plateau:'稳态',tail:'收尾'};
  const w=Math.max(1,100/p.n);
  return `<div class="card" style="margin-top:14px">
    <h3><span class="dot"></span>负载阶段<span class="sub">phases · ${esc(p.label)} · ${p.n} step</span></h3>
    <div class="phase-strip">
      ${p.segs.map(g=>`<div class="ph" style="flex:${g.n};background:${colors[g.kind]}" title="${names[g.kind]} ${g.from}–${g.to} · 均值 ${fx(g.avg,3)}s">${g.n>2?names[g.kind]:''}</div>`).join('')}
    </div>
    <div class="phase-legend">
      <span><i style="background:var(--am)"></i>爬坡 ramp</span>
      <span><i style="background:var(--cy)"></i>稳态 plateau</span>
      <span><i style="background:var(--vi)"></i>收尾 tail</span>
      <span>step 耗时中位 ${fx(p.med,3)}s · 变异系数 ${fx(p.cv,3)}</span>
    </div>
    ${p.steady?`<div class="note ok"><b>稳态区间</b>（steady_decode_intervals）：step #${p.steady.from}–#${p.steady.to}，共 ${p.steady.n} 步，均值 ${fx(p.steady.avg,3)}s。
      做 A/B 实测时应取该区间内的 step，避开爬坡与收尾。</div>`:`<div class="note">未找到连续稳态区间，step 耗时波动较大（CV=${fx(p.cv,3)}）。</div>`}
    <div class="mini" style="margin-top:8px">${esc(p.note)} 本卡片是启发式解读，不参与任何耗时/收益计算。</div>
  </div>`;
}
let stackFilter={q:'',grp:'biz'};
function stackCard(){
  const st=S.stack;
  if(!st||!st.mods||!st.mods.length){
    return `<div class="card" style="margin-top:14px">
      <h3><span class="dot"></span>Python 调用栈<span class="sub">带栈 prof</span></h3>
      <div class="note">未检测到带栈文件。要还原真实模块名，请用 <code>with_stack=True</code> 采集，并把
      <code>FRAMEWORK/torch.python_tracer_hash</code> 一起拖入（可与 kernel_details 同目录整包导入）。
      无栈时结构页只能按算子特征推断段名。栈信息仅用于定位，不改变任何耗时/收益数值。</div>
    </div>`;
  }
  let mods=st.mods;
  if(stackFilter.grp!=='all')mods=mods.filter(m=>m.grp===stackFilter.grp);
  if(stackFilter.q){const q=stackFilter.q.toLowerCase();mods=mods.filter(m=>m.mod.toLowerCase().includes(q)||m.fns.some(f=>f.toLowerCase().includes(q)));}
  const grpPill=g=>g==='biz'?'<span class="pill v">业务</span>':g==='fw'?'<span class="pill n">框架</span>':'<span class="pill n">其他</span>';
  const total=st.frames.length;
  return `<div class="card" style="margin-top:14px">
    <h3><span class="dot"></span>Python 调用栈<span class="sub">${fi(total)} 帧 · ${st.mods.length} 模块 · ${esc(st.source)}</span></h3>
    <div style="display:flex;gap:10px;margin-bottom:10px;flex-wrap:wrap;align-items:center">
      <input id="stk-q" placeholder="搜索模块 / 函数…" value="${esc(stackFilter.q)}"
        style="background:rgba(0,0,0,.3);border:1px solid var(--line2);color:var(--txt);padding:6px 10px;border-radius:7px;font-family:var(--mono);font-size:11.5px;width:210px">
      <div class="seg" id="stk-grp">
        <button data-g="biz" class="${stackFilter.grp==='biz'?'on':''}">业务代码</button>
        <button data-g="fw" class="${stackFilter.grp==='fw'?'on':''}">框架库</button>
        <button data-g="other" class="${stackFilter.grp==='other'?'on':''}">其他</button>
        <button data-g="all" class="${stackFilter.grp==='all'?'on':''}">全部</button>
      </div>
    </div>
    <div class="tbl-wrap" style="max-height:300px">
      <table class="mod-tbl"><thead><tr><th>模块 / 文件</th><th>来源</th><th>帧数</th><th>函数（去重）</th><th>行号</th></tr></thead><tbody>
      ${mods.length?mods.map(m=>`<tr>
        <td class="mod" title="${esc(m.file)}">${esc(m.mod)}</td>
        <td>${grpPill(m.grp)}</td>
        <td>${fi(m.cnt)}</td>
        <td class="fn" title="${esc(m.fns.join('\n'))}">${esc(m.fns.slice(0,6).join(', '))}${m.fns.length>6?` …(+${m.fns.length-6})`:''}</td>
        <td>${m.lines.slice(0,6).join(', ')}</td></tr>`).join(''):'<tr><td colspan="5" class="mini" style="text-align:center;padding:16px">无匹配模块</td></tr>'}
      </tbody></table>
    </div>
    <div class="note"><b>用途与边界</b>：这些是带栈采样时真实出现过的 Python 帧，可据此确认如 <code>TransformerBlock.forward</code>、
    <code>FlashAttention</code> 等模块边界，用来给上面的推断段「对号入座」。但它是<b>全局帧集合</b>，
    导入 <code>ascend_pytorch_profiler_*.db</code> 后可在「PMU / 源码」查看逐算子关联。
    带栈采集本身有显著开销，<b>栈帧数量与耗时无关，禁止据此计算任何收益</b>。</div>
  </div>`;
}
function bindStack(){
  const q=$('#stk-q');
  if(q)q.oninput=e=>{stackFilter.q=e.target.value;const p=e.target.selectionStart;
    const seg=$('#p-structure');const top=seg.scrollTop;
    /* 仅重绘栈卡片：整页重绘会丢失滚动位置，这里暂存再恢复 */
    const holder=document.createElement('div');holder.innerHTML=stackCard();
    const old=$('#p-structure .mod-tbl');
    if(old){const card=old.closest('.card');card.outerHTML=holder.firstElementChild.outerHTML;}
    bindStack();const n=$('#stk-q');if(n){n.focus();n.setSelectionRange(p,p);}seg.scrollTop=top;
  };
  $$('#stk-grp button').forEach(b=>b.onclick=()=>{
    stackFilter.grp=b.dataset.g;
    const old=$('#p-structure .mod-tbl');
    if(old){const holder=document.createElement('div');holder.innerHTML=stackCard();
      old.closest('.card').outerHTML=holder.firstElementChild.outerHTML;}
    bindStack();
  });
}
function renderStructure(){
  const A=S.A,el=$('#p-structure');
  if(!A||!A.ok){
    const pureStack=S.stack&&S.stack.frames.length;
    const top=pureStack
      ? `<div class="card"><h3><span class="dot"></span>结构推断<span class="sub">仅带栈数据</span></h3>
         <div class="note">当前只导入了 <b>FRAMEWORK/ 栈文件</b>（原始采集产物），没有 <b>kernel_details.csv / op_summary*.csv</b> 算子明细，
         因此无法拆解 step / 层结构与算子耗时。下方是栈里还原出的真实 Python 模块名（仅定位用途）。
         <br>要看完整结构分析，请用 <code>msprof --parse</code> 或解析脚本把该目录导出成 CSV，再把 CSV 拖进来。</div></div>`
      : emptyBox();
    el.innerHTML=top+stackCard();bindStack();return;
  }
  if(!A.segs||!A.segs.length){
    el.innerHTML=`<div class="card"><h3><span class="dot"></span>结构推断</h3>
      <p class="mini">未找到足够的 attention 锚点（需要 ≥8 个），无法推断 step / 层结构。
      请确认导入的是 <b>kernel_details.csv</b> 或 <b>op_summary*.csv</b>（逐算子明细）。</p></div>`
      +stepSourceCard(A)+phaseCard(A)+stackCard();
    bindStack();
    return;
  }
  const steps=A.steps||[];
  const mx=Math.max(...A.segs.map(s=>s.totUs),1);
  const segShow=A.segs.slice(0,60);
  const segMore=A.segs.length>segShow.length?`<div class="note">共 ${fi(A.segs.length)} 段，仅显示前 ${segShow.length} 段（按时间顺序）。</div>`:'';
  const segTag=s=>(s.noise?'<span class="pill r">过渡</span>':'')+(s.outlier?'<span class="pill r">离群</span>':'');
  /* 单层算子模板：取第一个 DiT step 的第一层 */
  let tpl=null;
  if(steps.length&&A.store){
    const st=A.store,ci=A.compIdx;
    const a0=ci.findIndex((v,k)=>st.str[st.type[v]]&&ATTN_RE.test(st.str[st.type[v]]));
    if(a0>=0){
      const per=A.layerPeriod;
      const seq=[];
      for(let k=a0;k<Math.min(a0+per,ci.length);k++){
        const i=ci[k];
        seq.push({ty:st.str[st.type[i]],cat:classify(st.str[st.type[i]],''),d:st.d[i],
          cube:st.cube[i],shape:st.str[st.shape[i]]});
      }
      tpl=seq;
    }
  }
  const tplTot=tpl?tpl.reduce((a,x)=>a+x.d,0):0;
  el.innerHTML=`
  <div class="card">
    <h3><span class="dot"></span>推断流程<span class="sub">attention 锚点 ${A.nAnchors} 个 · 锚点间隔中位数 ${A.layerPeriod} 算子</span></h3>
    <div class="flow">
      ${segShow.map(s=>`
        <div class="st" data-focus data-t0="${s.startUs}" data-t1="${s.endUs}" title="点击在时间轴定位该段">
          <div class="n">${esc(s.name)} ${segTag(s)}</div>
          <div class="m">attention <b>${s.anchors}</b><br>算子 <b>${fi(s.ops)}</b><br>耗时 <b>${fx(s.totUs/1e6,2)}s</b></div>
          <div class="pct" style="color:${s.kind==='ditq'||s.kind==='dit'?'var(--cy)':s.kind==='vae'?'var(--pk)':'var(--txt2)'}">${pct(s.totUs,A.devTotUs)}%</div>
        </div>`).join('')}
    </div>
    ${segMore}
    <div class="note">切分方法：以 attention 算子为锚点，在「设备序列」（含 AI_CPU launch）上按相邻锚点间隔 &gt; max(100, 3.5×中位数) 粗切段；
    粗段内若存在稳定重复模式（类型+间隔自相关，且跳变点对齐）再按周期细分为多个 step。
    <b>段名是按算子特征推断的，不是真实模块名</b>。若导入带栈采集（<code>with_stack=True</code>）产物中的
    <code>FRAMEWORK/torch.python_tracer_hash</code>，下方会解析出真实 Python 模块/函数清单。
    <b>注意</b>：该文件只记录「出现过的帧集合」，并不是「每个算子对应一个栈」的映射；可在「PMU / 源码」查看数据库中的逐算子关联，
    故栈信息仅用于定位/解释结构，<b>不参与任何耗时与收益口径</b>。</div>
  </div>

  ${steps.length?`
  <div class="grid g2" style="margin-top:14px">
    <div class="card">
      <h3><span class="dot"></span>推断重复段<span class="sub">${steps.length} 重复段 × ${A.layersPerStep} 次 attention</span></h3>
      <div class="tbl-wrap" style="max-height:300px">
        <table><thead><tr><th>Step</th><th>attention 数</th><th>算子数</th><th>总耗时(s)</th><th>每 attention(ms)</th><th>占跨度</th></tr></thead><tbody>
        ${steps.map(s=>`<tr data-focus data-t0="${s.startUs}" data-t1="${s.endUs}" title="点击在时间轴定位该 step"><td>#${s.i}</td><td>${s.anchors}</td><td>${fi(s.ops)}</td>
          <td>${fx(s.totUs/1e6,3)}</td><td>${fx(s.perLayerUs/1000,3)}</td><td>${pct(s.totUs,A.spanUs)}%</td></tr>`).join('')}
        </tbody></table>
      </div>
      <div class="note ok"><b>一致性校验</b>：各重复段的 attention 数 ${steps.every(s=>s.anchors===steps[0].anchors)?'一致（'+steps[0].anchors+'）':'不一致'}；
      每个锚点分摊的段内计算时间 ${fx(steps.reduce((a,s)=>a+s.perLayerUs,0)/steps.length/1000,3)}ms。
      注意：attention 数通常等于层数，但若每层含多个 attention（如 self + cross）会偏大，需结合模型配置核对。</div>
    </div>
    <div class="card">
      <h3><span class="dot"></span>阶段耗时对比<span class="sub">按段</span></h3>
      ${segShow.map(s=>`
        <div class="bar-row" style="grid-template-columns:170px 1fr 70px">
          <div class="nm" title="${esc(s.name)}">${esc(s.name)} #${s.idx} ${segTag(s)}</div>
          <div class="tr"><i style="width:${s.totUs/mx*100}%;background:${s.kind==='ditq'||s.kind==='dit'?'var(--cy)':s.kind==='vae'?'var(--pk)':'var(--txt3)'}"></i></div>
          <div class="vl">${fx(s.totUs/1e6,2)}s</div>
        </div>`).join('')}
    </div>
  </div>`:''}

  ${tpl?`
  <div class="card" style="margin-top:14px">
    <h3><span class="dot"></span>单层算子模板<span class="sub">第 1 层 · ${tpl.length} 个算子 · ${fx(tplTot/1000,3)}ms</span></h3>
    <div id="tpl-strip" style="display:flex;height:26px;border-radius:6px;overflow:hidden;margin-bottom:10px">
      ${tpl.map((x,i)=>`<div data-tpli="${i}" data-ty="${esc(x.ty)}" data-cat="${x.cat}" data-d="${x.d}"
        data-pct="${pct(x.d,tplTot)}" data-cube="${x.cube}" data-shape="${esc(x.shape||'')}"
        style="width:${Math.max(x.d/tplTot*100,0.25)}%;background:${CATS[x.cat].c};opacity:.85;cursor:crosshair"></div>`).join('')}
    </div>
    <div class="tbl-wrap" style="max-height:340px">
      <table id="tpl-table"><thead><tr><th>#</th><th>算子类型</th><th>类别</th><th>耗时(µs)</th><th>占比</th><th>cube</th><th>输入 shape</th></tr></thead><tbody>
      ${tpl.map((x,i)=>`<tr data-tpli="${i}"><td>${i+1}</td><td class="name" title="${esc(x.ty)}">${esc(x.ty)}</td><td>${catPill(x.cat)}</td>
        <td>${fx(x.d,1)}</td><td>${pct(x.d,tplTot)}%</td><td>${x.cube>=0?fx(x.cube,1)+'%':'—'}</td>
        <td class="name" style="max-width:220px" title="${esc(x.shape)}">${esc(x.shape||'—')}</td></tr>`).join('')}
      </tbody></table>
    </div>
  </div>`:''}

  ${A.groups&&A.groups.length?`
  <div class="card" style="margin-top:14px">
    <h3><span class="dot"></span>重复阶段归组<span class="sub">同类同规模合并</span></h3>
    <div class="tbl-wrap" style="max-height:260px">
      <table><thead><tr><th>阶段</th><th>重复</th><th>attention/段</th><th>算子/段</th><th>合计(s)</th><th>每 attention(ms)</th></tr></thead><tbody>
      ${A.groups.map(g=>`<tr><td class="name">${esc(g.name)}</td><td>${g.repeat}</td><td>${g.anchors}</td>
        <td>${fi(g.ops)}</td><td>${fx(g.totUs/1e6,3)}</td><td>${fx(g.perLayerUs/1000,3)}</td></tr>`).join('')}
      </tbody></table>
    </div>
  </div>`:''}`;
  $$('#p-structure [data-focus]').forEach(el=>el.onclick=()=>focusTimeRange(+el.dataset.t0,+el.dataset.t1));
  /* mindie 方法论卡片 + 栈模块卡片追加到结构页末尾 */
  $('#p-structure').insertAdjacentHTML('beforeend',stepSourceCard(A)+phaseCard(A)+stackCard());
  bindStack();
  bindTemplateStrip();
}

/* 单层算子模板彩条：悬浮显示算子详情 + 联动高亮表格行（复用 #tip，不改任何耗时口径） */
function bindTemplateStrip(){
  const bar=$('#tpl-strip');if(!bar)return;
  const tip=$('#tip');
  const cells=$$('#tpl-strip > div[data-tpli]');
  const rows=$$('#p-structure #tpl-table tbody tr[data-tpli]');
  const clearHi=()=>rows.forEach(r=>{r.style.background='';r.style.outline='';});
  cells.forEach(c=>{
    c.addEventListener('mouseenter',()=>{
      const i=c.dataset.tpli;
      rows.forEach(r=>{const on=r.dataset.tpli===i;r.style.background=on?'rgba(34,211,238,.13)':'';r.style.outline=on?'1px solid rgba(34,211,238,.45)':'';});
    });
    c.addEventListener('mousemove',e=>{
      if(!tip)return;
      const d=c.dataset,cat=CATS[d.cat]||CATS.other,cube=parseFloat(d.cube);
      tip.innerHTML=`<div class="h">#${(+d.tpli)+1} ${esc(d.ty)}</div>`
        +`类别：<b style="color:${cat.c}">${esc(cat.n)}</b><br>`
        +`耗时：<b>${fx(parseFloat(d.d),1)} µs</b>　占比 <b>${d.pct}%</b><br>`
        +`cube：<b>${isFinite(cube)&&cube>=0?fx(cube,1)+'%':'—'}</b><br>`
        +`shape：<span style="color:var(--txt2)">${esc(d.shape||'—')}</span>`;
      tip.style.left=Math.min(e.clientX+14,window.innerWidth-380)+'px';
      tip.style.top=Math.min(e.clientY+14,window.innerHeight-130)+'px';
      tip.style.opacity=1;
    });
    c.addEventListener('mouseleave',()=>{
      if(tip)tip.style.opacity=0;
      clearHi();
    });
  });
}

/* ---------- 算子剖析 ---------- */
const VARIANT_DIMS=[
  {k:'ty',n:'仅算子名'},{k:'ty+core',n:'+核类型'},
  {k:'ty+core+shape',n:'+shape'},{k:'ty+core+shape+dtype',n:'+dtype（完整）'},
];
let opsFilter={q:'',cat:'all',sort:'tot'};
function variantCard(A){
  if(!A||!A.ok||!A.store)return '';
  const v=variantAgg(A,variantDim);
  if(!v.groups.length)return '';
  const dev=A.devTotUs||1;
  const topSum=v.top.reduce((a,g)=>a+g.tot,0);
  return `<div class="card" style="margin-top:14px">
    <h3><span class="dot"></span>Variant 变体聚合
      <span class="sub">mindie --group-by variant · ${fi(v.groups.length)} 个变体</span></h3>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
      <span class="mini">聚合维度</span>
      <div class="seg" id="var-dim">
        ${VARIANT_DIMS.map(d=>`<button data-d="${d.k}" class="${d.k===variantDim?'on':''}">${d.n}</button>`).join('')}
      </div>
    </div>
    <div class="tbl-wrap" style="max-height:320px">
      <table><thead><tr><th>变体（${esc(v.parts.join(' + '))}）</th><th>次数</th><th>总耗时(s)</th><th>占比</th>
        <th>单次(ms)</th><th>最大(ms)</th><th>cube</th></tr></thead><tbody>
      ${v.top.map(g=>`<tr><td class="var-key" title="${esc(g.key)}">${esc(g.key)}</td>
        <td>${fi(g.cnt)}</td><td>${fx(g.tot/1e6,3)}</td><td>${pct(g.tot,dev)}%</td>
        <td>${fx(g.avg/1000,3)}</td><td>${fx(g.max/1000,2)}</td><td>${g.cube>=0?fx(g.cube,1)+'%':'—'}</td></tr>`).join('')}
      </tbody></table>
    </div>
    ${v.leading?`<div class="note"><b>单次最贵变体</b>（次数≥3）：<span class="var-key">${esc(v.leading.key)}</span>
      单次 ${fx(v.leading.avg/1000,3)}ms × ${fi(v.leading.cnt)} 次 = ${fx(v.leading.tot/1e6,3)}s。
      同一算子名下不同 shape/dtype 的耗时可差数倍——只看算子名聚合会掩盖这个差异。</div>`:''}
    <div class="mini" style="margin-top:6px">Top ${v.top.length} 变体合计 ${fx(topSum/1e6,3)}s（占 device ${pct(topSum,dev)}%）。
      本卡片只重新聚合已有算子明细，<b>不改变总耗时与任何收益口径</b>。</div>
  </div>`;
}

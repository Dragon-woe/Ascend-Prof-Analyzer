/* =====================================================================
   PART 5 — 渲染：优化推演 / A/B 门禁 / 时间轴 / 示例 / 导出 / 启动
   ===================================================================== */
/* ---------- A/B 可比性门禁 ---------- */
function renderGate(){
  const el=$('#p-gate');
  const g=compareGate();
  const slot=(k,name,desc)=>{
    const s=S.ab[k];
    return `<div class="slot ${s?'set':''}">
      <div class="lab"><span>${name}</span>${s?`<span>${new Date(s.ts).toLocaleTimeString('zh-CN')}</span>`:''}</div>
      ${s?`<div class="val">${fx(s.devS,3)}s <span style="font-size:10px;color:var(--txt3)">device</span></div>
        <div class="meta">${esc(s.rank||'—')} · ${s.steps} step × ${s.layers} attn<br>
        ${s.totalOps?fi(s.totalOps)+' 算子':'—'} · ${s.variantCount} variant · 跨度 ${fx(s.spanS,3)}s</div>`
        :`<div class="val" style="color:var(--txt3)">未快照</div><div class="meta">${desc}</div>`}
      <div style="margin-top:8px;display:flex;gap:6px">
        <button class="btn" data-snap="${k}" style="padding:4px 9px;font-size:10.5px">${s?'覆盖':'存当前'}</button>
        ${s?`<button class="btn" data-clr="${k}" style="padding:4px 9px;font-size:10.5px">清除</button>`:''}
      </div>
    </div>`;
  };
  el.innerHTML=`
  <div class="card">
    <h3><span class="dot"></span>A/B 可比性门禁<span class="sub">compare --diff-mode strict · mindie-profiler 口径</span></h3>
    <div class="note">做性能对比前，先证明<b>两次 prof 在结构上可比</b>，否则耗时差没有意义。
      流程：导入配置① → 存 <b>A1</b>；同配置再导入一次 → 存 <b>A2</b>（用于估自身漂移）；导入改动后的配置 → 存 <b>B</b>。
      快照保存的是结构指纹（step/层/算子类型/variant），<b>不含也不改任何原始耗时数值</b>。</div>
    <div class="grid g3" style="margin-top:12px">
      ${slot('A1','A1 · 基线第一次','同配置第 1 次')}
      ${slot('A2','A2 · 基线第二次','同配置第 2 次，估 A/A 漂移')}
      ${slot('B','B · 候选配置','改动后配置')}
    </div>
    <div style="margin-top:12px">
      <button class="btn" id="gate-import">当前 prof → A1</button>
      <button class="btn" id="gate-export">导出门禁结果 CSV</button>
    </div>
  </div>

  ${g.ready?`
  <div class="grid g2" style="margin-top:14px">
    <div class="card">
      <h3><span class="dot"></span>结构可比性检查<span class="sub">strict diff</span></h3>
      <div class="tbl-wrap" style="max-height:300px">
        <table><thead><tr><th>检查项</th><th>结果</th><th>明细</th></tr></thead><tbody>
        ${g.checks.map(c=>`<tr><td class="name">${esc(c.k)}</td>
          <td><span class="pill ${c.ok?'g':'r'}">${c.ok?'PASS':'FAIL'}</span></td>
          <td class="name" title="${esc(c.detail)}">${esc(c.detail)}</td></tr>`).join('')}
        </tbody></table>
      </div>
    </div>
    <div class="card">
      <h3><span class="dot"></span>观测比与漂移<span class="sub">同配置 A/A 对照</span></h3>
      <div class="grid g2">
        ${kpi('observed_ratio',fx(g.ratio,3),'×',`<b>B ${fx(g.B.devS,3)}s</b> / 基线 ${fx(g.baseSnap.devS,3)}s`,'c2')}
        ${kpi('device 收益',fx(g.gain,3),'s',g.drift!=null?`漂移 ${fx(g.drift,3)}s · 阈值 3× = ${fx(3*g.drift,3)}s`:'缺 A2，无漂移基线',g.gain>0?'c4':'c6')}
      </div>
      ${g.driftPct!=null?`<div class="note">A/A 自身漂移 ${fx(g.driftPct*100,2)}%（${fx(g.drift,3)}s）；
        E2E 差异 ${fx(g.gainS,3)}s。判定阈值按你的口径取 <b>3×漂移</b>。</div>`:''}
    </div>
  </div>
  <div class="gate ${g.verdictCls}">${esc(g.verdict)}</div>`
  :`<div class="card" style="margin-top:14px"><p class="mini">${esc(g.reason)}。
     A2 可选但强烈建议——没有 A2 就无法区分「真实收益」和「机器自身漂移」。</p></div>`}`;

  $$('#p-gate [data-snap]').forEach(b=>b.onclick=()=>{
    const k=b.dataset.snap,m=snapMetrics();
    if(!m){toast('当前没有可快照的 prof 数据，请先导入','err');return;}
    S.ab[k]=m;renderGate();renderChips();
    toast(`当前 prof 已存为 <b>${k}</b> 快照`,'ok');
  });
  $$('#p-gate [data-clr]').forEach(b=>b.onclick=()=>{S.ab[b.dataset.clr]=null;renderGate();renderChips();});
  const imp=$('#gate-import');if(imp)imp.onclick=()=>{
    const m=snapMetrics();if(!m){toast('当前没有可快照的 prof 数据','err');return;}
    S.ab.A1=m;S.ab.A2=null;S.ab.B=null;renderGate();renderChips();toast('已重置三槽位并把当前 prof 存为 A1','ok');
  };
  const exp=$('#gate-export');if(exp)exp.onclick=exportGateCSV;
}

function renderOpt(){
  const A=S.A,el=$('#p-opt');
  if(!A||!A.ok){el.innerHTML=emptyBox();return;}
  const F=A.findings||[];
  const dims=new Map();
  for(const f of F){if(!f.e2eS)continue;const c=dims.get(f.dim);if(!c||f.e2eS>c)dims.set(f.dim,f.e2eS);}
  el.innerHTML=`
  <div class="grid g4">
    ${kpi('优化建议',F.length,'条',`${dims.size} 类假设`,'c1')}
    ${kpi('情景合计',fx(A.dedupGainS,2),'s',`同类取最大值，跨类可能重叠`,'c4')}
    ${kpi('乐观情景',fx(F.reduce((a,f)=>a+(f.e2eMaxS||0),0),2),'s',`各项相加，可能重复`,'c5')}
    ${kpi('占跨度',pct(A.dedupGainS*1e6,A.spanUs),'%',`基于 ${fx(A.spanUs/1e6,2)}s 跨度`,'c6')}
  </div>

  <div class="note bad" style="margin-top:14px">
    <b>全部为静态识别，未实测。</b>入表前必须：① 交错 A/B/A，以 A1/A2 均值为基线；② warmup ≥2 次；
    ③ |收益| &gt; 3×漂移 才判可信；④ 确认 prof 的稀疏步配置（start/end step）——不同配置的调用次数可差近一倍，
    跨 prof 引用收益会口径错配。prof 口径含采集开销，需关闭采集复测。
  </div>

  ${F.map((f,i)=>`
  <div class="opt p${f.pri}" style="margin-top:12px">
    <div class="hd">
      <div class="rank">${i+1}</div>
      <h4>${esc(f.title)}</h4>
      <span class="pill ${f.pri===1?'r':f.pri===2?'a':'c'}">${esc(f.dim)}</span>
      <span class="pill n">${esc(f.conf)}</span>
    </div>
    <div class="gain">
      <div class="g">${esc(f.perCallLabel||'单次')} <b>${isFinite(f.perCallMs)?fx(f.perCallMs,3):'—'}</b> ms</div>
      <div class="g">假设节省 <b>${f.e2eS?fx(f.e2eS,2):'—'}</b> s</div>
      ${f.e2eMaxS?`<div class="g up">乐观情景 <b>${fx(f.e2eMaxS,2)}</b> s</div>`:''}
      <div class="g risk">风险：${esc(f.risk.split('；')[0])}</div>
    </div>
    <div class="body">
      <div class="sec">
        <div class="t">证据</div>
        ${f.evidence.map(e=>`<p>· ${e}</p>`).join('')}
      </div>
      <div class="sec">
        <div class="t">收益换算依据</div>
        <p>${esc(f.basis)}</p>
        <div class="kv"><span>动作：<b>${esc(f.action)}</b></span></div>
      </div>
    </div>
    <div class="kv" style="margin-top:10px"><span>风险：<b>${esc(f.risk)}</b></span></div>
  </div>`).join('')}

  <div class="card" style="margin-top:14px">
    <h3><span class="dot"></span>收益汇总<span class="sub">同类取最大值，跨类可能重叠，避免重复计数</span>
      <button class="btn" id="exp-gains" style="margin-left:8px">导出收益表 CSV</button></h3>
    <div class="tbl-wrap">
      <table><thead><tr><th>优化项</th><th>维度</th><th>单次(ms)</th><th>假设节省(s)</th><th>乐观情景(s)</th><th>状态</th></tr></thead><tbody>
      ${F.map(f=>`<tr><td class="name">${esc(f.title)}</td><td>${esc(f.dim)}</td>
        <td>${isFinite(f.perCallMs)?fx(f.perCallMs,3):'—'}</td>
        <td style="color:var(--gr)">${f.e2eS?fx(f.e2eS,2):'—'}</td>
        <td>${f.e2eMaxS?fx(f.e2eMaxS,2):'—'}</td>
        <td><span class="pill a">未实测</span></td></tr>`).join('')}
      <tr style="background:rgba(52,211,153,.06)"><td class="name"><b>同类取最大值后合计</b></td><td>—</td><td>—</td>
        <td style="color:var(--gr)"><b>${fx(A.dedupGainS,2)}</b></td><td>—</td><td>—</td></tr>
      </tbody></table>
    </div>
    <div class="note"><b>叠加特性</b>：${[...dims.keys()].map(d=>esc(d)).join(' / ')} 分属不同维度，可线性叠加；
    同一维度内的多条建议（如「搬运簇融合」与「小算子碎片」、「graph capture」与「碎片」）存在重叠，只取最大项。
    <b>收益一律为正数（= 节省的秒数）</b>，精度风险写在风险列，不计入收益。</div>
  </div>

  ${A.covered?`
  <div class="card" style="margin-top:14px">
    <h3><span class="dot"></span>已融合 Kernel（不计入收益）<span class="sub">合计 ${fx(A.covered.totUs/1e6,2)}s</span></h3>
    <div class="tbl-wrap" style="max-height:220px">
      <table><thead><tr><th>算子</th><th>次数</th><th>总耗时(s)</th></tr></thead><tbody>
      ${A.covered.list.map(t=>`<tr><td class="name">${esc(t.ty)}</td><td>${fi(t.cnt)}</td><td>${fx(t.tot/1e6,3)}</td></tr>`).join('')}
      </tbody></table>
    </div>
    <div class="note ok">这些是<b>已被现有优化覆盖</b>的融合算子，不应再作为新优化点计入收益。</div>
  </div>`:''}`;
  const eg=$('#exp-gains');if(eg)eg.onclick=exportGainsCSV;
}

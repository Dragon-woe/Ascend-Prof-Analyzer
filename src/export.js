/* ---------- 导出 ---------- */
/* CSV：数字单元格写纯数字（无单位/括号），单位放在表头；缺失用 —；收益列为正数。
   字段按 CSV 规则加引号转义，输出 UTF-8 BOM 便于 Excel 直接打开。 */
const csvCell=v=>{
  if(v==null)return '—';
  let s=String(v);
  /* 若字符串含逗号/引号/换行，用双引号包裹并转义内部引号 */
  if(/[",\n\r]/.test(s))s='"'+s.replace(/"/g,'""')+'"';
  return s;
};
/* 纯数字，不带单位/括号；保留最多 6 位小数、去掉浮点尾噪，便于表格按 NUMBER 解析 */
const numCell=v=>isFinite(v)?String(+(+v).toFixed(6)):'—';
const stripTags=s=>String(s==null?'':s).replace(/<[^>]+>/g,'');
function downloadText(text,name,mime){
  const blob=new Blob(['\ufeff'+text],{type:mime+';charset=utf-8'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=name;
  document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
const stamp=()=>new Date().toISOString().slice(0,19).replace(/[:T]/g,'-');

function exportGateCSV(){
  const g=compareGate();
  if(!g.ready){toast('门禁尚无结果，请先快照 A/B','err');return;}
  const L=[];
  L.push(['槽位','label','rank','device_s','span_s','steps','attn_per_step','total_ops','variant_count','exposed_s','time'].join(','));
  for(const k of ['A1','A2','B']){
    const s=g[k];if(!s)continue;
    L.push([k,csvCell(s.label||''),csvCell(s.rank||''),numCell(s.devS),numCell(s.spanS),
      numCell(s.steps),numCell(s.layers),numCell(s.totalOps),numCell(s.variantCount),
      numCell(s.exposedS),csvCell(new Date(s.ts).toISOString())].join(','));
  }
  L.push([]);
  L.push(['检查项','结果','明细'].join(','));
  for(const c of g.checks)L.push([csvCell(c.k),c.ok?'PASS':'FAIL',csvCell(c.detail)].join(','));
  L.push([]);
  L.push(['observed_ratio','device_gain_s','e2e_gain_s','aa_drift_s','aa_drift_pct','verdict'].join(','));
  L.push([numCell(g.ratio),numCell(g.gain),numCell(g.gainS),numCell(g.drift),
    g.driftPct!=null?numCell(g.driftPct*100):'—',csvCell(g.verdict)].join(','));
  downloadText(L.join('\n'),`ab_gate_${stamp()}.csv`,'text/csv');
  toast('门禁结果已导出 CSV','ok');
}

function exportGainsCSV(){
  const A=S.A;
  if(!A||!A.ok||!A.findings||!A.findings.length){toast('没有可导出的收益数据','err');return;}
  const head=['优化项','维度','优先级','单次参考值(ms)','假设节省(s)','乐观情景(s)','换算依据','状态'];
  const rows=A.findings.map(f=>[
    stripTags(f.title),stripTags(f.dim),'P'+f.pri,
    numCell(f.perCallMs),numCell(f.e2eS),numCell(f.e2eMaxS),
    stripTags(f.basis).replace(/\s+/g,' ').trim(),
    stripTags(f.conf||'未实测'),
  ]);
  rows.push(['同类取最大值后合计','—','—','—',numCell(A.dedupGainS),'—','同类取最大值，跨类可能重叠，避免重复计数','未实测']);
  const csv=[head,...rows].map(r=>r.map(csvCell).join(',')).join('\r\n');
  downloadText(csv,`prof-收益表-${stamp()}.csv`,'text/csv');
  toast(`已导出收益表 CSV（${A.findings.length} 项）`,'ok');
}

function exportOpsCSV(){
  const A=S.A;
  if(!A||!A.ok||!A.types){toast('没有可导出的算子数据','err');return;}
  const head=['算子类型','类别','核','次数','总耗时(s)','占比(%)','单次(ms)','最大(ms)','cube(%)','mac','mte2','输入shape'];
  const rows=A.types.filter(t=>!t.isComm&&!t.isLaunch).map(t=>[
    t.ty,CATS[t.cat]?CATS[t.cat].n:t.cat,t.core||'—',
    numCell(t.cnt),numCell(t.tot/1e6),numCell(A.devTotUs?t.tot/A.devTotUs*100:NaN),
    numCell(t.avg/1000),numCell(t.max/1000),numCell(t.cube),numCell(t.mac),numCell(t.mte2),t.shape||'—',
  ]);
  const csv=[head,...rows].map(r=>r.map(csvCell).join(',')).join('\r\n');
  downloadText(csv,`prof-算子表-${stamp()}.csv`,'text/csv');
  toast(`已导出算子表 CSV（${rows.length} 种）`,'ok');
}

function exportReport(){
  const A=S.A;
  if(!A||!A.ok){toast('没有可导出的分析结果','err');return;}
  const L=[];
  L.push('# prof 分析报告','');
  L.push(`- 主分析文件：\`${A.rankName||'—'}\``);
  L.push(`- 算子记录：${fi(A.totalOps)} 条，算子类型 ${A.types?A.types.length:0} 种`);
  L.push(`- 总跨度：${fx(A.spanUs/1e6,3)}s（计算忙碌 ${fx(A.busyUs/1e6,3)}s / 无计算或通信记录 ${fx(A.freeUs/1e6,3)}s）`);
  if(A.steps&&A.steps.length)L.push(`- 推断结构：${A.steps.length} 重复段 × ${A.layersPerStep} 次 attention（锚点间隔中位数 ${A.layerPeriod} 算子）`);
  L.push('','> 全部收益为静态识别，**未实测**。prof 口径含采集开销，需关闭采集复测。','');
  if(A.util) L.push(...utilReport(A.util));
  if(A.wall){
    const w=A.wall;
    L.push('## 时间分解与源码定位','',
      `计算与通信重叠 ${fx(w.both/1e6,3)} s，未重叠通信 ${fx(w.exposed/1e6,3)} s。记录空档可能包含等待、未采集任务及 Host 开销。`,'');
    if(w.phases.length){
      L.push('| Host 窗口 | 总时长 s | 计算含重叠 s | 仅通信 s | 记录空档 s |','|---|---:|---:|---:|---:|');
      for(const r of w.phases)L.push(`| ${baseName(r.frame)} | ${[r.d,r.compute,r.exposed,r.gap].map(t=>fx(t/1e6,3)).join(' | ')} |`);
      L.push('','父子函数窗口可能重叠，不可累加。','');
    }
    if(w.samples.length){
      L.push('### 同期 Python 函数','', '每段空档只关联主提交线程中耗时最短的在途 Python 调用（至少 1 ms）。时间重合无法证明因果。','');
      for(const r of gapBySource(w,w).slice(0,8))L.push(`- ${baseName(r.frame)} · ${r.events.size} 次 · ${fx(r.total/1000,3)} ms`);
      if(w.hccl.length){
        L.push('','### 通信分布','', '| 类型 | 调用 | 总耗时 ms | 等待 ms | P50 ms | P95 ms | 最大 ms |','|---|---:|---:|---:|---:|---:|---:|');
        for(const r of w.hccl)L.push(`| ${r.op} | ${r.n} | ${[r.ms,r.wait,r.p50,r.p95,r.max].map(t=>fx(t,3)).join(' | ')} |`);
      }
    }
    for(const [label,list] of [['计算',w.hot],['通信',w.comms]]){
      if(!list.length)continue;
      L.push('',`### ${label}源码热点`,'','| 算子 | 源码 | 次数 | 累计 ms | P95 µs |','|---|---|---:|---:|---:|');
      for(const r of list.slice(0,12))L.push(`| ${r.op} | ${baseName(r.caller||r.frame)} | ${r.hits} | ${fx(r.totUs/1000,3)} | ${fx(r.p95,2)} |`);
    }
  }
  L.push('','## 优化建议','');
  L.push('| 优化项 | 维度 | 单次(ms) | 假设节省(s) | 乐观情景(s) | 状态 |','|---|---|---|---|---|---|');
  for(const f of A.findings)
    L.push(`| ${f.title} | ${f.dim} | ${isFinite(f.perCallMs)?fx(f.perCallMs,3):'—'} | ${f.e2eS?fx(f.e2eS,2):'—'} | ${f.e2eMaxS?fx(f.e2eMaxS,2):'—'} | 未实测 |`);
  L.push(`| **同类取最大值后合计** | — | — | **${fx(A.dedupGainS,2)}** | — | — |`,'');
  for(const [i,f] of A.findings.entries()){
    L.push(`### ${i+1}. ${f.title}`,'');
    L.push(`- 维度：${f.dim}｜优先级：P${f.pri}｜状态：${f.conf}`);
    L.push(`- ${f.perCallLabel||'单次'}：${isFinite(f.perCallMs)?fx(f.perCallMs,3)+' ms':'—'}`);
    L.push(`- 假设节省：${f.e2eS?fx(f.e2eS,2)+' s':'—'}（上限 ${f.e2eMaxS?fx(f.e2eMaxS,2)+' s':'—'}）`);
    L.push('- 证据：');
    for(const e of f.evidence)L.push(`  - ${e.replace(/<[^>]+>/g,'')}`);
    L.push(`- 换算依据：${f.basis}`);
    L.push(`- 动作：${f.action}`);
    L.push(`- 风险：${f.risk}`,'');
  }
  L.push('## 算子 Top 20','');
  L.push('| 算子类型 | 类别 | 次数 | 总耗时(s) | 单次(ms) | cube |','|---|---|---|---|---|---|');
  for(const t of (A.types||[]).filter(t=>!t.isComm&&!t.isLaunch).slice(0,20))
    L.push(`| ${t.ty} | ${CATS[t.cat].n} | ${fi(t.cnt)} | ${fx(t.tot/1e6,3)} | ${fx(t.avg/1000,3)} | ${t.cube>=0?fx(t.cube,1)+'%':'—'} |`);
  L.push('','## 通信','');
  if(A.comm){
    L.push(`- 通信总时长 ${fx(A.comm.totalUs/1e6,3)}s（${fi(A.comm.count)} 次）`);
    L.push(`- 已重叠 ${fx(A.comm.hiddenUs/1e6,3)}s（${pct(A.comm.hiddenUs,A.comm.totalUs)}%）`);
    L.push(`- 未与计算重叠 ${fx(A.comm.exposedUs/1e6,3)}s`);
  }
  downloadText(L.join('\n'),'prof-report-'+stamp()+'.md','text/markdown');
  toast('已导出 Markdown 报告','ok');
}

function utilWindowRows(A,u,periods){
  const o=u.options;
  // Manual totals belong to only one interval. Use the automatic numerators for comparisons.
  const signature=JSON.stringify([o.id,o.unit,o.precision,o.sparse,o.peaks,o.bandwidth]);
  if(u.signature!==signature){
    u.windows=periods.filter(([id])=>id!=='custom').map(([id,label])=>{
      const r=computeUtil(A,{...o,duration:id,model:'',traffic:''});
      return {id,label,seconds:r.seconds,mfu:r.mfu,mbu:r.mbu,covered:pct(r.coveredUs,r.us),
        io:pct(r.full?r.us:r.logicalUs,r.us),source:r.bLabel,count:r.total};
    });
    u.signature=signature;
  }
  const bar=(value,color)=>`<div class="util-track"><i style="width:${clamp(value||0,0,100)}%;background:var(--${color})"></i></div>${utilPercent(value)}`;
  return `<div class="card analysis"><h3><span class="dot"></span>窗口对比<span class="sub">自动计算 · 点窗口查看明细</span></h3>
    <div class="tbl-wrap"><table><thead><tr><th>统计窗口</th><th>秒</th><th>计算任务</th><th>等效 MFU</th><th>MBU</th><th>读写依据</th><th>计算 / 读写覆盖</th></tr></thead>
    <tbody>${u.windows.map(w=>`<tr class="${w.id===o.duration?'util-active':''}"><td><button class="btn" data-window="${w.id}">${esc(w.label.split(' · ')[0])}</button></td>
    <td>${utilNum(w.seconds,4)}</td><td>${fi(w.count)}</td><td>${bar(w.mfu,'cy')}</td><td>${bar(w.mbu,'vi')}</td>
    <td>${w.source}</td><td>${w.covered}% / ${w.io}%</td></tr>`).join('')}</tbody></table></div>
    <div class="mini">各行采用相同硬件与精度。Host 阶段允许嵌套，不可累加。手填总量仅用于当前窗口的顶部结果，切换窗口会清空总量。</div></div>`;
}

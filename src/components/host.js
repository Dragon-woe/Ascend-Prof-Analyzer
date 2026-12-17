function hostPanel(A,idx=-1){
  const w=A.wall;
  if(!w.samples.length)return '';
  const phase=w.phases[idx]||w;
  const range={s:Math.max(w.s,phase.s),e:Math.min(w.e,phase.e)};
  const rows=gapBySource(w,range);
  const covered=sum(rows.map(r=>r.total));
  return `<div class="card analysis" id="host-panel">
    <h3><span class="dot"></span>空档内的 Host 调用<span class="sub">按同期空档累计排序 · 关联到 ${fx(covered/1e6,3)} s</span>
    <select id="host-phase" aria-label="Host 时间窗口"><option value="-1">全部算子跨度</option>${w.phases.map((h,i)=>`<option value="${i}" ${i===idx?'selected':''}>${esc(h.frame.split(': ').pop())} · ${fx(h.d/1e6,3)} s</option>`).join('')}</select></h3>
    <div class="tbl-wrap"><table><thead><tr><th>同期函数</th><th>涉及调用数</th><th>累计 ms</th><th>已关联占比</th><th>最长片段 ms</th><th>定位</th></tr></thead><tbody>
    ${rows.slice(0,30).map(r=>`<tr><td class="name">${frameLabel(r.frame)}</td><td>${fi(r.events.size)}</td><td style="color:var(--am)">${fx(r.total/1000,2)}</td>
      <td>${pct(r.total,covered)}%</td><td>${fx(r.max/1000,2)}</td><td>${rangeButton(r.start,r.max,'最长片段')}</td></tr>`).join('')||'<tr><td colspan="6">此窗口没有可关联的空档</td></tr>'}
    </tbody></table></div>
    <div class="mini">只分析算子跨度内的记录空档。按主提交线程上持续至少 1 ms 的 Python 函数分段，嵌套时每段只归给耗时最短的在途函数。包含函数内等待、采集开销和短调用，不能当作 CPU 自耗时或可节省时间。</div>
  </div>`;
}
$('#view').addEventListener('change',e=>{
  if(e.target.id==='host-phase')$('#host-panel').outerHTML=hostPanel(S.A,+e.target.value);
});

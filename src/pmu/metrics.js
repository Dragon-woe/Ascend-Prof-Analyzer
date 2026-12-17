let pmuFilter={q:'',metric:'aic_mac_ratio',page:0},opstackFilter={q:'',page:0};
const PAGE_ROWS=50;
function variantText(r){return [r.name,r.op,r.shape,r.dtype,r.core].join(' ');}
function variantKey(r){return JSON.stringify([r.name,r.op,r.shape,r.dtype,r.core]);}
function variantLabel(r){
  const detail=[r.core,r.shape,r.dtype].filter(Boolean).join(' · ');
  return `<td class="name" title="${esc([r.name,r.core,r.shape,r.dtype].filter(Boolean).join('\n'))}">${esc(r.op||r.name)}
    <div class="mini">${esc(detail||r.name)}</div></td>`;
}
function pager(n,f){
  const pages=Math.max(1,Math.ceil(n/PAGE_ROWS));
  f.page=Math.min(pages-1,Math.max(0,f.page));
  return `<span class="mini">${fi(n)} 条 · ${f.page+1} / ${pages} 页</span>
    <button class="btn" data-step="-1" ${f.page?'':'disabled'}>上一页</button>
    <button class="btn" data-step="1" ${f.page+1<pages?'':'disabled'}>下一页</button>`;
}
const memoryHint=r=>r.m.aic_mac_ratio<.30&&r.m.aic_mte2_ratio>=.60;
function pmuCard(){
  const P=S.pmu,f=pmuFilter;
  if(!P.length)return '';
  const available=new Set(P.flatMap(r=>Object.keys(r.m)));
  const mets=[...new Set(['aic_mac_ratio','aic_mte2_ratio','aiv_mte2_ratio','aiv_vec_ratio',...available])].filter(m=>available.has(m));
  const cur=mets.includes(f.metric)?f.metric:(mets[0]||'');
  const query=f.q.trim().toLowerCase();
  const flagged=P.filter(memoryHint);
  const rows=(f.hints?flagged:P).filter(r=>(!f.key||variantKey(r)===f.key)&&Number.isFinite(r.m[cur])&&variantText(r).toLowerCase().includes(query))
    .sort((a,b)=>f.sort==='time'?b.totUs-a.totUs:f.sort==='p95'?(b.p95||0)-(a.p95||0):b.m[cur]-a.m[cur]||b.totUs-a.totUs);
  const max=rows.reduce((n,r)=>Math.max(n,r.m[cur]),0),nav=pager(rows.length,f);
  return `<div class="card inspect" id="pmu-card">
    <h3><span class="dot"></span>PMU 原始指标<span class="sub">${fi(P.length)} 个算子变体 · ${mets.length} 项指标</span></h3>
    <div class="tools">
      <select id="pmu-metric" aria-label="PMU 指标">${mets.map(m=>`<option ${m===cur?'selected':''}>${esc(m)}</option>`).join('')}</select>
      <select id="pmu-sort" aria-label="排序"><option value="metric">指标降序</option><option value="time" ${f.sort==='time'?'selected':''}>总耗时降序</option>${S.db?`<option value="p95" ${f.sort==='p95'?'selected':''}>P95 降序</option>`:''}</select>
      ${f.key?'<button class="btn" id="clear-pmu">当前变体 ×</button>':''}
      <button class="btn" data-export="pmu">导出全部 CSV</button>
      <input id="pmu-q" placeholder="搜索算子 / 形状 / 类型" value="${esc(f.q)}">
      <button class="btn" id="memory-hints" aria-pressed="${!!f.hints}">${f.hints?'取消筛选':'疑似访存受限'} · ${flagged.length}</button>
      ${nav}
    </div>
    <div class="tbl-wrap"><table><thead><tr><th>算子 / 输入</th><th>次数</th><th>总耗时 ms</th><th>均耗时 µs</th><th>P95 µs</th><th>${esc(cur)}</th>
      <th>相对最高值</th><th>AIC MAC</th><th>AIC MTE2</th><th>诊断线索</th>${S.opstack.length?'<th>定位</th>':''}</tr></thead><tbody>
      ${rows.slice(f.page*PAGE_ROWS,(f.page+1)*PAGE_ROWS).map(r=>{
        const v=r.m[cur],mac=r.m.aic_mac_ratio,mte=r.m.aic_mte2_ratio;
        const hint=memoryHint(r)?'<span class="pill a">疑似访存受限</span>':'—';
        return `<tr>${variantLabel(r)}<td>${fi(r.count)}</td><td>${fx(r.totUs/1000,3)}</td><td>${fx(r.avgUs,2)}</td><td>${fx(r.p95,2)}</td>
          <td title="有效样本 ${fi(r.samples?.[cur]??r.count)}">${fx(v,/ratio|rate/.test(cur)?5:2)}</td>
          <td><div class="relative"><i style="width:${max>0?clamp(100*v/max,0,100):0}%"></i></div></td>
          <td>${fx(mac,3)}</td><td>${fx(mte,3)}</td><td>${hint}</td>
          ${S.opstack.length?`<td><button class="btn" data-variant="${P.indexOf(r)}">源码</button></td>`:''}</tr>`;
      }).join('')||'<tr><td colspan="10">没有匹配的有效数据</td></tr>'}
    </tbody></table></div>
    <div class="mini">${S.db?'TASK_PMU_INFO · 按名称、类型、核、输入形状和数据类型聚合，指标取有效样本均值，保留库内单位。':'来自导入的指标 CSV。'}
      条形以全部搜索结果中的最大值为基准。AIC MAC &lt; 0.30 且 AIC MTE2 ≥ 0.60 时提示排查访存，阈值仅作参考。可切换 aiv 指标查看向量核。</div>
  </div>`;
}
function frameLabel(path){
  return path?`<span title="${esc(path)}">${esc(baseName(path))}</span>`:'—';
}
function opStackCard(){
  const M=S.opstack,f=opstackFilter,d=S.db;
  if(!M.length)return '';
  const q=f.q.trim().toLowerCase();
  const rows=M.filter(r=>(!f.key||variantKey(r)===f.key)&&[variantText(r),r.frame,r.caller,r.frame?(r.biz?'业务':'框架'):'未命中'].join(' ').toLowerCase().includes(q))
    .sort((a,b)=>b.hits-a.hits);
  const nav=pager(rows.length,f);
  return `<div class="card inspect" id="stack-card">
    <h3><span class="dot"></span>算子 → 源码栈映射<span class="sub">${d?`源码命中率 ${pct(d.matched,d.total)}% · ${fi(d.matched)} / ${fi(d.total)} 条计算任务`:'CSV 映射 · 缺少总任务数，无法计算命中率'}</span></h3>
    <div class="tools">
      <input id="ostk-q" placeholder="搜索算子 / 文件 / 函数 / 标签" value="${esc(f.q)}">
      ${f.key?'<button class="btn" id="clear-variant">当前变体 ×</button>':''}${nav}
    </div>
    <div class="tbl-wrap"><table><thead><tr><th>算子 / 输入</th><th style="text-align:left">直接源码帧</th><th>归属</th>${d?'<th style="text-align:left">最近业务帧</th>':''}<th>任务数</th>${d?'<th>占该变体</th>':''}</tr></thead>
    <tbody>${rows.slice(f.page*PAGE_ROWS,(f.page+1)*PAGE_ROWS).map(r=>`<tr>${variantLabel(r)}
      <td class="name source">${frameLabel(r.frame)}</td>
      <td>${!r.frame?'未命中':r.biz?'<span class="pill g">业务</span>':'<span class="pill n">框架</span>'}</td>
      ${d?`<td class="name source">${r.caller&&r.frame===r.caller?'同直接帧':frameLabel(r.caller)}</td>`:''}
      <td>${fi(r.hits)}</td>${d?`<td>${pct(r.hits,r.count)}%</td>`:''}</tr>`).join('')||'<tr><td colspan="6">无匹配记录</td></tr>'}</tbody></table></div>
    <div class="mini">${d?`通过 TASK → CONNECTION_IDS → PYTORCH_API → PYTORCH_CALLCHAINS 关联，取最内层 Python 帧。${fi(d.business)} 条任务含业务帧。按路径推断标签，Python 环境、Torch、MindIE 等库归为框架。相同变体和帧合并计数。`:''}悬停查看完整路径。</div>
  </div>`;
}
function renderDiagnostics(){
  const el=$('#p-inspect');
  el.innerHTML=`<div class="tools">
    ${S.db?`<select id="db-source" aria-label="数据库">${S.databases.map((d,i)=>`<option value="${i}" ${d===S.db?'selected':''}>${esc(S.databases.length>1?d.path:baseName(d.path))}</option>`).join('')}</select>`:''}
    ${S.pmu.length&&S.opstack.length?'<button class="btn" id="jump-stack">查看源码映射 ↓</button>':''}
    ${S.db?`<span class="mini">${fi(S.db.total)} 条计算任务 · ${fi(S.db.matched)} 条命中源码</span>`:''}
    </div>
    ${[...S.dbErrors,...(S.db?.issues||[])].map(x=>`<div class="note">${esc(x)}</div>`).join('')}
    ${pmuCard()+opStackCard()||'<div class="card">请导入包含 ascend_pytorch_profiler_*.db 的压缩包、目录或数据库文件。源码映射需要带栈采集。</div>'}`;
  const src=$('#db-source');
  if(src)src.onchange=()=>{selectDatabase(+src.value);pmuFilter.page=0;opstackFilter={q:'',page:0};renderDiagnostics();renderChips();};
  const jump=$('#jump-stack');
  if(jump)jump.onclick=()=>$('#stack-card').scrollIntoView();
  bindDiagnostic('pmu-card','pmu-q',pmuFilter,pmuCard);
  bindDiagnostic('stack-card','ostk-q',opstackFilter,opStackCard);
}
function bindDiagnostic(id,input,filter,render){
  const card=$('#'+id);
  if(!card)return;
  function refresh(){
    const fresh=document.createElement('div');fresh.innerHTML=render();
    // Preserve the live search input, including Chinese IME edits.
    const q=$('#'+input);
    const next=fresh.firstElementChild;
    const focused=q===document.activeElement;
    if(focused){
      card.querySelector('.tbl-wrap').replaceWith(next.querySelector('.tbl-wrap'));
      card.querySelector('.tools .mini').textContent=next.querySelector('.tools .mini').textContent;
      card.querySelectorAll('[data-step]').forEach((b,i)=>b.disabled=next.querySelectorAll('[data-step]')[i].disabled);
      return;
    }
    card.replaceWith(next);bindDiagnostic(id,input,filter,render);
  }
  $('#'+input).oninput=e=>{filter.q=e.target.value;filter.page=0;refresh();};
  $$('[data-step]',card).forEach(b=>b.onclick=()=>{filter.page+=Number(b.dataset.step);refresh();});
  const hints=$('#memory-hints',card);
  if(hints)hints.onclick=()=>{filter.hints=!filter.hints;filter.page=0;refresh();};
  const order=$('#pmu-sort',card),clearPmu=$('#clear-pmu',card);
  if(order)order.onchange=()=>{filter.sort=order.value;filter.page=0;refresh();};
  if(clearPmu)clearPmu.onclick=()=>{filter.key=null;filter.page=0;refresh();};
  const metric=$('#pmu-metric',card);
  if(metric)metric.onchange=e=>{filter.metric=e.target.value;filter.page=0;refresh();};
  card.onclick=e=>{
    const idx=e.target.dataset.variant;
    if(idx==null)return;
    const r=S.pmu[+idx];
    opstackFilter={q:S.db?'':r.name,key:S.db?variantKey(r):null,page:0};
    renderDiagnostics();$('#stack-card').scrollIntoView();
  };
  const clear=$('#clear-variant',card);
  if(clear)clear.onclick=()=>{filter.key=null;filter.page=0;refresh();};
}

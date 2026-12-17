function showCalls(A,v,onClose){
  const st=A.store,u=A.util,r=u.result,targets=shapeState(A).targets;
  const dlg=document.createElement('dialog');
  dlg.id='shape-calls';dlg.setAttribute('aria-labelledby','calls-title');
  const state={page:0,order:'duration'};
  const records=v.indices.map((i,j)=>({i,seq:j+1,...callNumbers(A,v,i)}));
  const stats=rowRatios(v,r);
  const columns=['序号','起点 ms','流','耗时 µs','MFU %','MBU %','Cube %','目标差 µs','源码'];
  dlg.innerHTML=`<div class="calls-title"><strong id="calls-title">${esc(v.op)} · ${fi(v.n)} 次调用</strong>
    <button class="btn" id="calls-export">导出逐次 CSV</button><button class="btn" id="calls-close" autofocus>关闭 ×</button></div>
    <div class="calls-info"><b>${esc(v.name)}</b> · ${esc(v.core)} · ${esc(v.method)} · 峰值基准 ${esc(v.precision||'—')} · ${r.full?'HBM 计数':'逻辑读写估算'}<br>
    输入　${esc(shapeLabel(v.shape))}　${esc(v.dtype)}<br>
    输出　${esc(shapeLabel(v.outShape))}　${esc(v.outType)}</div>
    <div class="calls-stats">${[['最短 µs',v.min],['均值 µs',v.avg],['P50 µs',v.p50],['P95 µs',v.p95],['最大 µs',v.max],['MFU %',stats.mfu],['MBU %',stats.mbu]].map(([label,value])=>`<span>${label}<b>${utilNum(value)}</b></span>`).join('')}</div>
    <div class="util-tools"><label>该 Shape 的 P95 目标（µs）<input id="calls-target" type="number" min="0" step="any" placeholder="填写耗时上限" value="${targets.get(v.key)||''}"></label>
    <button id="calls-clear" class="btn">清除目标</button><div id="calls-verdict" role="status"></div></div>
    <p class="mini">P95 取升序第 ⌈0.95 × 次数⌉ 项，低于或等于目标即达标。目标差 = 单次实测 − 目标，正值表示超时。目标仅保留在本次导入中。</p>
    <div class="util-tools"><select id="calls-order" aria-label="调用顺序"><option value="duration">最慢优先</option><option value="time">时间顺序</option></select>
    <label class="slow-toggle"><input type="checkbox" id="calls-slow">只看超时</label><span id="calls-pages"></span></div>
    <div class="tbl-wrap shape-wrap"><table><thead><tr>${columns.map(c=>`<th>${c}</th>`).join('')}<th>定位</th></tr></thead><tbody></tbody></table></div>`;
  document.body.append(dlg);
  const input=$('#calls-target',dlg),slow=$('#calls-slow',dlg);
  function draw(){
    const limit=targets.get(v.key),bad=limit?records.filter(c=>c.d>limit):[];
    slow.disabled=!limit;
    if(!limit)slow.checked=false;
    $('#calls-verdict',dlg).innerHTML=limit?
      `<span class="pill ${v.p95<=limit?'g':'r'}">P95 ${targetResult(v,limit)}</span>　${fi(bad.length)} / ${fi(records.length)} 次超时（${pct(bad.length,records.length)}%）`:
      input.value||input.validity.badInput?'请输入大于 0 的耗时':'未设目标';
    const list=(slow.checked?bad:records.slice()).sort((a,b)=>state.order==='duration'?b.d-a.d||a.seq-b.seq:a.seq-b.seq);
    $('#calls-pages',dlg).innerHTML=pager(list.length,state);
    $$('[data-step]',dlg).forEach(b=>b.onclick=()=>{state.page+=Number(b.dataset.step);draw();});
    const cellData=c=>{
      const src=st.sources?.[c.i];
      return [c.seq,(st.t[c.i]-A.t0)/1000,st.get(c.i,'stream'),c.d,c.mfu,c.mbu,st.cube[c.i]>=0?st.cube[c.i]:null,limit?c.d-limit:null,src?.caller||src?.frame||''];
    };
    $('tbody',dlg).innerHTML=list.slice(state.page*PAGE_ROWS,(state.page+1)*PAGE_ROWS).map(c=>{
      const a=cellData(c);
      return `<tr><td>${c.seq}</td><td>${fx(a[1],6)}</td><td>${esc(a[2])}</td><td>${fx(c.d,3)}</td>
        <td>${utilNum(c.mfu)}</td><td>${utilNum(c.mbu)}</td><td>${utilNum(a[6])}</td>
        <td style="color:var(--${!limit?'txt3':c.d>limit?'rd':'gr'})">${limit&&c.d>limit?'+':''}${utilNum(a[7])}</td>
        <td class="name">${frameLabel(a[8])}</td><td><button class="btn" data-locate="${c.i}">时间轴 ↗</button></td></tr>`;
    }).join('')||'<tr><td colspan="10">没有超时调用</td></tr>';
    $('.shape-wrap',dlg).scrollTop=0;
    $('#calls-export',dlg).onclick=()=>exportTable('shape_calls',['类型','名称','核','输入 Shape','输入类型','输出 Shape','输出类型','目标 µs','峰值精度','读写依据',...columns],
      list.map(c=>[v.op,v.name,v.core,v.shape,v.dtype,v.outShape,v.outType,limit,v.precision,r.full?'HBM':'逻辑 I/O',...cellData(c)]));
  }
  input.oninput=()=>{
    const n=positive(input.value);
    if(n)targets.set(v.key,n);else targets.delete(v.key);
    state.page=0;draw();
  };
  $('#calls-clear',dlg).onclick=()=>{input.value='';input.oninput();};
  slow.onchange=()=>{state.page=0;draw();};
  $('#calls-order',dlg).onchange=e=>{state.order=e.target.value;state.page=0;draw();};
  $('#calls-close',dlg).onclick=()=>dlg.close();
  dlg.onclick=e=>{
    const row=e.target.closest('[data-locate]');
    if(!row)return;
    const i=Number(row.dataset.locate);
    dlg.close();focusTimeRange(st.t[i],st.t[i]+st.d[i]);
  };
  dlg.onclose=()=>{dlg.remove();onClose();};
  draw();dlg.showModal();
}

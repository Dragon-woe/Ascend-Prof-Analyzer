const utilPercent=n=>Number.isFinite(n)?(n>0&&n<.001?'<0.001':n.toFixed(3))+'%':'—';
const utilNum=(n,d=3)=>Number.isFinite(n)?n.toFixed(d):'—';
function utilReport(u){
  const r=u.result;
  return ['## MFU / MBU · 单设备','',
    '- '+(r.profile?.id||'自定义')+' · '+u.windowLabel+' · '+utilNum(r.seconds,6)+' s',
    '- '+(u.options.device.facts||'未识别设备')+' · '+u.options.device.reason,
    '- 计算基准 '+u.options.precision+' · '+Object.entries(r.peaks).map(([k,v])=>k+' '+v).join(' / ')+' TOp/s',
    '- MFU '+utilPercent(r.mfu)+' · '+r.mLabel+' · 自动计算耗时覆盖 '+pct(r.coveredUs,r.us)+'%',
    '- MBU '+utilPercent(r.mbu)+' · '+r.bLabel+' · 峰值 '+utilNum(r.bw)+' GB/s',
    '- 自动估算按精度归一化，逻辑 I/O 不代表实测 HBM 流量。稀疏保留率 '+(u.options.sparse?u.options.sparse+'%':'未设置')+'。','',
    '| 自动窗口 | 秒 | 等效 MFU | MBU | 读写依据 | 计算覆盖 | 读写覆盖 |',
    '|---|---:|---:|---:|---|---:|---:|',
    ...u.windows.map(w=>[w.label.split(' · ')[0],utilNum(w.seconds,4),utilPercent(w.mfu),utilPercent(w.mbu),w.source,w.covered+'%',w.io+'%'].join(' | ')),''];
}
function renderUtil(){
  const A=S.A,el=$('#p-util');
  if(!A?.store){el.innerHTML=emptyBox();return;}
  if(!A.util)A.util={options:utilOptions(S.primary,S.devices)};
  const u=A.util,o=u.options,r=u.result=computeUtil(A,o,true);
  const periods=[['span','算子跨度'],['busy','仅计算忙碌'],...A.wall.phases.map((p,i)=>[String(i),baseName(p.frame)+' · '+fx(p.d/1e6,3)+' s']),['custom','自定义秒数']];
  u.windowLabel=periods.find(([k])=>k===o.duration)?.[1];
  const model=r.manualWork||r.work/1e12;
  const mf=utilPercent(r.mfu),mb=utilPercent(r.mbu);
  const label=r.profile?.label||'自定义';
  const peakText=Object.entries(r.peaks).filter(([,v])=>v>0).map(([k,v])=>k+' '+v).join(' · ');
  const select=(id,title,items)=>`<label>${title}<select id="util-${id}" data-util="${id}">${items.map(([value,text])=>`<option value="${esc(value)}" ${o[id]===value?'selected':''}>${esc(text)}</option>`).join('')}</select></label>`;
  function field(key,title,hint,max=''){
    const value=key.startsWith('peak-')?o.peaks[key.slice(5)]:o[key];
    return `<label>${title}<input type="number" min="0" step="any" ${max?'max="'+max+'"':''} id="util-${key}" data-util="${key}" value="${esc(value??'')}" placeholder="${esc(hint)}"></label>`;
  }
  const summary=$('#util-summary');
  if(summary)summary.innerHTML=`<button class="card util-summary" onclick="go('util')">
    <span>${esc(label)} <small>${o.id&&o.id===o.device.id?'自动参考':'手动选择'} · ${esc(u.windowLabel)}</small></span>
    <span>MFU <b>${mf}</b> <small>${r.mLabel}</small></span>
    <span>MBU <b>${mb}</b> <small>${r.bLabel}</small></span><span>查看明细 →</span></button>`;
  const warning=[];
  if(o.id!==o.device.id)warning.push('已手动选择硬件，代入当前任务耗时进行换算，无法预测其他设备上的实测性能。');
  if(r.manualWork&&!r.peaks[r.ref])warning.push('请选择已定义的计算基准，或手填 '+r.ref+' 峰值。');
  if(!r.manualWork)warning.push(`按已覆盖算子的计算量估算。${r.unsupported?fi(r.unsupported)+' 条任务缺少对应精度峰值。':''}${r.rows.some(x=>x.method==='缺稀疏保留率')?'未计入稀疏 Attention，可手填有效保留率。':''}`);
  if(!r.manualTraffic&&!r.full)warning.push(`${r.measuredN?'只有 '+fi(r.measuredN)+' 条任务有 HBM 字节，未混合两种口径。':'没有完整的 HBM 读写计数。'}逻辑 I/O 按输入读一次、输出写一次估算，忽略空槽，切片及逐元素视图按输出规模限制读取量。缓存与重复访存会影响实测值。`);
  if(r.mfu>100||r.mbu>100)warning.push('结果超过 100%，请核对硬件、窗口和计数口径。');
  if(!r.seconds)warning.push('缺少有效耗时，请在自定义秒数中输入。');
  el.innerHTML=`<div class="card">
    <h3><span class="dot"></span>硬件与计算范围<span class="sub">主分析 rank ${S.primary.rank??'—'} · 单逻辑设备</span>
    <button class="btn" id="show-shapes">按 Shape 看单算子 ↓</button><button class="btn" id="util-reset">恢复自动识别</button></h3>
    <div class="util-tools">
    ${select('id','硬件档位',[['','自定义'],...DEVICE_PROFILES.map(d=>[d.id,d.label])])}
    ${select('duration','统计窗口',periods)}
    ${o.duration==='custom'?field('seconds','耗时 s','输入总耗时'):''}
    ${select('precision','计算峰值',[['mixed','按算子精度归一化'],...['BF16','FP16','FP8','INT8','HF32','FP4'].map(k=>[k,k+' 统一基准'])])}
    ${select('unit','带宽单位',[['binary','msmodeling · TiB/s'],['decimal','十进制 · TB/s']])}
    </div>
    <div class="mini util-evidence">${esc(o.device.facts||'未识别芯片')} · ${esc(o.device.reason)}</div>
    <div class="mini">当前采用 ${esc(r.profile?.id||'自定义')} · Cube 峰值（TOp/s） ${esc(peakText||'待填写')} · HBM ${r.bw?fx(r.bw,2)+' GB/s':'待填写'}</div>
    <details id="util-edit" ${u.open||!r.profile?'open':''}><summary>手动校准 · 模型计算量、访存量、稀疏率与硬件峰值</summary>
    <div class="util-tools">
      ${field('model','该窗口计算量 · T op','自动估算')}
      ${field('traffic','该窗口读写总量 · GB','自动统计')}
      ${field('sparse','稀疏 Attention 保留率 %','留空则跳过',100)}
      ${field('bandwidth','峰值带宽 · GB/s',r.bw?fx(r.bw,3):'自定义')}
      ${['BF16','FP16','FP8','INT8','HF32','FP4'].map(p=>field('peak-'+p,p+' · TOp/s',r.profile?.peaks[p]||'未定义')).join('')}
    </div>
    <div class="mini">输入后按回车或移开焦点生效。1 T op = 10¹² 次运算。手填总量只覆盖顶部结果。自动精度下手填计算量使用 BF16 峰值。切换窗口会清空手填总量。</div></details>
  </div>
  <div class="grid g4" style="margin-top:14px">
    ${kpi('MFU · 算力利用率',mf,'',r.mLabel,'c1',r.mfu||0)}
    ${kpi('MBU · 带宽利用率',mb,'',r.bLabel,'c2',r.mbu||0)}
    ${kpi('计算吞吐',model&&r.seconds?fx(model/r.seconds,3):'—','TOp/s',model?fx(model,3)+' T op':'缺少计算量','c4')}
    ${kpi('读写吞吐',r.bytes!=null&&r.seconds?fx(r.bytes/1e9/r.seconds,2):'—','GB/s',r.bytes!=null?fx(r.bytes/1e9,3)+' GB':'缺少流量','c5')}
  </div>
  <div class="card analysis">
    <h3><span class="dot"></span>自动统计覆盖<span class="sub">${fi(r.total)} 条计算任务 · ${fx(r.seconds,6)} s</span></h3>
    ${[['计算量',r.workN,r.coveredUs],['逻辑读写',r.logicalN,r.logicalUs]].map(([l,n,t])=>`<div class="bar-row"><div class="nm">${l} · ${fi(n)} 次</div><div class="tr"><i style="width:${pct(t,r.us)}%;background:var(--cy)"></i></div><div class="vl">${pct(t,r.us)}%</div></div>`).join('')}
    <div class="mini">覆盖率按计算任务累计耗时加权。${warning.join(' ')}</div>
    <details><summary>计算公式和限制</summary>
    <p class="mini">MFU = Σ（分精度运算量 ÷ 对应 Cube 峰值）÷ 窗口时长。自动模式按 GEMM、卷积、BNSD 与单序列 TND Attention 估算，乘加计两次，INT8 按等效操作计入，FP32 矩阵操作假定 HF32。完整模型 MFU 请填该 rank 的模型理论 FLOPs，并指定统一峰值。<br>
    MBU = 读写字节 ÷ 峰值带宽 ÷ 窗口时长。逻辑 I/O 无法反映真实 HBM 总线流量。msmodeling 档按 1024⁴ B/s 换算，十进制档按 10¹² B/s。<br>
    计算忙碌窗口使用计算区间并集。Host 阶段按任务起点归属，异步任务可能跨界。单 rank 数据不会再除以集群卡数。</p></details>
  </div>
  ${utilWindowRows(A,u,periods)}
  <div id="shape-card" class="card analysis"></div>`;
  bindShapeTable(A);
  $('#show-shapes').onclick=()=>openShapeTable();
  $$('[data-window]',el).forEach(b=>b.onclick=()=>{
    const select=$('#util-duration');
    if(select.value!==b.dataset.window){select.value=b.dataset.window;select.dispatchEvent(new Event('change'));}
    $('#view').scrollTop=0;
  });
  $('#util-reset').onclick=()=>{delete A.util;renderUtil();};
  $$('[data-util]',el).forEach(input=>input.onchange=()=>{
    const k=input.dataset.util,v=input.value;
    if(input.type==='number'&&v!==''&&(!positive(v)||!input.checkValidity())){
      toast('请输入有效正数，百分比不能超过 100%。','err');renderUtil();return;
    }
    u.open=$('#util-edit').open;
    if(k==='id'){o.peaks={};o.bandwidth='';}
    if(k==='duration'){o.model='';o.traffic='';}
    if(k.startsWith('peak-'))o.peaks[k.slice(5)]=v;else o[k]=v;
    renderUtil();
  });
}

/* =====================================================================
   PART 2 — 分析引擎：结构推断 / 算子聚合 / 通信重叠 / 优化规则
   ===================================================================== */
const ATTN_RE=/attention|flashattention|fusedinfer|promptflash|scaleddotproduct/i;
const QUANT_RE=/quantbatchmatmul|dynamicmxquant|quantmatmul/i;

function classifySeg(counter,tot){
  const g=k=>counter[k]||0;
  const attn=g('attention'),quant=g('quant'),conv=g('conv'),mm=g('matmul'),move=g('move');
  if(conv/tot>0.15)return {k:'vae',n:'VAE / 卷积段'};
  if(attn>0&&quant>0)return {k:'ditq',n:'量化注意力段'};
  if(attn>0)return {k:'dit',n:'Transformer 段（未量化）'};
  if(mm/tot>0.2)return {k:'enc',n:'无注意力段（编码器/前后处理）'};
  return {k:'misc',n:'其他阶段'};
}

/* 合并区间，返回已排序的 [s,e] 数组 */
function mergeIntervals(st,idx){
  const out=[];let cs=-1,ce=-1;
  for(let k=0;k<idx.length;k++){
    const i=idx[k],s=st.t[i],e=s+st.d[i];
    if(cs<0){cs=s;ce=e;continue;}
    if(s<=ce){if(e>ce)ce=e;}
    else{out.push(cs,ce);cs=s;ce=e;}
  }
  if(cs>=0)out.push(cs,ce);
  return out;
}
/* 计算 [s,e] 与已合并区间列表的重叠时长 */
function overlapWith(merged,s,e){
  let lo=0,hi=merged.length/2-1,ans=-1;
  while(lo<=hi){const m=(lo+hi)>>1;if(merged[m*2+1]>s){ans=m;hi=m-1;}else lo=m+1;}
  if(ans<0)return 0;
  let ov=0;
  for(let m=ans;m<merged.length/2;m++){
    const bs=merged[m*2],be=merged[m*2+1];
    if(bs>=e)break;
    const x=Math.max(s,bs),y=Math.min(e,be);
    if(y>x)ov+=y-x;
  }
  return ov;
}

// Partition uncovered intervals among nested Python calls. Each time slice
// belongs only to the shortest active recorded function on the submission thread.
function buildGapSamples(gaps,host,shift){
  if(!host.length)return [];
  const marks=[];
  for(const h of host){
    marks.push({t:h.start+shift,h,open:true},{t:h.start+shift+h.dur,h});
  }
  marks.sort((a,b)=>a.t-b.t);
  const active=new Set(),slices=[];
  let i=0;
  function advance(){
    const m=marks[i++];
    if(m.open)active.add(m.h);else active.delete(m.h);
  }
  for(const g of gaps){
    let s=g.s;
    while(i<marks.length&&marks[i].t<=s)advance();
    while(s<g.e){
      const e=Math.min(marks[i]?.t??Infinity,g.e);
      let h=null;
      for(const a of active)if(!h||a.dur<h.dur)h=a;
      if(h&&e>s)slices.push({s,e,h});
      s=e;
      while(i<marks.length&&marks[i].t<=s)advance();
    }
  }
  return slices;
}
function gapBySource(w,window){
  const map=new Map();
  for(const {s,e,h} of w.samples){
    if(s>=window.e)break;
    const d=Math.min(window.e,e)-Math.max(s,window.s);
    if(d<=0)continue;
    if(!map.has(h.frame))map.set(h.frame,{frame:h.frame,events:new Set(),total:0,max:0});
    const row=map.get(h.frame);
    row.total+=d;row.events.add(h);
    if(d>row.max){row.max=d;row.start=Math.max(s,window.s);}
  }
  return [...map.values()].sort((a,b)=>b.total-a.total);
}

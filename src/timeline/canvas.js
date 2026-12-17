/* ---------- 时间轴（Canvas） ----------
   性能关键：拖拽/缩放/悬停都只改视图参数，用 rAF 合并到每帧一次重绘；
   算子按行预分桶（正则分类只做一次），重绘时二分定位视窗起点，只画可见算子；
   拖动中跳过 tooltip 命中检测，松手后再补。 */
const TL={zoom:1,off:0,mode:'cat',mx:null,my:null,dragging:false,lastX:0,cache:null,raf:0};
function tlReset(){TL.highlight=null;TL.zoom=1;TL.off=0;TL.mx=null;TL.my=null;scheduleTL();}
function scheduleTL(){if(TL.raf)return;TL.raf=requestAnimationFrame(()=>{TL.raf=0;drawTimeline();});}

/* 每行以起点排序，并用结束时刻的前缀最大值检索跨越视窗的算子。 */
function buildTLCache(A,rows,sig){
  const st=A.store;
  const step=1;
  const buckets=rows.map(()=>[]);
  const nr=rows.length;
  for(let i=0;i<st.n;i+=step){
    for(let ri=0;ri<nr;ri++){
      if(rows[ri].test(i)){buckets[ri].push(i);break;}
    }
  }
  const ends=buckets.map(idx=>{
    idx.sort((a,b)=>st.t[a]-st.t[b]);
    const prefix=new Float64Array(idx.length);
    let max=-Infinity;
    for(let k=0;k<idx.length;k++){
      const i=idx[k];max=Math.max(max,st.t[i]+st.d[i]);prefix[k]=max;
    }
    return prefix;
  });
  return {st,buckets,ends,sig};
}
function tlCacheValid(A,sig){
  const c=TL.cache;
  return !!c&&c.st===A.store&&c.sig===sig;
}

function drawTimeline(){
  const A=S.A,el=$('#p-timeline');
  if(!A||!A.ok||!A.store){el.innerHTML=emptyBox();return;}
  if(!$('#tl-cv')){
    el.innerHTML=`
    <div class="card">
      <h3><span class="dot"></span>时间轴<span class="sub">滚轮缩放 · 拖拽平移 · 悬停查看</span></h3>
      <div style="display:flex;gap:10px;margin-bottom:10px;align-items:center;flex-wrap:wrap">
        <div class="seg" id="tl-mode">
          <button data-m="cat" class="on">按类别</button>
          <button data-m="core">按核类型</button>
          <button data-m="comm">仅通信</button>
        </div>
        <button class="btn" id="tl-reset">重置视图</button>
        <span class="mini" id="tl-info"></span>
      </div>
      <div class="cv-wrap"><canvas id="tl-cv" height="460"></canvas></div>
      <div class="legend" id="tl-legend"></div>
      <div class="note">每行按所选维度分组。金色边框为定位区间，空白表示当前行没有对应记录。
      通信算子单独一行，可直观看到与计算的重叠与裸露。拖拽平移、滚轮以鼠标位置为中心缩放。</div>
    </div>`;
    const cv=$('#tl-cv');
    cv.addEventListener('wheel',e=>{
      e.preventDefault();
      const r=cv.getBoundingClientRect();
      const x=clamp((e.clientX-r.left-120)/Math.max(1,r.width-120),0,1);
      const z0=TL.zoom,z1=clamp(z0*(e.deltaY<0?1.25:0.8),1,100000);
      /* off 范围 [1-zoom, 0]：0=视图最左，1-zoom=视图最右 */
      TL.off=clamp(x-(x-TL.off)*z1/z0,1-z1,0);
      TL.zoom=z1;
      scheduleTL();
    },{passive:false});
    /* pointer events 同时支持鼠标与触屏；捕获指针后拖出画布也不丢失 */
    cv.addEventListener('pointerdown',e=>{
      if(e.pointerType==='mouse'&&e.button!==0)return;
      TL.dragging=true;TL.lastX=e.clientX;TL.mx=null;TL.my=null;
      try{cv.setPointerCapture(e.pointerId);}catch(_){}
      cv.classList.add('drag');e.preventDefault();
    });
    cv.addEventListener('pointermove',e=>{
      const r=cv.getBoundingClientRect();
      if(TL.dragging){
        TL.off=clamp(TL.off+(e.clientX-TL.lastX)/Math.max(1,r.width-120),1-TL.zoom,0);
        TL.lastX=e.clientX;
        scheduleTL();return;
      }
      TL.mx=e.clientX-r.left;TL.my=e.clientY-r.top;
      scheduleTL();
    });
    const endDrag=e=>{
      if(!TL.dragging)return;
      TL.dragging=false;cv.classList.remove('drag');
      try{cv.releasePointerCapture(e.pointerId);}catch(_){}
      scheduleTL();
    };
    cv.addEventListener('pointerup',endDrag);
    cv.addEventListener('pointercancel',endDrag);
    cv.addEventListener('pointerleave',()=>{
      if(TL.dragging)return;
      TL.mx=null;TL.my=null;
      const tip=$('#tip');if(tip)tip.style.opacity=0;
      scheduleTL();
    });
    $$('#tl-mode button').forEach(b=>b.onclick=()=>{
      $$('#tl-mode button').forEach(x=>x.classList.remove('on'));b.classList.add('on');
      TL.mode=b.dataset.m;TL.cache=null;scheduleTL();
    });
    $('#tl-reset').onclick=()=>tlReset();
    TL.mode='cat';
  }
  const cv=$('#tl-cv'),st=A.store;
  const dpr=Math.min(window.devicePixelRatio||1,2);
  const W=cv.clientWidth||800,H=460;
  const pw=Math.round(W*dpr),ph=Math.round(H*dpr);
  if(cv.width!==pw||cv.height!==ph){cv.width=pw;cv.height=ph;}
  cv.style.height=H+'px';
  const g=cv.getContext('2d');g.setTransform(dpr,0,0,dpr,0,0);
  g.clearRect(0,0,W,H);
  const span=Math.max(1,A.spanUs),vw=span/TL.zoom,tStart=A.t0+(-TL.off)*vw,tEnd=tStart+vw;
  const X=t=>padL+(t-tStart)*(W-padL)/vw;
  const rows=[];
  const mode=TL.mode||'cat';
  if(mode==='cat'){
    for(const c of A.cats){if(NON_DEV.indexOf(c.k)>=0)continue;rows.push({name:CATS[c.k].n,color:CATS[c.k].c,test:(i)=>classify(st.str[st.type[i]],'')===c.k});}
    rows.push({name:'通信',color:CATS.comm.c,test:(i)=>st.str[st.core[i]]==='COMMUNICATION'||/^hcom/i.test(st.str[st.type[i]])});
    rows.push({name:'AI_CPU launch',color:'#b45309',test:(i)=>/hccl/i.test(st.str[st.type[i]])||st.str[st.core[i]]==='AI_CPU'});
  }else if(mode==='core'){
    const cores=new Map();
    for(let i=0;i<st.n;i++){const c=st.str[st.core[i]];cores.set(c,(cores.get(c)||0)+1);}
    const pal=['#22d3ee','#a78bfa','#f472b6','#34d399','#fbbf24','#fb7185','#60a5fa','#94a3b8'];
    [...cores.entries()].sort((a,b)=>b[1]-a[1]).forEach(([c],k)=>rows.push({name:c||'—',color:pal[k%pal.length],test:i=>st.str[st.core[i]]===c}));
  }else{
    rows.push({name:'通信实体',color:CATS.comm.c,test:i=>st.str[st.core[i]]==='COMMUNICATION'||/^hcom/i.test(st.str[st.type[i]])});
    rows.push({name:'AI_CPU launch',color:'#b45309',test:i=>/hccl/i.test(st.str[st.type[i]])||st.str[st.core[i]]==='AI_CPU'});
  }
  const sig=mode+'|'+rows.map(r=>r.name).join('\u0001');
  if(!tlCacheValid(A,sig))TL.cache=buildTLCache(A,rows,sig);
  const cache=TL.cache;
  const padL=120,padT=18,padB=26,rowH=Math.max(14,Math.min(40,(H-padT-padB)/rows.length));
  g.font='11px '+(getComputedStyle(document.body).fontFamily);
  /* 网格与时间刻度 */
  g.strokeStyle='rgba(28,41,66,.9)';g.lineWidth=1;
  const ticks=Math.max(2,Math.min(9,Math.floor((W-padL)/100)));
  for(let k=0;k<=ticks;k++){
    const tt=tStart+vw*k/ticks,x=padL+(W-padL)*k/ticks;
    g.beginPath();g.moveTo(x,padT);g.lineTo(x,H-padB);g.stroke();
    g.fillStyle='#5d6f8f';g.textAlign='center';
    g.textAlign=k===ticks?'right':k===0?'left':'center';
    const decimals=clamp(Math.ceil(Math.log10(1e6*ticks/vw))+1,2,7);
    g.fillText(fx((tt-A.t0)/1e6,decimals)+'s',x,H-padB+14);
  }
  /* 段边界 */
  if(A.segs)for(const s of A.segs){
    const x=X(s.startUs);
    if(x<padL||x>W)continue;
    g.strokeStyle='rgba(244,114,182,.55)';g.setLineDash([3,3]);
    g.beginPath();g.moveTo(x,padT);g.lineTo(x,H-padB);g.stroke();g.setLineDash([]);
  }
  /* 像素聚合：全览时几万个算子落在同一像素列，每列只画一个色块；
     放大后算子变宽、自然退化成逐像素连续填充，细节不丢。 */
  const CW=Math.ceil(W)+1;
  if(!TL.pIdx||TL.pIdx.length<CW){TL.pIdx=new Int32Array(CW);TL.pW=new Float32Array(CW);}
  const pIdx=TL.pIdx,pW=TL.pW;
  let hover=-1;
  rows.forEach((r,ri)=>{
    const y=padT+ri*rowH;
    g.fillStyle='rgba(255,255,255,.025)';g.fillRect(padL,y,W-padL,rowH-2);
    g.fillStyle='#93a4c0';g.textAlign='right';g.fillText(r.name,padL-8,y+rowH/2+3);
    const idx=cache.buckets[ri];
    pIdx.fill(-1,0,CW);pW.fill(0,0,CW);
    let lo=0,hi=idx.length;
    while(lo<hi){const m=(lo+hi)>>1;if(cache.ends[ri][m]<tStart)lo=m+1;else hi=m;}
    for(let k=lo;k<idx.length;k++){
      const i=idx[k],s=st.t[i];
      if(s>tEnd)break;
      if(s+st.d[i]<tStart)continue;
      let a=Math.max(padL,Math.floor(X(s)));
      let b=Math.min(W-1,Math.floor(X(s+st.d[i])));
      if(b<a)b=a;
      const w=b-a;
      for(let px=a;px<=b;px++)if(w>=pW[px]){pW[px]=w;pIdx[px]=i;}
    }
    g.fillStyle=r.color;g.globalAlpha=0.9;
    for(let px=padL;px<CW;px++){
      const i=pIdx[px];if(i<0)continue;
      g.fillRect(px,y+1,1,rowH-4);
      if(!TL.dragging&&TL.my>=y&&TL.my<y+rowH&&px===Math.floor(TL.mx))hover=i;
    }
    g.globalAlpha=1;
  });
  if(TL.highlight){
    const a=Math.max(padL,X(TL.highlight[0])),b=Math.min(W,X(TL.highlight[1]));
    if(a<b){g.fillStyle='rgba(251,191,36,.09)';g.fillRect(a,padT,b-a,H-padT-padB);
      g.strokeStyle='#fbbf24';g.strokeRect(a,padT,Math.max(1,b-a),H-padT-padB);}
  }
  const tip=$('#tip');
  tip.style.opacity=0;
  if(hover>=0){
      const i=hover,r=cv.getBoundingClientRect(),source=st.sources?.[i];
      tip.innerHTML=`<div class="h">${esc(st.str[st.type[i]])}</div>
        名称：${esc(st.str[st.name[i]]||'—')}<br>
        起点：<b>${fU(st.t[i]-A.t0)}</b><br>
        时长：<b>${fU(st.d[i])}</b><br>
        核：${esc(st.str[st.core[i]])} · stream ${esc(st.str[st.stream[i]])}<br>
        cube：${st.cube[i]>=0?fx(st.cube[i],1)+'%':'—'} · shape：${esc((st.str[st.shape[i]]||'—').slice(0,60))}${source?`<br>源码 ${esc(baseName(source.frame))}<br>业务 ${esc(baseName(source.caller))}`:''}`;
      tip.style.left=Math.min(TL.mx+r.left+14,window.innerWidth-380)+'px';
      tip.style.top=Math.max(0,Math.min(TL.my+r.top+14,window.innerHeight-tip.offsetHeight-10))+'px';
      tip.style.opacity=1;
  }
  $('#tl-info').textContent=`视窗 ${fU(vw)} / 总跨度 ${fU(span)} · 放大 ${fx(TL.zoom,1)}×`;
  $('#tl-legend').innerHTML=rows.map(r=>`<span><i style="background:${r.color}"></i>${esc(r.name)}</span>`).join('')
    +'<span><i style="background:var(--pk)"></i>推断段边界</span>';
}

function wallAnalysis(A,det,busy,commBusy){
  const st=det.store,db=det.db,shift=st.shift||0;
  const host=db?.host||[];
  // Each category is a union. Coincident communication events contribute once to wall time.
  function split(s,e){
    const compute=overlapWith(busy,s,e);
    let comm=0,both=0;
    for(let i=0;i<commBusy.length;i+=2){
      const a=Math.max(s,commBusy[i]),b=Math.min(e,commBusy[i+1]);
      if(b>a){comm+=b-a;both+=overlapWith(busy,a,b);}
    }
    const exposed=Math.max(0,comm-both);
    return {s,e,d:e-s,compute,both,exposed,gap:Math.max(0,e-s-compute-exposed)};
  }
  const w=split(A.t0,A.t1);
  A.comm.exposedUs=w.exposed;A.comm.hiddenUs=w.both;
  A.comm.overlapRatio=A.comm.totalUs?w.both/A.comm.totalUs:0;
  A.freeUs=w.gap;
  const gaps=[];
  let end=A.t0;
  function next(s,e){
    if(s-end>.0005)gaps.push({s:end,e:s,d:s-end});
    end=Math.max(end,e);
  }
  let i=0,j=0;
  while(i<busy.length||j<commBusy.length){
    if(j>=commBusy.length||busy[i]<commBusy[j]){next(busy[i],busy[i+1]);i+=2;}
    else{next(commBusy[j],commBusy[j+1]);j+=2;}
  }
  next(A.t1,A.t1);
  w.samples=buildGapSamples(gaps,host,shift);
  gaps.sort((a,b)=>b.d-a.d);
  w.gaps=gaps.slice(0,12);
  for(const gap of w.gaps){
    const h=host.find(h=>h.dur>=gap.d*.8&&h.dur<=gap.d*5&&
      Math.min(gap.e,h.start+shift+h.dur)-Math.max(gap.s,h.start+shift)>=.8*gap.d);
    if(h)gap.host=h;
  }
  w.phases=host.filter(h=>/(?:^|\/)pipeline[^/]*\.py\(\d+\):\s*(?:_?prepare_request_inputs|encode_prompt|diffuse|denoise|decode|encode|generate|forward)$/i.test(h.frame))
    .filter(h=>h.dur>=10000).slice(-20).sort((a,b)=>a.start-b.start)
    .map(h=>({...split(h.start+shift,h.start+shift+h.dur),frame:h.frame}));
  w.native=db?.native||{};
  w.hot=[...(db?.opstack||[])].sort((a,b)=>b.totUs-a.totUs);
  w.comms=[...(db?.commStack||[])].sort((a,b)=>b.totUs-a.totUs);
  w.hccl=[];
  const groups=new Map();
  for(const item of det.hccl||[]){
    if(!groups.has(item.op))groups.set(item.op,[]);
    groups.get(item.op).push(item);
  }
  for(const [op,items] of groups){
    const total=key=>items.every(t=>Number.isFinite(t[key]))?sum(items.map(t=>t[key])):NaN;
    const t=items.map(t=>t.ms).sort((a,b)=>a-b);
    w.hccl.push({op,n:t.length,ms:total('ms'),wait:total('wait'),sync:total('sync'),transit:total('transit'),
      p50:t[Math.ceil(t.length*.5)-1],p95:t[Math.ceil(t.length*.95)-1],max:t[t.length-1]});
  }
  w.hccl.sort((a,b)=>b.ms-a.ms);
  A.wall=w;
}
function analyze(){
  const A={ok:false,warn:[],notes:[]};
  if(!S.primary&&!S.opstat.length&&!S.step)return A;
  A.ok=true;
  A.files=S.files.slice();

  /* ---------- 逐 rank 概览 ---------- */
  A.ranks=[];
  for(const d of S.details){
    const st=d.store;let t0=Infinity,t1=-Infinity,comm=0,launch=0,comp=0,cn=0;
    for(let i=0;i<st.n;i++){
      const ty=st.str[st.type[i]],co=st.str[st.core[i]];
      const s=st.t[i],e=s+st.d[i];
      if(s<t0)t0=s;if(e>t1)t1=e;
      if(co==='COMMUNICATION'||/^hcom/i.test(ty))comm+=st.d[i];
      else if(/hccl/i.test(ty)||co==='AI_CPU')launch+=st.d[i];
      else{comp+=st.d[i];cn++;}
    }
    A.ranks.push({name:d.name,rank:d.rank,ops:st.n,span:(t1-t0)/1e6,comp:comp/1e6,comm:comm/1e6,launch:launch/1e6,cn});
  }

  const det=S.primary;
  if(det){
    const st=det.store,n=st.n;
    A.rankName=det.name;A.rank=det.rank;A.totalOps=n;

    /* --- type 级元信息（每个 type id 只算一次） --- */
    const typeInfo=new Array(st.str.length).fill(null);
    const coreStr=new Array(st.str.length).fill(null);
    const isComm=new Uint8Array(n),isLaunch=new Uint8Array(n);
    const catOf=new Uint8Array(n);
    for(let i=0;i<n;i++){
      const tid=st.type[i],cid=st.core[i];
      if(!typeInfo[tid]){
        const ty=st.str[tid];
        typeInfo[tid]={ty,cat:classify(ty,''),isAttn:ATTN_RE.test(ty),isQuant:QUANT_RE.test(ty)};
      }
      if(coreStr[cid]===null)coreStr[cid]=st.str[cid];
      const ti=typeInfo[tid],co=coreStr[cid];
      if(co==='COMMUNICATION'||/^hcom/i.test(ti.ty)){isComm[i]=1;catOf[i]=CAT_KEYS.indexOf('comm');}
      else if(/hccl/i.test(ti.ty)||co==='AI_CPU'){isLaunch[i]=1;catOf[i]=CAT_KEYS.indexOf('launch');}
      else catOf[i]=CAT_KEYS.indexOf(ti.cat==='comm'?'other':ti.cat);
    }

    /* --- 排序后的计算算子序列 --- */
    const compIdx=[],commIdx=[],launchIdx=[];
    for(let i=0;i<n;i++){if(isComm[i])commIdx.push(i);else if(isLaunch[i])launchIdx.push(i);else compIdx.push(i);}
    compIdx.sort((a,b)=>st.t[a]-st.t[b]);
    commIdx.sort((a,b)=>st.t[a]-st.t[b]);
    A.nComp=compIdx.length;A.nComm=commIdx.length;A.nLaunch=launchIdx.length;

    /* --- 算子类型聚合 --- */
    const agg=new Map();
    for(let i=0;i<n;i++){
      const tid=st.type[i];
      let a=agg.get(tid);
      if(!a){a={tid,ty:st.str[tid],cat:CAT_KEYS[catOf[i]],cnt:0,tot:0,max:0,min:Infinity,sCube:0,nCube:0,sMac:0,nMac:0,sMte:0,nMte:0,sWait:0,core:new Set(),shape:'',dtype:'',isComm:isComm[i],isLaunch:isLaunch[i]};agg.set(tid,a);}
      const d=st.d[i];
      a.cnt++;a.tot+=d;if(d>a.max)a.max=d;if(d<a.min)a.min=d;a.sWait+=st.w[i];
      if(st.cube[i]>=0){a.sCube+=st.cube[i];a.nCube++;}
      if(st.mac[i]>=0){a.sMac+=st.mac[i];a.nMac++;}
      if(st.mte2[i]>=0){a.sMte+=st.mte2[i];a.nMte++;}
      a.core.add(coreStr[st.core[i]]);
      if(!a.shape)a.shape=st.str[st.shape[i]];
      if(!a.dtype)a.dtype=st.str[st.dtype[i]];
    }
    A.types=[...agg.values()].map(a=>({
      ty:a.ty,cat:a.cat,cnt:a.cnt,tot:a.tot,avg:a.cnt?a.tot/a.cnt:0,max:a.max,min:a.min===Infinity?0:a.min,
      wait:a.sWait,cube:a.nCube?a.sCube/a.nCube:-1,mac:a.nMac?a.sMac/a.nMac:-1,mte2:a.nMte?a.sMte/a.nMte:-1,
      core:[...a.core].join('/'),shape:a.shape,dtype:a.dtype,isComm:a.isComm,isLaunch:a.isLaunch,
    })).sort((x,y)=>y.tot-x.tot);

    /* --- 分类聚合 --- */
    const catAgg={};
    for(const k of CAT_KEYS)catAgg[k]={k,n:CATS[k].n,c:CATS[k].c,tot:0,cnt:0};
    for(let i=0;i<n;i++){const c=catAgg[CAT_KEYS[catOf[i]]];c.tot+=st.d[i];c.cnt++;}
    A.cats=Object.values(catAgg).filter(c=>c.cnt>0).sort((a,b)=>b.tot-a.tot);

    /* --- 时间跨度 / 忙碌 / 无计算或通信记录 --- */
    let t0=Infinity,t1=-Infinity;
    for(let i=0;i<n;i++){const s=st.t[i],e=s+st.d[i];if(s<t0)t0=s;if(e>t1)t1=e;}
    A.t0=t0;A.t1=t1;A.spanUs=t1-t0;
    const busy=mergeIntervals(st,compIdx);
    let busyT=0;for(let k=0;k<busy.length;k+=2)busyT+=busy[k+1]-busy[k];
    A.busyUs=busyT;

    /* --- 通信：暴露（未与计算重叠）部分 --- */
    const commBusy=mergeIntervals(st,commIdx);
    let commT=0;for(let k=0;k<commBusy.length;k+=2)commT+=commBusy[k+1]-commBusy[k];

    const commRows=[];
    for(let k=0;k<commIdx.length;k++){
      const i=commIdx[k],s=st.t[i],e=s+st.d[i];
      const ov=overlapWith(busy,s,e);

      commRows.push({i,s,e,d:st.d[i],ov,exp:Math.max(0,st.d[i]-ov),ty:st.str[st.type[i]]});
    }
    A.comm={totalUs:commT,count:commIdx.length,rows:commRows};
    wallAnalysis(A,det,busy,commBusy);
    let launchT=0;for(const i of launchIdx)launchT+=st.d[i];
    A.launch={totalUs:launchT,count:launchIdx.length};

    /* --- 结构推断：attention 锚点 + 间隔切段 ---
       锚点间隔必须在「设备序列」（非通信、含 AI_CPU launch）上计算：
       若只取纯计算算子，相邻 step 之间的边界会被 launch 算子稀释，导致多个 step 粘成一段。 */
    const devIdx=[];
    for(let i=0;i<n;i++)if(!isComm[i])devIdx.push(i);
    devIdx.sort((a,b)=>st.t[a]-st.t[b]);
    const anchors=[];
    for(let k=0;k<devIdx.length;k++){if(typeInfo[st.type[devIdx[k]]].isAttn)anchors.push(k);}
    A.nAnchors=anchors.length;
    A.segs=[];A.steps=[];A.layersPerStep=0;A.layerPeriod=0;
    if(anchors.length>=8){
      const gaps=[];
      for(let k=0;k+1<anchors.length;k++)gaps.push(anchors[k+1]-anchors[k]);
      const sorted=gaps.slice().sort((a,b)=>a-b);
      const med=sorted[sorted.length>>1];
      A.layerPeriod=med;
      /* 固定阈值在「每层多次 attention」的数据上会切到层边界，产出几百个 4-anchor 碎段。
         仅当明显退化（段数 >150 且平均每段 <8 个 anchor）时才逐级升到 step 粒度，正常数据不动。 */
      let thr=Math.max(100,med*3.5);
      let nseg=gaps.filter(g=>g>thr).length+1;
      let escalated=false;
      if(nseg>150&&anchors.length/nseg<8){
        for(let lv=0;lv<5;lv++){
          const big=gaps.filter(g=>g>thr).sort((x,y)=>x-y);
          if(big.length<2)break;
          const bm=big[big.length>>1];
          if(bm<thr*1.1)break;
          const t2=Math.max(thr*1.8,bm*1.8);
          const n2=gaps.filter(g=>g>t2).length+1;
          if(n2>=nseg||n2<2)break;
          thr=t2;nseg=n2;escalated=true;
          if(anchors.length/nseg>=8)break;
        }
      }
      const bounds=[0];
      for(let k=0;k<gaps.length;k++)if(gaps[k]>thr)bounds.push(k+1);
      bounds.push(anchors.length);
      /* 段内统计只取计算算子（compIdx 已按时间排序） */
      const compT=compIdx.map(i=>st.t[i]);
      const lower=t=>{let lo=0,hi=compT.length;while(lo<hi){const m=(lo+hi)>>1;if(compT[m]<t)lo=m+1;else hi=m;}return lo;};
      const raw=[];
      /* 统计 [tS,tE] 时间范围内的计算算子 */
      const statRange=(tS,tE)=>{
        const s=lower(tS);let e=lower(tE);if(e>0)e--;
        const cnt={},cntByCat={};let tot=0,ops=0;
        for(let k=s;k<=e&&k<compIdx.length;k++){
          const i=compIdx[k],c=CAT_KEYS[catOf[i]];
          cntByCat[c]=(cntByCat[c]||0)+st.d[i];tot+=st.d[i];ops++;
          const ty=st.str[st.type[i]];cnt[ty]=(cnt[ty]||0)+1;
        }
        return {cnt,cntByCat,tot,ops};
      };
      const mkSeg=(idx,pos)=>{
        const tS=st.t[devIdx[pos[0]]],tE=st.t[devIdx[pos[pos.length-1]]]+st.d[devIdx[pos[pos.length-1]]];
        const r=statRange(tS,tE);
        const sig=classifySeg(r.cntByCat,r.tot);
        return {idx,kind:sig.k,name:sig.n,anchors:pos.length,ops:r.ops,pos,
          totUs:r.tot,startUs:tS,endUs:tE,
          top:Object.entries(r.cnt).sort((x,y)=>y[1]-x[1]).slice(0,8).map(x=>x[0])};
      };
      for(let b=0;b+1<bounds.length;b++){
        const pos=anchors.slice(bounds[b],bounds[b+1]);
        if(!pos.length)continue;
        const seg=mkSeg(b,pos);
        /* 段内 step 周期细化：粗切段内若存在稳定重复模式（如 [F,F,E×50]），
           按周期拆成多个 step —— 单靠 gap 阈值会漏掉边界 gap 小于粗切阈值的情况 */
        let P=0;
        const n=pos.length;
        if(n>=12&&!escalated){
          const ty=pos.map(k=>st.type[devIdx[k]]);
          const gp=new Array(n).fill(-1);
          for(let i=0;i+1<n;i++)gp[i]=pos[i+1]-pos[i];
          /* 跳变点：attention 类型切换或间隔明显变化 —— 真正的 step 周期必须让跳变点对齐，
             否则连续同类 attention（如 E×50、gap 恒定）会给出任意小周期的伪匹配 */
          const isJump=new Uint8Array(n);
          for(let i=1;i<n;i++){
            const a=gp[i-1],b2=gp[i];
            if(ty[i]!==ty[i-1]||(a>0&&b2>0&&Math.abs(a-b2)>Math.max(3,0.2*Math.max(a,b2))))isJump[i]=1;
          }
          const maxP=Math.min(Math.floor(n/3),600);
          let bestS=0;
          for(let q=3;q<=maxP;q++){
            let hasJump=false;
            for(let i=1;i<q;i++)if(isJump[i]){hasJump=true;break;}
            if(!hasJump)continue;               /* 周期内无结构变化 → 平坦段，不构成 step */
            let m=0;const c=n-q;
            for(let i=0;i<c;i++){
              if(ty[i]!==ty[i+q])continue;
              const a=gp[i],b2=gp[i+q];
              if(a<0||b2<0){m++;continue;}
              if(Math.abs(a-b2)<=Math.max(3,0.15*Math.max(a,b2)))m++;
            }
            let jm=0,jc=0;
            for(let i=1;i+q<n;i++)if(isJump[i]){jc++;if(isJump[i+q])jm++;}
            const jsc=jc?jm/jc:0;
            const sc=(m/c)*jsc;
            if(sc>bestS+0.02){bestS=sc;P=q;}   /* 严格更优才更新 → 取最小的高分周期 */
          }
          if(bestS<0.55)P=0;
        }
        if(!P){raw.push(seg);continue;}
        seg.period=P;
        for(let k=0;k<n;k+=P){
          const sub=pos.slice(k,k+P);
          if(sub.length<Math.max(3,P*0.5))continue;   /* 尾部残余丢弃 */
          raw.push(mkSeg(raw.length,sub));
        }
      }
      /* 噪声段：锚点数远小于各段中位数的过渡段，标记但不参与分组 */
      const as=raw.map(s=>s.anchors).sort((a,b)=>a-b);
      const medA=as.length?as[as.length>>1]:0;
      const noiseThr=Math.max(3,medA*0.3);
      for(const s of raw)s.noise=s.anchors<noiseThr;
      A.segs=raw;
      /* 把同类且锚点数相同的段归为「重复阶段」 */
      const groups=new Map();
      for(const s of A.segs){
        if(s.noise)continue;
        const key=s.kind+'|'+s.anchors;
        if(!groups.has(key))groups.set(key,{kind:s.kind,name:s.name,segs:[],anchors:s.anchors,ops:s.ops});
        groups.get(key).segs.push(s);
      }
      A.groups=[...groups.values()].map(g=>{
        const totUs=g.segs.reduce((a,s)=>a+s.totUs,0);
        const perUs=g.segs.reduce((a,s)=>a+s.totUs/s.anchors,0)/g.segs.length;
        return {...g,repeat:g.segs.length,totUs,perLayerUs:perUs,isMain:false};
      }).sort((a,b)=>b.totUs-a.totUs);
      /* DiT step：取注意力段中总时长最大的一组（按重复次数选会误取轻量 Transformer 段） */
      const dit=G=>G.kind==='ditq'||G.kind==='dit';
      const cand=A.groups.filter(dit);
      if(cand.length){
        const g=cand[0];
        /* 剔除离群段：锚点数相同但耗时远低于中位数的段（如开头/结尾的轻量过渡段） */
        const tots=g.segs.map(s=>s.totUs).sort((a,b)=>a-b);
        const medT=tots.length?tots[tots.length>>1]:0;
        for(const s of g.segs)s.outlier=medT>0&&s.totUs<medT*0.3;
        const good=g.segs.filter(s=>!s.outlier);
        if(good.length){
          A.steps=good.map((s,i)=>({i,anchors:s.anchors,ops:s.ops,totUs:s.totUs,
            perLayerUs:s.totUs/s.anchors,startUs:s.startUs,endUs:s.endUs}));
          A.layersPerStep=g.anchors;A.stepKind=g.kind;A.stepName=g.name;
          A.stepTotUs=good.reduce((a,s)=>a+s.totUs,0);g.isMain=true;
        }
      }
    }

    /* --- 搬运簇：相邻搬运算子游程 --- */
    const moveCat=CAT_KEYS.indexOf('move');
    let chains=0,chainOps=0,chainUs=0,maxChain=0;
    {let cur=0,curUs=0;
      for(let k=0;k<compIdx.length;k++){
        if(catOf[compIdx[k]]===moveCat){cur++;curUs+=st.d[compIdx[k]];}
        else{if(cur>=3){chains++;chainOps+=cur;chainUs+=curUs;if(cur>maxChain)maxChain=cur;}cur=0;curUs=0;}
      }
      if(cur>=3){chains++;chainOps+=cur;chainUs+=curUs;if(cur>maxChain)maxChain=cur;}
    }
    A.move={chains,chainOps,chainUs,maxChain};

    /* --- 阶段时间线（供时间轴页） --- */
    A.compIdx=compIdx;A.store=st;
  }

  /* ---------- 汇总指标 ---------- */
  const devTot=A.cats?A.cats.filter(c=>NON_DEV.indexOf(c.k)<0).reduce((a,c)=>a+c.tot,0):0;
  A.devTotUs=devTot;
  const attnT=A.cats?(A.cats.find(c=>c.k==='attention')||{tot:0}).tot:0;
  const moveT=A.cats?(A.cats.find(c=>c.k==='move')||{tot:0}).tot:0;
  const mmT=A.cats?(A.cats.find(c=>c.k==='matmul')||{tot:0}).tot:0;
  A.attnShare=devTot?attnT/devTot:0;A.moveShare=devTot?moveT/devTot:0;A.mmShare=devTot?mmT/devTot:0;

  A.findings=buildFindings(A);
  A.totalGainS=A.findings.reduce((a,f)=>a+f.e2eS||0,0);
  A.dedupGainS=dedupGain(A.findings);
  return A;
}

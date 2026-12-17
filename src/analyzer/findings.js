function buildFindings(A){
  const F=[];
  const dev=A.devTotUs||0,span=A.spanUs||0;



  /* 1. 未重叠通信 */
  if(A.comm&&A.comm.totalUs>0){
    const exp=A.comm.exposedUs/1e6,tot=A.comm.totalUs/1e6;
    const a2a=A.types?A.types.filter(t=>/alltoall/i.test(t.ty)):[];
    const a2aCnt=a2a.reduce((a,t)=>a+t.cnt,0),a2aAvg=a2a.length?a2a.reduce((a,t)=>a+t.tot,0)/Math.max(1,a2aCnt):0;
    const calls=A.comm.count;
    const perCallMs=calls?exp*1000/calls:NaN;
    F.push({
      id:'comm-overlap',pri:exp>1?1:2,dim:'通信掩盖',
      title:'未重叠的集合通信尾巴',
      evidence:[
        `通信实体总时长 <b>${fx(tot,2)}s</b>（${fi(A.comm.count)} 次），其中与计算重叠 <b>${fx(A.comm.hiddenUs/1e6,2)}s</b>（${pct(A.comm.hiddenUs,A.comm.totalUs)}%）`,
        `未与计算重叠的通信 <b>${fx(exp,2)}s</b>`,
        a2aCnt?`all-to-all ${fi(a2aCnt)} 次，单次均值 <b>${fx(a2aAvg/1000,3)}ms</b>`:`通信算子 ${fi(A.comm.count)} 次`,
      ],
      perCallMs,perCallLabel:'未重叠时长按全部通信摊分',
      e2eS:exp*0.5,e2eMaxS:exp,
      basis:`step_trace/时间轴口径：暴露通信 ${fx(exp,2)}s 为乐观情景；按掩盖其中一半估 ${fx(exp*0.5,2)}s。${calls?`单次口径 = 暴露通信 ÷ ${fi(calls)} 次通信 = ${fx(perCallMs,3)}ms`:''}`,
      risk:'需改通信流水（如 ulysses overlap），与既有通算掩盖同维度；全部掩盖才达上限。',
      conf:'静态识别 · 未实测',
      action:'延长通信-计算重叠窗口 / 合并小通信 / 调整 USP 序列并行流水',
    });
  }

  if(A.freeUs>span*.03){
    const top=A.wall.gaps[0];
    F.push({id:'gap',pri:1,dim:'时间轴',title:'排查计算与通信之间的记录空档',
      evidence:[`未见计算或通信记录的区间合计 <b>${fx(A.freeUs/1e6,3)} s</b>（${pct(A.freeUs,span)}%）。`,
        `最长一段 ${fx(top?.d/1000,3)} ms。${top?.host?esc(top.host.frame):'可从总览定位到该区间。'}`],
      perCallMs:top?.d/1000,perCallLabel:'最长空档',e2eS:0,e2eMaxS:0,
      basis:'这部分已排除通信。尚无法区分同步等待、Host 工作、数据准备及未采集活动，不折算收益。',
      risk:'带栈采集可能放大 Host 耗时',conf:'需复核',
      action:'在总览查看最长空档与同期函数，用相同输入关闭调用栈采集复测，并检查异步提交及同步点。'});
  }

  /* 3. 搬运簇融合 */
  if(A.moveShare>0.02||(A.move&&A.move.chains>20)){
    const mt=(A.cats.find(c=>c.k==='move')||{tot:0}).tot;
    const mv=A.move||{chains:0,chainOps:0,chainUs:0,maxChain:0};
    const perLayerMs=mv.chains?mv.chainUs/1000/mv.chains:NaN;
    F.push({
      id:'move-fusion',pri:A.moveShare>0.08?1:2,dim:'算子融合',
      title:'搬运簇（Transpose/Slice/Cast/Concat）融合',
      evidence:[
        `搬运算子合计 <b>${fx(mt/1e6,2)}s</b>，占 device 计算 <b>${pct(mt,dev)}%</b>`,
        `连续搬运游程（≥3 个相邻）<b>${fi(mv.chains)}</b> 段，涉及 <b>${fi(mv.chainOps)}</b> 个算子，最长一段 ${mv.maxChain} 个`,
        `游程内累计 ${fx(mv.chainUs/1e6,2)}s`,
      ],
      perCallMs:perLayerMs,perCallLabel:'每个搬运簇均值',
      e2eS:mt/1e6*0.35,e2eMaxS:mt/1e6*0.7,
      basis:`搬运累计 ${fx(mt/1e6,3)} s。情景假设消除 35% 或 70%，单簇均值只统计连续至少三个搬运算子的区间。`,
      risk:'融合后可能改变数值路径，需 bit-exact 校验；已有融合 kernel 覆盖的部分不要重复计。',
      conf:'静态识别 · 未实测',
      action:'优先查 MindIE-SD 现成融合算子（AscendC 实现），不要手写 Triton',
    });
  }

  /* 4. attention 占比 */
  if(A.attnShare>0.25){
    const at=(A.cats.find(c=>c.k==='attention')||{tot:0,cnt:0});
    const dense=A.types?A.types.filter(t=>ATTN_RE.test(t.ty)):[];
    const perCallMs=at.cnt?at.tot/1000/at.cnt:NaN;
    F.push({
      id:'attn',pri:2,dim:'Attention',
      title:'Attention 累计耗时较高',
      evidence:[
        `attention 合计 <b>${fx(at.tot/1e6,2)}s</b>（${fi(at.cnt)} 次），占 device 计算 <b>${pct(at.tot,dev)}%</b>`,
        ...dense.slice(0,3).map(t=>`${esc(t.ty)}：${fi(t.cnt)} 次 / ${fx(t.tot/1e6,2)}s / 单次 ${fx(t.avg/1000,3)}ms / cube ${t.cube>=0?fx(t.cube,1)+'%':'—'}`),
      ],
      perCallMs,perCallLabel:'单次 attention',
      e2eS:at.tot/1e6*0.15,e2eMaxS:at.tot/1e6*0.4,
      basis:`attention 总时长 ${fx(at.tot/1e6,2)}s；按量化/稀疏再省 15% 估 ${fx(at.tot/1e6*0.15,2)}s。按所有 Attention 调用计。`,
      risk:'dense 步常为保精度故意保留；动稀疏起止步会此消彼长，需重验精度。',
      conf:'静态识别 · 未实测',
      action:'dense 步换 FIA / 扩大稀疏区间 / attention 量化（需精度确认）',
    });
  }

  /* 5. 量化 GEMM 利用率 */
  if(A.types){
    const low=A.types.filter(t=>t.cat==='matmul'&&t.cube>=0&&t.cube<60&&t.tot/dev>0.01);
    if(low.length){
      const tot=low.reduce((a,t)=>a+t.tot,0);
      F.push({
        id:'cube-low',pri:3,dim:'GEMM 效率',
        title:'低 cube 利用率的矩阵乘',
        evidence:low.slice(0,4).map(t=>`${esc(t.ty)}：cube <b>${fx(t.cube,1)}%</b>，${fi(t.cnt)} 次 / ${fx(t.tot/1e6,2)}s（占 ${pct(t.tot,dev)}%）`),
        perCallMs:low[0].avg/1000,perCallLabel:`${low[0].ty} 单次`,
        e2eS:tot/1e6*0.2,e2eMaxS:tot/1e6*0.4,
        basis:`低利用率 GEMM 合计 ${fx(tot/1e6,2)}s；按效率提升省 20% 估 ${fx(tot/1e6*0.2,2)}s。`,
        risk:'可能受 shape/量化格式限制，收益不确定。',
        conf:'静态识别 · 未实测',
        action:'检查量化格式（MXFP8）、shape 对齐与 tiling',
      });
    }
  }

  /* 6. 小算子碎片 */
  if(A.types){
    const frag=A.types.filter(t=>!t.isComm&&!t.isLaunch&&t.cnt>3000&&t.avg<15);
    if(frag.length>=2){
      const tot=frag.reduce((a,t)=>a+t.tot,0),cnt=frag.reduce((a,t)=>a+t.cnt,0);
      F.push({
        id:'frag',pri:3,dim:'算子融合',
        title:'高频小算子，检查提交开销',
        evidence:frag.slice(0,5).map(t=>`${esc(t.ty)}：<b>${fi(t.cnt)}</b> 次，单次仅 ${fx(t.avg,1)}µs，合计 ${fx(t.tot/1e6,2)}s`),
        perCallMs:tot/1000/cnt,perCallLabel:'碎片算子单次',
        e2eS:tot/1e6*0.3,e2eMaxS:tot/1e6*0.6,
        basis:`碎片算子 ${fi(cnt)} 次合计 ${fx(tot/1e6,2)}s；按融合省 30% 估 ${fx(tot/1e6*0.3,2)}s。`,
        risk:'与图捕获方向部分重叠，不要重复计数。',
        conf:'静态识别 · 未实测',
        action:'相邻小算子融合 / 图捕获减少 launch',
      });
    }
  }

  /* 7. VAE 段 */
  if(A.groups){
    const vae=A.groups.filter(g=>g.kind==='vae');
    const vt=vae.reduce((a,g)=>a+g.totUs,0);
    if(vt/dev>0.02){
      F.push({
        id:'vae',pri:3,dim:'VAE',
        title:'VAE / 卷积段优化空间',
        evidence:vae.map(g=>`${esc(g.name)}：重复 ${g.repeat} 次，${fi(g.ops)} 算子/次，合计 <b>${fx(g.totUs/1e6,2)}s</b>（占 ${pct(g.totUs,dev)}%）`),
        perCallMs:vae[0].totUs/vae[0].repeat/1000,perCallLabel:'单段均值',
        e2eS:vt/1e6*0.15,e2eMaxS:vt/1e6*0.35,
        basis:`VAE 段合计 ${fx(vt/1e6,2)}s；按现成融合算子接入省 15% 估 ${fx(vt/1e6*0.15,2)}s。`,
        risk:'VAE 改动影响画质，需 PSNR/SSIM 校验。',
        conf:'静态识别 · 未实测',
        action:'接入现成融合算子（如 Conv3DTransposeV2 / VAE ops），勿手写',
      });
    }
  }

  /* 8. 已覆盖项（不计入收益） */
  if(A.types){
    const fused=A.types.filter(t=>t.cat==='fused');
    if(fused.length){
      const tot=fused.reduce((a,t)=>a+t.tot,0);
      A.covered={totUs:tot,list:fused.slice(0,8).map(t=>({ty:t.ty,cnt:t.cnt,tot:t.tot}))};
    }
  }
  F.sort((a,b)=>a.pri-b.pri||(b.e2eS||0)-(a.e2eS||0));
  return F;
}

/* 同一维度只取最大项，避免重复计数 */
function dedupGain(F){
  const m=new Map();
  for(const f of F){
    if(!f.e2eS)continue;
    const cur=m.get(f.dim);
    if(!cur||f.e2eS>cur)m.set(f.dim,f.e2eS);
  }
  let s=0;for(const v of m.values())s+=v;
  return s;
}

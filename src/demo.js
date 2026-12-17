/* ---------- 示例数据 ---------- */
function loadDemo(){
  resetState();
  const st=new OpStore(1<<16);
  st.chip='ATLAS_350_425T_112G';
  let t=1e6;
  const add=(ty,d,core,shape,cat)=>{
    const args=shape.split(';'),dtype=args.map(()=>'BF16').join(';');
    const out=/Matmul/i.test(ty)?args[0].split(',')[0]+','+args[1].split(',')[0]:args[0];
    st.io[st.n]={outShape:out,outType:'BF16'};
    st.push(t,d,0,ty,ty,core,'1',shape||'',dtype,-1,-1,-1);
    t+=d+(cat==='gap'?0:0.4);
  };
  const LAYERS=50,STEPS=3;
  const seq=[
    ['RmsNorm',120,'AI_VECTOR_CORE','1,4096,5120'],
    ['Transpose',60,'AI_VECTOR_CORE','4096,16,128;3'],
    ['RotaryPositionEmbedding',90,'AI_VECTOR_CORE','1,16,4096,128'],
    ['FlashAttentionScore',48000,'MIX_AIC','1,16,4096,128;1,2,4096,128;1,2,4096,128'],
    ['Transpose',70,'AI_VECTOR_CORE','16,4096,128;3'],
    ['MatMulV3',2100,'AI_CORE','4096,2048;5120,2048'],
    ['hcom_alltoall_AicpuKernel',1400,'COMMUNICATION',''],
    ['HcclLaunchAicpuKernel',900,'AI_CPU',''],
    ['AddRmsNorm',130,'AI_VECTOR_CORE','1,4096,5120'],
    ['DynamicMxQuant',240,'MIX_AIV','1,4096,5120'],
    ['QuantBatchMatmulV3',5200,'AI_CORE','4096,5120;14336,5120'],
    ['SwiGlu',700,'AI_VECTOR_CORE','1,4096,14336'],
    ['DynamicMxQuant',220,'MIX_AIV','1,4096,7168'],
    ['QuantBatchMatmulV3',4600,'AI_CORE','4096,7168;5120,7168'],
    ['FusedGateRmsNorm',480,'AI_VECTOR_CORE','1,4096,5120'],
    ['FusedNormRopeConcat',800,'AI_VECTOR_CORE','1,4096,5120'],
    ['Cast',45,'AI_VECTOR_CORE','1,4096,5120'],
    ['Add',85,'AI_VECTOR_CORE','1,4096,5120'],
    ['Slice',60,'AI_VECTOR_CORE','1,4096,5120'],
    ['Transpose',55,'AI_VECTOR_CORE','4096,5120;3'],
    ['Mul',40,'AI_VECTOR_CORE','1,4096,5120'],
    ['ConcatD',50,'AI_VECTOR_CORE','1,4096,5120'],
  ];
  /* warmup */
  for(let i=0;i<300;i++)add('MatMulV3',300+i%50,'AI_CORE','512,5120;5120,5120');
  for(let s=0;s<STEPS;s++){
    for(let l=0;l<LAYERS;l++){
      for(const [ty,d,core,shape] of seq){
        const jit=1+((l*7+s*13+ty.length)%9-4)/40;
        add(ty,d*jit,core,shape);
      }
      if(l%10===9)add('hcom_allReduce_AicpuKernel',600,'COMMUNICATION','');
    }
    for(let i=0;i<200;i++)add('Cast',40,'AI_VECTOR_CORE','1,4096,5120');
  }
  /* VAE */
  for(let i=0;i<1600;i++){
    add(i%4===0?'Conv2DV2':i%4===1?'Mul':i%4===2?'Add':'Transpose',180+i%60,i%4===0?'MIX_AIC':'AI_VECTOR_CORE','1,32,256,256');
  }
  // Fully synthetic labels and metrics. Keep variant counts aligned with the demo timeline.
  const groups=new Map(),pmu=[],opstack=[];
  st.sources=[];st.shift=0;
  for(let i=0;i<st.n;i++){
    const op=st.get(i,'type'),core=st.get(i,'core'),shape=st.get(i,'shape');
    if(core==='COMMUNICATION'||core==='AI_CPU')continue;
    const key=JSON.stringify([op,core,shape]);
    if(!groups.has(key))groups.set(key,{op,name:op,core,shape,dtype:st.get(i,'dtype'),values:[],totUs:0,maxUs:0});
    const v=groups.get(key);
    v.values.push(st.d[i]);v.totUs+=st.d[i];
    if(st.d[i]>v.maxUs){v.maxUs=st.d[i];v.worst=st.t[i];}
  }
  for(const v of groups.values()){
    const {values,...fields}=v;
    values.sort((a,b)=>a-b);
    const count=values.length,index=pmu.length;
    const timing={...fields,count,avgUs:v.totUs/count,p95:values[Math.ceil(count*.95)-1],p50:values[Math.ceil(count*.5)-1]};
    const vector=v.core.includes('AIV')||v.core.includes('VECTOR');
    const m={aic_mac_ratio:vector?0:0.2+index%7/10,aic_mte2_ratio:vector?0:.8-index%6/10,
      aiv_vec_ratio:vector ? 0.71:.11,aiv_mte2_ratio:vector ? 0.59:.14,aic_total_cycles:vector?0:Math.round(timing.avgUs*1200)};
    pmu.push({...timing,m});
    const caller='demo/network.py('+(12+index)+'): forward';
    const row={...timing,caller,frame:index%2?caller:'torch/demo.py(32): apply',biz:!!(index%2),hits:count,index};
    opstack.push(row);v.row=row;
  }
  for(let i=0;i<st.n;i++)st.sources[i]=groups.get(JSON.stringify([st.get(i,'type'),st.get(i,'core'),st.get(i,'shape')]))?.row;
  const total=sum(pmu.map(r=>r.count));
  const db={pmu,opstack,total,matched:total,business:total,path:'demo/synthetic.db',issues:['合成示例 · 所有计数器和源码位置均为模拟值'],host:[],commStack:[]};
  S.databases=[db];
  S.details.push({name:'demo_rank0',path:'demo/kernel_details.csv',rank:0,demo:true,store:st,db});
  S.files.push({name:'kernel_details.csv',path:'demo/kernel_details.csv',size:st.n*180,kind:'detail',rows:st.n});
  pickPrimary();finishDatabases();S.A=analyze();renderAll();go('overview');
  toast('已载入<b>合成示例数据</b>（3 step × 50 层 DiT + VAE 段）','ok');
}

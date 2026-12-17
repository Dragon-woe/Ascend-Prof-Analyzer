/* =====================================================================
   mindie-profiler 方法论（零依赖前端实现，只做解读辅助，不改任何耗时/收益口径）
   1) step_source 三态：native_marker / inferred_forwards / none
   2) variant 变体聚合：按 核名+shape+dtype 聚合逐算子
   3) phases 负载阶段：prefill / decode / ramp / plateau / tail
   4) A/B 可比性门禁：strict diff，先看结构可比性再看耗时差
   ===================================================================== */

/* 1) step_source：判定 step 边界的可信度来源 */
function stepSourceOf(A){
  const st=S.step;                 // step_trace_time.csv：msprof 原生 step 计时
  const nativeSteps=st&&st.markerCount>0;
  const inferred=A.steps&&A.steps.length>=2;
  let source='none',label='无 step 边界',reason='',reasonRaw='';
  if(inferred&&nativeSteps){
    source='inferred_forwards';label='推断 forward + 原生计时';
    reason='DiT step 边界来自 attention 锚点周期推断；step_trace_time.csv 提供原生逐 step 计时。两者步数需交叉核对。';
  }else if(inferred){
    source='inferred_forwards';label='仅识别出重复段';
    reason='当前采集没有有效的原生 Step 标记。Attention 重复段可能来自不同层或 VAE 模块，不能据此确定去噪步数。';
  }else if(nativeSteps){
    source='native_marker';label='原生 step 标记';
    reason='step_trace_time.csv 含原生 step 记录（native_marker），但算子明细里没有可推断的 attention 周期。';
  }else{
    reason='既没有原生 step 记录，也没有足够的 attention 锚点周期，无法界定 step 边界。';
  }
  return {source,label,reason,nativeSteps:!!nativeSteps,inferred:!!inferred,
    completeForwards:inferred?A.steps.length:(nativeSteps?st.markerCount:0),
    nativeStepCount:st?.markerCount||0};
}

/* 2) variant 聚合：按维度把逐算子聚成变体（mindie --group-by variant） */
function variantAgg(A,dim){
  dim=dim||variantDim;
  const parts=dim.split('+').map(s=>s.trim()).filter(Boolean);
  const want=k=>parts.includes(k);
  const st=A.store,ci=A.compIdx||[];
  const m=new Map();
  for(const i of ci){
    const ty=st.str[st.type[i]],co=st.str[st.core[i]];
    const sh=st.str[st.shape[i]]||'',dt=st.str[st.dtype[i]]||'';
    const kv={ty,core:co,shape:sh,dtype:dt};
    const key=parts.map(p=>kv[p]||'—').join(' | ');
    let a=m.get(key);
    if(!a){a={key,cnt:0,tot:0,max:0,min:Infinity,sCube:0,nCube:0,ty,core:co,shape:sh,dtype:dt};m.set(key,a);}
    const d=st.d[i];a.cnt++;a.tot+=d;if(d>a.max)a.max=d;if(d<a.min)a.min=d;
    if(st.cube[i]>=0){a.sCube+=st.cube[i];a.nCube++;}
  }
  const arr=[...m.values()].map(a=>({...a,avg:a.tot/a.cnt,cube:a.nCube?a.sCube/a.nCube:-1,min:a.min===Infinity?0:a.min}));
  arr.sort((x,y)=>y.tot-x.tot);
  const leading=arr.slice().filter(a=>a.cnt>=3).sort((x,y)=>y.avg-x.avg)[0]||arr[0]||null;
  return {dim,parts,groups:arr,top:arr.slice(0,40),leading};
}

/* 3) phases：从 step 耗时序列识别爬坡/稳态/收尾（mindie inventory --phases） */
function phaseDetect(A){
  const steps=A.steps||[];
  if(!steps.length)return {kind:'none',segs:[],note:'没有可识别的 DiT step 序列，无法判定负载阶段。'};
  const t=steps.map(s=>s.totUs/1e6);            // 每 step 耗时（秒）
  const n=t.length,med=median(t);
  const tol=0.12;                               // 相对中位数 12% 内视为稳态
  const cls=x=>!med?'plateau':(x>med*(1+tol)?'ramp':x<med*(1-tol)?'tail':'plateau');
  /* 合并连续同类 step 成段 */
  const segs=[];
  for(let i=0;i<n;i++){
    const c=cls(t[i]);
    if(segs.length&&segs[segs.length-1].kind===c){const g=segs[segs.length-1];g.to=i;g.steps.push(i);}
    else segs.push({kind:c,from:i,to:i,steps:[i]});
  }
  for(const g of segs){g.n=g.steps.length;g.avg=g.steps.reduce((a,i)=>a+t[i],0)/g.n;}
  /* 主导阶段 = 稳态段中步数最多的一段 = steady_decode_intervals */
  const plateau=segs.filter(g=>g.kind==='plateau').sort((a,b)=>b.n-a.n);
  const steady=plateau[0]||null;
  const hasRamp=segs.some(g=>g.kind==='ramp'&&g.from<n*0.5);
  const hasTail=segs.some(g=>g.kind==='tail'&&g.to>=n-2);
  const kind=n<3?'none':(hasRamp&&steady?'ramp+steady':hasTail&&steady?'steady+tail':steady?'plateau':hasRamp?'ramp':'mixed');
  const label={none:'样本不足',ramp:'爬坡',plateau:'稳态','ramp+steady':'先爬坡后稳态','steady+tail':'稳态后回落',mixed:'波动'}[kind]||kind;
  const cv=med?Math.sqrt(t.reduce((a,x)=>a+(x-med)*(x-med),0)/n)/med:0;
  return {kind,label,med,n,segs,steady,cv,t,
    note:`按每 step 耗时相对中位数（${fx(med,3)}s）±${tol*100}% 判定阶段；稳态段取连续 plateau 中最长的一段。`};
}

/* 4) A/B 可比性门禁（mindie compare --diff-mode strict） */
function snapMetrics(){
  const A=S.A;
  if(!A||!A.ok)return null;
  const sig=(A.types||[]).filter(t=>!t.isComm&&!t.isLaunch).map(t=>t.ty).sort().join(',');
  const vs=variantAgg(A,'ty+core+shape+dtype');
  const varSig=vs.groups.slice(0,60).map(g=>g.key+'×'+g.cnt).join('|');
  return {
    rank:A.rankName||'',label:'',
    spanS:A.spanUs/1e6,devS:A.devTotUs/1e6,
    steps:A.steps?A.steps.length:0,layers:A.layersPerStep||0,
    totalOps:A.totalOps||0,anchors:A.nAnchors||0,
    typeSig:sig,varSig,variantCount:vs.groups.length,
    exposedS:A.comm?A.comm.exposedUs/1e6:0,
    ts:Date.now(),
  };
}
function jaccard(a,b){
  const A=new Set(String(a||'').split(/[,|]/).filter(Boolean)),B=new Set(String(b||'').split(/[,|]/).filter(Boolean));
  if(!A.size&&!B.size)return 1;
  let inter=0;for(const x of A)if(B.has(x))inter++;
  return inter/(A.size+B.size-inter);
}
function compareGate(){
  const {A1,A2,B}=S.ab;
  if(!A1||!B)return {ready:false,reason:'至少需要 A1 与 B 两个快照'};
  const baseSnap=A2?{spanS:(A1.spanS+A2.spanS)/2,devS:(A1.devS+A2.devS)/2}:A1;
  const checks=[];
  const add=(k,ok,detail)=>checks.push({k,ok,detail});
  /* 结构可比性（strict）：step 数、层数、类型集合、变体集合 */
  add('推断重复段数',A1.steps===B.steps,`A1=${A1.steps} · B=${B.steps}`);
  if(A2)add('A1/A2 step 数一致',A1.steps===A2.steps,`A1=${A1.steps} · A2=${A2.steps}`);
  add('每 step attention 数',A1.layers===B.layers,`A1=${A1.layers} · B=${B.layers}`);
  const tj=jaccard(A1.typeSig,B.typeSig);
  add('算子类型集合',tj>=0.95,`Jaccard ${fx(tj,3)}（需 ≥0.95）`);
  const vj=jaccard(A1.varSig,B.varSig);
  add('variant 集合(shape/dtype)',vj>=0.9,`Jaccard ${fx(vj,3)}（需 ≥0.90）`);
  /* A/A 漂移：A1 vs A2 同一配置的自身波动 */
  const drift=A2?Math.abs(A1.devS-A2.devS):null;
  const driftPct=A2&&baseSnap.devS?drift/baseSnap.devS:null;
  const gain=baseSnap.devS-B.devS;              // 正数 = 省
  const gainS=baseSnap.spanS-B.spanS;
  const ratio=B.devS/baseSnap.devS;             // observed_ratio（<1 更快）
  const comparable=checks.every(c=>c.ok);
  let verdict,verdictCls;
  if(!comparable){verdict='不可比（not_comparable）：结构不一致，耗时差无意义';verdictCls='no';}
  else if(!A2){verdict='结构可比，但缺 A2 → 无 A/A 漂移基线，收益仅供参考';verdictCls='no';}
  else if(Math.abs(gain)<=3*drift){verdict=`结构可比，但 |收益| ${fx(Math.abs(gain),3)}s ≤ 3×漂移 ${fx(3*drift,3)}s → 判噪声`;verdictCls='no';}
  else{verdict=`结构可比且收益 ${fx(gain,3)}s > 3×漂移 → 可信（仍需确认同配置同卡组）`;verdictCls='ok';}
  return {ready:true,checks,comparable,drift,driftPct,gain,gainS,ratio,baseSnap,A1,A2,B,verdict,verdictCls};
}

/* ---------- 优化规则引擎 ---------- */

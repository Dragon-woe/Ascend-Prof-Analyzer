// FLOP-equivalent work in operations (multiply-add = 2). Never infer bytes
// from a pipeline busy ratio, or assign a dense cost to unknown sparsity.
function dimsList(s){
  return String(s||'').replace(/["'\[\]()]/g,'').split(';').map(t=>{
    if(!t.trim())return undefined;
    const a=t.trim().split(',').map(Number);
    return a.every(n=>Number.isSafeInteger(n)&&n>0)?a:null;
  });
}
function dtypeList(s){
  return String(s||'').replace(/["'\s]/g,'').toUpperCase().split(';').map(x=>x.replace(/^DT_/,''));
}
function dtypeSize(t){
  if(/^(BF16|BFLOAT16|HALF|FP16|FLOAT16|U?INT16)$/.test(t))return 2;
  if(/^(FLOAT|FLOAT32|FP32|U?INT32|HF32|TF32)$/.test(t))return 4;
  if(/^(DOUBLE|FLOAT64|U?INT64|COMPLEX64)$/.test(t))return 8;
  if(/^(BOOL|U?INT8|HIF8|FP8|FLOAT8.*)$/.test(t))return 1;
  if(/^(U?INT4|FP4|FLOAT4.*)$/.test(t))return .5;
  return 0;
}
function cubeType(t){
  if(/^(FLOAT8|FP8|HIF8)/.test(t))return 'FP8';
  if(/^(FP4|FLOAT4)/.test(t))return 'FP4';
  if(/^U?INT8$/.test(t))return 'INT8';
  if(/^(BF16|BFLOAT16)$/.test(t))return 'BF16';
  if(/^(FLOAT16|HALF|FP16)$/.test(t))return 'FP16';
  if(/^(FLOAT|FLOAT32|FP32|HF32|TF32)$/.test(t))return 'HF32';
  return '';
}
const elements=arr=>arr?.reduce((a,b)=>a*b,1)||0;
function tensorBytes(shapes,types){
  let bytes=0;
  for(let j=0;j<Math.max(shapes.length,types.length);j++){
    const t=types[j],s=shapes[j];
    if(s===undefined&&shapes.length>1)continue;
    if(!s||!dtypeSize(t))return null;
    bytes+=Math.ceil(elements(s)*dtypeSize(t));
  }
  return bytes>0&&Number.isSafeInteger(bytes)?bytes:null;
}
function inferTask(op,shape,dtype,outShape,outType,sparse=0){
  const inputs=dimsList(shape),outputs=dimsList(outShape),types=dtypeList(dtype);
  const [a,b,v]=inputs,c=outputs[0],precision=cubeType(types[0]);
  // Elementwise views may expose a backing allocation larger than the result.
  // Count at most one element per output for each operand. Slice reads its selected region.
  const ioInputs=inputs.slice();
  if(c&&/^(Add|Sub|Mul|RealDiv|Div|Cast|Exp|Sin|Cos|Sqrt|Square|Muls|Greater|LogicalOr|GreaterEqual|NanToNum|Slice|AsStrided|ViewCopy)$/i.test(op)){
    const limited=/^(Slice|AsStrided|ViewCopy)$/i.test(op)?1:ioInputs.length;
    for(let i=0;i<limited;i++)if(elements(ioInputs[i])>elements(c))ioInputs[i]=c;
  }
  const read=tensorBytes(ioInputs,types),write=tensorBytes(outputs,dtypeList(outType));
  const bytes=read!=null&&write!=null?read+write:null;
  let work=0,method='未计入';
  if(/matmul|gemm|^bmm/i.test(op)&&a?.length>=2&&b?.length>=2){
    // Resolve transposed operands using the output. Packed NZ weights can
    // occupy four dimensions, so take N from the result, not the last tile.
    const m=c?.at(-2)??a.at(-2),n=c?.at(-1);
    const k=a.at(-2)===m?a.at(-1):a.at(-1)===m?a.at(-2):0;
    const valid=(b.at(-2)===k&&b.at(-1)===n)||(b.at(-1)===k&&b.at(-2)===n);
    if(k&&n&&(valid||(b.length===4&&a.length===2&&elements(b)===k*n))){
      work=2*elements(c)*k;method='GEMM';
    }else if(!c&&a.length===2&&b.length===2&&a[1]===b[0]){
      work=2*a[0]*a[1]*b[1];method='GEMM · 默认 NN';
    }
  }else if(/attention/i.test(op)&&a?.length===4&&b?.length===4&&v?.length===4){
    const density=/sparse/i.test(op)?sparse:1;
    if(a[0]===b[0]&&a[3]===b[3]&&b[2]===v[2]&&a[1]%b[1]===0&&density>0){
      work=2*a[0]*a[1]*a[2]*b[2]*(a[3]+v[3])*density;
      method=density===1?'Attention · BNSD':'稀疏 Attention';
    }else if(!density)method='缺稀疏保留率';
  }else if(/^FlashAttentionScore$/i.test(op)&&a?.length===3&&b?.length===3&&v?.length===3&&
           a[0]===b[0]&&b[0]===v[0]&&a[2]===b[2]&&elements(inputs[8])===1&&elements(inputs[9])===1){
    work=2*a[0]*a[1]*b[0]*(a[2]+v[2]);method='Attention · 单序列 TND';
  }else if(/^conv[23]d/i.test(op)&&a&&b&&c&&a.length===b.length&&b.length===c.length&&b[0]===c[1]){
    work=2*elements(c)*elements(b.slice(1));method='卷积 · OI…';
  }
  return {work:Number.isSafeInteger(Math.round(work))&&work>0?work:null,precision,method,bytes};
}
const positive=n=>Number.isFinite(+n)&&+n>0?+n:null;
function utilOptions(det,metadata){
  const device=identifyDevice(det,metadata);
  return {device,id:device.id,unit:'binary',duration:'span',precision:'mixed',sparse:'',model:'',traffic:'',seconds:'',peaks:{},bandwidth:''};
}
function utilTask(st,i,cache,sparse){
  const extra=st.io?.[i]||{};
  const key=[st.type[i],st.shape[i],st.dtype[i],extra.outShape,extra.outType].join('|');
  if(!cache.has(key))cache.set(key,inferTask(st.get(i,'type'),st.get(i,'shape'),st.get(i,'dtype'),extra.outShape,extra.outType,sparse));
  return cache.get(key);
}
function utilizationGroup(op,precision,method){
  return {op,precision,method,n:0,us:0,work:0,ideal:0,logical:0,logicalN:0,measured:0,measuredN:0};
}
function addUtilTask(r,duration,ops,ideal,logical,measured){
  r.n++;r.us+=duration;
  if(ops)r.work+=ops;
  r.ideal+=ideal;
  if(logical!=null){r.logical+=logical;r.logicalN++;}
  if(measured!=null){r.measured+=measured;r.measuredN++;}
}
function computeUtil(A,opt,detail=false){
  const st=A.store,profile=DEVICE_PROFILES.find(d=>d.id===opt.id);
  const peaks={...profile?.peaks};
  for(const [k,v] of Object.entries(opt.peaks))if(v!=='')peaks[k]=positive(v);
  const bw=positive(opt.bandwidth)||((profile?.tib||0)*(opt.unit==='binary'?2**40:1e12)/1e9);
  const phase=A.wall?.phases?.[Number(opt.duration)];
  const windowUs=phase?phase.d:opt.duration==='busy'?A.busyUs:opt.duration==='custom'?positive(opt.seconds)*1e6:A.spanUs;
  const seconds=windowUs/1e6;
  const groups=new Map(),variants=new Map(),cores=new Map();
  let total=0,us=0,work=0,ideal=0,measured=0,measuredN=0,logical=0,logicalN=0,logicalUs=0,coveredUs=0,workN=0,unsupported=0;
  const sparse=positive(opt.sparse)<=100?Number(opt.sparse)/100:0;
  if(A.workCache?.sparse!==sparse)A.workCache={sparse,values:new Map()};
  const cache=A.workCache.values;
  for(const i of A.compIdx){
    if(phase&&(st.t[i]<phase.s||st.t[i]>=phase.e))continue;
    const op=st.get(i,'type'),extra=st.io?.[i]||{};
    const est=utilTask(st,i,cache,sparse),ops=positive(extra.flops)||est.work;
    const precision=opt.precision==='mixed'?est.precision:opt.precision;
    const peak=peaks[precision],duration=st.d[i];
    total++;us+=duration;
    const measuredBytes=Number.isFinite(extra.hbm)&&extra.hbm>=0?extra.hbm:null;
    const method=positive(extra.flops)?'采集 FLOPs':est.method;
    const id=[op,precision,method,est.bytes!=null].join('|');
    let r=groups.get(id);
    if(!r){
      r=utilizationGroup(op,precision,method);
      groups.set(id,r);
    }
    const t=ops&&peak>0?ops/1e12/peak:0;
    if(t){ideal+=t;work+=ops;coveredUs+=duration;workN++;}
    else if(ops)unsupported++;
    if(est.bytes!=null){logical+=est.bytes;logicalN++;logicalUs+=duration;}
    if(measuredBytes!=null){measured+=measuredBytes;measuredN++;}
    addUtilTask(r,duration,ops,t,est.bytes,measuredBytes);
    if(detail){
      const core=st.get(i,'core')||'未知';
      if(!cores.has(core))cores.set(core,{core,n:0,us:0});
      const c=cores.get(core);c.n++;c.us+=duration;
      // Keep the actual input types separate even when a common peak is selected.
      const key=JSON.stringify([st.type[i],st.name[i],st.core[i],st.shape[i],st.dtype[i],extra.outShape,extra.outType]);
      let v=variants.get(key);
      if(!v){
        v={...utilizationGroup(op,precision,method),key,index:variants.size,core,
          name:st.get(i,'name'),shape:st.get(i,'shape'),dtype:st.get(i,'dtype'),
          outShape:extra.outShape||'',outType:extra.outType||'',indices:[],withOps:0};
        variants.set(key,v);
      }
      if(method!==v.method)v.method='多种计算口径';
      if(ops)v.withOps++;
      v.indices.push(i);
      addUtilTask(v,duration,ops,t,est.bytes,measuredBytes);
    }
  }
  const manualWork=positive(opt.model),manualTraffic=positive(opt.traffic);
  const full=total>0&&measuredN===total;
  const measuredMode=full&&!manualTraffic;
  const bytes=manualTraffic?manualTraffic*1e9:full?measured:logicalN?logical:null;
  const ref=opt.precision==='mixed'?'BF16':opt.precision;
  const idealSec=manualWork?(peaks[ref]?manualWork/peaks[ref]:null):workN?ideal:null;
  const mfu=seconds>0&&idealSec!=null?100*idealSec/seconds:null;
  const mbu=seconds>0&&bytes!=null&&bw>0?100*bytes/1e9/bw/seconds:null;
  const rows=[...groups.values()].sort((a,b)=>b.us-a.us);
  const shapes=[...variants.values()];
  for(const v of shapes){
    const d=v.indices.map(i=>st.d[i]).sort((a,b)=>a-b);
    v.min=d[0];v.avg=v.us/v.n;v.max=d[v.n-1];
    v.p50=d[Math.ceil(v.n*.5)-1];v.p95=d[Math.ceil(v.n*.95)-1];
  }
  return {shapes,cores:[...cores.values()],profile,peaks,bw,ref,seconds,mfu,mbu,total,us,work,idealSec,bytes,rows,measuredN,logicalN,workN,
    unsupported,manualWork,manualTraffic,full,measuredMode,coveredUs,logicalUs,
    mLabel:manualWork?'模型计算量 · 手填':'等效估算 · 已覆盖任务',
    bLabel:manualTraffic?'手填流量':full?'任务 HBM 字节':'逻辑 I/O 估算'};
}

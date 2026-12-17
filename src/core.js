'use strict';
/* =====================================================================
   PART 1 — 基础设施：工具 / 流式 CSV / 算子仓库 / 文件摄取
   ===================================================================== */
const $=(s,r=document)=>r.querySelector(s);
const $$=(s,r=document)=>Array.from(r.querySelectorAll(s));
const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const num=s=>{if(s==null)return NaN;const t=String(s).trim();if(!t||t==='N/A')return NaN;return parseFloat(t);};
const num0=s=>{const v=num(s);return isFinite(v)?v:0;};
const fx=(v,d=2)=>isFinite(v)?v.toFixed(d):'—';
const fi=v=>isFinite(v)?Math.round(v).toLocaleString('en-US'):'—';
const fU=us=>!isFinite(us)?'—':us>=1e6?(us/1e6).toFixed(2)+'s':us>=1000?(us/1000).toFixed(2)+'ms':us.toFixed(1)+'µs';
const fS=us=>!isFinite(us)?'—':(us/1e6).toFixed(2);
const fMs=us=>!isFinite(us)?'—':(us/1000).toFixed(3);
const pct=(a,b)=>b>0?(a/b*100).toFixed(1):'0.0';
const sum=a=>{let s=0;for(let i=0;i<a.length;i++)s+=a[i];return s;};
const median=a=>{if(!a||!a.length)return 0;const s=a.slice().sort((x,y)=>x-y);const m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2;};

function toast(html,kind=''){
  const w=$('#toast'),d=document.createElement('div');
  d.className='toast '+kind;d.innerHTML=html;w.appendChild(d);
  setTimeout(()=>{d.style.opacity='0';d.style.transition='.3s';setTimeout(()=>d.remove(),320);},4600);
}
function progress(p){
  const b=$('#prog i');
  if(p==null){b.style.width='0';return;}
  b.style.width=(clamp(p,0,1)*100)+'%';
}

/* ---------- 算子分类 ---------- */
const CAT_RULES=[
  ['comm',/hcom|hccl|notify|alltoall|allreduce|allgather|reduce_?scatter/i],
  ['attention',/attention|flashattention|fusedinfer|promptflash|scaleddotproduct/i],
  ['conv',/conv[0-9d]|convolution|deconv|upsample|interpolate|resize/i],
  ['matmul',/matmul|gemm|bmm/i],
  ['fused',/^_indexed|^_rms_norm_indexed|sigmoid_mul|fused/i],
  ['rope',/rotaryposition|rope/i],
  ['quant',/quant|dequant/i],
  ['norm',/rmsnorm|layernorm|lpnorm|groupnorm|reduce(mean|sum|max|all|any|min)|softmax/i],
  ['move',/transpose|slice|concat|cast|tensormove|asstrided|padv3|viewcopy|copy|pack|gather|scatter|broadcastto|tile|reverse|flip|reshape|permute|expand|squeeze|unsqueeze|select|indexput|nonzero|where|pad/i],
  ['elem',/mul|add|sub|div|realdiv|exp|sin|cos|swish|silu|swiglu|greaterequal|greater|less|equal|logical|topk|clip|nan|zeroslike|oneslike|range|triu|fill|isfinite|reciprocal|square|maskedfill|index|abs|pow|sqrt|neg|erf|gelu|relu|sigmoid|tanh|max|min/i],
];
const CATS={
  attention:{n:'Attention',c:'#22d3ee'}, matmul:{n:'MatMul / 量化GEMM',c:'#a78bfa'},
  conv:{n:'Conv / 上下采样',c:'#f472b6'}, quant:{n:'Quant',c:'#fbbf24'},
  rope:{n:'RoPE',c:'#34d399'}, norm:{n:'Norm / Reduce',c:'#60a5fa'},
  move:{n:'搬运 / 布局',c:'#fb7185'}, elem:{n:'逐元素',c:'#94a3b8'},
  fused:{n:'已融合 Kernel',c:'#2dd4bf'}, comm:{n:'通信',c:'#f59e0b'},
  launch:{n:'通信 launch（AI_CPU）',c:'#c084fc'},
  other:{n:'其他',c:'#64748b'},
};
const NON_DEV=['comm','launch'];
const CAT_KEYS=Object.keys(CATS);
function classify(type,name){
  for(const [k,re] of CAT_RULES) if(re.test(type||'')) return k;
  for(const [k,re] of CAT_RULES) if(re.test(name||'')) return k;
  return 'other';
}

/* ---------- 算子仓库（列式存储，省内存） ---------- */
class OpStore{
  constructor(cap=1<<15){
    this.n=0;this.cap=cap;
    this.t=new Float64Array(cap);this.d=new Float64Array(cap);this.w=new Float64Array(cap);
    this.type=new Int32Array(cap);this.name=new Int32Array(cap);this.core=new Int32Array(cap);
    this.stream=new Int32Array(cap);this.shape=new Int32Array(cap);this.dtype=new Int32Array(cap);
    this.cube=new Float32Array(cap);this.mac=new Float32Array(cap);this.mte2=new Float32Array(cap);
    this.io=[];this.str=[];this.map=new Map();
  }
  sid(s){let i=this.map.get(s);if(i===undefined){i=this.str.length;this.str.push(s);this.map.set(s,i);}return i;}
  grow(){
    const c=this.cap*2,g=a=>{const b=new a.constructor(c);b.set(a);return b;};
    this.t=g(this.t);this.d=g(this.d);this.w=g(this.w);this.type=g(this.type);this.name=g(this.name);
    this.core=g(this.core);this.stream=g(this.stream);this.shape=g(this.shape);this.dtype=g(this.dtype);
    this.cube=g(this.cube);this.mac=g(this.mac);this.mte2=g(this.mte2);this.cap=c;
  }
  push(t,d,w,ty,nm,co,st,sh,dt,cu,mc,m2){
    if(this.n>=this.cap)this.grow();
    const i=this.n++;
    this.t[i]=t;this.d[i]=d;this.w[i]=w;
    this.type[i]=this.sid(ty);this.name[i]=this.sid(nm);this.core[i]=this.sid(co);
    this.stream[i]=this.sid(st);this.shape[i]=this.sid(sh);this.dtype[i]=this.sid(dt);
    this.cube[i]=cu;this.mac[i]=mc;this.mte2[i]=m2;
  }
  get(i,k){return this.str[this[k][i]];}
}

/* ---------- 全局状态 ---------- */
const S={
  files:[],          // {name,path,size,kind,rows}
  details:[],        // {name,rank,store}
  opstat:[],apistat:[],commstat:[],step:null,
  commFiles:[],stepFiles:[],devices:[],
  trace:null,        // {comm:[],host:[]}
  stack:null,        // 带栈解析：{frames:[{file,line,fn,mod}],mods:[...],source}
  db:null,databases:[],dbErrors:[],
  pmu:[],            // PMU 原始指标（从 db 导出）：{name,op,shape,dtype,count,totUs,avgUs,m:{metric:val}}
  opstack:[],        // 算子->源码帧映射（从 db 导出）：{name,frame,hits,biz}
  A:null,            // 分析结果
  ab:{A1:null,A2:null,B:null},// A/B 门禁三槽位快照（A1/A2 同配置，B 候选；对齐交错 A/B/A 口径）
  cur:'import',
};
/* mindie-profiler 方法论开关（纯前端分析，不改任何耗时/收益口径） */
let variantDim='ty+core+shape+dtype';   // variant 聚合维度
let phaseShow='step';                    // phases 展示粒度

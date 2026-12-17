import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const code=['core','analyzer/hardware','analyzer/utilization','components/shape-detail'].map(f=>readFileSync('src/'+f+'.js','utf8')).join('\n');
const {inferTask,deviceChoice,computeUtil,identifyDevice,utilOptions,OpStore,coreShares,rowRatios,callNumbers,targetResult}=runInNewContext(
  code+'\n;({inferTask,deviceChoice,computeUtil,identifyDevice,utilOptions,OpStore,coreShares,rowRatios,callNumbers,targetResult})');
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8, String(a)+' vs '+b);

test('Hardware detection uses the selected trace directory and the Cube rate',()=>{
  const detail={store:{},path:'set/rank2/ASCEND_PROFILER_OUTPUT/kernel_details.csv',db:{hardware:{id:0,name:'Ascend950'}}};
  const meta=[{id:0,path:'set/rank1/PROF_B/device_0/info.json.0',cores:32},{id:0,path:'set/rank2/PROF_A/device_0/info.json.0',cores:28}];
  assert.equal(identifyDevice(detail,meta).id,'ATLAS_350_425T_112G');
  assert.equal(deviceChoice('Ascend950DT',32).id,'ATLAS_850E_486T_96G');
  assert.equal(deviceChoice('unknown',28).id,'');
  assert.equal(deviceChoice('Ascend910_9391',24).id,'ATLAS_800_A3_752T_128G_DIE');
  assert.equal(deviceChoice('ATLAS_850_486T_128G_ROCE').id,'ATLAS_850_486T_128G');
});

test('GEMM handles transposed and packed weights without multiplying by tile sizes twice',()=>{
  const r=inferTask('MatMulV3','"4,8;6,8"','DT_BF16;DT_BF16','4,6','DT_BF16');
  assert.equal(r.work,384);assert.equal(r.bytes,208);
  const p=inferTask('QuantBatchMatmulV3','4,32;2,2,16,32','DT_FLOAT8_E4M3FN;DT_FLOAT8_E4M3FN','4,64','BF16');
  assert.equal(p.work,16384);assert.equal(p.precision,'FP8');
  assert.equal(inferTask('MatMulV3','4,8;7,6','FLOAT;FLOAT','4,6','FLOAT').work,null);
});
test('Dense and sparse attention are distinguished and optional slots do not count',()=>{
  const args=['1,2,8,4;1,1,8,4;1,1,8,4;;','FLOAT16;FLOAT16;FLOAT16;BOOL;FLOAT','1,2,8,4;','FLOAT16;FLOAT'];
  const dense=inferTask('FlashAttentionScore',...args);
  assert.equal(dense.work,2048);assert.equal(dense.bytes,384);
  assert.equal(inferTask('BlockSparseAttention',...args).work,null);
  assert.equal(inferTask('BlockSparseAttention',...args,.25).work,512);
  assert.equal(inferTask('Add','-1;4','FLOAT;FLOAT','4','FLOAT').bytes,null);
  assert.equal(inferTask('Slice','4096','FLOAT','64','FLOAT').bytes,512);
});
function inputs(){
  const store=new OpStore(1);
  for(const t of ['BF16','INT8'])store.push(0,1,0,'MatMul','mm','AI_CORE','1','4,8;8,6',t+';'+t,-1,-1,-1);
  store.io=[{flops:189e12,hbm:300e9},{flops:378e12,hbm:400e9}];
  store.chip='ATLAS_350_425T_112G';
  const opts=utilOptions({store,path:'test'},[]);
  return [{store,spanUs:2e6,busyUs:1e6,compIdx:[0,1]},opts];
}
test('Mixed precision is normalized per task, measured bytes win, no rank scaling',()=>{
  const [a,o]=inputs();
  const r=computeUtil(a,{...o,unit:'decimal'});
  near(r.mfu,50);near(r.mbu,25);assert.equal(r.measuredMode,true);
  near(computeUtil(a,o).bw,1.4*2**40/1e9);
  near(computeUtil(a,{...o,duration:'busy'}).mfu,100);
  near(computeUtil(a,{...o,duration:'custom',seconds:'1',model:'189',traffic:'100',bandwidth:'200'}).mbu,50);
});
test('Missing peak or incomplete traffic must not become measured utilization',()=>{
  const [a,o]=inputs();a.store.io[0].hbm=null;
  const r=computeUtil(a,o);assert.equal(r.measuredMode,false);assert.equal(r.mbu,null);
  assert.equal(computeUtil(a,{...o,id:''}).mfu,null);
  assert.equal(computeUtil(a,{...o,duration:'custom',seconds:''}).mfu,null);
});

test('Shape drilldown preserves actual work, precision, percentiles and individual calls',()=>{
  const store=new OpStore(2);
  function add(d,dtype,core,output,work){
    store.io.push({outShape:output,outType:'BF16',flops:work,hbm:1e4});
    store.push(store.n*50,d,0,'MatMul','kernel',core,'1','4,8;8,6',dtype,-1,-1,-1);
  }
  add(10,'BF16','AI_CORE','4,6',1e9);
  add(30,'BF16','AI_CORE','4,6',2e9);
  add(20,'BF16','AI_CORE','4,2',1e9);
  add(25,'BF16','MIX_AIC','4,6',1e9);
  add(50,'FP16','AI_CORE','4,6',1e9);
  const a={store,spanUs:250,busyUs:135,compIdx:[0,1,2,3,4],wall:{phases:[{s:50,e:150,d:100}]}};
  const opt={...utilOptions({store,path:'test'},[]),id:'ATLAS_350_425T_112G',precision:'BF16'};
  const r=computeUtil(a,opt,true);
  a.util={result:r};
  assert.equal(r.shapes.length,4);
  assert.equal(r.rows.length,1);
  const v=r.shapes[0];
  assert.deepEqual([v.n,v.min,v.avg,v.p50,v.p95,v.max],[2,10,20,10,30,30]);
  assert.deepEqual(Array.from(v.indices),[0,1]);
  assert.equal(targetResult(v,30),'达标');
  assert.equal(targetResult(v,29),'超时');
  assert.equal(targetResult(v,null),'未设目标');
  const first=callNumbers(a,v,0),second=callNumbers(a,v,1);
  near(rowRatios(v,r).mfu,(first.mfu*10+second.mfu*30)/40);
  near(rowRatios(v,r).mbu,(first.mbu*10+second.mbu*30)/40);
  assert.equal(computeUtil(a,{...opt,duration:'0'},true).total,2);
  assert.equal(coreShares(store,a.compIdx).rows.find(c=>c.core==='MIX_AIC').us,25);
});

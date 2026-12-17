import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const files=['core','analyzer/hardware','analyzer/utilization','parser/import','analyzer/intervals','analyzer/profile','analyzer/structure','analyzer/findings','demo'];
const code=files.map(file=>readFileSync('src/'+file+'.js','utf8')).join('\n');
const evaluate=script=>runInNewContext(code+'\n'+script,{renderAll(){},go(){},setTimeout(){},document:{querySelector(){return {}}}});
test('Concurrent communication is counted once, even out of order',()=>{
 const result=evaluate(`
 const st=new OpStore();
 for(const [s,d,c] of [[12,10,1],[1,10,0],[10,10,1],[25,5,0]])
   st.push(s,d,0,c?'hcom_test':'Add','op',c?'COMMUNICATION':'AI_CORE','1','','',-1,-1,-1);
 S.details=[{store:st,path:'test',name:'test'}];pickPrimary();
 const a=analyze();[a.spanUs,a.busyUs,a.comm.totalUs,a.comm.hiddenUs,a.comm.exposedUs,a.freeUs]`);
 assert.deepEqual(Array.from(result),[29,15,12,1,11,3]);
});
test('Synthetic PMU rows and per-task mappings agree',()=>{
 assert.equal(evaluate(`let pmuFilter,opstackFilter;const TL={};toast=()=>{};loadDemo();
 S.pmu.length>0&&sum(S.pmu.map(r=>r.count))===S.A.nComp&&sum(S.opstack.map(r=>r.hits))===S.A.nComp`),true);
});
test('Archive rules keep profiler DBs and skip unrelated files',()=>{
 assert.equal(evaluate(`wantEntry("rank0/ascend_pytorch_profiler_0.db")&&!wantEntry("analysis.db")&&entryLimit("ascend_pytorch_profiler_0.db")>512*1024**2`),true);
});
test('Offline build has embedded SQLite and no capture payload',()=>{
 const file=readFileSync('dist/prof-analyzer.html','utf8');
 assert.match(file,/id="sql-wasm">AGFzb/);
 assert.match(file,/connect-src 'none'/);
 assert.doesNotMatch(file,/id="profile-data"|<script[^>]+src=|<iframe/i);
});

test('Dropped folders scan nested children and all directory batches',async()=>{
 const rows=await evaluate(`
 const file={isFile:true,name:'kernel_details.csv',fullPath:'/run/rank_2/kernel_details.csv',file:ok=>ok({name:'kernel_details.csv'})};
 const dir=child=>({isDirectory:true,createReader(){
   const batches=[[{isFile:true,name:'ignored.dat'}],[child],[]];
   return {readEntries:ok=>ok(batches.shift())};
 }});
 let entry=file;
 for(let i=0;i<10;i++)entry=dir(entry);
 filesFromDataTransfer({items:[{webkitGetAsEntry:()=>entry}]})`);
 assert.equal(rows.length,1);
 assert.equal(rows[0].path,'/run/rank_2/kernel_details.csv');
});

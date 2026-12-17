import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { Script } from 'node:vm';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const read = file => readFileSync(file,'utf8').replace(/\r\n/g,'\n');
const modules = [
  'core','analyzer/hardware','analyzer/utilization','parser/import','analyzer/intervals','components/host',
  'analyzer/profile','analyzer/structure','analyzer/findings',
  'components/overview','components/util-windows','components/shape-detail','components/shape-calls','components/utilization','components/structure','pmu/metrics',
  'components/operators','components/comparison','timeline/canvas',
  'demo','export','app'
];
const slots = {
  STYLE: read('src/components/style.css'),
  LICENSE: 'sql.js '+read('vendor/sql.js.LICENSE'),
  ENGINE: read('vendor/sql-wasm.js'),
  WASM: readFileSync('vendor/sql-wasm.wasm').toString('base64'),
  WORKER: read('src/parser/sqlite-worker.js'),
  APP: modules.map(name=>read('src/'+name+'.js')).join('\n')
};
new Script(slots.APP);
new Script(slots.ENGINE+'\n'+slots.WORKER);
if(!WebAssembly.validate(Buffer.from(slots.WASM,'base64')))throw Error('Invalid SQLite WASM');
const html=read('src/components/page.html').replace(/\{\{(\w+)\}\}/g,(_,key)=>{
  if(!Object.hasOwn(slots,key))throw Error(key);
  return slots[key];
});
if(html.includes('id="profile-data"'))throw Error('Refusing to bundle a profile snapshot');
mkdirSync('dist',{recursive:true});
writeFileSync('dist/prof-analyzer.html',html);

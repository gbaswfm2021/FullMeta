// Run from a full checkout with --import ./tests/resolve.mjs. Trusted plugins only.
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,cpSync,copyFileSync,readFileSync,readdirSync,rmSync,unlinkSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join,dirname,resolve,basename} from 'node:path';
import {Worker} from 'node:worker_threads';
import {createHash} from 'node:crypto';
import {createSchemaBasedProject} from '@fullmeta/module/application/task-initializer.js';
import {operatorFile} from '../scalar/operators.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const read=f=>JSON.parse(readFileSync(f,'utf8'));
const source=process.argv[2];
if(!source)throw Error('Supply a trusted plugin JSON path');
const spec=read(source),name=basename(source),operator=operatorFile(spec);
assert.match(name,/^[a-zA-Z0-9_-]+\.json$/);
if(operator)assert.equal(name,spec.operator+'.json','Filename must match operator ID');
const scratch=resolve(root,'../../../.scratch');
mkdirSync(scratch,{recursive:true});
const dir=mkdtempSync(join(scratch,'plugin-check-'));
const url=f=>pathToFileURL(join(dir,f)).href;
const folder=join(dir,'scalar/scenarios');
const files=()=>readdirSync(dir,{recursive:true,withFileTypes:true}).filter(f=>f.isFile())
  .map(f=>join(f.parentPath,f.name)).sort();
const hashes=()=>new Map(files().map(f=>[f,createHash('sha256').update(readFileSync(f)).digest('hex')]));
const names=[name,...operator?[operator]:[]];
const install=f=>copyFileSync(join(dirname(source),f),join(folder,f),1);
async function run(model,catalog){
  const worker=new Worker(`
    const {parentPort,workerData}=require('node:worker_threads');
    globalThis.self={postMessage:v=>parentPort.postMessage(v)};
    import(workerData.url).then(()=>self.onmessage({data:workerData.data}));
  `,{eval:true,execArgv:[],workerData:{url:url('scalar/worker.js'),data:{model,catalog}}});
  try{
    return await new Promise((ok,fail)=>{
      worker.once('error',fail);
      worker.once('exit',code=>fail(Error('Worker ended without a result ('+code+')')));
      worker.on('message',m=>{if(m.error)fail(Error(m.error));else if(m.result)ok(m.result);});
    });
  }finally{await worker.terminate();}
}
try{
  for(const f of ['definition-policy.json','scalar','acoustic','data','js','rcwa-rust/src/scenarios'])
    cpSync(join(root,f),join(dir,f),{recursive:true,filter:p=>p!==join(root,'scalar/templates')});
  copyFileSync(join(root,'../rcwa.method'),join(dir,'rcwa.method'));
  const {discoverScenarios}=await import(url('scalar/discovery.js'));
  const {planarCatalog}=await import(url('scalar/model.js'));
  const {loadScenarios}=await import(url('js/profiles.js'));
  const {creationChoices,createFromChoice}=await import(url('js/launcher.js'));
  const {csvLines}=await import(url('scalar/view.js'));
  async function inspect(){
    const {catalog,warnings}=await discoverScenarios(async u=>({ok:true,json:async()=>
      u.pathname.endsWith('/api/workspace/files')?{files:readdirSync(folder).map(name=>({name}))}:read(fileURLToPath(u))}));
    const modes=await loadScenarios(f=>read(join(dir,'rcwa-rust/src/scenarios',f)));
    for(const p of modes.filter(p=>p.branch===3))p.catalog=p.dimension===2?planarCatalog(catalog):catalog;
    return {modes,choices:creationChoices(modes),warnings,catalog};
  }
  // A checked-in example may also have been installed by the user.
  // Omit only byte-identical copies in the disposable baseline.
  for(const f of names)if(readdirSync(folder).includes(f)){
    assert.ok(readFileSync(join(folder,f)).equals(readFileSync(join(dirname(source),f))),
      'A different plugin already owns '+f);
    unlinkSync(join(folder,f));
  }
  const before=hashes(),base=await inspect();
  assert.deepEqual(base.warnings,[]);
  assert.ok(!base.catalog.some(s=>s.ui.name===spec.ui.name),'Choose a new ui.name or use a clean checkout');
  install(name);
  if(operator){
    const partial=await inspect();
    assert.deepEqual(partial.catalog,base.catalog);
    assert.ok(partial.warnings.some(s=>s.includes(operator)),partial.warnings.join());
    install(operator);
  }
  const {choices,modes,warnings}=await inspect();
  assert.deepEqual(warnings,[]);
  const added=choices.filter(c=>c.wave===spec.ui.name);
  assert.deepEqual(choices.filter(c=>c.wave!==spec.ui.name),base.choices,'Existing menu changed');
  assert.deepEqual(added.map(c=>c.dimension),spec.planar?[1,2]:[1],'Expected visible launcher entries');
  const active=hashes();
  for(const [f,v] of before)assert.equal(active.get(f),v,f);
  assert.deepEqual(files().filter(f=>!before.has(f)),names.map(f=>join(folder,f)).sort());
  const results=[];
  for(const c of added){
    const draft=createFromChoice(choices,read(join(dir,'rcwa.method')),modes,createSchemaBasedProject,
      {profileId:c.id,projectId:'plugin_check'});
    const {model}=JSON.parse(JSON.stringify(draft));
    assert.equal(model.study.activeWave,spec.ui.name);
    const catalog=modes.find(m=>m.id===c.profileId).catalog;
    const result=await run(model,catalog);
    const [head,...rows]=csvLines(result);
    assert.ok(rows.length&&rows.every(row=>row.split(',').length===head.split(',').length));
    const {R,T,absorption}=result.samples[0];
    assert.ok([R,T,absorption].every(Number.isFinite));
    results.push({dimension:c.dimension,R,T,absorption,rows:rows.length});
  }
  for(const f of names)unlinkSync(join(folder,f));
  const restored=await inspect();
  assert.deepEqual(restored.choices,base.choices);
  assert.deepEqual(restored.catalog,base.catalog);
  assert.deepEqual(hashes(),before);
  console.log(JSON.stringify({files:names,menu:[base.choices.length,choices.length,restored.choices.length],results}));
}finally{
  if(dirname(dir)===scratch&&basename(dir).startsWith('plugin-check-'))rmSync(dir,{recursive:true,force:true});
}

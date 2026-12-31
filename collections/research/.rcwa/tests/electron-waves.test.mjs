import {workflowTree} from '../js/workflow.js';
import {parameterHint} from '../js/parameter-visibility.js';
import {dimensions} from '../js/dimensions.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createSchemaBasedProject} from '@fullmeta/module/application/task-initializer.js';
import {loadScenarios,identifyProfile} from '../js/profiles.js';
import {creationChoices,createFromChoice} from '../js/launcher.js';
import {discoverScenarios} from '../scalar/discovery.js';
import {catalogOf,planarCatalog,solveModel} from '../scalar/model.js';
import {bindOperator,operatorFile} from '../scalar/operators.mjs';
import {runStudy} from '../scalar/study.js';
import {csvLines} from '../scalar/view.js';

const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url)));
const declaration=read('../../rcwa.method');
const names=readdirSync(new URL('../scalar/scenarios/',import.meta.url));
const wave='Electron matter waves';
const installed=async files=>discoverScenarios(async url=>{
  const f=url.pathname.split('/').at(-1);
  const page=Number(url.searchParams.get('offset'));
  return {ok:true,json:async()=>f==='files'?
    {files:files.slice(page,page+3).map(name=>({name})),nextOffset:page+3<files.length?page+3:null}:
    read('../scalar/scenarios/'+f)};
});
const {catalog,warnings}=await installed(names);
const modes=await loadScenarios(f=>read('../rcwa-rust/src/scenarios/'+f));
for(const m of modes.filter(m=>m.branch===3))m.catalog=m.dimension===2?planarCatalog(catalog):catalog;
const options=creationChoices(modes);
function draft(dim){
  const c=options.find(c=>c.wave===wave&&c.dimension===dim);
  const doc=createFromChoice(options,declaration,modes,createSchemaBasedProject,{profileId:c.id,projectId:'matter_test'});
  assert.equal(identifyProfile(doc),dim===1?'scalar-1d':'vector-2d');
  return JSON.parse(JSON.stringify(doc.model));
}
const list=d=>modes.find(m=>m.dimension===d&&m.branch===3).catalog;
const bound=await Promise.all([1,2].map(d=>Promise.all(list(d).map(bindOperator))));
function solve(d,m){return runStudy(m,bound[d-1]);}
function close(a,b,tol=1e-9){assert.ok(Math.abs(a-b)<tol,a+' vs '+b);}

test('Two installed files add both launcher choices, missing companion isolated, old tasks unchanged',async()=>{
  assert.deepEqual(warnings,[]);
  const base=names.filter(s=>!s.startsWith('matter.'));
  const old=await installed(base);
  const missing=await installed([...base,'matter.json']);
  assert.deepEqual(missing.catalog,old.catalog);
  assert.match(missing.warnings.join(' '),/matter.operator.mjs/);
  assert.deepEqual(catalog.filter(s=>s.ui.name!==wave),old.catalog);
  assert.deepEqual(options.filter(c=>c.wave===wave).map(c=>c.dimension),[1,2]);
  const legacy=read('../examples/tio2-pillar/rcwa.json').model;
  legacy.study.order=legacy.study.orderY=1;
  assert.deepEqual(solveModel(legacy,planarCatalog(old.catalog)),solveModel(legacy,list(2)));
  for(const d of [1,2]){
    const m=draft(d);
    assert.equal(m.study.activeWave,wave);
    assert.equal(m.electron.frequency,50);
    assert.equal(m.electron.periodY,d===2?4.5:undefined);
    assert.throws(()=>solveModel(m,list(d)),/Bind/);
    const s=solve(d,m).samples[0];
    close(s.R+s.T,1);
  }
});

test('Scenario drives energy, azimuth and physical length controls',()=>{
  const model=draft(2),profile=modes.find(p=>p.id==='vector-2d');
  const tree=workflowTree({model},profile,{});
  const [source,angles]=tree.children.find(g=>g.title==='Excitation').children;
  assert.equal(source.projection[0].label,'Incident energy');
  assert.deepEqual(angles.projection[0].rcwa.fields,['angleDeg','azimuthDeg']);
  const path=['model','layers',0],layer={shape:'Circle',fill:.5};
  assert.match(parameterHint(profile,model,path,layer),/Diameter = 2 nm/);
  const [diameter]=dimensions(profile,model,path,layer);
  close(diameter.value*diameter.scale,2e-9,1e-19);
});

test('Untrusted paths, unknown operators and invalid matrices fail closed',async()=>{
  for(const operator of ['../matter','http://other','a.b','a/b','%2e',''])
    assert.throws(()=>operatorFile({equation:'scalar-operator/1',operator}),/Invalid/);
  const entry=list(1).find(s=>s.ui.name===wave);
  await assert.rejects(bindOperator({...entry,operator:'missing_TEST'}),/Cannot load/);
  const s=await bindOperator(entry);
  const bad={...s,physics:{...s.physics,assemble:()=>[[],[]]}};
  assert.throws(()=>runStudy(draft(1),[bad]),/Invalid layer/);
  assert.throws(()=>runStudy(draft(1),[{...s,physics:{coefficients:()=>({A:[1,0],B:[Infinity,0]})}}]),/Invalid complex/);
});

test('Independent rectangular barrier transmission above and below threshold, both dimensions and varying mass',()=>{
  // hbar^2/(2 m_e) in meV nm^2, rounded independently.
  for(const d of [1,2])for(const mass of [1,.65]){
    const m=draft(d);
    Object.assign(m.study,{order:1,angleDeg:0,points:3,span:60});
    m.electron.barMass=mass;m.electron.potential=45;
    m.layers=[{...m.layers[0],fill:1,fillY:1,ratio:.4}];
    const samples=solve(d,m).samples;
    for(const [i,E] of [35,50,65].entries()){
      const k=Math.sqrt(E/38.0998211),q=Math.sqrt(mass*Math.abs(E-45)/38.0998211);
      const y=q/(mass*k),above=E>45;
      const factor=(above?Math.sin(q*1.6)*(y-1/y):Math.sinh(q*1.6)*(y+1/y))/2;
      close(samples[i].T,1/(1+factor**2),2e-8);
      close(samples[i].R+samples[i].T,1);
    }
  }
});
test('2D stripe reduces to 1D and 2D scalar CSV includes transverse wave numbers',()=>{
  const a=draft(1),b=draft(2);
  for(const m of [a,b]){
    Object.assign(m.study,{order:2,angleDeg:8,azimuthDeg:0});
    m.layers=[{...m.layers[0],ratio:.36,fill:.37,shape:'Rectangle',fillY:1}];
  }
  const x=solve(1,a).samples[0],result=solve(2,b),y=result.samples[0];
  close(x.R,y.R);close(x.T,y.T);
  for(const o of x.orders){
    const p=y.orders.find(q=>q.m===o.m&&q.n===0);
    for(const side of ['r','t'])p[side].forEach((v,i)=>close(v,o[side][i]));
  }
  b.study.azimuthDeg=45;b.layers[0].fillY=.55;
  const z=solve(2,b),s=z.samples[0];
  close(s.R+s.T,1);
  close(s.orders.find(o=>!o.m&&!o.n).ky/s.kIn,Math.sin(8*Math.PI/180)/Math.SQRT2);
  const [head,...rows]=csvLines(z);
  assert.match(head,/ky_rad_m/);assert.doesNotMatch(head,/vr_x|r_ss/);
  assert.ok(rows.every(r=>r.split(',').length===head.split(',').length));
});
test('Original JSON-only scalar adapter accepts a planar overlay without a companion',()=>{
  const s=read('../scalar/scenarios/shallow-water.json');
  s.planar={periodY:'period',fields:{}};
  const m=draft(2);m.study.activeWave=s.ui.name;
  const out=solveModel(m,planarCatalog(catalogOf([s]))).samples[0];
  close(out.R+out.T,1);
});
test('Worker binds the selected module after cloning and handles joint studies and optimization',async()=>{
  const messages=[];
  globalThis.self={postMessage:value=>messages.push(structuredClone(value))};
  try{
    await import('../scalar/worker.js');
    const model=draft(2);
    model.layers[0].shape='Uniform';
    Object.assign(model.study,{order:1,orderY:1,maxM:4,stepM:1,mode:'Convergence',criterion:'Standard',metric:'Total T'});
    const run=async()=>{
      await self.onmessage({data:structuredClone({model,catalog:list(2)})});
      const {result,error}=messages.pop();assert.ifError(error);return result;
    };
    const r=await run();assert.equal(r.joint.status,'Converged');assert.equal(r.runs.length,4);
    Object.assign(model.study,{mode:'Optimization',axis:'Thickness / period',layer:1,start:.1,stop:.4,rounds:1,count:3});
    assert.ok((await run()).runs.length>=3);
  }finally{delete globalThis.self;}
});

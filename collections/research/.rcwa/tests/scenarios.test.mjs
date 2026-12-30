import {nativeEngine} from './native-engine.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createSchemaBasedProject} from '@fullmeta/module/application/task-initializer.js';
import {createDraft,identifyProfile,loadScenarios} from '../js/profiles.js';
const read=file=>JSON.parse(readFileSync(new URL(file,import.meta.url),'utf8'));
const schema=read('../../rcwa.method');
const modes=await loadScenarios(file=>read('../rcwa-rust/src/scenarios/'+file));
import {catalogOf} from '../scalar/model.js';
import {readdirSync as listScenarios} from 'node:fs';
const catalog=catalogOf(listScenarios(new URL('../scalar/scenarios/',import.meta.url))
  .filter(f=>f.endsWith('.json')).sort().map(f=>read('../scalar/scenarios/'+f)));
modes.find(p=>p.physics==='scalar').catalog=catalog;
const draft=id=>createDraft(schema,modes,createSchemaBasedProject,{projectId:'check',profileId:id});
import {planarCatalog} from '../scalar/model.js';
modes.find(p=>p.id==='vector-2d').catalog=planarCatalog(catalog);
test('one method and six ordered scenario profiles',()=>{
  assert.deepEqual(modes.map(p=>p.name),['Acoustic 1D','Acoustic 2D','Optical 1D','Optical 2D','Scalar and Vector Waves 1D','Vector Waves 2D']);
  assert.throws(()=>draft('unknown'));
});
for(const mode of modes) test(mode.name+' default task and solver',async()=>{
  const value=draft(mode.id);
  assert.equal(value.application,'rcwa');
  assert.equal(value['x-fullmeta-schema'].name,'rcwa');
  assert.equal(identifyProfile(value),mode.id);
  assert.equal(value.scenario.profileId,mode.id);
  const legacy=structuredClone(value);
  delete legacy.scenario;
  assert.equal(identifyProfile(legacy),mode.id);
  value.scenario.dimension=3;
  assert.throws(()=>identifyProfile(value));
  value.scenario.dimension=mode.dimension;
  if(mode.branch===3){
    const {solveModel}=await import('../scalar/model.js');
    const output=await solveModel(value.model,mode.catalog);
    assert.ok(output.samples.length);
  }else if(mode.branch){
    const {issues,sweep}=await import('../acoustic/'+mode.dimension+'d/js/solver.js');
    assert.deepEqual(issues(value.model),[]);
    const samples=sweep(value.model);
    assert.ok(samples.length>0);
  }else if(nativeEngine){
    const result=spawnSync(nativeEngine,['--run-study'],{input:JSON.stringify(value),encoding:'utf8',maxBuffer:32000000});
    assert.equal(result.status,0,result.stderr?.slice(0,250));
    assert.ok(JSON.parse(result.stdout));
  }
});
test('all packaged examples identify their declared profiles',()=>{
  for(const name of readdirSync(new URL('../examples/',import.meta.url))){
    const task=read('../examples/'+name+'/rcwa.json');
    assert.equal(task.application,'rcwa');
    assert.equal(identifyProfile(task),task.scenario.profileId);
  }
});
test('all local schema references resolve in the declaration and optical projection',async()=>{
  const {selectSchema}=await import('../js/profiles.js');
  for(const root of [schema,selectSchema(schema,modes.find(p=>p.id==='optical-1d'))]){
    JSON.stringify(root,(key,value)=>{
      if(key==='$ref' && value.startsWith('#/')){
        const target=value.slice(2).split('/').reduce((node,k)=>node?.[k],root);
        assert.notEqual(target,undefined,value);
      }
      return value;
    });
  }
  assert.deepEqual(schema.properties.model.properties.setup,schema.properties.model.oneOf[0].properties.setup);
});

test('shared worker routes both profiles and rejects unknown modes',async()=>{
  const messages=[];
  const previous=globalThis.self;
  try{
    globalThis.self={postMessage:message=>messages.push(message)};
    await import('../acoustic/worker.js');
    for(const mode of modes.filter(m=>m.physics==='acoustics')){
      assert.equal(mode.engine,'acoustic/worker.js');
      const {model}=draft(mode.id);
      const {sweep}=await import('../acoustic/'+mode.dimension+'d/js/solver.js');
      await self.onmessage({data:{profileId:mode.id,model}});
      assert.deepEqual(messages.at(-1).samples,sweep(model));
    }
    await self.onmessage({data:{profileId:'unknown'}});
    assert.match(messages.at(-1).error,/Unknown acoustic profile/);
  } finally {
    if(previous===undefined) delete globalThis.self;
    else globalThis.self=previous;
  }
});

import {creationChoices,createFromChoice} from '../js/launcher.js';
test('Launcher presents optical and acoustic studies and retains six storage profiles',()=>{
  const choices=creationChoices(modes);
  assert.equal(new Set(choices.map(c=>c.id)).size,choices.length);
  assert.equal(new Set(choices.map(c=>c.name)).size,choices.length);
  const originals=['Pressure acoustics','Optical TE','Optical TM','Vector Maxwell','Acoustic pressure and velocity'];
    const original=choices.filter(c=>!c.wave||originals.includes(c.wave));
  assert.equal(original.length,11);
  assert.deepEqual(new Set(choices.map(c=>c.profileId)),new Set(modes.map(m=>m.id)));
  assert.doesNotMatch(schema.description,/shallow water|elastic SH/i);
  for(const c of choices){
    if(original.includes(c))assert.match(c.name,/^(Optics|Acoustics) · [12]D · /);
    assert.ok(c.description.length>20);
    assert.doesNotMatch(c.name+c.description,/shallow water|elastic SH/i);
    const doc=createFromChoice(choices,schema,modes,createSchemaBasedProject,{profileId:c.id,projectId:'launch'});
    assert.equal(identifyProfile(doc),c.profileId);
    assert.equal(doc.metadata.id,'launch');
    if(c.wave)assert.equal(doc.model.study.activeWave,c.wave);
  }
  assert.equal(draft('scalar-1d').model.study.activeWave,'Pressure acoustics');
});
test('Demo visibility is independent of the wave editor and launcher defaults',()=>{
  const scalar=modes.find(m=>m.id==='scalar-1d');
  const hidden=scalar.catalog.filter(s=>s.ui.launcher?.demoOnly);
  assert.deepEqual(hidden.map(s=>s.ui.name),['Elastic SH','Shallow water waves']);
  const options=creationChoices(modes);
  assert.ok(options.some(c=>c.id==='optical-1d'));
  assert.ok(!options.some(c=>hidden.some(s=>s.ui.name===c.wave)));
  assert.throws(()=>createFromChoice(options,schema,modes,createSchemaBasedProject,
    {profileId:'scalar-1d-unknown',projectId:'bad'}),/Unknown RCWA profile/);
});

import {workflowTree} from '../js/workflow.js';
import {projectSchemaTree,visibleTreeItems} from '@fullmeta/module/tree/tree-projection.js';
import {selectSchema as workflowSchema} from '../js/profiles.js';

for(const profile of modes)test(profile.id+' workflow keeps task paths and actions',()=>{
  const doc=draft(profile.id),snapshot=structuredClone(doc);
  const tree=workflowSchema(schema,profile)['x-fullmeta-ui-tree'];
  const projected=workflowTree(doc,profile,tree);
  assert.deepEqual(projected.children.map(g=>g.title),
    ['Physics','Geometry','Materials','Excitation','Solver','Study','Results']);
  assert.equal(projected.actionMenus,tree.actionMenus);
  const items=visibleTreeItems(projectSchemaTree(doc,projected,{collapsedByDefault:false}));
  assert.ok(items.length>=7);
  assert.equal(new Set(items.map(n=>n.id)).size,items.length);
  for(const item of items.filter(n=>n.projection)){
    assert.ok(item.path.reduce((v,k)=>v?.[k],doc),item.label);
  }
  assert.deepEqual(doc,snapshot);
});
test('Changing the active wave updates the tree without changing material inputs',()=>{
  const profile=modes.find(p=>p.id==='vector-2d'),doc=draft(profile.id);
  const tree=workflowSchema(schema,profile)['x-fullmeta-ui-tree'];
  const labels=()=>visibleTreeItems(projectSchemaTree(doc,workflowTree(doc,profile,tree),{collapsedByDefault:false})).map(n=>n.label);
  const optics=structuredClone(doc.model.optics);
  assert.ok(labels().includes('Wavelength')&&labels().includes('Optical materials'));
  doc.model.study.activeWave='Acoustic pressure and velocity';
  assert.ok(labels().includes('Frequency')&&labels().includes('Pressure materials'));
  assert.ok(!labels().includes('Optical materials'));
  assert.deepEqual(doc.model.optics,optics);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createSchemaBasedProject} from '@fullmeta/module/application/task-initializer.js';
import {createDraft,identifyProfile,loadScenarios} from '../js/profiles.js';
const read=file=>JSON.parse(readFileSync(new URL(file,import.meta.url),'utf8'));
const schema=read('../../rcwa.method');
const modes=await loadScenarios(file=>read('../rcwa-rust/src/scenarios/'+file));
const draft=id=>createDraft(schema,modes,createSchemaBasedProject,{projectId:'check',profileId:id});
test('one method and four ordered scenario profiles',()=>{
  assert.deepEqual(modes.map(p=>p.name),['Acoustic 1D','Acoustic 2D','Optical 1D','Optical 2D']);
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
  if(mode.branch){
    const {issues,sweep}=await import('../acoustic/'+mode.dimension+'d/js/solver.js');
    assert.deepEqual(issues(value.model),[]);
    const samples=sweep(value.model);
    assert.ok(samples.length>0);
  }else if(process.platform==='win32'){
    const {fileURLToPath}=await import('node:url');
    const result=spawnSync(fileURLToPath(new URL('../rcwa-rust/rcwa-engine.exe',import.meta.url)),['--run-study'],{input:JSON.stringify(value),encoding:'utf8',maxBuffer:32000000});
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
    for(const mode of modes.filter(m=>m.branch)){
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

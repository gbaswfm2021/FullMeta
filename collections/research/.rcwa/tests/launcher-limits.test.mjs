import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createSchemaBasedProject} from '@fullmeta/module/application/task-initializer.js';
import {loadScenarios,createDraft} from '../js/profiles.js';
import {creationChoices,createFromChoice} from '../js/launcher.js';
import {catalogOf,planarCatalog} from '../scalar/model.js';
import {planStudy} from '../scalar/study.js';
const read=f=>JSON.parse(readFileSync(new URL(f,import.meta.url)));
const registry=read('../../rcwa.method');
const dir='../scalar/scenarios/';
const entries=readdirSync(new URL(dir,import.meta.url)).filter(f=>f.endsWith('.json')).map(f=>read(dir+f));
async function profiles(extra=[]){
  const modes=await loadScenarios(f=>read('../rcwa-rust/src/scenarios/'+f));
  const catalog=catalogOf([...entries,...extra]);
  for(const m of modes.filter(m=>m.branch===3))m.catalog=m.dimension===2?planarCatalog(catalog):catalog;
  return modes;
}
const draft=(modes,id)=>createDraft(registry,modes,createSchemaBasedProject,{profileId:id,projectId:'audit'});
for(const hidden of [false,true])test('Earlier '+(hidden?'hidden':'visible')+' plugins preserve original IDs and draft defaults',async()=>{
  const s=read('../scalar/templates/cutoff.json');
  s.ui.name='Early plugin';s.ui.group='early';s.ui.position=-1;s.ui.launcher={demoOnly:hidden};
  const original=await profiles(),extended=await profiles([s]);
  const choices=creationChoices(extended);
  assert.deepEqual(choices.filter(c=>c.wave!==s.ui.name),creationChoices(original));
  for(const id of ['scalar-1d','vector-2d']){
    const expected=draft(original,id).model.study.activeWave;
    assert.equal(draft(extended,id).model.study.activeWave,expected);
    assert.equal(choices.find(c=>c.id===id).wave,expected);
    if(!hidden){
      const c=choices.find(c=>c.profileId===id&&c.wave===s.ui.name);
      const doc=createFromChoice(choices,registry,extended,createSchemaBasedProject,{profileId:c.id,projectId:'audit'});
      assert.equal(doc.model.study.activeWave,s.ui.name);
    }
  }
});
test('Preflight bounds both spectrum and reachable final vector truncation',async()=>{
  const modes=await profiles(),{model}=draft(modes,'scalar-1d');
  const catalog=modes.find(m=>m.id==='scalar-1d').catalog;
  Object.assign(model.study,{activeWave:'Elastic P-SV',mode:'Spectrum',order:64});
  assert.throws(()=>planStudy(model,catalog),/256 modal harmonics.*258/);
  Object.assign(model.study,{mode:'Convergence',order:55,maxM:64,stepM:2,criterion:'Standard',metric:'Total T'});
  assert.equal(planStudy(model,catalog).budget,5);
  model.study.stepM=1;
  assert.throws(()=>planStudy(model,catalog),/256 modal harmonics.*258/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {planStudy,runStudy} from '../scalar/study.js';
import {catalogOf,planarCatalog} from '../scalar/model.js';
import {csvLines} from '../scalar/view.js';
const read=p=>JSON.parse(readFileSync(new URL('../'+p+'.json',import.meta.url)));
const catalog=planarCatalog(catalogOf(['maxwell','fluid'].map(n=>read('scalar/scenarios/'+n))));
function model(m=24,n=m){
  const doc=read('examples/gold-nanobrick/rcwa').model;
  Object.assign(doc.study,{order:m,orderY:n});
  doc.optics.rule='Mapped Fourier';
  return doc;
}
test('Only mapped normal Maxwell has the 2401 ceiling, including study endpoints',()=>{
  assert.equal(planStudy(model(),catalog).scenario.factorization,'mapped');
  assert.throws(()=>planStudy(model(24,25),catalog),/2401/);
  assert.throws(()=>planStudy(model(1,10),catalog),/Mapped/);
  for(const rule of ['Full','Li','NVF']){
    const a=model(18);a.optics.rule=rule;
    assert.throws(()=>planStudy(a,catalog),/1225/);
  }
  const m=model(21);
  Object.assign(m.study,{mode:'Convergence',criterion:'Standard',maxM:24,stepM:1});
  assert.equal(planStudy(m,catalog).budget,4);
  m.study.maxM=25;
  assert.throws(()=>planStudy(m,catalog),/2401/);
});
test('Non-normal, nonrectangular and angular scan requests fail before solving',()=>{
  for(const change of [m=>m.study.angleDeg=1,m=>m.study.azimuthDeg=90,m=>m.layers[0].shape='Circle',
    m=>Object.assign(m.study,{mode:'Parameter sweep',axis:'Angle (deg)'})]){
    const a=model();change(a);
    assert.throws(()=>planStudy(a,catalog),/Mapped/);
  }
});
test('Single metal slab admittance matches scattering with a vanishing air cap',()=>{
  for(const metal of ['Au','Ag']){
    const m=model(7,8);
    m.layers[0].solidMedium=m.layers[2].solidMedium=metal;
    m.optics.substrate=1.25;
    const a=runStudy(m,catalog);
    const first=a.samples[0].orders[0];
    assert.equal(a.samples[0].orders.length,1);
    assert.ok(csvLines(a).length>1);
    m.layers.unshift({...m.layers[1],id:'cap',ratio:1e-10,solidMedium:'Incident'});
    const second=runStudy(m,catalog).samples[0].orders[0];
    for(const side of ['jonesR','jonesT'])for(let j=0;j<2;j++)
      assert.ok(Math.hypot(...first[side][j][j].map((x,k)=>x-second[side][j][j][k]))<1e-7);
  }
});
test('Passive rectangular layer and general stack preserve both Jones columns',()=>{
  const m=model(8,7);
  m.layers.length=1;m.layers[0].solidMedium='Default solid';
  const o=runStudy(m,catalog).samples[0].orders[0];
  for(let j=0;j<2;j++){
    const flux=['jonesR','jonesT'].reduce((s,a)=>s+o[a][j][j].reduce((t,v)=>t+v*v,0),0);
    assert.ok(Math.abs(flux-1)<1e-7);
  }
  m.layers.push({...m.layers[0],id:'second',ratio:.16});
  const s=runStudy(m,catalog).samples[0];
  assert.ok(Math.abs(s.R+s.T-1)<1e-7);
});
test('Packaged Au task is selectable in the real Vector Waves 2D schema',async()=>{
  const {identifyProfile,loadScenarios,selectSchema}=await import('../js/profiles.js');
  const open=p=>JSON.parse(readFileSync(new URL(p,import.meta.url)));
  const example=open('../examples/mapped-au-713/rcwa.json');
  assert.equal(identifyProfile(example),'vector-2d');
  const modes=await loadScenarios(f=>open('../rcwa-rust/src/scenarios/'+f));
  const mode=modes.find(p=>p.id==='vector-2d');
  mode.catalog=catalog;
  const schema=selectSchema(open('../../rcwa.method'),mode).properties.model.properties;
  assert.ok(schema.optics.properties.rule.enum.includes(example.model.optics.rule));
  assert.ok(schema.study.properties.orderY.maximum>=24);
  const plan=planStudy(example.model,catalog);
  assert.equal(plan.scenario.factorization,'mapped');
  assert.equal(plan.task.order,18);
  assert.equal(plan.task.orderY,18);
});

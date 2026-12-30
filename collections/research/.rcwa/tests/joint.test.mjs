import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compareSteps,policy} from '../scalar/joint.js';
import {runStudy} from '../scalar/study.js';
import {catalogOf,planarCatalog} from '../scalar/model.js';
import {csvLines} from '../scalar/view.js';
import {studyVisibility} from '../js/parameter-visibility.js';
const read=p=>JSON.parse(readFileSync(new URL('../'+p+'.json',import.meta.url)));
const catalog=planarCatalog(catalogOf(['maxwell','fluid'].map(n=>read('scalar/scenarios/'+n))));
const settings={mode:'Convergence',metric:'Total T',targetOrder:0,targetY:0,criterion:'Standard'};
const limits=policy(settings);
const sample=(deg,A=1,open=true)=>({frequencyHz:1,orders:[{m:0,transmittedOpen:open,
  t:[A*Math.cos(deg*Math.PI/180),A*Math.sin(deg*Math.PI/180)]}]});
const compare=(a,b,p=0)=>compareSteps(a,b,p,settings,limits,'Both');
test('Shortest phase increment across branch cut',()=>{
  const r=compare([sample(179.9)],[sample(-179.9)]);
  assert.ok(r.passed&&Math.abs(r.phaseDelta-.2)<1e-10);
});
test('Any one frequency or any one failed criterion blocks stopping',()=>{
  assert.equal(compare([sample(0)],[sample(0)],.006).passed,false);
  assert.equal(compare([sample(0),sample(0,.01)],[sample(0),sample(2,.01)]).passed,false);
  assert.equal(compare([sample(0)],[sample(0,.98)]).passed,false);
});
test('Dark and evanescent channels cannot certify phase',()=>{
  assert.equal(compare([sample(0)],[sample(0,0)]).phaseDelta,null);
  assert.equal(compare([sample(0)],[sample(0,0,false)]).closedCount,1);
});
test('Validate presets and expose target even for total power',()=>{
  assert.equal(policy({}),null);
  assert.equal(policy({criterion:'Research'}).phase,.2);
  assert.throws(()=>policy({criterion:'Custom',tolerance:.001,phaseTolerance:0}));
  assert.ok(!studyVisibility(settings).includes('targetOrder'));
  assert.ok(!studyVisibility({...settings,criterion:'Custom'}).includes('fieldTolerance'));
});
function uniform(){
  const m=read('examples/tio2-pillar/rcwa').model;
  m.layers[0].shape='Uniform';
  Object.assign(m.study,settings,{order:1,orderY:1,maxM:6,stepM:1,points:2,span:1});
  return m;
}
test('Shared Maxwell stops after three successes and exports aligned audit columns',()=>{
  const m=uniform(),r=runStudy(m,catalog);
  assert.equal(r.joint.status,'Converged');
  assert.equal(r.runs.length,4);
  assert.equal(r.runs.at(-1).x,4);
  const lines=csvLines(r);
  assert.match(lines[0],/max_phase_deg,max_field_change/);
  assert.ok(lines.every(l=>l.split(',').length===lines[0].split(',').length));
  delete m.study.criterion;
  assert.equal(runStudy(m,catalog).runs.length,3);
});
test('Orthogonal analyzer stays dark, no early success',()=>{
  const m=uniform();m.study.analyzer='p';m.study.maxM=4;
  const r=runStudy(m,catalog);
  assert.equal(r.converged,false);
  assert.equal(r.joint.status,'Phase undefined');
});
test('Reject unavailable orders and too short studies',()=>{
  const m=uniform();m.study.targetY=2;
  assert.throws(()=>runStudy(m,catalog),/requested/);
  m.study.targetY=0;m.study.maxM=3;
  assert.throws(()=>runStudy(m,catalog),/three/);
});

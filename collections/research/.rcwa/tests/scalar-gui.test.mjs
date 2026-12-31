import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createSchemaBasedProject} from '@fullmeta/module/application/task-initializer.js';
import {createDraft,identifyProfile,loadScenarios} from '../js/profiles.js';
import {settings,solveModel} from '../scalar/model.js';
const read=file=>JSON.parse(readFileSync(new URL(file,import.meta.url)));
const modes=await loadScenarios(file=>read('../rcwa-rust/src/scenarios/'+file));
import {catalogOf,planarCatalog} from '../scalar/model.js';
import {readdirSync as listScenarios} from 'node:fs';
const catalog=catalogOf(listScenarios(new URL('../scalar/scenarios/',import.meta.url))
  .filter(f=>f.endsWith('.json')).sort().map(f=>read('../scalar/scenarios/'+f)));
modes.find(p=>p.physics==='scalar').catalog=catalog;
const fresh=()=>createDraft(read('../../rcwa.method'),modes,createSchemaBasedProject,
  {profileId:'scalar-1d',projectId:'scalar_test'});
const run=m=>solveModel(m,catalog);
test('Phase 7.1 settings survive shared scalar task roundtrip',()=>{
  const {model}=fresh();
  assert.equal(model.study.criterion,'Power only');
  Object.assign(model.study,{criterion:'Custom',mode:'Convergence',metric:'Total T',targetOrder:0,
    activeWave:'Optical TE',points:1,order:2,stepM:1,maxM:6});
  const result=runStudy(JSON.parse(JSON.stringify(model)),catalog);
  assert.equal(result.joint.output,'scalar');
  assert.ok(Number.isFinite(result.runs.at(-1).phaseDelta));
});

test('All four UI choices produce the scalar reference cases and survive serialization',async()=>{
  const doc=fresh();
  const cases=[['Pressure acoustics','p',.992329781244],['Optical TE','Ey',.974307781067],
    ['Optical TM','Hy',.991227132353],['Elastic SH','uy',.99457757872]];
  for(const [wave,field,T] of cases){
    doc.model.study.activeWave=wave;
    const saved=JSON.parse(JSON.stringify(doc));
    assert.equal(identifyProfile(saved),'scalar-1d');
    const result=await run(saved.model);
    assert.equal(result.field,field);
    assert.ok(Math.abs(result.samples[0].T-T)<1e-9);
  }
});
test('Wave switching keeps materials and changes the physical length scale',async()=>{
  const {model:m}=fresh();
  m.study.activeWave='Optical TM';m.optics.index=1.8;m.optics.rule='Li';
  const before=await run(m);assert.equal(before.rule,'mixed');
  assert.ok(Math.abs(settings(m,catalog).task.layers[0].thickness-4e-7)<1e-18);
  m.study.activeWave='Elastic SH';assert.equal(settings(m,catalog).task.materials.bar.G,10.8e9);
  m.study.activeWave='Pressure acoustics';assert.equal(settings(m,catalog).task.layers[0].thickness,.04);
  m.study.activeWave='Optical TM';assert.deepEqual(await run(m),before);
});
test('Sweep, invalid spans and unavailable models',async()=>{
  const {model:m}=fresh();
  Object.assign(m.study,{activeWave:'Elastic SH',points:5,span:10});
  assert.deepEqual((await run(m)).samples.map(s=>Math.round(s.frequencyHz)),[28500,29250,30000,30750,31500]);
  m.study.span=0;assert.throws(()=>settings(m,catalog),/span/);
  m.study.activeWave='Unknown';assert.throws(()=>settings(m,catalog),/Select/);
});

test('A membrane JSON adds a model, material settings and a lossless solution',()=>{
  const membrane=read('../scalar/templates/membrane.json');
  const extended=catalogOf([...catalog.filter(s=>s.ui.name!==membrane.ui.name),membrane]);
  const profiles=modes.map(p=>p.physics==='scalar'?{...p,catalog:extended}:p);
  const {model}=createDraft(read('../../rcwa.method'),profiles,createSchemaBasedProject,
    {profileId:'scalar-1d',projectId:'membrane_test'});
  model.study.activeWave=membrane.ui.name;
  assert.equal(model.membrane.mass,.2);
  const before=solveModel(model,extended).samples[0];
  assert.ok(Math.abs(before.R+before.T-1)<1e-9);
  model.membrane.mass=.25;
  assert.ok(Math.abs(solveModel(model,extended).samples[0].T-.942315)<1e-6);
  delete model.membrane;
  assert.deepEqual(solveModel(model,extended).samples[0],before);
});

test('Reject ambiguous or invalid scalar definitions before projection',()=>{
  const example=read('../scalar/templates/membrane.json');
  assert.throws(()=>catalogOf([example,example]),/duplicate/);
  const copy=structuredClone(example);
  copy.ui.name='Another wave';
  copy.ui.fields.mass.default=.3;
  assert.throws(()=>catalogOf([example,copy]),/Conflicting group/);
  copy.ui.frequency=['eval',1,2];
  assert.throws(()=>catalogOf([copy]),/operation/);
  copy.ui.frequency=['div','frequency',0];
  assert.throws(()=>catalogOf([copy]),/operation/);
  copy.ui.frequency='missing';
  assert.throws(()=>catalogOf([copy]),/Unknown numeric/);
});

import {runStudy,planStudy} from '../scalar/study.js';
import {csvLines} from '../scalar/view.js';

for(const activeWave of ['Pressure acoustics','Optical TE','Optical TM','Elastic SH']){
  test(activeWave+' uses shared sweep, convergence and optimization',()=>{
    const {model}=fresh();
    const s=Object.assign(model.study,{activeWave,points:3,span:5,mode:'Parameter sweep',count:5});
    const saved=structuredClone(model);
    const sweep=runStudy(model,catalog);
    assert.deepEqual(model,saved);
    assert.equal(sweep.runs.length,5);
    assert.equal(sweep.runs.at(-1).x,.8);
    const single=structuredClone(model);
    single.layers[0].fill=.2;
    assert.deepEqual(sweep.samples,run(single).samples);
    const csv=csvLines(sweep);
    assert.equal(csv.length,1+5*3*(2*s.order+1));
    assert.equal(csv[0].split(',').length,csv[1].split(',').length);
    s.mode='Optimization';
    for(const goal of ['Minimize','Maximize']){
      s.goal=goal;
      const opt=runStudy(model,catalog);
      assert.ok(opt.runs.length>5);
      assert.equal(opt.runs[opt.selected].score,(goal==='Minimize'?Math.min:Math.max)(...opt.runs.map(v=>v.score)));
    }
    Object.assign(s,{mode:'Convergence',tolerance:1,metric:'Order T',targetOrder:1});
    const c=runStudy(model,catalog);
    assert.deepEqual(c.runs.map(v=>v.x),[8,10,12]);
    assert.equal(c.converged,true);
    const power=r=>r.samples.map(sample=>sample.orders.find(o=>o.m===1).T);
    assert.equal(c.runs[2].delta,Math.max(...power(c.runs[2]).map((v,i)=>Math.abs(v-power(c.runs[1])[i]))));
    s.tolerance=1e-12;s.maxM=12;
    assert.equal(runStudy(model,catalog).converged,false);
  });
}
test('Study axes, limits, old tasks and JSON extensions',()=>{
  const {model}=fresh(),s=model.study;
  model.layers.push({...model.layers[0],id:'second'});
  Object.assign(s,{mode:'Parameter sweep',axis:'Thickness / period',layer:2,count:3});
  const direct=structuredClone(model);
  direct.layers[1].ratio=s.start;
  assert.deepEqual(runStudy(model,catalog).samples,run(direct).samples);
  s.axis='Angle (deg)';
  direct.layers[1].ratio=model.layers[1].ratio;
  direct.study.angleDeg=s.start;
  assert.deepEqual(runStudy(model,catalog).samples,run(direct).samples);
  s.axis='Frequency scale';s.start=.95;s.stop=1.05;
  assert.equal(runStudy(model,catalog).samples[0].frequencyHz,run(model).samples[0].frequencyHz*.95);
  s.axis='Fill fraction';
  assert.throws(()=>planStudy(model,catalog),/Fill bounds/);
  Object.assign(s,{start:.2,stop:.8,points:201,span:1,count:101});
  assert.throws(()=>planStudy(model,catalog),/2048/);
  Object.assign(s,{points:1,count:3,mode:'Convergence',stepM:8});
  assert.throws(()=>planStudy(model,catalog),/two steps/);
  delete s.mode;
  assert.deepEqual(runStudy(model,catalog),run(model));
  const membrane=read('../scalar/templates/membrane.json');
  Object.assign(s,{activeWave:membrane.ui.name,mode:'Optimization',metric:'Order R',targetOrder:-1});
  assert.ok(runStudy(model,[membrane]).runs.length>3);
});

import {searchSpace} from '../scalar/study.js';

function multiModel(mode='Multi-parameter sweep'){
  const {model}=fresh();
  model.study.mode=mode;
  model.variables.forEach(v=>v.count=3);
  return model;
}

for(const wave of ['Pressure acoustics','Optical TE','Optical TM','Elastic SH']){
  test(wave+' joint sweep agrees with individual solves and preserves inputs',()=>{
    const m=multiModel();
    Object.assign(m.study,{activeWave:wave,points:3,span:4,metric:'Order T',targetOrder:1});
    const original=structuredClone(m);
    const sweep=runStudy(m,catalog);
    assert.deepEqual(m,original);
    assert.equal(sweep.runs.length,9);
    assert.equal(new Set(sweep.runs.map(r=>r.point.join())).size,9);
    for(const r of sweep.runs){
      const direct=structuredClone(m);
      [direct.layers[0].fill,direct.layers[0].ratio]=r.point;
      assert.deepEqual(r.samples,run(direct).samples);
      assert.equal(r.score,r.samples.reduce((sum,s)=>sum+s.orders.find(o=>o.m===1).T,0)/3);
    }
    const csv=csvLines(sweep);
    assert.match(csv[0],/evaluation,Fill fraction \(layer 1\),Thickness \/ period \(layer 1\),metric/);
    assert.equal(csv.length,1+9*3*17);
    assert.ok(csv.every(line=>line.split(',').length===csv[0].split(',').length));
    for(const goal of ['Minimize','Maximize']){
      Object.assign(m.study,{mode:'Multi-variable optimization',goal,rounds:2});
      const opt=runStudy(m,catalog);
      assert.ok(opt.runs.length>9&&opt.runs.length<=17);
      assert.equal(new Set(opt.runs.map(r=>r.point.join())).size,opt.runs.length);
      assert.deepEqual(opt.runs.slice(0,9),sweep.runs);
      assert.equal(opt.runs[opt.selected].score,(goal==='Minimize'?Math.min:Math.max)(...opt.runs.map(r=>r.score)));
      assert.deepEqual(opt.samples,opt.runs[opt.selected].samples);
      assert.equal(csvLines(opt).slice(1).filter(line=>line.split(',')[7]==='1').length,51);
    }
  });
}

test('Independent layers, angle and frequency scale compose in a four-dimensional sweep',()=>{
  const m=multiModel();
  const a=m.variables[0];
  m.layers.push({...m.layers[0],id:'s2'});
  m.variables=[a,{...a,layer:2},{...a,axis:'Angle (deg)',start:-4,stop:4},
    {...a,axis:'Frequency scale',start:.97,stop:1.03},{...a,axis:'Disabled'}];
  m.variables.forEach(v=>v.count=2);
  const r=runStudy(m,catalog);
  assert.equal(r.runs.length,16);
  const direct=structuredClone(m);
  direct.layers[0].fill=.2;direct.layers[1].fill=.8;
  direct.study.angleDeg=4;direct.pressure.frequency*=1.03;
  assert.deepEqual(r.runs[7].samples,run(direct).samples);
});

test('Joint refinement reaches a known interior optimum and stays in bounds',()=>{
  const seen=new Set();
  const best=searchSpace(Array(3).fill({start:0,stop:1,count:3}),'Minimize',3,p=>{
    assert.ok(p.every(x=>x>=0&&x<=1));
    assert.ok(!seen.has(p.join()));seen.add(p.join());
    return (p[0]-.375)**2+(p[1]-.75)**2+(p[2]-.0625)**2;
  });
  assert.deepEqual(best,[.375,.75,.0625]);
});

test('Reject repeated targets, incomplete variables, bad layers and excess solve counts',()=>{
  const m=multiModel();
  m.variables[1].axis='Fill fraction';
  assert.throws(()=>planStudy(m,catalog),/Duplicate/);
  m.variables[1].layer=2;
  assert.throws(()=>planStudy(m,catalog),/existing layer/);
  m.variables[1].axis='Disabled';
  assert.throws(()=>planStudy(m,catalog),/at least two/);
  m.variables[1].axis='Angle (deg)';
  m.variables.forEach(v=>v.count=32);
  Object.assign(m.study,{points:2,span:1});
  assert.equal(planStudy(m,catalog).budget,1024);
  m.study.mode='Multi-variable optimization';
  assert.throws(()=>planStudy(m,catalog),/2048/);
});

test('Vector scenarios share all study modes and support polarization-resolved objectives',()=>{
  const {model:m}=fresh();
  Object.assign(m.study,{order:4,angleDeg:20,azimuthDeg:35,analyzer:'p',polarization:'s',
    metric:'Order T',targetOrder:0,count:3,rounds:1,start:.3,stop:.6,maxM:8});
  m.variables.forEach(v=>v.count=2);
  for(const wave of ['Vector Maxwell','Acoustic pressure and velocity']){
    m.study.activeWave=wave;
    for(const mode of ['Parameter sweep','Optimization','Convergence','Multi-parameter sweep','Multi-variable optimization']){
      m.study.mode=mode;
      const result=runStudy(m,catalog);
      for(const r of result.runs){
        const order=r.samples[0].orders.find(o=>o.m===0);
        assert.equal(r.score,wave==='Vector Maxwell'?order.Tp:order.T);
      }
      if(result.optimize)assert.equal(result.runs[result.selected].score,Math.max(...result.runs.map(r=>r.score)));
    }
  }
});

test('Broken extension inputs cannot mask valid files or disable the other 2D wave',()=>{
  const good=read('../scalar/scenarios/maxwell.json'),fluid=read('../scalar/scenarios/fluid.json');
  const bad=structuredClone(good);
  delete bad.ui.materials.bar;
  const warnings=[];
  const collect=(entry,error)=>warnings.push(error.message);
  const entries=catalogOf([bad,good,fluid],collect);
  assert.deepEqual(entries,[good,fluid]);
  assert.match(warnings[0],/bar/);
  const broken=structuredClone(good);
  delete broken.planar.periodY;
  const two=planarCatalog([broken,fluid],collect);
  assert.deepEqual(two.map(s=>s.equation),['fluid/1']);
  assert.match(warnings[1],/period/);
  assert.throws(()=>planarCatalog([broken,fluid]),/period/);
});

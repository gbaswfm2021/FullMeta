import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createSchemaBasedProject} from '@fullmeta/module/application/task-initializer.js';
import {loadScenarios,createDraft,selectSchema} from '../js/profiles.js';
import {catalogOf,planarCatalog,settings,solveModel} from '../scalar/model.js';
import {solveWave} from '../scalar/engine.mjs';
import {runStudy} from '../scalar/study.js';
import {csvLines} from '../scalar/view.js';

const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url)));
const scenarios=new URL('../scalar/scenarios/',import.meta.url);
const readScenario=name=>read(new URL(name,scenarios));
const configs=readdirSync(scenarios).filter(f=>f.endsWith('.json')).sort().map(readScenario);
const modes=await loadScenarios(f=>read('../rcwa-rust/src/scenarios/'+f));
const declaration=read('../../rcwa.method');
const wave=readScenario('shallow-water.json'),sh=readScenario('sh.json');
const catalog=catalogOf(configs);
const profiles=entries=>modes.map(m=>m.id==='scalar-1d'?{...m,catalog:catalogOf(entries)}:m);
const draft=entries=>createDraft(declaration,profiles(entries),createSchemaBasedProject,
  {profileId:'scalar-1d',projectId:'json_extension_test'}).model;
const close=(a,b,eps=1e-9)=>assert.ok(Math.abs(a-b)<eps,a+' vs '+b);
function water(){
  const m=draft(configs);
  m.study.activeWave=wave.ui.name;
  return m;
}

for(const extension of [sh,wave]){
  test(extension.ui.name+' installs independently from its JSON and works in pre-existing tasks',()=>{
    // Remove the case from a private catalog. No filesystem or registration changes.
    const base=configs.filter(s=>s.ui.name!==extension.ui.name),old=draft(base);
    const {name,group}=extension.ui;
    assert.ok(!Object.hasOwn(old,group));
    const saved=structuredClone(old),before=solveModel(old,catalogOf(base));
    const expanded=[...base,extension],next=catalogOf(expanded);
    const schema=selectSchema(declaration,profiles(expanded).find(m=>m.id==='scalar-1d'));
    const props=schema.properties.model.properties;
    assert.equal(props.study.properties.activeWave.enum.filter(x=>x===name).length,1);
    assert.deepEqual(props[group].properties,extension.ui.fields);
    assert.deepEqual(planarCatalog(next),planarCatalog(catalogOf(base)));
    assert.deepEqual(solveModel(old,next),before);
    assert.deepEqual(old,saved);
    old.study.activeWave=name;
    const fresh=draft(expanded);
    fresh.study.activeWave=name;
    assert.throws(()=>settings(old,catalogOf(base)),/Missing scenario/);
    assert.deepEqual(solveModel(old,next),solveModel(fresh,next));
    assert.equal(solveModel(old,next).field,extension.field);
    const result=solveModel(fresh,next).samples[0];
    close(result.R+result.T,1);
  });
}

test('Depth discontinuity matches continuity of elevation and normal volume flux',()=>{
  const {scenario,task}=settings(water(),catalog);
  const h0=task.materials.ambient.depth,h1=task.materials.bar.depth;
  task.layers=[];task.exit='bar';
  for(const angleDeg of [0,19,40]){
    const a=angleDeg*Math.PI/180;
    const y0=h0*Math.cos(a),y1=h1*Math.sqrt(h0/h1-Math.sin(a)**2);
    const r=(y0-y1)/(y0+y1);
    const sample=solveWave(scenario,{...task,angleDeg}).samples[0];
    const zero=sample.orders[task.order];
    close(zero.r[0],r);close(zero.t[0],1+r);
    close(zero.r[1],0);close(zero.t[1],0);
    close(sample.R,r*r);close(sample.T,(1+r)**2*y1/y0);
  }
});

test('Submerged shelf matches the analytic complex slab solution across frequency',()=>{
  const m=water();
  Object.assign(m.study,{points:5,span:10});
  m.layers[0].fill=1;
  const {stripDepth:h,ambientDepth:h0,gravity:g,period}=m.shallowWater;
  for(const v of solveModel(m,catalog).samples){
    const d=period*m.layers[0].ratio,phase=2*Math.PI*v.frequencyHz*d/Math.sqrt(g*h);
    const re=Math.cos(phase),im=(h+h0)*Math.sin(phase)/(2*Math.sqrt(h*h0));
    const T=1/(re*re+im*im),zero=v.orders[m.study.order];
    close(v.T,T);close(v.R,1-T);
    close(zero.t[0],re*T);close(zero.t[1],-im*T);
  }
});

test('All shared studies and order-resolved CSV work for shallow water',()=>{
  const m=water();
  Object.assign(m.study,{points:3,span:10,metric:'Order T',targetOrder:1});
  for(const mode of ['Spectrum','Parameter sweep','Convergence','Optimization','Multi-parameter sweep','Multi-variable optimization']){
    m.study.mode=mode;
    const original=structuredClone(m),result=runStudy(m,catalog);
    assert.deepEqual(m,original);
    const rows=result.runs??[result];
    let count=1;
    for(const row of rows){
      let sum=0;
      for(const v of row.samples){
        count+=v.orders.length;
        close(v.R+v.T,1);
        const plus=v.orders.find(o=>o.m===1),minus=v.orders.find(o=>o.m===-1);
        close(plus.T,minus.T);
        sum+=plus.T;
      }
      if(result.runs)close(row.score,sum/row.samples.length);
    }
    if(result.optimize)close(rows[result.selected].score,Math.max(...rows.map(r=>r.score)));
    assert.equal(csvLines(result).length,count);
  }
  m.shallowWater.stripDepth=0;
  assert.throws(()=>settings(m,catalog),/Strip depth/);
});

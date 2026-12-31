import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {planStudy,runStudy} from '../scalar/study.js';
import {catalogOf,planarCatalog} from '../scalar/model.js';
import {createSandwich,FaceDegeneracy} from '../scalar/mapped-stack.mjs';
import {solve,mul,zeros} from '../acoustic/matrix.js';
import {recommend} from '../scalar/recommend.mjs';

const read=p=>JSON.parse(readFileSync(new URL('../'+p+'.json',import.meta.url)));
const base=catalogOf(['maxwell','fluid'].map(n=>read('scalar/scenarios/'+n)));
const catalog=planarCatalog(base);
function model(order=3){
  const m=read('examples/mapped-au-713/rcwa').model;
  m.optics.rule='Auto';
  m.study.order=m.study.orderY=order;
  return m;
}
test('Blocked symmetric elimination matches independent complex LU with recycled storage',()=>{
  for(let n=1;n<=12;n++){
    const sandwich=createSandwich(n);
    assert.throws(()=>sandwich(zeros(n),zeros(n)),FaceDegeneracy);
    for(let seed=1;seed<=2;seed++){
      const A=zeros(n),B=zeros(n),T=zeros(n);
      for(let i=0;i<n;i++)for(let j=0;j<n;j++)for(let c=0;c<2;c++){
        const t=2*(i*n+j)+c;
        A[t]=(i===j&&!c?3*n:0)+Math.cos(seed+i+j+c);
        T[2*(j*n+i)+c]=B[t]=Math.sin(t+seed);
      }
      const ref=mul(T,solve(A,B)),actual=sandwich(A,B);
      assert.ok(actual.every((x,i)=>Math.abs(x-ref[i])<1e-12));
    }
  }
});
test('Auto is planar Maxwell only and preserves all manual choices',()=>{
  assert.ok(!base.find(s=>s.equation==='maxwell/1').ui.fields.rule.enum.includes('Auto'));
  const m=model(),a=runStudy(m,catalog);
  assert.equal(a.rule,'mapped');
  assert.equal(m.optics.rule,'Auto');
  m.optics.rule='Mapped Fourier';
  assert.deepEqual(a,runStudy(m,catalog));
  for(const [label,rule] of [['Full','inverse'],['Li','mixed'],['NVF','nvf']]){
    m.optics.rule=label;
    assert.equal(planStudy(m,catalog).scenario.factorization,rule);
  }
  m.study.activeWave='Fluid';
  assert.equal(recommend(m),null);
});
test('Auto considers the full active parameter range and respects manual limits',()=>{
  for(const change of [m=>m.study.angleDeg=2,m=>m.study.azimuthDeg=10,m=>Object.assign(m.study,{mode:'Parameter sweep',metric:'Order R',targetY:1}),
    m=>m.layers[0].shape='Circle',m=>m.layers[0].solidMedium='Cu',m=>m.study.orderY=1,
    m=>m.layers.push({...m.layers[0],fill:.32}),m=>m.optics.substrate=3,
    m=>{m.optics.periodY=.68;Object.assign(m.study,{points:3,span:12});},
    m=>Object.assign(m.study,{mode:'Parameter sweep',axis:'Angle (deg)'}),
    m=>Object.assign(m.study,{mode:'Optimization',stop:1}),
    m=>{m.study.mode='Multi-parameter sweep';Object.assign(m.variables[1],{axis:'Frequency scale',stop:3});}]){
    const m=model();change(m);assert.equal(planStudy(m,catalog).scenario.factorization,'nvf');
  }
  const m=model(18);m.layers[0].solidMedium='Ag';
  assert.equal(planStudy(m,catalog).scenario.factorization,'mapped');
  m.layers[0].shape='Circle';
  assert.throws(()=>planStudy(m,catalog),/1225/);
  m.layers[0].solidMedium='Default solid';
  assert.equal(recommend(m).rule,'mixed');
  m.layers.shift();assert.equal(recommend(m).rule,'inverse');
});
test('Square symmetry gives independent Jones values and agrees with a near-square cell',()=>{
  const m=model(7);m.layers[0].fillY=.25;
  const a=runStudy(m,catalog).samples[0].orders[0];
  m.layers[0].fillY+=1e-11;
  const b=runStudy(m,catalog).samples[0].orders[0];
  for(const side of ['jonesR','jonesT']){
    assert.notEqual(a[side][0][0],a[side][1][1]);
    assert.deepEqual(a[side][0][0],a[side][1][1]);
    for(let j=0;j<2;j++)assert.ok(a[side][j][j].every((x,i)=>Math.abs(x-b[side][j][j][i])<1e-7));
  }
});
test('Thickness sweep reuses only matching entrance slabs across fill changes',()=>{
  const m=model(7);
  m.study.mode='Multi-parameter sweep';
  Object.assign(m.variables[0],{start:.25,stop:.31,count:2});
  Object.assign(m.variables[1],{axis:'Thickness / period',layer:2,start:.1,stop:.15,count:2});
  const r=runStudy(m,catalog);
  m.study.mode='Spectrum';
  for(const {point,samples} of r.runs){
    m.layers[0].fill=point[0];m.layers[1].ratio=point[1];
    assert.deepEqual(samples,runStudy(m,catalog).samples);
  }
});

test('Auto matches explicit methods for all archived Au/Ag geometries and both polarizations at preview order',()=>{
  for(const [metal,x,y,gap,w] of read('tests/metal-cases')){
    const m=model(3);
    m.layers[0].solidMedium=m.layers[2].solidMedium=metal;
    Object.assign(m.layers[0],{fill:x/240,fillY:y/240});
    m.layers[1].ratio=gap/240;m.optics.wavelength=w/1000;
    m.study.targetY=1; // Inactive for spectrum.
    const a=runStudy(m,catalog);
    assert.equal(a.rule,'mapped');
    m.optics.rule='Mapped Fourier';
    assert.deepEqual(a,runStudy(m,catalog));
  }
});
test('Worker resolves Auto once for joint convergence and reports the concrete rule',async()=>{
  const modelForWorker=model(2),messages=[];
  Object.assign(modelForWorker.study,{mode:'Convergence',criterion:'Standard',maxM:5});
  globalThis.self={postMessage:m=>messages.push(structuredClone(m))};
  try{
    await import('../scalar/worker.js');
    self.onmessage({data:structuredClone({model:modelForWorker,catalog})});
    const {result,error}=messages.pop();
    assert.ifError(error);
    assert.equal(result.rule,'mapped');
    assert.equal(result.runs.length,4);
    assert.ok(Number.isFinite(result.runs.at(-1).phaseDelta));
  }finally{delete globalThis.self;}
});
test('Auto fallback executes the selected solver for general patterns and uniform films',()=>{
  for(const [name,change] of [['NVF',m=>m.layers[0].shape='Circle'],
    ['Li',m=>m.layers[0].solidMedium='Default solid'],['Full',m=>m.layers.shift()]]){
    const m=model();change(m);
    const a=runStudy(m,catalog);
    m.optics.rule=name;
    assert.deepEqual(a,runStudy(m,catalog));
  }
});

test('Projected UI offers Auto with manual default and updates advice before solving',async()=>{
  const {loadScenarios,selectSchema}=await import('../js/profiles.js');
  const open=p=>JSON.parse(readFileSync(new URL(p,import.meta.url)));
  const modes=await loadScenarios(f=>open('../rcwa-rust/src/scenarios/'+f));
  const mode=modes.find(p=>p.id==='vector-2d');
  mode.catalog=catalog;
  const field=selectSchema(open('../../rcwa.method'),mode).properties.model.properties.optics.properties.rule;
  assert.ok(field.enum.includes('Auto'));
  assert.equal(field.default,'Full');
  const {mount}=await import('../scalar/view.js');
  function element(){
    return {children:[],style:{},setAttribute(){},append(x){this.children.push(x);},replaceChildren(){this.children=[];}};
  }
  globalThis.document={createElement:element};
  try{
    const host=element(),panel=mount(host),m=model(9);
    const hint=()=>host.children[0].children[1].textContent;
    panel.update({model:m});
    assert.match(hint(),/Auto selects Mapped Fourier/);
    m.optics.rule='Li';
    Object.assign(m.study,{mode:'Parameter sweep',axis:'Angle (deg)'});
    panel.update({model:m});
    assert.match(hint(),/Recommended: NVF.*361.*289/);
    assert.equal(m.optics.rule,'Li');
    Object.assign(m.study,{mode:'Convergence',maxM:25});
    panel.update({model:m});
    assert.match(hint(),/2601.*2401/);
  }finally{delete globalThis.document;}
});

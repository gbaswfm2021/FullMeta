import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sample,sweep,issues} from './js/solver.js';


const example=name=>JSON.parse(readFileSync(new URL('./../../examples/'+name+'/rcwa.json',import.meta.url)));
const model=()=>example('strip-spectrum').model;
const close=(a,b,tol=1e-8)=>assert.ok(Math.abs(a-b)<tol,a+' vs '+b);

test('Local impedance, both buffers and truncated Gaussian',()=>{
  const m=example('copper-sliced').model;
  Object.assign(m.study,{order:32,method:'SlicedImpedance'});
  m.layers[0].slices=256;
  const [s]=sweep(m);
  close(s.R,.3678782022,1e-7);close(s.T,1-s.R);
  m.source.angle=5;
  assert.throws(()=>sweep(m),/zero phase shift per period/);
  Object.assign(m.source,{angle:0,kind:'Plane'});
  Object.assign(m.layers[0],{density:m.source.density,speed:m.source.speed,shape:'Strip'});
  const [air]=sweep(m),t=air.orders[32].t;
  close(air.R,0);close(air.T,1);
  close(t[0],Math.cos(2*Math.PI*3000/343));close(t[1],-Math.sin(2*Math.PI*3000/343));
});



test('Uniform fluid phase and oblique propagation',()=>{
  const a=model();
  a.source.angle=25;a.layers[0].fill=0;
  const o=sample(a,3000).orders[a.study.order];
  const p=2*Math.PI*3000/343*.04*Math.cos(25*Math.PI/180);
  close(o.R,0);close(o.T,1);close(o.t[0],Math.cos(p));close(o.t[1],-Math.sin(p));
});
test('Uniform slab against acoustic Fabry–Pérot formula and two half-slabs',()=>{
  const a=model(),l=a.layers[0];l.fill=1;
  const z=l.density*l.speed/(343*1.225);
  const expected=1/(1+((z-1/z)*Math.sin(2*Math.PI*3000*l.depth/l.speed)/2)**2);
  close(sample(a,3000).T,expected);
  l.depth/=2;a.layers.push({...l,id:'other'});
  close(sample(a,3000).T,expected);
});
test('Patterned spectrum, symmetry and nonzero diffraction',()=>{
  const samples=sweep(model());
  assert.equal(samples.length,41);
  assert.ok(samples.at(-1).orders[5].T>1e-4);
  for(const s of samples){
    close(s.R+s.T,1);
    for(const [i,o] of s.orders.entries()) close(o.T,s.orders.at(-1-i).T);
  }
});
test('Gaussian copper array and insufficient orders',()=>{
  const a=example('air-copper-array').model;
  const [s]=sweep(a);
  close(s.R+s.T,1,1e-6);
  assert.equal(s.orders.filter(o=>o.angle!==null).length,27);
  a.study.order=10;assert.ok(issues(a).length);
  a.study.order=24;a.layers[0].depth=2;assert.throws(()=>sweep(a),/diameter/);
});
test('Explicit cutoff diagnostic',()=>assert.throws(()=>sample(model(),343/.15),/cutoff/));

test('Periodic cylinder converges independently of slice count and agrees with Q4 FEM',()=>{
  const m=example('air-copper-array').model;
  const data=readFileSync(new URL('./validation/fem.csv',import.meta.url),'utf8').trim().split(/\r?\n/).slice(1);
  for(const M of [14,20,24,32]){
    m.study.order=M;
    m.layers[0].slices=M;
    const [s]=sweep(m);
    close(s.R,.38290442201,1e-9);
    for(const row of data){
      const [i,R,T,rr,ri,tr,ti]=row.split(',').map(Number);
      const o=s.orders[M+i];
      close(o.R,R,1e-7);close(o.T,T,1e-7);
      [rr,ri,tr,ti].forEach((v,j)=>close([...o.r,...o.t][j],v,1e-6));
    }
  }
});

test('Oblique circular orders mirror under reversed incidence',()=>{
  const m=example('air-copper-array').model;
  m.source.angle=20;
  const [s]=sweep(m);
  m.source.angle=-20;
  const [t]=sweep(m);
  s.orders.forEach((o,i)=>{
    close(o.R,t.orders.at(-1-i).R);
    close(o.T,t.orders.at(-1-i).T);
  });
  m.layers.push({...m.layers[0],id:'second'});
  assert.throws(()=>sweep(m),/single row of cylinders/);
});

test('Sliced copper converges in power and complex amplitudes against both references',()=>{
  const model=example('copper-sliced').model;
  assert.equal(model.study.method,'Sliced');
  const [s]=sweep(model), [ref]=sweep(example('air-copper-array').model);
  const fem=readFileSync(new URL('./validation/fem.csv',import.meta.url),'utf8').trim().split(/\r?\n/).slice(1);
  const active=s.orders.filter(o=>o.angle!==null);
  assert.equal(active.length,fem.length);
  close(s.R,ref.R,2e-5);close(s.T,ref.T,2e-5);
  for(const line of fem){
    const [m,R,T,rr,ri,tr,ti]=line.split(',').map(Number);
    const o=active.find(v=>v.m===m);
    for(const v of [{R,T,r:[rr,ri],t:[tr,ti]},ref.orders.find(v=>v.m===m)]){
      close(o.R,v.R,2e-5);close(o.T,v.T,2e-5);
      for(const key of ['r','t']) assert.ok(Math.hypot(o[key][0]-v[key][0],o[key][1]-v[key][1])<3e-5);
    }
  }
});
test('Sliced multilayer scattering agrees between cosine and full Fourier bases',()=>{
  const m=model();
  m.layers.push({...m.layers[0],id:'second',density:8100,speed:4000,fill:.28});
  const v=sample(m,3000);
  m.source.angle=1e-10;
  const w=sample(m,3000);
  v.orders.forEach((o,i)=>{
    for(const key of ['r','t']) for(let d=0;d<2;d++) close(o[key][d],w.orders[i][key][d],1e-7);
  });
});

import {slices} from './js/solver.js';
test('Concave layer gives separate intervals and keeps the material identities',()=>{
  const v=example('multi-region');
  const m=v.model;
  const parts=slices(m);
  assert.equal(parts.length,96);
  close(parts.reduce((a,s)=>a+s.depth,0),.12);
  assert.deepEqual(parts.find(s=>s.regions.length===3).regions.map(r=>r.material.name),['A','A','B']);
  const [s]=sweep(m);
  const ref=readFileSync(new URL('./validation/polygon-fem.csv',import.meta.url),'utf8').trim().split(/\r?\n/).slice(1);
  assert.equal(s.orders.filter(o=>o.angle!==null).length,ref.length);
  for(const row of ref){
    const [i,R,T,rr,ri,tr,ti]=row.split(',').map(Number),o=s.orders[m.study.order+i];
    close(o.R,R,1e-4);close(o.T,T,1e-4);
    assert.ok(Math.hypot(o.r[0]-rr,o.r[1]-ri)<2e-4);
    assert.ok(Math.hypot(o.t[0]-tr,o.t[1]-ti)<2e-4);
  }
});
test('Polygon overlaps, void, empty background and invalid coordinates',()=>{
  const m=example('multi-region').model,l=m.layers[0];
  l.contours='A 2 200\nB 3 250\nA 0,-.12 .12,-.12 .12,.12 0,.12\nB 0,-.06 .12,-.06 .12,.06 0,.06\nair 0,-.03 .12,-.03 .12,.03 0,.03';
  const segments=slices(m)[0].regions;
  assert.deepEqual(segments.map(r=>r.material.name),['A','B','B','A']);
  close(segments.reduce((a,s)=>a+s.hi-s.lo,0),.6);
  for(const value of ['A 1 2','A 0,0 .1,0 .1,.1','A 1 2\nA 0,0 .2,0 .1,.1','A -1 2\nA 0,0 .1,0 .1,.1']){
    l.contours=value;
    assert.ok(issues(m).length);
  }
});
test('Translating an oblique grating preserves power and rotates each complex order',()=>{
  const m=model(),l=m.layers[0];
  m.source.angle=12;l.fill=.4;
  const base=sample(m,3000);
  l.shape='Polygon';l.slices=3;
  l.contours='A 3 235\nA 0,-.015 .04,-.015 .04,.045 0,.045';
  const shifted=sample(m,3000);
  for(const [i,o] of base.orders.entries()){
    const phase=2*Math.PI*o.m*.015/m.cell.period;
    for(const k of ['r','t']){
      const [x,y]=o[k],[u,v]=shifted.orders[i][k];
      close(u,x*Math.cos(phase)-y*Math.sin(phase));
      close(v,x*Math.sin(phase)+y*Math.cos(phase));
    }
  }
});

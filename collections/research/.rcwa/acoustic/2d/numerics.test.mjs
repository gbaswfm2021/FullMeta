import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';


import {sweep,pressure} from './js/solver.js';
import {coefficients} from './js/fourier.js';
const read=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const example=id=>JSON.parse(read('../../examples/'+id+'/rcwa.json'));
const doc=example('dual-lattice');
const near=(x,y,tol=1e-9)=>assert.ok(Math.abs(x-y)<tol,x+' vs '+y);
const [s]=sweep(doc.model);
const active=s.orders.filter(o=>o.angle!==null);
assert.equal(active.length,6);
for(const row of read('validation/fem.csv').trim().split(/\r?\n/).slice(1)){
  const [m,n,R,T,...waves]=row.split(',').map(Number);
  const o=active.find(v=>v.m===m&&v.n===n);
  near(o.R,R,.0001);near(o.T,T,.0001);
  [...o.r,...o.t,...o.p].forEach((v,i)=>near(v,waves[i],.001));
}
const ring=example('oblique-ring').model;
for(const v of sweep(ring)) near(v.error,0);
const model=structuredClone(doc.model);
const {source,study,layers}=model;
study.mx=study.my=2;
for(const l of layers)l.contours='';
const k=2*Math.PI*study.startHz/source.speed;
for(const plane of [0,.34,.6,1]){
  study.plane=plane;
  const [a]=sweep(model);
  near(a.R,0);near(a.T,1);
  const center=a.orders.find(o=>!o.m&&!o.n);
  for(const [x,y] of [[0,0],[.16,0],[0,.14],[.1,.13]]){
    const phi=center.kx*x+center.ky*y+k*Math.cos(Math.PI/18)*.05*plane;
    const p=pressure(a,x,y);
    near(p[0],Math.cos(phi));near(p[1],-Math.sin(phi));
  }
}
source.angle=0;
const full='H 2.45 343\nH 0,0 .16,0 .16,.14 0,.14';
layers[0].contours=full;
near(sweep(model)[0].T,1/(1+(.75*Math.sin(k*.03))**2));
const coeff=()=>coefficients(layers[0],model).get('0,0')[0];
layers[0].contours=full+'\nair 0,0 .16,0 0,.14';
near(coeff(),.75);
layers[0].contours='H 2.45 343\nH 0,0 .16,0 0,.14\nH 0,0 .16,0 .16,.14';
near(coeff(),.625);
layers[0].contours='X 0,0 .16,0 .16,.14';
assert.throws(()=>sweep(model),/Declare/);
layers[0].contours='';
study.startHz=343/.16;
assert.throws(()=>sweep(model),/cutoff/);
const pillar=structuredClone(doc.model);
pillar.cell={periodX:.5,periodY:.5};
pillar.source.angle=0;
pillar.layers=[{id:'a',name:'air',depth:.15,contours:''},
  {id:'cu',name:'column',depth:.2,contours:'Cu 8960 4760\nCu circle .25 .25 .1'},
  {id:'b',name:'air',depth:.15,contours:''}];
Object.assign(pillar.study,{mx:8,my:8,port:'Impedance',startHz:500,plane:.5});
near(coefficients(pillar.layers[1],pillar).get('0,0')[0],1+(1.225/8960-1)*Math.PI*.04);
const [cu]=sweep(pillar);
near(cu.R+cu.T,1);near(cu.R,.01525689138547);
assert.equal(cu.orders.length,289);
const zero=cu.orders.find(o=>!o.m&&!o.n);
assert.ok(cu.R>zero.R+.003);
// Check the symmetry reduction against a direct Fourier solve at the same
// order by projecting the unreduced operators on the symmetric subspace.
const {operators}=await import('./js/fourier.js');
const {apply}=await import('./js/slab.js');
const raw=cu.orders.map(({m,n})=>({m,n,x:m*343/250,y:n*343/250}));
const orbits=Map.groupBy(raw,o=>Math.min(Math.abs(o.m),Math.abs(o.n))*100+Math.max(Math.abs(o.m),Math.abs(o.n)));
const groups=[...orbits.values()],map=coefficients(pillar.layers[1],pillar);
const fullOps=operators(map,raw),reducedOps=operators(map,groups.map(g=>g[0]),groups);
const expand=values=>{
  const a=new Float64Array(2*raw.length);
  groups.forEach((g,j)=>g.forEach(o=>{
    const i=raw.indexOf(o);
    for(let k=0;k<2;k++)a[2*i+k]=values[2*j+k]/Math.sqrt(g.length);
  }));
  return a;
};
const input=Float64Array.from({length:groups.length*2},(_,i)=>Math.cos(i));
for(const j of [0,1]){
  const out=apply(fullOps[j],expand(input));
  expand(apply(reducedOps[j],input)).forEach((x,i)=>near(x,out[i],1e-6));
}
pillar.source.angle=3;
assert.throws(()=>sweep(pillar),/normal incidence/);
console.log('Schema, examples, FEM modes, Bloch field, slab, disk, symmetry and impedance passed.');

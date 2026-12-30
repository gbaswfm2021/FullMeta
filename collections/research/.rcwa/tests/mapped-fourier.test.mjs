import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runStudy} from '../scalar/study.js';
import {catalogOf,planarCatalog} from '../scalar/model.js';
import {mappedAxis} from '../scalar/mapped.mjs';
import {projector,compress,sector} from '../scalar/nvf.mjs';
import {csvLines} from '../scalar/view.js';
const read=p=>JSON.parse(readFileSync(new URL('../'+p+'.json',import.meta.url)));
const catalog=planarCatalog(catalogOf(['maxwell','fluid'].map(n=>read('scalar/scenarios/'+n))));
function model(){
  const m=read('examples/gold-nanobrick/rcwa').model;
  m.optics.rule='Mapped Fourier';
  Object.assign(m.study,{order:3,orderY:4});
  return m;
}
const close=(a,b,t=1e-9)=>assert.ok(Math.abs(a-b)<t,a+' vs '+b);
test('Mapped axis integrates the fill and its binary masks are projectors',()=>{
  for(const f of [.1,.25,100/240,.88])for(const m of [2,5,16,17]){
    const a=mappedAxis(m,f,1);
    close(a.even[0][0],f);
    for(const P of [a.even,a.odd])P.forEach((row,i)=>row.forEach((x,j)=>
      close(row.reduce((s,y,k)=>s+y*P[k][j],0),x)));
  }
});
test('Rotating the rectangle and exchanging unequal truncations swaps the Jones entries',()=>{
  const m=model(),l=m.layers[0];
  const run=()=>runStudy(m,catalog).samples[0].orders[0];
  const a=run();
  [l.fill,l.fillY]=[l.fillY,l.fill];
  Object.assign(m.study,{order:4,orderY:3});
  const b=run();
  for(const key of ['jonesR','jonesT'])for(let j=0;j<2;j++)
    a[key][j][j].forEach((x,i)=>close(x,b[key][1-j][1-j][i]));
});
test('Lossless patterned layer balances flux across unequal ports',()=>{
  const m=model();m.layers.length=1;m.layers[0].solidMedium='Default solid';m.optics.substrate=1.3;
  for(const polarization of ['p','s']){
    m.study.polarization=polarization;
    const v=runStudy(m,catalog).samples[0];
    close(v.R+v.T,1,1e-8);
  }
});
test('Mapped specular CSV keeps nonzero internal orders and rejects unreported targets',()=>{
  const m=model(),r=runStudy(m,catalog),[head,row]=csvLines(r).map(x=>x.split(','));
  assert.equal(row[head.indexOf('Mx')],'3');assert.equal(row[head.indexOf('My')],'4');
  Object.assign(m.study,{mode:'Convergence',criterion:'Standard',metric:'Total R',targetY:1});
  assert.throws(()=>runStudy(m,catalog),/reports only/);
});
test('Mapped calculation fails closed outside its valid geometry and incidence',()=>{
  for(const modify of [m=>m.study.angleDeg=1,m=>m.study.azimuthDeg=90,m=>m.layers[0].shape='Circle',
    m=>m.layers[0].fill=0,m=>m.optics.period=.85,m=>m.layers.push({...m.layers[0],id:'extra',fill:.4})]){
    const m=model();modify(m);assert.throws(()=>runStudy(m,catalog),/Mapped/);
  }
});
test('NVF directly projected mirror sectors match full tensor and retain unit trace',()=>{
  const labels=[];
  for(let m=-3;m<=3;m++)for(let n=-2;n<=2;n++)labels.push({m,n});
  const grid={mx:3,my:2,X:labels,labels,period:240,periodY:240},N=labels.length;
  const l=model().layers[0],P=projector(l,grid);
  for(let i=0;i<N;i++)for(let j=0;j<N;j++)
    close(P[2*(i*2*N+j)]+P[2*((i+N)*2*N+j+N)],Number(i===j));
  for(const a of [0,1]){
    const b=sector(grid,a),reduced=projector(l,grid,b);
    compress(P,b).forEach((x,i)=>close(x,reduced[i],1e-12));
  }
});
test('NVF strip normal points along the correct coordinate',()=>{
  const grid={mx:0,my:0,labels:[{m:0,n:0}],period:1,periodY:1};
  for(const d of [0,1]){
    const P=projector({shape:'Rectangle',fill:d?1:.5,fillY:d?.5:1},grid);
    close(P[0],1-d);close(P[6],d);close(P[2],0);
  }
});

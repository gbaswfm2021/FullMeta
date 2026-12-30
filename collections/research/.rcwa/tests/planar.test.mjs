import {nativeEngine} from './native-engine.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {sample} from '../acoustic/2d/js/solver.js';
import {solveWave} from '../scalar/engine.mjs';
import {csvLines} from '../scalar/view.js';
import {planStudy,runStudy} from '../scalar/study.js';
import {catalogOf,planarCatalog} from '../scalar/model.js';
import {createSchemaBasedProject} from '@fullmeta/module/application/task-initializer.js';
import {createDraft,loadScenarios} from '../js/profiles.js';
const read=p=>JSON.parse(readFileSync(new URL('../scalar/'+p+'.json',import.meta.url)));
const run=(id,t)=>solveWave(read('scenarios/'+id),t).samples[0];
const close=(a,b,eps=1e-9)=>assert.ok(Math.abs(a-b)<eps,a+' vs '+b);
const modes=await loadScenarios(f=>read('../rcwa-rust/src/scenarios/'+f.slice(0,-5)));
const catalog=planarCatalog(catalogOf(['maxwell','fluid'].map(name=>read('scenarios/'+name))));
modes.find(p=>p.id==='vector-2d').catalog=catalog;
const fresh=()=>createDraft(JSON.parse(readFileSync(new URL('../../rcwa.method',import.meta.url))),modes,
  createSchemaBasedProject,{projectId:'planar',profileId:'vector-2d'}).model;

test('Independent native 2D reference for both polarizations, shapes and factorizations',{skip:!nativeEngine},()=>{
  for(const circle of [false,true])for(const rule of ['full','li','nvf']){
    const doc={application:'rcwa',format:'fullmeta-rcwa/1',model:{
    customGeometry:{periodUm:1.5,periodYUm:1.23,layers:[{id:'bar',type:'rectangular2d',fillX:.45,fillY:.6,thicknessUm:.4}]},
    materialLibrary:[{name:'Air',regions:['incident','exit','layer/bar/groove'],refractiveIndexReal:1,refractiveIndexImag:0},{name:'Bar',regions:['layer/bar/ridge'],refractiveIndexReal:1.5,refractiveIndexImag:0}],
    customStudy:{convolution:rule,fourierOrder:3,fourierOrderY:2,transmittedOrder:0,transmittedOrderY:0,wavelengthStartUm:1,wavelengthEndUm:1.01,wavelengthStepUm:.01},
    excitation:{polarization:'TE+TM',incidenceAngleDeg:20,azimuthAngleDeg:35},ports:{}}};
    if(circle)doc.model.customGeometry.layers=[{id:'bar',type:'circular2d',thicknessUm:.4,radiusUm:.36}];
    const res=spawnSync(nativeEngine,['--run-study'],{input:JSON.stringify(doc),encoding:'utf8',maxBuffer:1e7});
    if(res.status!==0)throw Error(res.stderr.slice(0,300));const ref=JSON.parse(res.stdout).samples[0];
    const t={...read('examples/optics'),order:3,orderY:2,periodY:1.23e-6,angleDeg:20,azimuthDeg:35};
    Object.assign(t.layers[0],circle?{shape:'Circle',fill:.72/1.23}:{shape:'Rectangle',fillY:.6});
    const s=read("scenarios/maxwell");if(rule==='li')s.factorization='mixed';if(rule==='nvf')s.factorization='nvf';
    for(const [col,polarization,b] of [[0,'s',ref.te],[1,'p',ref.tm]]){
      const v=solveWave(s,{...t,polarization}).samples[0];
      close(v.T,b.transmittance);close(v.R,b.reflectance);
      assert.equal(v.orders.length,35);
      assert.ok(v.orders.some(o=>o.m&&o.n&&o.T>1e-6));
      v.orders.forEach((o,i)=>{
        assert.equal((o.m+3)*5+o.n+2,i);
        for(const [key,prefix] of [['R','reflected'],['T','transmitted']]){
          close(o[key+'s'],b[prefix+'Sp'][i][0]);close(o[key+'p'],b[prefix+'Sp'][i][1]);
          if(!o.transmittedOpen)continue;
          const [s,p]=o['jones'+key].map(row=>row[col]);
          const [ex,ey]=b[prefix+'ElectricXy'][i];
          const phi=Math.atan2(o.ky,o.kx),u=Math.cos(phi),w=Math.sin(phi);
          const q=Math.sqrt(1-(o.kx**2+o.ky**2)/(2*Math.PI*1e6)**2);
          for(const j of [0,1]){
            close(-w*s[j]+u*q*p[j],ex[j]);
            close(u*s[j]+w*q*p[j],ey[j]);
          }
        }
      });
    }
  }
});

test('Fluid grating agrees with 2D acoustic polygon integration and translated phases',()=>{
  const reference=sample({
    cell:{periodX:.15,periodY:.123},source:{density:1.225,speed:343,angle:20,azimuth:35},
    study:{mx:3,my:2,plane:1,port:'Open'},
    layers:[{depth:.04,contours:'A 3 235\nA .04125,.0246 .10875,.0246 .10875,.0984 .04125,.0984'}]
  },3430);
  const t={...read('examples/pressure'),periodY:.123,order:3,orderY:2,angleDeg:20,azimuthDeg:35};
  Object.assign(t.layers[0],{shape:'Rectangle',fillY:.6});
  const result=run('fluid',t);
  close(reference.T,result.T);
  result.orders.forEach((o,i)=>{
    for(const key of ['r','t'])for(const j of [0,1])close(o[key][j],(-1)**(o.m+o.n)*reference.orders[i][key][j]);
  });
});

test('2D flat strips reduce to the shared 1D solution and all nonzero y harmonics vanish',()=>{
  const t=read('examples/conical-optics');t.order=3;
  const a=run('maxwell',t);
  Object.assign(t,{periodY:1.23e-6,orderY:2});
  Object.assign(t.layers[0],{shape:'Rectangle',fillY:1});
  const b=run('maxwell',t);
  close(a.T,b.T);
  for(const o of b.orders)close(o.T,o.n?0:a.orders[o.m+3].T);
});

test('Both study adapters select the full order pair and retain all harmonics in CSV',()=>{
  for(const entry of catalog){
    const m=fresh();
    Object.assign(m.study,{activeWave:entry.ui.name,mode:'Multi-variable optimization',
      metric:'Order T',targetOrder:0,targetY:1,rounds:1});
    for(const v of m.variables)v.count=2;
    const original=structuredClone(m),r=runStudy(m,catalog);
    assert.deepEqual(m,original);
    for(const row of r.runs)close(row.score,row.samples[0].orders.find(o=>!o.m&&o.n===1).T);
    const csv=csvLines(r);
    assert.match(csv[0],/frequency_Hz,m,n,Mx,My/);
    assert.equal(csv.length,r.runs.length*25+1);
    assert.ok(csv.every(l=>l.split(',').length===csv[0].split(',').length));
  }
});

test('2D convergence steps both orders and rejects invalid requests',()=>{
  const m=fresh();
  Object.assign(m.study,{mode:'Convergence',activeWave:'Acoustic pressure and velocity'});
  const r=runStudy(m,catalog);
  assert.deepEqual(r.runs.map(v=>v.samples[0].orders.length),[25,49,81]);
  m.study.maxM=6;assert.throws(()=>planStudy(m,catalog),/121/);
  Object.assign(m.study,{mode:'Parameter sweep',metric:'Order T',targetY:3});
  assert.throws(()=>planStudy(m,catalog),/order n/);
  Object.assign(m.study,{targetY:0,axis:'Y fill'});m.layers[0].shape='Circle';
  assert.throws(()=>planStudy(m,catalog),/rectangular/);
});

test('Circular pillar, rectangular layer and unequal optical ports conserve power',()=>{
  const m=fresh();
  m.optics.substrate=1.45;
  m.layers.push({...m.layers[0],shape:'Circle',fill:.48,ratio:.09,id:'second'});
  const v=runStudy(m,catalog).samples[0];
  close(v.R+v.T,1);
  m.optics.loss=.15;
  const lossy=runStudy(m,catalog).samples[0];
  assert.ok(lossy.absorption>0);
});

test('Legacy links, independent backgrounds and uniform films in a planar task',()=>{
  const m=fresh();
  const l=m.layers[0];
  assert.equal(l.gapMedium,'Incident');
  delete l.solidMedium;
  delete l.gapMedium;
  m.optics.ambient=1.45;
  const task=()=>planStudy(m,catalog).task;
  assert.equal(task().layers[0].groove,'ambient');
  Object.assign(l,{gapMedium:'Custom',gapN:1,gapK:0});
  assert.deepEqual(task().materials.gap0.epsilon,[task().materials.exit.epsilon,-0]);
  assert.notEqual(task().layers[0].groove,'ambient');
  l.gapMedium='Exit';
  assert.equal(task().layers[0].groove,'exit');
  l.gapMedium='missing';
  assert.throws(task,/Invalid material/);
  Object.assign(l,{shape:'Uniform',solidMedium:'Custom',solidN:1.45,solidK:0});
  const film=task().layers[0];
  assert.equal(film.ridge,film.groove);
  assert.equal(film.fill*film.fillY,1);
  Object.assign(m.study,{mode:'Parameter sweep',axis:'Fill fraction'});
  assert.throws(task,/Uniform films/);
  l.solidK=-1;
  assert.throws(task,/extinction/);
});

test('Fan and Pors unit cells against native Full M=5 single-frequency powers',()=>{
  for(const fan of [true,false]){
    const m=fresh(),p=fan?500:240;
    Object.assign(m.study,{angleDeg:0,azimuthDeg:0,order:5,orderY:5,points:1});
    Object.assign(m.optics,{period:p/1000,periodY:p/1000,wavelength:fan?.81:.8,ambient:fan?1.45:1,
      substrate:1,index:fan?2.178:.15351766513056836,loss:fan?0:4.907652841781874,rule:'Full'});
    const l=m.layers[0];
    Object.assign(l,{ratio:(fan?1000:50)/p,fill:(fan?300:60)/p,fillY:(fan?200:100)/p});
    if(fan)Object.assign(l,{gapMedium:'Custom',gapN:1,gapK:0});
    else m.layers.push({...l,id:'s2',shape:'Uniform',solidMedium:'Custom',solidN:1.45,solidK:0},
      {...l,id:'s3',shape:'Uniform',ratio:120/p});
    const powers=fan?[[.020531364727768692,.9794686352722336],[.08717320237279452,.9128267976271941]]:
      [[.17711195670097238,6.909392085730629e-5],[.7102276277275466,9.168218791695196e-5]];
    for(const [i,polarization] of ['s','p'].entries()){
      m.study.polarization=polarization;
      const s=runStudy(JSON.parse(JSON.stringify(m)),catalog).samples[0];
      close(s.R,powers[i][0]);close(s.T,powers[i][1]);
    }
  }
});

test('Dispersive planar Maxwell evaluates the table at each wavelength and rejects extrapolation',()=>{
  const m=fresh();
  Object.assign(m.study,{angleDeg:0,order:2,orderY:2,points:3,span:10});
  Object.assign(m.optics,{period:.24,periodY:.24,wavelength:.8,rule:'NVF'});
  const l=m.layers[0];
  for(const metal of ['Au','Ag','Cu']){
    l.solidMedium=metal;
    const {samples}=runStudy(m,catalog);
    assert.equal(samples.length,3);
    assert.equal(new Set(samples.map(s=>s.indices[0].k)).size,3);
    for(const s of samples){
      const {n,k,wavelengthUm}=s.indices[0];
      assert.ok(s.absorption>0);
      const fixed=structuredClone(m);
      fixed.study.points=1;
      fixed.optics.wavelength=wavelengthUm;
      Object.assign(fixed.layers[0],{solidMedium:'Custom',solidN:n,solidK:k});
      close(s.R,runStudy(fixed,catalog).samples[0].R);
    }
    if(metal==='Au'){
      close(samples[1].indices[0].n,.15351766513056836);
      close(samples[1].indices[0].k,4.907652841781874);
    }
  }
  m.optics.wavelength=1.93;
  assert.throws(()=>planStudy(m,catalog),/Extrapolation/);
});

test('NVF Pors mirror reduction agrees with the native gold reference for both columns',()=>{
  const m=fresh();
  Object.assign(m.study,{angleDeg:0,azimuthDeg:0,order:5,orderY:5});
  Object.assign(m.optics,{period:.24,periodY:.24,wavelength:.8,rule:'NVF'});
  const l=m.layers[0];
  Object.assign(l,{solidMedium:'Au',fill:.25,fillY:100/240,ratio:50/240});
  m.layers.push({...l,id:'s2',shape:'Uniform',solidMedium:'Custom',solidN:1.45,solidK:0},
    {...l,id:'s3',shape:'Uniform',ratio:.5});
  const zero=()=>runStudy(m,catalog).samples[0].orders.find(o=>!o.m&&!o.n);
  const a=zero();
  close(a.R,.7288193710019602,1e-7);
  close(a.jonesR[1][1].reduce((s,x)=>s+x*x,0),.87112801679416,1e-7);
  m.study.angleDeg=1e-8;
  const b=zero();
  for(const key of ['jonesR','jonesT'])a[key].flat(2).forEach((v,i)=>close(v,b[key].flat(2)[i],2e-7));
});

test('Spatial budgets follow Maxwell incidence, including convergence endpoints',()=>{
  const m=fresh();
  Object.assign(m.study,{angleDeg:0,order:17,orderY:17});
  planStudy(m,catalog);
  m.study.order=18;
  assert.throws(()=>planStudy(m,catalog),/1225/);
  Object.assign(m.study,{angleDeg:5,order:8,orderY:8});
  planStudy(m,catalog);
  m.study.order=9;
  assert.throws(()=>planStudy(m,catalog),/289/);
  Object.assign(m.study,{angleDeg:0,mode:'Convergence',maxM:18,stepM:1});
  assert.throws(()=>planStudy(m,catalog),/1225/);
});

for(const [name,rule,metric,expected] of [
  ['tio2-pillar','Full','T',[.9794686352722336,.9128267976271941]],
  ['gold-nanobrick','NVF','R',[.7288193710019602,.87112801679416]]
]){
  test('Packaged Vector Maxwell example runs for both inputs: '+name,()=>{
    const doc=read('../examples/'+name+'/rcwa');
    const m=doc.model;
    assert.equal(doc.scenario.profileId,'vector-2d');
    assert.equal(m.study.activeWave,'Vector Maxwell');
    assert.equal(m.optics.rule,rule);
    for(const [i,polarization] of ['s','p'].entries()){
      const input=structuredClone(m);
      input.study.polarization=polarization;
      const result=runStudy(input,catalog);
      assert.equal(result.samples.length,1);
      const sample=result.samples[0];
      assert.equal(sample.orders.length,121);
      close(sample[metric],expected[i],1e-7);
      if(rule==='NVF')assert.equal(sample.indices[0].metal,'Au');
      assert.ok(csvLines(result).length>=122);
    }
  });
}

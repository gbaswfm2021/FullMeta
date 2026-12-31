import {nativeEngine} from './native-engine.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {solveScalar} from '../scalar/engine.mjs';
import {sample} from '../acoustic/1d/js/solver.js';

const read=p=>JSON.parse(readFileSync(new URL('../'+p+'.json',import.meta.url)));
const profile=id=>read('scalar/scenarios/'+id);
const task=id=>read('scalar/examples/'+id);
const first=(id,t)=>solveScalar(profile(id),t).samples[0];
function close(x,y,eps=1e-8){
  assert.ok(Math.abs(x-y)<eps, x+' vs '+y);
}
function compare(x,y){
  close(x.R,y.R);close(x.T,y.T);
  assert.equal(x.orders.length,y.orders.length);
  x.orders.forEach((o,i)=>{
    const b=y.orders[i];
    for(const k of ['R','T'])close(o[k],b[k]);
    for(const k of ['r','t'])for(const j of [0,1])close(o[k][j],b[k][j]);
  });
}
test('Pressure grating matches the existing sliced solver including evanescent amplitudes',()=>{
  for(const angle of [0,17]){
    const t=task('pressure'), m=read('examples/strip-spectrum/rcwa').model;
    t.angleDeg=m.source.angle=angle;m.study.order=t.order;
    t.frequenciesHz=[2800,3430,3900];
    for(const x of solveScalar(profile('pressure'),t).samples)
      compare(x,sample(m,x.frequencyHz));
  }
});
test('New SH scenario matches the analytic shear impedance slab',()=>{
  const t=task('sh'); t.layers[0].fill=1;
  const {bar,ambient}=t.materials;
  const Z=m=>Math.sqrt(m.G*m.rho), ratio=Z(bar)/Z(ambient);
  t.frequenciesHz=[23500,30000,34400];
  for(const x of solveScalar(profile('sh'),t).samples){
    const phi=2*Math.PI*x.frequencyHz*t.layers[0].thickness*Math.sqrt(bar.rho/bar.G);
    const re=Math.cos(phi),im=(ratio+1/ratio)*Math.sin(phi)/2;
    const T=1/(re*re+im*im);
    close(x.T,T);close(x.R,1-T);
    close(x.orders[t.order].t[0],re*T);close(x.orders[t.order].t[1],-im*T);
  }
});
test('SH grating matches pressure under coefficient mapping with no physics switch',()=>{
  const t=task('sh'),a=structuredClone(t);
  for(const m of Object.values(a.materials)){m.c=Math.sqrt(m.G/m.rho);m.rho=1/m.G}
  t.angleDeg=a.angleDeg=17;
  compare(first('sh',t),first('pressure',a));
});
test('Two different open ports reproduce Fresnel reflection and transmitted power',()=>{
  for(const id of ['te','tm']){
    const t=task('optics');t.layers=[];t.exit='bar';t.angleDeg=25;
    const x=first(id,t),u=Math.sin(25*Math.PI/180),y=Math.cos(25*Math.PI/180);
    const z=Math.sqrt(2.25-u*u)/(id==='te'?1:2.25),r=(y-z)/(y+z);
    close(x.orders[t.order].r[0],r);close(x.R,r*r);close(x.T,1-r*r);
  }
});
test('Splitting a patterned layer preserves complex scattering',()=>{
  for(const id of ['te','tm','pressure','sh']){
    const t=task(['te','tm'].includes(id)?'optics':id);t.angleDeg=17;
    const x=first(id,t);t.layers[0].thickness/=2;t.layers.push({...t.layers[0]});
    compare(first(id,t),x);
  }
});
test('Passive metal film matches analytic complex transmission for both polarizations',()=>{
  const t=task('optics');t.layers[0].fill=1;t.layers[0].thickness=50e-9;
  const e=t.materials.ambient.epsilon;
  t.materials.bar.epsilon=[-8.96*e,-1.2*e]; // n = 0.2 - 3i
  // 1/t = cos(delta) + i (n + 1/n) sin(delta)/2
  const a=.2*Math.PI*.1,b=-3*Math.PI*.1;
  const cr=Math.cos(a)*Math.cosh(b),ci=-Math.sin(a)*Math.sinh(b);
  const sr=Math.sin(a)*Math.cosh(b),si=Math.cos(a)*Math.sinh(b);
  const d=(.2+.2/9.04)/2,f=(-3+3/9.04)/2;
  const re=cr-d*si-f*sr,im=ci+d*sr-f*si,T=1/(re*re+im*im);
  for(const id of ['te','tm']){
    const x=first(id,t);close(x.T,T);assert.ok(x.absorption>0);
    close(x.orders[t.order].t[0],re*T);close(x.orders[t.order].t[1],-im*T);
  }
});
test('Reject cutoffs, incomplete bases, invalid materials and unsupported rules',()=>{
  const t=task('pressure'),s=profile('pressure');
  assert.throws(()=>solveScalar(s,{...t,order:0}),/Increase/);
  assert.throws(()=>solveScalar(s,{...t,frequenciesHz:[343/.15]}),/cutoff/);
  assert.throws(()=>solveScalar({...s,A:{unknown:1}},t),/Missing/);
  assert.throws(()=>solveScalar({...s,factorization:'other'},t),/Unsupported/);
  assert.throws(()=>solveScalar({...s,A:{rho:1.2}},t),/power/);
});
for(const [label,n,kappa,convolution] of [
  ['dielectric',1.5,0,'full'],['metal',0.2,3,'full'],['metal',0.2,3,'li']
]){
  test(label+' '+convolution+' TE and TM match the native solver',{skip:!nativeEngine},()=>{
    let peak=0,peakAmplitude=0;
    for(const angle of [0,17])for(const M of [4,8,16,32]){
      const thicknessUm=kappa ? 0.05 : 0.4;
      const o={application:'rcwa',format:'fullmeta-rcwa/1',model:{
        customGeometry:{periodUm:1.5,layers:[{id:'bar',type:'rectangular',fill:.45,thicknessUm}]},
        materialLibrary:[
          {name:'Air',regions:['incident','exit','layer/bar/groove'],refractiveIndexReal:1,refractiveIndexImag:0},
          {name:'Bar',regions:['layer/bar/ridge'],refractiveIndexReal:n,refractiveIndexImag:kappa}
        ],
        customStudy:{convolution,fourierOrder:M,transmittedOrder:0,
          wavelengthStartUm:1,wavelengthEndUm:1.01,wavelengthStepUm:.01},
        excitation:{polarization:'TE+TM',incidenceAngleDeg:angle},ports:{}
      }};
      const exe=nativeEngine;
      const r=spawnSync(exe,['--run-study'],{input:JSON.stringify(o),encoding:'utf8',maxBuffer:1e7});
      assert.equal(r.status,0,r.stderr);
      const s=JSON.parse(r.stdout).samples[0];
      for(const id of ['te','tm']){
        const t={...task('optics'),angleDeg:angle,order:M};
        const e=t.materials.ambient.epsilon;
        t.materials.bar.epsilon=[(n*n-kappa*kappa)*e,-2*n*kappa*e];
        t.layers[0].thickness=thicknessUm*1e-6;
        const scenario=profile(id);
        if(id==='tm'&&convolution==='li')scenario.factorization='mixed';
        const b=s[id],v=solveScalar(scenario,t).samples[0];
        peak=Math.max(peak,Math.abs(v.T-b.transmittance),Math.abs(v.R-b.reflectance));
        const orders=b.transmitted.map((T,i)=>({
          T,R:b.reflected[i],r:b.reflectedAmplitudes[i],t:b.transmittedAmplitudes[i]}));
        compare(v,{R:b.reflectance,T:b.transmittance,orders});
        orders.forEach((o,i)=>{
          for(const k of ['r','t'])peakAmplitude=Math.max(peakAmplitude,
            Math.hypot(...o[k].map((x,j)=>x-v.orders[i][k][j])));
        });
      }
    }
    console.log(label,convolution,'max R/T deviation',peak,'max complex deviation',peakAmplitude);
  });
}

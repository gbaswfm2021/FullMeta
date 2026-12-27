// Scalar and coupled vector waves. z is the stacking direction.
// exp(+i omega t), exp(-i kx x). Complex numbers are [real, imaginary].
import {zeros,identity,solve} from '../acoustic/matrix.js';
import {lattice,materialMatrix,validateLattice} from './lattice.mjs';
import {propagate,reciprocal} from './propagation.mjs';
import {resolveMedia} from './dispersion.mjs';
import {maxwellPoint} from './maxwell.mjs';

function check(ok,message){if(!ok) throw new Error(message)}
const positive=x=>Number.isFinite(x)&&x>0;
const product=([a,b],[c,d])=>[a*c-b*d,a*d+b*c];
const real=z=>z[1]===0&&positive(z[0]);

// Evaluate a declarative monomial. Only named material properties and
// bounded integer powers are accepted. Never evaluate input as code.
function coefficient(rule,material){
  check(rule && typeof rule==='object' && !Array.isArray(rule),'Invalid coefficient rule');
  let v=[1,0];
  for(const [key,power] of Object.entries(rule)){
    check(Number.isInteger(power)&&Math.abs(power)<=4,'Invalid power for '+key);
    check(Object.hasOwn(material,key),'Missing material property '+key);
    const x=material[key], z=Array.isArray(x)?x:[x,0];
    check(z.length===2&&z.every(Number.isFinite)&&Math.hypot(...z)>0,'Invalid property '+key);
    for(let i=0;i<Math.abs(power);i++) v=product(v,power<0?reciprocal(z):z);
  }
  check(v.every(Number.isFinite)&&Math.hypot(...v)>0,'Invalid coefficient');
  return v;
}

function prepare(s,t){
  const maxwell=s.equation==='maxwell/1',acoustic=s.equation==='fluid/1';
  check((maxwell||acoustic||s.equation==='scalar-divergence/1') && typeof s.field==='string' && s.field.length,'Invalid scenario');
  check([1,-1].includes(s.orderSign),'Choose an order sign of +1 or -1');
  check(['direct','inverse','mixed'].includes(s.factorization)||(maxwell&&t.periodY!==undefined&&s.factorization==='nvf'),'Unsupported factorization');
  check(positive(t.period)&&Number.isInteger(t.order)&&t.order>=0&&t.order<=96,'Invalid period or order');
  check(Number.isFinite(t.angleDeg)&&Math.abs(t.angleDeg)<90,'Invalid incidence angle');
  check(Array.isArray(t.layers)&&t.layers.length<=128,'Invalid stack');
  if(maxwell||acoustic){
    const az=t.azimuthDeg??0;
    check(Number.isFinite(az)&&Math.abs(az)<=360,'Invalid azimuth');
  }
  if(maxwell){
    check(['s','p'].includes(t.polarization??'s'),'Select s or p polarization');
    check(['inverse','mixed','nvf'].includes(s.factorization),'Use Full, Li or planar NVF factorization for Maxwell');
    check(t.order<=48,'Maxwell supports Fourier order M up to 48');
  }
  if(maxwell||acoustic){
    const matches=(rule,expected)=>rule&&Object.keys(rule).length===Object.keys(expected).length&&
      Object.entries(expected).every(([key,power])=>rule[key]===power);
    check(maxwell?matches(s.A,{mu:-1})&&matches(s.B,{epsilon:1})
      :matches(s.A,{rho:-1})&&matches(s.B,{rho:-1,c:-2}),'Inconsistent vector material mapping');
  }
  if(t.periodY!==undefined||t.orderY!==undefined){
    check(maxwell||acoustic,'2D requires a vector or fluid scenario');
    if(acoustic)check(s.factorization==='direct','Use direct fluid factorization in 2D');
    validateLattice(t,maxwell);
  }
  const mat=id=>{
    check(typeof id==='string'&&Object.hasOwn(t.materials,id),'Unknown material '+id);
    const m=t.materials[id];
    if(maxwell)check(positive(m.mu)&&m.mu===t.materials[t.incident].mu,'Maxwell requires uniform real positive permeability');
    if(acoustic)check(positive(m.rho)&&positive(m.c),'Fluid density and speed must be positive');
    const A=coefficient(s.A,m),B=coefficient(s.B,m);
    check((real(A)||A[1]>0)&&(real(B)||B[1]<0),'Expected passive coefficients, exp(+i omega t)');
    return {A,B};
  };
  const entry=mat(t.incident),exit=mat(t.exit);
  for(const p of [entry,exit])check(real(p.A)&&real(p.B),'Ports must be real and positive');
  const normalize=({A,B})=>({a:A.map(x=>x/entry.A[0]),b:B.map(x=>x/entry.B[0])});
  const layers=t.layers.map(l=>{
    check(positive(l.thickness)&&Number.isFinite(l.fill)&&l.fill>=0&&l.fill<=1,'Invalid thickness or fill');
    return {...l,r:normalize(mat(l.ridge)),g:normalize(mat(l.groove))};
  });
  return {maxwell,acoustic,impedance:1/Math.sqrt(entry.A[0]*entry.B[0]),layers,out:normalize(exit),speed:Math.sqrt(entry.A[0]/entry.B[0])};
}

// The centred strip has real, even shape coefficients. Material contrasts
// can be complex. The normal and tangential rules need not coincide.
function operators(layer,grid,rule){
  const {r,g}=layer,{X,Y}=grid;
  const n=X.length,I=identity(n);
  const conv=(a,b)=>materialMatrix(layer,grid,a,b);
  const B=conv(r.b,g.b);
  const direct=rule!=='inverse'&&conv(r.a,g.a);
  const inv=rule!=='direct'&&conv(reciprocal(r.a),reciprocal(g.a));
  const normal=rule==='direct'?direct:solve(inv,I);
  const depth=rule==='inverse'?inv:solve(direct,I);
  const tangent=direct||(Y.some(y=>y!==0)?conv(r.a,g.a):normal);
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){
    const k=2*(i*n+j),q=X[i]*X[j],p=Y[i]*Y[j];
    B[k]-=p*tangent[k];B[k+1]-=p*tangent[k+1];
    B[k]-=q*normal[k];B[k+1]-=q*normal[k+1];
  }
  return [depth,B];
}

function port(a,b,X,ky){
  const n=X.length,Y=zeros(n);
  const orders=X.map((x,i)=>{
    const q=b/a-x*x-ky[i]*ky[i];
    check(Math.abs(q)>1e-12,'Port cutoff. Shift frequency or angle slightly.');
    const y=a*Math.sqrt(Math.abs(q));
    Y[2*i*(n+1)+(q<0?1:0)]=q>0?y:-y;
    return q>0?y:0;
  });
  return {Y,orders};
}

function pressureOrders(s,t,{layers,out,impedance,acoustic},grid,k){
  const {X,Y,labels}=grid,n=X.length,M=(n-1)/2;
  const left=port(1,1,X,Y),right=port(out.a[0],out.b[0],X,Y);
  const inc=left.orders[M],input=new Float64Array(2*n);
  input[2*M]=1;
  const [{r,t:tr}]=propagate(k,layers,l=>operators(l,grid,s.factorization),left.Y,right.Y,[input]);
  return X.map((x,i)=>{
    const pair=v=>[v[2*i],v[2*i+1]];
    const power=(v,p)=>p.orders[i]/inc*(v[2*i]**2+v[2*i+1]**2);
    const y=Y[i],o={...labels[i],kx:k*x,r:pair(r),t:pair(tr),R:power(r,left),T:power(tr,right),
      reflectedOpen:left.orders[i]>0,transmittedOpen:right.orders[i]>0};
    if(acoustic){
      // Velocity in m/s per Pa incident pressure, including evanescent fields.
      function velocity(p,a,port,sign){
        const h=2*i*(n+1);
        return [p.map(v=>a*x*v/impedance),p.map(v=>a*y*v/impedance),
          product(p,[port.Y[h],port.Y[h+1]]).map(v=>sign*v/impedance)];
      }
      o.ky=k*y;o.velocityR=velocity(o.r,1,left,-1);o.velocityT=velocity(o.t,out.a[0],right,1);
    }
    return o;
  });
}

function point(s,t,setup,frequencyHz){
  check(positive(frequencyHz),'Invalid frequency');
  const {layers,out,speed,maxwell,acoustic}=setup;
  const k=2*Math.PI*frequencyHz/speed;
  const phi=(maxwell||acoustic)?(t.azimuthDeg??0)*Math.PI/180:0;
  const tilt=Math.sin(t.angleDeg*Math.PI/180),x0=tilt*Math.cos(phi),y=tilt*Math.sin(phi);
  const grid=lattice(t,k,s.orderSign,x0,y,Math.sqrt(Math.max(1,out.b[0]/out.a[0])));
  const orders=maxwell?maxwellPoint(setup,grid,k,phi,s.factorization,t.polarization??'s')
    :pressureOrders(s,t,setup,grid,k);
  let R=0,T=0;
  for(const o of orders){R+=o.R;T+=o.T;}
  const absorption=1-R-T;
  const lossless=layers.every(l=>[l.r,l.g].every(m=>real(m.a)&&real(m.b)));
  check(Number.isFinite(absorption)&&absorption>=-1e-6&&(!lossless||Math.abs(absorption)<1e-6),
    'Power balance failed. Check materials and truncation.');
  // Port wave numbers retain the medium normalization used to build the lattice.
  return {frequencyHz,R,T,absorption,orders,kIn:k,kOut:k*Math.sqrt(out.b[0]/out.a[0]),
    angleDeg:t.angleDeg,azimuthDeg:(maxwell||acoustic)?t.azimuthDeg??0:0,
    optical:maxwell||s.ui?.group==='optics',...(maxwell?{polarization:t.polarization??'s'}:{})};
}

export function solveWave(scenario,task){
  const f=task.frequenciesHz;
  check(Array.isArray(f)&&f.length>0&&f.length<=4096,'Supply 1 to 4096 frequencies');
  const dispersive=Object.values(task.materials??{}).some(m=>m?.dispersion&&m.dispersion!=='constant');
  if(dispersive){
    check(scenario.equation==='maxwell/1','Metal tables require Vector Maxwell');
    return {format:'vector-spectrum/1',field:scenario.field,samples:f.map(hz=>{
      const {task:t,indices}=resolveMedia(task,hz);
      return {...point(scenario,t,prepare(scenario,t),hz),indices};
    })};
  }
  const setup=prepare(scenario,task);
  return {format:setup.maxwell||setup.acoustic?'vector-spectrum/1':'scalar-spectrum/1',field:scenario.field,
    samples:f.map(hz=>point(scenario,task,setup,hz))};
}

// Keep Phase 1 callers compatible.
export const solveScalar=solveWave;

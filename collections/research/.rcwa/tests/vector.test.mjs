import {nativeEngine} from './native-engine.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {solveWave} from '../scalar/engine.mjs';
import {csvLines} from '../scalar/view.js';

const read=p=>JSON.parse(readFileSync(new URL('../scalar/'+p+'.json',import.meta.url)));
const task=id=>read('examples/'+id);
const solve=(id,t,options={})=>solveWave({...read('scenarios/'+id),...options},t);
const first=(...args)=>solve(...args).samples[0];
const close=(a,b,tol=1e-9)=>assert.ok(Math.abs(a-b)<tol,a+' vs '+b);

test('Conical Maxwell amplitudes, both inputs and per-order powers match the native 2D engine for a y-invariant grating',
  {skip:!nativeEngine},()=>{
    for(const convolution of ['full','li']){
    const doc={application:'rcwa',format:'fullmeta-rcwa/1',model:{
    customGeometry:{periodUm:1.5,periodYUm:.4,layers:[{id:'bar',type:'rectangular2d',fillX:.45,fillY:1,thicknessUm:.4}]},
    materialLibrary:[{name:'Air',regions:['incident','exit','layer/bar/groove'],refractiveIndexReal:1,refractiveIndexImag:0},{name:'Bar',regions:['layer/bar/ridge'],refractiveIndexReal:1.5,refractiveIndexImag:0}],
    customStudy:{convolution,fourierOrder:5,fourierOrderY:0,transmittedOrder:0,transmittedOrderY:0,wavelengthStartUm:1,wavelengthEndUm:1.01,wavelengthStepUm:.01},
    excitation:{polarization:'TE+TM',incidenceAngleDeg:20,azimuthAngleDeg:35},ports:{}}};
    const res=spawnSync(nativeEngine,['--run-study'],{input:JSON.stringify(doc),encoding:'utf8',maxBuffer:1e7});
    if(res.status!==0)throw Error(res.stderr.slice(0,300));const ref=JSON.parse(res.stdout).samples[0];
    const t={...task('optics'),angleDeg:20,azimuthDeg:35,order:5};
    for(const [col,pol,b] of [[0,'s',ref.te],[1,'p',ref.tm]]){
      const v=first('maxwell',{...t,polarization:pol},{factorization:convolution==='li'?'mixed':'inverse'});
      close(v.R,b.reflectance);close(v.T,b.transmittance);
      assert.ok(v.orders[5][pol==='s'?'Tp':'Ts']>.001);
      v.orders.forEach((o,i)=>{
        const phi=Math.atan2(o.ky,o.kx),u=Math.cos(phi),w=Math.sin(phi);
        const q=Math.sqrt(1-(o.kx**2+o.ky**2)/(2*Math.PI*1e6)**2);
        for(const [key,prefix] of [['R','reflected'],['T','transmitted']]){
          close(o[key+'s'],b[prefix+'Sp'][i][0]);close(o[key+'p'],b[prefix+'Sp'][i][1]);
          if(!o.reflectedOpen)continue;
          const [s,p]=o['jones'+key].map(row=>row[col]);
          const [ex,ey]=b[prefix+'ElectricXy'][i];
          for(const j of [0,1]){
            close(-w*s[j]+u*q*p[j],ex[j]);close(u*s[j]+w*q*p[j],ey[j]);
          }
        }
      });
    }
    }
  });

test('In-plane Maxwell reduces to TE and TM for both Fourier rules, including a lossy stack',()=>{
  const t={...task('optics'),angleDeg:17};
  t.layers.push({...t.layers[0],thickness:9e-8,fill:.28});
  const e=t.materials.ambient.epsilon;
  for(const eps of [2.25*e,[-8.96*e,-1.2*e]]){
    t.materials.bar.epsilon=eps;
    for(const rule of ['inverse','mixed'])for(const [pol,id] of [['s','te'],['p','tm']]){
      const a=first('maxwell',{...t,polarization:pol},{factorization:rule});
      const b=first(id,t,id==='tm'?{factorization:rule}:{});
      close(a.T,b.T);close(a.R,b.R);
      a.orders.forEach((o,i)=>{
        close(o.T,b.orders[i].T);close(o.R,b.orders[i].R);
        close(o[pol==='s'?'Tp':'Ts'],0);
      });
    }
  }
});

test('Fresnel interface in a rotated plane with unequal ports and zero p reflection at Brewster incidence',()=>{
  const t=task('optics');
  Object.assign(t,{exit:'bar',layers:[],angleDeg:Math.atan(1.5)*180/Math.PI,azimuthDeg:43});
  const result=first('maxwell',t);
  close(result.R,((1-2.25)/(1+2.25))**2);
  const p=first('maxwell',{...t,polarization:'p'});
  close(p.R,0);close(p.T,1);close(p.orders[8].t[0],1/1.5);
});

test('Fluid pressure matches the scalar reference and reconstructs the signed particle velocity',()=>{
  const t=task('pressure');
  t.angleDeg=18;
  const a=first('pressure',t),b=first('fluid',t);
  close(a.T,b.T);close(a.R,b.R);
  b.orders.forEach((o,i)=>{assert.deepEqual(o.t,a.orders[i].t);assert.deepEqual(o.r,a.orders[i].r);});
  Object.assign(t,{layers:[],exit:'bar',azimuthDeg:37});
  const o=first('fluid',t).orders[t.order],theta=18*Math.PI/180,phi=37*Math.PI/180;
  const q=Math.sqrt(1-(235/343*Math.sin(theta))**2);
  const y1=Math.cos(theta)/(343*1.225),y2=q/(235*3);
  close(o.r[0],(y1-y2)/(y1+y2));close(o.t[0],1+o.r[0]);
  close(o.velocityR[2][0],-y1*o.r[0]);close(o.velocityT[2][0],y2*o.t[0]);
  close(o.velocityT[0][0],Math.sin(theta)*Math.cos(phi)*o.t[0]/(343*3));
  close(o.velocityT[1][0],Math.sin(theta)*Math.sin(phi)*o.t[0]/(343*3));
});

test('Both vector exports include complete complex components and reject invalid inputs',()=>{
  for(const [id,base,field] of [['maxwell','optics','t_ps_imag'],['fluid','pressure','vt_z_imag']]){
    const t={...task(base),angleDeg:20,azimuthDeg:35};
    const csv=csvLines(solve(id,t));
    assert.ok(csv[0].includes(field));assert.equal(csv.length,18);
    assert.ok(csv.every(line=>line.split(',').length===csv[0].split(',').length));
    assert.throws(()=>first(id,{...t,azimuthDeg:Infinity}),/azimuth/);
  }
  const t=task('optics');
  assert.throws(()=>first('maxwell',{...t,polarization:'bad'}),/polarization/);
  t.materials.bar.mu*=2;
  assert.throws(()=>first('maxwell',t),/permeability/);
});

// The contour solver places the strip half a period from its coordinate origin.
import {sample} from '../acoustic/2d/js/solver.js';
test('Conical fluid grating matches the acoustic contour solver after translating the origin',()=>{
  const reference=sample({
    cell:{periodX:.15,periodY:.04},source:{density:1.225,speed:343,angle:20,azimuth:35},
    study:{mx:8,my:0,plane:1,port:'Open'},
    layers:[{depth:.04,contours:'A 3 235\nA .04125,0 .10875,0 .10875,.04 .04125,.04'}]
  },3430);
  const result=first('fluid',{...task('pressure'),angleDeg:20,azimuthDeg:35});
  close(reference.T,result.T);close(reference.R,result.R);
  result.orders.forEach((o,i)=>{
    const ref=reference.orders[i];
    for(const key of ['r','t'])for(const j of [0,1])close(o[key][j],(-1)**o.m*ref[key][j]);
  });
});

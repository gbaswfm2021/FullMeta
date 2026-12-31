import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {solveWave} from '../scalar/engine.mjs';

const read=p=>JSON.parse(readFileSync(new URL('../scalar/'+p+'.json',import.meta.url)));
const solve=(id,t)=>solveWave(read('scenarios/'+id),t).samples[0];

test('Oblique incidence cannot hide an open mixed order beyond either grid edge',()=>{
  const t=read('examples/planar-optics');
  for(const swap of [false,true]){
    for(const sign of [1,-1]){
      Object.assign(t,{angleDeg:sign*Math.asin(.8)*180/Math.PI,azimuthDeg:swap?0:90,
        period:1e-6/(swap? .8:.9),periodY:1e-6/(swap? .9:.8),order:swap?2:0,orderY:swap?0:2});
      assert.throws(()=>solve('maxwell',t),swap?/order My/:/order Mx/);
      if(swap)t.orderY=1;else t.order=1;
      const result=solve('maxwell',t);
      assert.equal(result.orders.filter(o=>o.transmittedOpen).length,5);
      assert.ok(Math.abs(result.R+result.T-1)<1e-10);
    }
  }
});

// Independent first variation of the outgoing Green function at zero contrast.
// All lengths are normalized by the incident wavelength. The implementation
// below uses no production Fourier matrices, wavevectors or port projections.
const pi=Math.PI,sinc=x=>x===0?1:Math.sin(x)/x;
function indicator(m,n,shape){
  if(shape==='Rectangle')return .45*.6*sinc(pi*m*.45)*sinc(pi*n*.6);
  // Power series for 2 J1(x)/x, independent of the angular quadrature.
  const x=2*pi*.36*Math.hypot(m/1.5,n/1.23);
  let sum=1,term=1;
  for(let j=1;j<=20;j++){term*=-x*x/(4*j*(j+1));sum+=term;}
  return pi*.36**2/(1.5*1.23)*sum;
}

for(const shape of ['Rectangle','Circle'])for(const id of ['fluid','maxwell']){
  test(id+' '+shape+' complex scattering derivative matches the Born integral',()=>{
    const em=id==='maxwell',t=read('examples/planar-'+(em?'optics':'fluid'));
    t.angleDeg=0;t.azimuthDeg=0;
    Object.assign(t.layers[0],{shape,fill:shape==='Rectangle'? .45:.72/1.23});
    function evaluate(delta){
      const {ambient,bar}=t.materials;
      if(em)bar.epsilon=ambient.epsilon*(1+delta);
      else Object.assign(bar,{rho:ambient.rho,c:ambient.c/Math.sqrt(1+delta)});
      return solve(id,t).orders;
    }
    const h=1e-5,plus=evaluate(h),minus=evaluate(-h);
    let peak=0,count=0;
    for(let m=-1;m<=1;m++)for(let n=-1;n<=1;n++){
      const sign=em?-1:1,x=sign*m/1.5,y=sign*n/1.23;
      const d=Math.hypot(x,y);
      if(d>=1)continue;
      const q=Math.sqrt(1-d*d),a=d?x/d:1,b=d?y/d:0;
      const channels=em?[[a,-b],[q*b,q*a]]:[[1]];
      const pick=orders=>orders.find(o=>o.m===m&&o.n===n);
      const phase=pi*.4*(1+q);
      for(const key of ['r','t']){
        const integral=pi*.4*indicator(m,n,shape)*sinc(pi*.4*(key==='r'?1+q:1-q))/q;
        channels.forEach((row,i)=>row.forEach((projection,j)=>{
          const amplitude=o=>em?o['jones'+key.toUpperCase()][i][j]:o[key];
          const p=amplitude(pick(plus)),v=amplitude(pick(minus));
          const scale=integral*projection;
          const error=Math.hypot((p[0]-v[0])/(2*h)+scale*Math.sin(phase),
            (p[1]-v[1])/(2*h)+scale*Math.cos(phase));
          peak=Math.max(peak,error);count++;
        }));
      }
    }
    console.log(id,shape,count,'complex derivatives, max absolute error',peak);
    assert.equal(count,em?40:10);
    assert.ok(peak<2e-8);
  });
}

test('Quarter-wave mirrors match the closed form for both Maxwell inputs and SH',()=>{
  let peak=0;
  for(const id of ['maxwell','sh']){
    const em=id==='maxwell',t=read('examples/'+(em?'optics':'sh'));
    const a=t.materials.ambient,lambda=em?1e-6:.1;
    const layer=(key,ratio)=>{
      // Hold SH speed fixed. Increasing both G and rho raises its admittance.
      t.materials[key]=em?{mu:a.mu,epsilon:a.epsilon*ratio**2}:{G:a.G*ratio,rho:a.rho*ratio};
      return {thickness:lambda/(4*(em?ratio:1)),fill:1,ridge:key,groove:'ambient'};
    };
    const pair=[layer('high',2.4),layer('low',1.25)];
    t.period=.6*lambda;t.order=1;
    for(const pairs of [1,4,9])for(const pol of em?['s','p']:['s']){
      t.layers=Array.from({length:pairs},()=>pair).flat();
      t.polarization=pol;
      const v=solve(id,t),o=v.orders[1],q=(-2.4/1.25)**pairs;
      const r=(1/q-q)/(1/q+q),tr=2/(1/q+q);
      peak=Math.max(peak,Math.abs(v.R-r*r),Math.abs(v.T-tr*tr),
        Math.hypot(o.r[0]-r,o.r[1]),Math.hypot(o.t[0]-tr,o.t[1]));
    }
  }
  console.log('Quarter-wave mirrors, peak error',peak);
  assert.ok(peak<1e-10);
});

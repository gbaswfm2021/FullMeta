import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {solveWave} from '../scalar/engine.mjs';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
for(const [name,count,dimensions] of [['membrane',1,1],['cutoff',2,2],['coupled',2,2]]){
  test(name+' isolated installation, threaded solve, export and uninstall',()=>{
    const out=execFileSync(process.execPath,['--import','./tests/resolve.mjs','tests/check-plugin.mjs',
      'scalar/templates/'+name+'.json'],{cwd:root,timeout:30000,encoding:'utf8'});
    const {files,menu,results}=JSON.parse(out);
    assert.equal(files.length,count);
    assert.deepEqual(menu,[menu[0],menu[0]+dimensions,menu[0]]);
    assert.equal(results.length,dimensions);
    for(const r of results)assert.ok(Math.abs(r.absorption)<1e-9&&r.rows>0);
  });
}

async function template(id){
  const base=new URL('../scalar/templates/'+id,import.meta.url);
  return {...JSON.parse(readFileSync(new URL(base.href+'.json'))),physics:await import(base.href+'.operator.mjs')};
}
const scalar=await template('cutoff'),vector=await template('coupled');
function task(two,fill=1){
  return {angleDeg:0,period:.06,order:2,...two?{periodY:.07,orderY:2}:{},
    frequenciesHz:[600,1000,1250],inputMode:'A',outputMode:'B',
    materials:{ambient:{speed:100,cutoff:0},bar:{speed:100,cutoff:800}},
    incident:'ambient',exit:'ambient',layers:[{ridge:'bar',groove:'ambient',shape:'Rectangle',fill,fillY:fill,thickness:.021}]};
}
const close=(x,y)=>assert.ok(Math.abs(x-y)<1e-9,x+' vs '+y);
const zero=s=>s.orders.find(o=>!o.m&&!o.n);
// Continuity at the two faces gives t = 1 / [cos(qL) + i (q/k + k/q) sin(qL)/2].
// Evaluate the evanescent branch using real hyperbolic functions.
function analytic(f){
  const h=2*Math.PI*f*.021/100,u=1-(800/f)**2,q=Math.sqrt(Math.abs(u));
  const a=u>0?Math.cos(q*h):Math.cosh(q*h);
  const b=(u>0?(q+1/q)*Math.sin(q*h):(1/q-q)*Math.sinh(q*h))/2;
  const norm=a*a+b*b;
  return {t:[a/norm,-b/norm],free:[Math.cos(h),-Math.sin(h)]};
}
for(const two of [false,true]){
  test((two?'2D':'1D')+' uniform barrier phase and complex conversion above and below cutoff',()=>{
    const t=task(two),one=solveWave(scalar,t).samples,both=solveWave(vector,t).samples;
    for(const [i,f] of t.frequenciesHz.entries()){
      const a=analytic(f),m=zero(both[i]).modes;
      for(let j=0;j<2;j++){
        close(zero(one[i]).t[j],a.t[j]);
        close(m[0].t[j],(a.free[j]+a.t[j])/2);
        close(m[1].t[j],(a.free[j]-a.t[j])/2);
      }
      close(one[i].T,Math.hypot(...a.t)**2);
      close(both[i].T,(1+one[i].T)/2);
    }
  });
  test((two?'2D':'1D')+' patterned oblique mode decomposition and input interchange',()=>{
    const t={...task(two,.43),angleDeg:12,azimuthDeg:two?27:0};
    const a=solveWave(scalar,t).samples,b=solveWave(vector,t).samples;
    const c=solveWave(vector,{...t,inputMode:'B',outputMode:'A'}).samples;
    for(const [i,s] of a.entries()){
      close(b[i].R,s.R/2);close(b[i].T,(1+s.T)/2);
      for(const [j,o] of s.orders.entries()){
        const [u,v]=b[i].orders[j].modes;
        for(const side of ['r','t'])for(const h of [0,1]){
          close(u[side][h]-v[side][h],o[side][h]);
          close(v[side][h],c[i].orders[j][side][h]);
        }
      }
    }
  });
}

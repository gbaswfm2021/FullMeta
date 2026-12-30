import {identity} from '../acoustic/matrix.js';
import {runStudy} from '../scalar/study.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createSchemaBasedProject} from '@fullmeta/module/application/task-initializer.js';
import {loadScenarios} from '../js/profiles.js';
import {creationChoices,createFromChoice} from '../js/launcher.js';
import {discoverScenarios} from '../scalar/discovery.js';
import {settings,planarCatalog} from '../scalar/model.js';
import {solveWave} from '../scalar/engine.mjs';
import {bindOperator} from '../scalar/operators.mjs';
import {csvLines} from '../scalar/view.js';
const read=f=>JSON.parse(readFileSync(new URL(f,import.meta.url)));
const dir='../scalar/scenarios/';
const files=readdirSync(new URL(dir,import.meta.url));
const discover=names=>discoverScenarios(async url=>{
  const file=url.pathname.split('/').pop();
  return {ok:true,json:async()=>file==='files'?{files:names.map(name=>({name}))}:read(dir+file)};
});
const {catalog,warnings}=await discover(files);
const modes=await loadScenarios(f=>read('../rcwa-rust/src/scenarios/'+f));
function choices(cat){
  for(const m of modes.filter(m=>m.branch===3))m.catalog=m.dimension===2?planarCatalog(cat):cat;
  return creationChoices(modes);
}
const options=choices(catalog),entry=options.find(c=>c.wave==='Elastic P-SV');
const {model}=createFromChoice(options,read('../../rcwa.method'),modes,createSchemaBasedProject,{profileId:entry.id,projectId:'elastic'});
const {scenario,task}=settings(model,catalog);
const s=await bindOperator(scenario);
const solve=(opts={})=>solveWave(s,{...task,order:3,angleDeg:0,...opts}).samples[0];
const close=(x,y,tol=1e-9)=>assert.ok(Math.abs(x-y)<tol,x+' vs '+y);
const center=x=>x.orders.find(o=>o.m===0);

test('Only the two P-SV files add one plane strain option',async()=>{
  assert.deepEqual(warnings,[]);
  const old=await discover(files.filter(f=>!f.startsWith('psv.')));
  const partial=await discover(files.filter(f=>f!=='psv.operator.mjs'));
  assert.match(partial.warnings.join(),/psv.operator/);
  assert.deepEqual(partial.catalog,old.catalog);
  assert.deepEqual(options.filter(c=>c!==entry),choices(old.catalog));
  assert.equal(entry.dimension,1);
  assert.throws(()=>solveWave(scenario,task),/Bind/);
  assert.throws(()=>solve({periodY:.002,orderY:1}),/planar/);
  assert.throws(()=>solve({materials:{...task.materials,ambient:{rho:1,cp:1,cs:1}}}),/bulk/);
  assert.throws(()=>solveWave({...s,physics:{...s.physics,assemble:()=>[[],[]]}},task),/matrix/);
});

test('Uniform layers reproduce analytic complex propagation for both modes',()=>{
  for(const mode of s.channels)for(const angleDeg of [0,17,38]){
    const thickness=.0007;
    const a=solve({inputMode:mode,outputMode:mode,angleDeg,layers:[{ridge:'ambient',groove:'ambient',thickness,fill:.4}]});
    const phase=2*Math.PI*a.frequencyHz*thickness*Math.cos(angleDeg*Math.PI/180)/(mode==='P'?6300:3100);
    close(a.R,0);close(a.T,1);
    close(center(a).t[0],Math.cos(phase));close(center(a).t[1],-Math.sin(phase));
  }
});
test('Normal slab transmission follows the independent impedance formula',()=>{
  for(const mode of s.channels){
    const [c,v]=mode==='P'?[6300,5900]:[3100,3200];
    const z=7800*v/(2700*c);
    for(const thickness of [.0003,.001,.002]){
      const a=solve({inputMode:mode,outputMode:mode,layers:[{ridge:'bar',groove:'ambient',fill:1,thickness}]});
      close(a.T,1/(1+((z-1/z)*Math.sin(2*Math.PI*a.frequencyHz*thickness/v)/2)**2));
      close(center(a).T,a.T);
    }
  }
});
test('Independent displacement and traction matching at an oblique solid interface',()=>{
  for(const mode of s.channels){
    const a=solve({inputMode:mode,exit:'bar',angleDeg:18,layers:[]});
    const [P,S]=center(a).modes;
    assert.ok((mode==='P'?S:P).T>1e-5);
    const x=Math.sin(Math.PI/10)/(mode==='P'?6300:3100);
    function state({rho,cp,cs},sign,ampP,ampS){
      const mu=rho*cs**2,lambda=rho*cp**2-2*mu;
      const p=sign*Math.sqrt(1/cp**2-x*x),q=sign*Math.sqrt(1/cs**2-x*x);
      const u=x*ampP,w=p*ampP,v=sign*q*ampS,z=-sign*x*ampS;
      return [u+v,w+z,mu*(p*u+q*v+x*(w+z))/1e7,
        (lambda*x*(u+v)+(lambda+2*mu)*(p*w+q*z))/1e7];
    }
    const {ambient,bar}=task.materials;
    const I=state(ambient,1,+(mode==='P'),+(mode==='SV'));
    const R=state(ambient,-1,P.r[0],S.r[0]),T=state(bar,1,P.t[0],S.t[0]);
    I.forEach((v,j)=>close(v+R[j],T[j],1e-12));
    for(const z of [P.r,S.r,P.t,S.t])close(z[1],0);
  }
});
test('Patterned layers conserve flux and selected mode changes only order values',()=>{
  for(const inputMode of s.channels){
    const opts={inputMode,angleDeg:14,period:.007,layers:[{ridge:'bar',groove:'ambient',thickness:.001,fill:.45}]};
    const a=solve(opts),b=solve({...opts,outputMode:'SV'});
    close(a.R+a.T,1);close(a.T,b.T);
    close(a.orders.reduce((v,o,i)=>v+o.T+b.orders[i].T,0),a.T);
    assert.ok(b.orders.some(o=>o.m&&o.T>1e-7));
  }
});
test('Worker loads cloned P-SV catalog and exports both modal amplitudes',async()=>{
  let out;
  globalThis.self={postMessage:x=>out=structuredClone(x)};
  try{
    await import('../scalar/worker.js');
    await self.onmessage({data:structuredClone({model,catalog})});
    assert.ifError(out.error);
    const [head,...rows]=csvLines(out.result);
    assert.match(head,/r_P_real/);assert.match(head,/t_SV_imag/);
    assert.ok(rows.every(row=>row.split(',').length===head.split(',').length));
  }finally{delete globalThis.self;}
});
test('A separate two-channel planar adapter runs without P-SV conventions',()=>{
  const adapter={...s,channels:['A','B'],planar:{periodY:'period'},physics:{
    medium:()=>({speeds:[6300,6300]}),
    port:({grid})=>{
      const d=grid.X.length*2;
      return {F:identity(d),G:identity(d),flux:Array(d).fill(1)};
    },
    assemble:({grid})=>[identity(grid.X.length*2),identity(grid.X.length*2)]
  }};
  const out=solveWave(adapter,{...task,inputMode:'B',outputMode:'A',order:1,orderY:1,periodY:.002,
    layers:[{ridge:'bar',groove:'ambient',shape:'Rectangle',fill:.5,fillY:.4,thickness:.001}]}).samples[0];
  assert.equal(out.orders.length,9);
  close(out.T,1);close(out.orders[4].T,0);close(out.orders[4].modes[1].T,1);
});
test('Converted SV order drives joint convergence and optimization',()=>{
  const m=structuredClone(model);
  m.elasticPSV.outputMode='SV';
  m.layers=[{...m.layers[0],fill:1,ratio:.35}];
  Object.assign(m.study,{angleDeg:18,order:1,maxM:4,stepM:1,mode:'Convergence',criterion:'Standard',metric:'Order T',targetOrder:0});
  const r=runStudy(m,[s]);
  assert.equal(r.joint.output,'SV');assert.equal(r.joint.status,'Converged');
  Object.assign(m.study,{mode:'Optimization',axis:'Thickness / period',layer:1,start:.1,stop:.5,rounds:1,count:3,goal:'Maximize'});
  const result=runStudy(m,[s]);
  const best=Math.max(...result.runs.map(v=>center(v.samples[0]).modes[1].T));
  assert.ok(best>1e-6);close(result.runs[result.selected].score,best);
});

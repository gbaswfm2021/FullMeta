import test from 'node:test';
import assert from 'node:assert/strict';
import {createOptimizer,restoreOptimizer} from '../optimizer.js';
import {sensitivityFor,readGradient} from '../adjoint.js';
import {aggregateGradient,individualCase} from '../fem-cases.js';
import {validateFemBinding} from '../fem-contract.js';
const settings={strategy:'adam',seed:1,initialPoints:6,budget:24,learningRate:0.08,
  objective:'J',objectiveUnit:'1',direction:'minimize',studyId:'heat',
  variables:[{name:'k',unit:'W/(m*K)',lower:0.1,upper:1,scale:'log'},
             {name:'q',unit:'W/m^3',lower:1,upper:4,scale:'linear'}]};
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-12, [a,b].join(' != '));

test('Adam starts at the same seeded point and applies the normalized chain rule',()=>{
  const run=createOptimizer(settings),p=run.ask();
  assert.deepEqual(p,createOptimizer({...settings,strategy:'bayesian'}).ask());
  const x=run.snapshot().pending;
  run.tell(2,{gradient:{k:1e-8,q:-1e-8}});
  run.ask();
  const y=run.snapshot().pending, jac=p.parameters.k*Math.log(10);
  close(y[0],Math.max(0,x[0]-0.08*jac/(jac+1)));
  close(y[1],Math.min(1,x[1]+0.08*3/4));
});
test('Adam tasks onto bounds and respects maximization',()=>{
  const run=createOptimizer({...settings,direction:'maximize',learningRate:1});
  run.ask();run.tell(1,{gradient:{k:2,q:-1}});
  assert.deepEqual(run.ask().parameters,{k:1,q:1});
});
test('missing and nonfinite gradients leave the proposal pending',()=>{
  const run=createOptimizer(settings),p=run.ask();
  for(const gradient of [undefined,{k:1},{k:1,q:NaN}])assert.throws(()=>run.tell(0,{gradient}));
  assert.deepEqual(run.proposal(),p);
  assert.throws(()=>createOptimizer({...settings,learningRate:0}));
});
test('resume recomputes the same Adam moments and rejects inconsistent history',()=>{
  let run=createOptimizer(settings);
  for (let i=0;i<8;i++){
    run.ask();run.tell(i,{gradient:{k:i-2,q:3-i}});
  }
  const copy=restoreOptimizer(JSON.parse(JSON.stringify(run.snapshot())));
  assert.deepEqual(copy.ask(),run.ask());
  const damaged=run.snapshot();damaged.history[0].metadata.gradient.k=5;
  assert.throws(()=>restoreOptimizer(damaged));
});
test('case parameter is imposed but excluded from sensitivity requests',()=>{
  const cfg={...settings,evaluationCases:{parameter:'core',unit:'1',values:[1,20]}};
  const one=individualCase(cfg,createOptimizer(cfg).ask(),20);
  assert.equal(one.proposal.parameters.core,20);
  assert.deepEqual(sensitivityFor(one.settings),{objective:'J',parameters:'k, q'});
  assert.equal(sensitivityFor({...settings,strategy:'bayesian'}),undefined);
});
test('mean, sum and tied or unique worst-case gradients',()=>{
  const results=[{value:1,gradient:{k:2,q:4}},{value:2,gradient:{k:4,q:6}}];
  const g=aggregation=>aggregateGradient({...settings,evaluationCases:{aggregation}},results).gradient;
  assert.deepEqual(g('mean'),{k:3,q:5});assert.deepEqual(g('sum'),{k:6,q:10});
  assert.deepEqual(g('worst'),{k:4,q:6});results[1].value=1;
  assert.deepEqual(g('worst'),{k:3,q:5});
});
test('adjoint result reader checks residual, derivatives and unit conversion',()=>{
  const cfg={...settings,objectiveUnit:'kPa',variables:[{name:'x',unit:'mm'}]};
  const row={adjoint_residual:1e-15,d_J_d_x:2e6};
  close(readGradient(row,cfg).gradient.x,2);
  assert.throws(()=>readGradient({...row,adjoint_residual:1e-2},cfg));
  assert.throws(()=>readGradient({adjoint_residual:0},cfg));
});
test('unsupported FEM study cannot start Adam',()=>{
  const doc={application:'fem',scenario:{profileId:'thermal-2d'},model:{
    parameters:settings.variables.map(v=>({symbol:v.name,unit:v.unit})),variables:[{symbol:'J',unit:'1'}],
    study:[{id:'heat',type:'stationary'}]}};
  validateFemBinding(settings,doc);
  doc.model.study[0].type='frequencyDomain';
  assert.throws(()=>validateFemBinding(settings,doc),/stationary/);
});
test('AdamW with zero decay matches Adam, including the second moment and replay',()=>{
  const a=createOptimizer(settings),b=createOptimizer({...settings,strategy:'adamw',weightDecay:0});
  for(let i=0;i<10;i++){
    assert.deepEqual(a.ask(),b.ask());
    for(const run of [a,b])run.tell(i,{gradient:{k:i-4,q:5-i}});
  }
  assert.deepEqual(restoreOptimizer(b.snapshot()).ask(),a.ask());
});
test('AdamW decay is decoupled, projected and independent of direction',()=>{
  for(const direction of ['minimize','maximize']){
    const r=createOptimizer({...settings,strategy:'adamw',direction,weightDecay:.3});
    r.ask();const x=r.snapshot().pending;
    r.tell(0,{gradient:{k:0,q:0}});r.ask();
    const y=r.snapshot().pending;
    y.forEach((v,i)=>close(v,x[i]*(1-.08*.3)));
    const bad=r.snapshot();bad.config.weightDecay=.01;
    assert.throws(()=>restoreOptimizer(bad));
    assert.deepEqual(restoreOptimizer(r.snapshot()).proposal(),r.proposal());
  }
  for(const weightDecay of [-1,Infinity,NaN,15])assert.throws(()=>createOptimizer({...settings,strategy:'adamw',weightDecay}));
});
test('AdamW uses the same adjoint and case inputs as Adam',()=>{
  const cfg={...settings,strategy:'adamw',evaluationCases:{parameter:'core',unit:'1',values:[1,20]}};
  const one=individualCase(cfg,createOptimizer(cfg).ask(),20);
  assert.deepEqual(sensitivityFor(one.settings),{objective:'J',parameters:'k, q'});
});

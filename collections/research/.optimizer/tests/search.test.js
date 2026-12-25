import test from 'node:test';
import assert from 'node:assert/strict';
import {createOptimizer,restoreOptimizer} from '../optimizer.js';
import {sections,settingsFor,plotData} from '../tree.js';
import {individualCase,aggregateGradient} from '../fem-cases.js';
import {sensitivityFor,readGradient} from '../adjoint.js';
import {optimizerConfiguration} from '../fem-contract.js';
const cfg={budget:24,initialPoints:3,seed:1,strategy:'lbfgs',direction:'minimize',
  objective:'J',objectiveUnit:'1',studyId:'study',femModel:'projects/model/fem.json',
  variables:[{name:'x',unit:'1',lower:-2,upper:4},{name:'y',unit:'1',scale:'log',lower:1,upper:10}]};

test('two-loop history converges on a mixed-scale quadratic and survives resume',()=>{
  let run=createOptimizer(optimizerConfiguration(cfg));
  for(let p;(p=run.ask());){
    const {x,y}=p.parameters;
    run.tell((x-1)**2+2*(y-3)**2,{gradient:{x:2*(x-1),y:4*(y-3)}});
    const copy=restoreOptimizer(JSON.parse(JSON.stringify(run.snapshot())));
    assert.deepEqual(copy.best(),run.best());run=copy;
  }
  assert.ok(run.best().value<1e-10);
});
test('Armijo rejection costs a design and halves the step',()=>{
  const r=createOptimizer(cfg),start=r.ask();r.tell(1,{gradient:{x:1,y:0}});
  const trial=r.ask();r.tell(2,{gradient:{x:-4,y:0}});
  const third=r.ask();
  assert.equal(third.index,3);
  assert.ok(Math.abs(third.parameters.x-(trial.parameters.x+start.parameters.x)/2)<1e-10);
  assert.equal(r.best().index,1);
});
test('L-BFGS respects bounds, projected stationarity and maximization',()=>{
  const r=createOptimizer({...cfg,direction:'maximize'});
  for(let p;(p=r.ask());)r.tell(p.parameters.x,{gradient:{x:1,y:0}});
  assert.equal(r.best().parameters.x,4);
  assert.ok(r.snapshot().history.length<cfg.budget);
});
test('L-BFGS requests only design derivatives and checks aggregated values',()=>{
  const settings={...cfg,evaluationCases:{parameter:'core',unit:'1',aggregation:'mean',values:[1,2]}};
  const a=individualCase(settings,createOptimizer(cfg).ask(),1);
  assert.equal(sensitivityFor(a.settings).parameters,'x, y');
  const row={d_J_d_x:1,d_J_d_y:3,adjoint_residual:1e-15};
  const g=readGradient(row,a.settings);
  assert.deepEqual(aggregateGradient(settings,[{...g,value:1},{value:2,gradient:{x:3,y:5}}]).gradient,{x:2,y:4});
  assert.throws(()=>readGradient({},a.settings));
  assert.throws(()=>createOptimizer({...cfg,memory:0}));
});
test('new groups preserve old settings, excluding plot options and inactive controls',()=>{
  const grouped=sections(cfg);
  grouped.results.scale='Log10';grouped.study.learningRate=0.2;
  assert.deepEqual(settingsFor(grouped),cfg);
  grouped.study.strategy='adam';grouped.study.memory=4;
  assert.equal(settingsFor(grouped).memory,undefined);
  assert.equal(settingsFor(grouped).learningRate,0.2);
});
test('plot shows true evaluated values and a directional best step function',()=>{
  const run={strategy:'bayesian',direction:'maximize',history:[2,1,3].map((value,i)=>({index:i+1,value}))};
  const out=plotData([run],{display:'Each design and best'});
  assert.deepEqual(out.series[0].points,[[1,2],[2,1],[3,3]]);
  assert.deepEqual(out.series[1].points,[[1,2],[2,2],[2,2],[3,2],[3,3]]);
  assert.equal(plotData([run],{display:'Best so far'}).series.length,1);
  run.history[0].value=0;
  assert.throws(()=>plotData([run],{scale:'Log10'}),/positive/);
});

test('Results selects one method and respects its defaults',async()=>{
  const {selectedRun,effectiveSettings}=await import('../tree.js');
  const runs=['adam','bayesian','lbfgs'].map(strategy=>({strategy,history:[{index:1,value:2}]}));
  for(const run of runs){
    const current=selectedRun(runs,run.strategy);
    assert.equal(current,run);
    const data=plotData([current],{display:'Each design and best'});
    assert.equal(data.series.length,2);
    assert.deepEqual(data.series[0].points,[[1,2]]);
  }
  assert.equal(selectedRun([runs[0]],'lbfgs'),undefined);
  assert.deepEqual(effectiveSettings(cfg),effectiveSettings({...cfg,memory:6}));
});

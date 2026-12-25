import test from 'node:test';
import assert from 'node:assert/strict';
import {checkedStationaryObjective} from '../fem-stationary-result.js';

const settings = {studyId:'heat',objective:'meanT',objectiveUnit:'K',variables:[{name:'T_right',unit:'K'}]};
const modelPath = 'projects/example/candidate.json', modelHash = 'a'.repeat(64), nativeModelHash = 'b'.repeat(64);
const model = {application:'fem',scenario:{profileId:'thermal-2d'},model:{
  parameters:[{symbol:'T_right',expression:'400',unit:'K'}],
  variables:[{symbol:'meanT',unit:'K'}],study:[{id:'heat',type:'stationary'}]}};
const runId='study-123',runDirectory=`projects/example/fem_runs/${runId}`;
const terminal={type:'complete',state:'success',completedPoints:1,totalPoints:1,runId,runDirectory,
  csv:'output/thermal.csv',operationContract:{id:'fem.studyRun',version:1,digest:'c'.repeat(64)},
  outputFiles:[`${runDirectory}/run.json`,`${runDirectory}/request.json`,`${runDirectory}/output/thermal.csv`]};
const receipt={schema:'fullmeta-run/1',kind:'study',state:'completed',runId,operationId:'op-1',
  operationContract:terminal.operationContract,model:{file:modelPath,sha256:nativeModelHash,snapshot:model},
  study:{id:'heat',type:'stationary',snapshot:model.model.study[0]},artifacts:{csv:terminal.csv},progress:{completedPoints:1,totalPoints:1}};
const request={schema:'fem-solver-request/1',studyId:'heat',solver:'thermal-2d',modelFile:'model.json',
  outputDirectory:'output',csvFilename:'thermal.csv'};
const args={terminal,receipt,request,runModel:structuredClone(model),csv:'case,meanT\n0,350\n',
  model,modelPath,modelHash,confirmedModelHash:modelHash,settings,proposal:{parameters:{T_right:400}},operationId:'op-1'};

test('accepts an identified one-case stationary global and retains both hash schemes',()=>{
  const result=checkedStationaryObjective(args);
  assert.equal(result.value,350);
  assert.equal(result.modelHash,modelHash);
  assert.equal(result.nativeModelHash,nativeModelHash);
});

test('rejects a stale model, mismatched solver request or changed design point',()=>{
  assert.throws(()=>checkedStationaryObjective({...args,confirmedModelHash:'d'.repeat(64)}),/receipt/i);
  assert.throws(()=>checkedStationaryObjective({...args,runModel:{...model,scenario:{profileId:'other'}}}),/run-local model/i);
  assert.throws(()=>checkedStationaryObjective({...args,request:{...request,studyId:'other'}}),/solver request/i);
  assert.throws(()=>checkedStationaryObjective({...args,proposal:{parameters:{T_right:401}}}),/proposed parameter/i);
});

test('rejects complex, ambiguous or multi-case objective output',()=>{
  assert.throws(()=>checkedStationaryObjective({...args,csv:'case,meanT_re,meanT_im\n0,350,1\n'}),/complex/i);
  assert.throws(()=>checkedStationaryObjective({...args,csv:'case,meanT\n0,350\n1,351\n'}),/exactly one row/i);
  assert.throws(()=>checkedStationaryObjective({...args,csv:'case,meanT\n1,350\n'}),/single case/i);
  assert.throws(()=>checkedStationaryObjective({...args,terminal:{...terminal,outputFiles:[...terminal.outputFiles,terminal.outputFiles[0]]}}),/artifacts/i);
});

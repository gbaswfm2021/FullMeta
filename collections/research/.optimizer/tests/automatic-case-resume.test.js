import test from 'node:test';
import assert from 'node:assert/strict';
import { createOptimizer } from '../optimizer.js';
import { checkAutomaticResume } from '../automatic-resume.js';
import { optimizerConfiguration, studySettings } from '../fem-contract.js';

const id='a'.repeat(32), sourceHash='b'.repeat(64);
const settings={femModel:'projects/fem/model.json',studyId:'stationary',objective:'loss',objectiveUnit:'1',
  variables:[{name:'x',lower:1,upper:3,scale:'linear',unit:'1'}],budget:3,initialPoints:2,seed:1,
  direction:'minimize',strategy:'bayesian',evaluationCases:{parameter:'core',unit:'1',values:[1,5],aggregation:'mean'}};
function fixture(){
  const optimizer=createOptimizer(optimizerConfiguration(settings)),proposal=optimizer.ask();
  const source={application:'fem',model:{parameters:[{symbol:'x',unit:'1'},{symbol:'core',unit:'1'}],
    variables:[{symbol:'loss',unit:'1'}],study:[{id:'stationary',type:'stationary'}]}};
  const documents=new Map([[settings.femModel,{model:source,contentHash:sourceHash}]]);
  const currentEvaluation={phase:'interrupted',index:1,proposal,operation:null,completedCases:[],
    candidatePath:`projects/fem/bo-${id}-e1-c1.json`};
  const run={format:'fullmeta-optimization-run/1',mode:'automatic',status:'interrupted',sourceModel:settings.femModel,
    sourceModelHash:sourceHash,settings:studySettings(settings),snapshot:optimizer.snapshot(),currentEvaluation};
  const readDocument=async path=>{if(documents.has(path))return structuredClone(documents.get(path));const error=new Error('missing');error.status=404;throw error;};
  return {run,documents,readDocument,readArtifact:async()=>{throw new Error('unexpected artifact');},
    runPath:`projects/opt/optimizer-run-${id}.json`,proposal};
}
const check=item=>checkAutomaticResume({...item,settings});

test('resumes the same multi-case proposal before any case was created',async()=>{
  const item=fixture(),result=await check(item);
  assert.equal(result.completed,0);assert.deepEqual(result.proposal,item.proposal);
  assert.equal(result.candidatePath,`projects/fem/bo-${id}-e1-c1.json`);
});

test('continues an untouched multi-case run interrupted while opening FEM',async()=>{
  const item=fixture();item.run.snapshot=createOptimizer(optimizerConfiguration(settings)).snapshot();
  item.run.currentEvaluation=null;
  const result=await check(item);
  assert.equal(result.beforeFirstProposal,true);assert.equal(result.proposal,null);
  item.documents.set(`projects/fem/bo-${id}-e1-c2.json`,{model:{},contentHash:'1'.repeat(64)});
  await assert.rejects(check(item),/existing artifact/);
});

test('refuses pending case artifacts, operations, or partial evidence',async()=>{
  for(const path of [`projects/fem/bo-${id}-e1-c2.json`,`projects/opt/optimizer-evaluation-${id}-e1-c1.json`,
    `projects/opt/optimizer-geometry-${id}-e1-c2-mesh.json`]){
    const item=fixture();item.documents.set(path,{model:{},contentHash:'1'.repeat(64)});
    await assert.rejects(check(item),/existing artifact/);
  }
  let item=fixture();item.run.currentEvaluation.operation={operationId:'unsettled'};
  await assert.rejects(check(item),/ambiguous/);
  item=fixture();item.run.currentEvaluation.completedCases=[{index:1}];
  await assert.rejects(check(item),/ambiguous/);
  item=fixture();item.run.currentEvaluation.lastObservedOperation={action:'fem.studyRun',operationId:'unknown'};
  await assert.rejects(check(item),/unconfirmed/);
});

test('does not resume a running multi-case evaluation with a pending case',async()=>{
  const item=fixture();item.run.status='running';
  await assert.rejects(check(item),/settings/);
});

test('refuses changed source and settings',async()=>{
  let item=fixture();item.documents.get(settings.femModel).contentHash='0'.repeat(64);
  await assert.rejects(check(item),/source changed/);
  item=fixture();item.run.settings.evaluationCases.values=[1,4];
  await assert.rejects(check(item),/settings/);
});

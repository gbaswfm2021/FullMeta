import test from 'node:test';
import assert from 'node:assert/strict';
import {createOptimizer} from '../optimizer.js';
import {checkAutomaticResume} from '../automatic-resume.js';
import {checkedCasePrefix,evaluateRemainingCases} from '../automatic-case-plan.js';
import {aggregateCaseValues,individualCase} from '../fem-cases.js';
import {optimizerConfiguration,studySettings} from '../fem-contract.js';
import {checkedStationaryObjective} from '../fem-stationary-result.js';

const id='a'.repeat(32), sourceHash='b'.repeat(64), candidateHash='c'.repeat(64), evidenceHash='d'.repeat(64);
const settings={femModel:'projects/fem/model.json',studyId:'stationary',objective:'loss',objectiveUnit:'1',
  variables:[{name:'x',lower:1,upper:3,scale:'linear',unit:'1'}],budget:3,initialPoints:2,seed:1,
  direction:'minimize',strategy:'bayesian',evaluationCases:{parameter:'core',unit:'1',values:[1,5],aggregation:'mean'}};

function fixture(){
  const optimizer=createOptimizer(optimizerConfiguration(settings)),proposal=optimizer.ask();
  const one=individualCase(settings,proposal,1),runDirectory='projects/fem/fem_runs/study-one',operationId='operation-one';
  const contract={id:'fem.studyRun',version:1,digest:'e'.repeat(64)};
  const suffix=`${id}-e1-c1`,candidatePath=`projects/fem/bo-${suffix}.json`,prefix=`projects/opt/optimizer-geometry-${suffix}`;
  const evidencePath=`projects/opt/optimizer-evaluation-${suffix}.json`;
  const source={application:'fem',scenario:{profileId:'thermal-2d'},model:{
    parameters:[{symbol:'x',expression:'2',unit:'1'},{symbol:'core',expression:'1',unit:'1'}],
    variables:[{symbol:'loss',unit:'1'}],study:[{id:'stationary',type:'stationary'}]}};
  const candidate=structuredClone(source);
  candidate.model.parameters[0].expression=String(proposal.parameters.x);
  const terminal={type:'complete',state:'success',completedPoints:1,totalPoints:1,operationContract:contract,
    runId:'study-one',runDirectory,csv:'output/results.csv',
    outputFiles:[`${runDirectory}/run.json`,`${runDirectory}/request.json`,`${runDirectory}/output/results.csv`]};
  const entries=['cache','gmshLog','map','mesh','msh','report','source'].map((kind,i)=>
    ({kind,path:`../mesh/${kind}.dat`,bytes:i+1,sha256:String(i+1).repeat(64)}));
  const receipt={schema:'fullmeta-run/1',kind:'study',state:'completed',runId:'study-one',operationId,operationContract:contract,
    model:{file:candidatePath,sha256:'f'.repeat(64),snapshot:candidate},study:{id:'stationary',type:'stationary',snapshot:candidate.model.study[0]},
    artifacts:{csv:terminal.csv},progress:{completedPoints:1,totalPoints:1},
    geometry:{geometryHash:'f'.repeat(64),files:Object.fromEntries(entries.map(({kind,...v})=>[kind,v]))}};
  const request={schema:'fem-solver-request/1',studyId:'stationary',solver:'thermal-2d',modelFile:'model.json',
    outputDirectory:'output',csvFilename:'results.csv'},csv='case,loss\n0,0.5\n',runModel=structuredClone(candidate);
  const documents=new Map([[settings.femModel,{model:source,contentHash:sourceHash}],
    [candidatePath,{model:candidate,contentHash:candidateHash}]]);
  const files=entries.map(({kind,bytes,sha256},i)=>{
    const path=`${prefix}-${kind}.json`,documentHash=String(i+1).repeat(64);
    documents.set(path,{model:{kind},contentHash:documentHash});
    return {kind,path,documentHash,sourcePath:`projects/fem/fem_runs/mesh/${kind}.dat`,bytes,sha256};
  });
  const paths={receipt:`${runDirectory}/run.json`,request:`${runDirectory}/request.json`,
    csv:`${runDirectory}/output/results.csv`,runModel:`${runDirectory}/model.json`};
  const values={receipt,request,csv,runModel},rawArtifacts=new Map(),artifacts={};
  Object.entries(paths).forEach(([kind,path],i)=>{const text=kind==='csv'?values[kind]:JSON.stringify(values[kind]);
    const entry={text,bytes:Buffer.byteLength(text),sha256:String(i+1).repeat(64)};rawArtifacts.set(path,entry);
    artifacts[kind]={path,bytes:entry.bytes,sha256:entry.sha256};});
  const evidence={format:'fullmeta-optimizer-evaluation/1',sourceModel:settings.femModel,sourceModelHash:sourceHash,
    candidatePath,candidateHash,proposal:one.proposal,model:candidate,terminal,receipt,request,csv,runModel,artifacts,
    geometryArchive:{format:'fullmeta-optimizer-geometry-archive/1',geometryHash:'f'.repeat(64),files}};
  documents.set(evidencePath,{model:evidence,contentHash:evidenceHash});
  const result=checkedStationaryObjective({terminal,receipt,request,runModel,csv,model:candidate,modelPath:candidatePath,
    modelHash:candidateHash,confirmedModelHash:candidateHash,settings:one.settings,proposal:one.proposal,operationId});
  const row={index:1,caseValue:1,evidencePath,evidenceHash,result};
  const currentEvaluation={phase:'interrupted',index:1,proposal,operation:null,completedCases:[row],
    candidatePath:`projects/fem/bo-${id}-e1-c2.json`,currentCase:{index:2,value:5},
    lastObservedOperation:{action:'fem.studyRun',operationId,identity:contract,document:{applicationId:'fem',path:candidatePath}}};
  const run={format:'fullmeta-optimization-run/1',mode:'automatic',status:'interrupted',sourceModel:settings.femModel,
    sourceModelHash:sourceHash,settings:studySettings(settings),snapshot:optimizer.snapshot(),currentEvaluation};
  const readDocument=async path=>{if(documents.has(path))return structuredClone(documents.get(path));
    const error=new Error('missing');error.status=404;throw error;};
  const readArtifact=async path=>{if(!rawArtifacts.has(path))throw new Error('missing artifact');return structuredClone(rawArtifacts.get(path));};
  return {run,documents,rawArtifacts,readDocument,readArtifact,runPath:`projects/opt/optimizer-run-${id}.json`,proposal,candidatePath,evidencePath};
}
const check=item=>checkAutomaticResume({...item,settings});

test('verifies a completed first case and plans only the second case',async()=>{
  const item=fixture(),result=await check(item);
  assert.equal(result.completed,0);assert.equal(result.nextCaseIndex,1);
  assert.equal(result.candidatePath,`projects/fem/bo-${id}-e1-c2.json`);
  assert.deepEqual(result.completedCases,item.run.currentEvaluation.completedCases);
  const resumed=structuredClone(item.run);resumed.currentEvaluation.phase='resuming';
  assert.deepEqual(checkedCasePrefix({checked:result,run:resumed,proposal:item.proposal,caseValues:[1,5]}),result.completedCases);
  resumed.currentEvaluation.phase='interrupted';
  assert.deepEqual((await check({...item,run:resumed})).completedCases,result.completedCases);
});

test('rejects altered prefix identities, pending state and operation identities',async()=>{
  for(const mutate of [
    x=>{x.run.currentEvaluation.completedCases[0].index=2;},
    x=>{x.run.currentEvaluation.completedCases[0].caseValue=5;},
    x=>{x.run.currentEvaluation.completedCases[0].result.value=0.7;},
    x=>{x.run.currentEvaluation.currentCase.index=1;},
    x=>{x.run.currentEvaluation.currentCase.value=1;},
    x=>{x.run.currentEvaluation.proposal.parameters.x+=0.1;},
    x=>{x.run.currentEvaluation.operation={operationId:'unknown'};},
    x=>{x.run.currentEvaluation.lastObservedOperation.operationId='unknown';},
    x=>{x.run.currentEvaluation.lastObservedOperation.identity.digest='0'.repeat(64);},
    x=>{delete x.run.currentEvaluation.lastObservedOperation;},
  ]){const item=fixture();mutate(item);await assert.rejects(check(item));}
});

test('rejects altered completed evidence, candidate, solver artifact or mesh archive',async()=>{
  for(const path of [x=>x.candidatePath,x=>x.evidencePath,
    ()=>`projects/opt/optimizer-geometry-${id}-e1-c1-mesh.json`]){
    const item=fixture();item.documents.get(path(item)).contentHash='0'.repeat(64);
    await assert.rejects(check(item),/changed/);
  }
  const item=fixture();item.rawArtifacts.get('projects/fem/fem_runs/study-one/output/results.csv').sha256='0'.repeat(64);
  await assert.rejects(check(item),/csv artifact changed/);
});

test('rejects future case artifacts, aggregate evidence and uncertain reads',async()=>{
  for(const path of [`projects/fem/bo-${id}-e1-c2.json`,`projects/opt/optimizer-evaluation-${id}-e1-c2.json`,
    `projects/opt/optimizer-geometry-${id}-e1-c2-mesh.json`,`projects/opt/optimizer-evaluation-${id}-e1.json`]){
    const item=fixture();item.documents.set(path,{model:{},contentHash:'1'.repeat(64)});
    await assert.rejects(check(item),/existing artifact/);
  }
  const item=fixture(),read=item.readDocument;
  item.readDocument=async path=>{if(path.endsWith('-e1-c2.json')){const error=new Error('network');error.status=503;throw error;}return read(path);};
  await assert.rejects(check(item),/network/);
});

test('rejects changes between prefix verification and execution',async()=>{
  const item=fixture(),checked=await check(item),resumed=structuredClone(item.run);
  resumed.currentEvaluation.phase='resuming';
  for(const mutate of [
    x=>{x.currentEvaluation.completedCases[0].result.value=0.9;},
    x=>{x.currentEvaluation.currentCase.index=1;},
    x=>{x.currentEvaluation.candidatePath='projects/fem/other.json';},
    x=>{x.currentEvaluation.operation={operationId:'unknown'};},
  ]){const copy=structuredClone(resumed);mutate(copy);
    assert.throws(()=>checkedCasePrefix({checked,run:copy,proposal:item.proposal,caseValues:[1,5]}),/changed/);}
});

test('continues only the remaining case after a repeated pre-dispatch interruption',async()=>{
  const item=fixture(),checked=await check(item),resumed=structuredClone(item.run);
  resumed.currentEvaluation.phase='resuming';
  const prefix=checkedCasePrefix({checked,run:resumed,proposal:item.proposal,caseValues:[1,5]});
  const original=structuredClone(prefix),attempts=[],saved=[];
  const failOnce=async ({caseIndex,completedCases})=>{
    attempts.push(caseIndex);assert.deepEqual(completedCases,original);throw new Error('source open failed');
  };
  await assert.rejects(evaluateRemainingCases({caseValues:[1,5],completedCases:prefix,
    runCase:failOnce,onRecorded:async rows=>saved.push(rows)}),/source open failed/);
  assert.deepEqual(prefix,original);assert.deepEqual(saved,[]);
  // A later checked continuation starts at the same next case, retaining c1.
  const rows=await evaluateRemainingCases({caseValues:[1,5],completedCases:prefix,
    runCase:async({caseIndex,caseValue,completedCases})=>{
      attempts.push(caseIndex);assert.deepEqual(completedCases,original);
      return {index:caseIndex+1,caseValue,result:{value:2.5}};
    },onRecorded:async value=>saved.push(value)});
  assert.deepEqual(attempts,[1,1]);assert.equal(saved.length,1);
  assert.deepEqual(rows[0],original[0]);assert.deepEqual(saved[0],rows);
  assert.equal(aggregateCaseValues(rows.map(row=>row.result.value),'mean','minimize'),1.5);
  assert.equal(item.documents.get(item.candidatePath).contentHash,candidateHash);
  assert.equal(item.documents.get(item.evidencePath).contentHash,evidenceHash);
});

test('does not accept or record a result for a different case',async()=>{
  const saved=[];
  await assert.rejects(evaluateRemainingCases({caseValues:[1,5],completedCases:[],
    runCase:async()=>({index:2,caseValue:5}),onRecorded:async rows=>saved.push(rows)}),/does not match/);
  assert.deepEqual(saved,[]);
});

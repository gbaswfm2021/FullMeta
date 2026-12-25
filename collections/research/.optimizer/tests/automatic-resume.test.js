import test from 'node:test';
import assert from 'node:assert/strict';
import {createOptimizer} from '../optimizer.js';
import {checkAutomaticResume} from '../automatic-resume.js';
import {optimizerConfiguration,studySettings} from '../fem-contract.js';
import {checkedStationaryObjective} from '../fem-stationary-result.js';

const id='a'.repeat(32), sourceHash='b'.repeat(64), candidateHash='c'.repeat(64), evidenceHash='d'.repeat(64);
const settings={femModel:'projects/fem/model.json',studyId:'stationary',objective:'loss',objectiveUnit:'1',
  variables:[{name:'x',lower:1,upper:3,scale:'linear',unit:'1'}],budget:3,initialPoints:2,seed:1,direction:'minimize',strategy:'bayesian'};

function fixture(){
  const optimizer=createOptimizer(optimizerConfiguration(settings)),first=optimizer.ask();
  const runDirectory='projects/fem/fem_runs/study-one',operationId='operation-one',contract={id:'fem.studyRun',version:1,digest:'e'.repeat(64)};
  const file=`bo-${id}-e1.json`,candidatePath=`projects/fem/${file}`,prefix=`projects/opt/optimizer-geometry-${id}-e1`;
  const evidencePath=`projects/opt/optimizer-evaluation-${id}-e1.json`;
  const candidate={application:'fem',scenario:{profileId:'thermal-2d'},model:{
    parameters:[{symbol:'x',expression:String(first.parameters.x),unit:'1'}],variables:[{symbol:'loss',unit:'1'}],
    study:[{id:'stationary',type:'stationary'}]}};
  const terminal={type:'complete',state:'success',completedPoints:1,totalPoints:1,operationContract:contract,
    runId:'study-one',runDirectory,csv:'output/results.csv',outputFiles:[`${runDirectory}/run.json`,`${runDirectory}/request.json`,`${runDirectory}/output/results.csv`]};
  const entries=['cache','gmshLog','map','mesh','msh','report','source'].map((kind,i)=>({kind,path:`../mesh/${kind}.dat`,bytes:i+1,sha256:String(i+1).repeat(64)}));
  const receipt={schema:'fullmeta-run/1',kind:'study',state:'completed',runId:'study-one',operationId,operationContract:contract,
    model:{file:candidatePath,sha256:'f'.repeat(64),snapshot:candidate},study:{id:'stationary',type:'stationary',snapshot:candidate.model.study[0]},
    artifacts:{csv:terminal.csv},progress:{completedPoints:1,totalPoints:1},
    geometry:{geometryHash:'f'.repeat(64),files:Object.fromEntries(entries.map(({kind,...v})=>[kind,v]))}};
  const request={schema:'fem-solver-request/1',studyId:'stationary',solver:'thermal-2d',modelFile:'model.json',
    outputDirectory:'output',csvFilename:'results.csv'},csv='case,loss\n0,0.5\n',runModel=structuredClone(candidate);
  const documents=new Map([[candidatePath,{model:candidate,contentHash:candidateHash}]]);
  const files=entries.map(({kind,bytes,sha256},i)=>{
    const path=`${prefix}-${kind}.json`,documentHash=String(i+1).repeat(64);
    documents.set(path,{model:{kind},contentHash:documentHash});
    return {kind,path,documentHash,sourcePath:`projects/fem/fem_runs/mesh/${kind}.dat`,bytes,sha256};
  });
  const artifactPaths={receipt:`${runDirectory}/run.json`,request:`${runDirectory}/request.json`,csv:`${runDirectory}/output/results.csv`,runModel:`${runDirectory}/model.json`};
  const values={receipt,request,csv,runModel},rawArtifacts=new Map(),artifacts={};
  Object.entries(artifactPaths).forEach(([kind,path],i)=>{const text=kind==='csv'?values[kind]:JSON.stringify(values[kind]);
    const entry={text,bytes:Buffer.byteLength(text),sha256:String(i+1).repeat(64)};rawArtifacts.set(path,entry);
    artifacts[kind]={path,bytes:entry.bytes,sha256:entry.sha256};});
  const evidence={format:'fullmeta-optimizer-evaluation/1',sourceModel:settings.femModel,sourceModelHash:sourceHash,
    candidatePath,candidateHash,proposal:first,model:candidate,terminal,receipt,request,csv,runModel,artifacts,
    geometryArchive:{format:'fullmeta-optimizer-geometry-archive/1',geometryHash:'f'.repeat(64),files}};
  documents.set(evidencePath,{model:evidence,contentHash:evidenceHash});
  const result=checkedStationaryObjective({terminal,receipt,request,runModel,csv,model:candidate,modelPath:candidatePath,
    modelHash:candidateHash,confirmedModelHash:candidateHash,settings,proposal:first,operationId});
  optimizer.tell(0.5,{source:'fem',...result,evidencePath,evidenceHash});
  const betweenSnapshot=optimizer.snapshot();
  const proposal=optimizer.ask(),currentEvaluation={phase:'interrupted',index:2,proposal,
    candidatePath:`projects/fem/bo-${id}-e2.json`,lastObservedOperation:{action:'fem.studyRun',operationId,document:{path:candidatePath}}};
  const run={format:'fullmeta-optimization-run/1',mode:'automatic',status:'interrupted',sourceModel:settings.femModel,
    sourceModelHash:sourceHash,settings:studySettings(settings),snapshot:optimizer.snapshot(),currentEvaluation};
  const readDocument=async path=>{if(documents.has(path))return structuredClone(documents.get(path));const error=new Error('missing');error.status=404;throw error;};
  const readArtifact=async path=>{if(!rawArtifacts.has(path))throw new Error('missing artifact');return structuredClone(rawArtifacts.get(path));};
  return {run,documents,rawArtifacts,readDocument,readArtifact,runPath:`projects/opt/optimizer-run-${id}.json`,proposal,betweenSnapshot};
}
const check = item=>checkAutomaticResume({...item,settings});

test('continues the original pending proposal after checking completed evidence',async()=>{
  const item=fixture(),result=await check(item);
  assert.equal(result.completed,1);assert.deepEqual(result.proposal,item.proposal);assert.equal(result.id,id);
});

test('recovers a clean saved boundary after rechecking the completed run',async()=>{
  const item=fixture();
  item.run.status='running';
  item.run.snapshot=item.betweenSnapshot;
  item.run.currentEvaluation=null;
  const result=await check(item);
  assert.equal(result.betweenEvaluations,true);
  assert.equal(result.completed,1);
  assert.equal(result.proposal,null);
  item.documents.set(`projects/fem/bo-${id}-e2.json`,{model:{},contentHash:'1'.repeat(64)});
  await assert.rejects(check(item),/existing artifact/);
});

test('does not treat a running pending evaluation as a clean boundary',async()=>{
  const item=fixture();item.run.status='running';
  await assert.rejects(check(item),/settings/);
});

test('continues an untouched run interrupted before its first proposal',async()=>{
  const item=fixture();
  item.run.snapshot=createOptimizer(optimizerConfiguration(settings)).snapshot();
  item.run.currentEvaluation=null;
  item.documents.clear();
  const result=await check(item);
  assert.equal(result.beforeFirstProposal,true);assert.equal(result.completed,0);assert.equal(result.proposal,null);
  item.documents.set(`projects/fem/bo-${id}-e1.json`,{model:{},contentHash:'1'.repeat(64)});
  await assert.rejects(check(item),/existing artifact/);
});

test('rejects an altered or incomplete pre-start state',async()=>{
  let item=fixture();item.run.snapshot=createOptimizer(optimizerConfiguration(settings)).snapshot();
  item.run.currentEvaluation=null;item.run.snapshot.rng++;
  await assert.rejects(check(item),/ambiguous/);
  item=fixture();item.run.currentEvaluation=null;
  await assert.rejects(check(item),/ambiguous/);
});

test('refuses a pending candidate, evidence or partial archive',async()=>{
  for(const path of [`projects/fem/bo-${id}-e2.json`,`projects/opt/optimizer-evaluation-${id}-e2.json`,
    `projects/opt/optimizer-geometry-${id}-e2-mesh.json`]){
    const item=fixture();item.documents.set(path,{model:{},contentHash:'1'.repeat(64)});
    await assert.rejects(check(item),/existing artifact/);
  }
});

test('refuses altered prior evidence, candidate, or archived mesh',async()=>{
  for(const path of [`projects/opt/optimizer-evaluation-${id}-e1.json`,`projects/fem/bo-${id}-e1.json`,
    `projects/opt/optimizer-geometry-${id}-e1-mesh.json`]){
    const item=fixture();item.documents.get(path).contentHash='0'.repeat(64);
    await assert.rejects(check(item),/changed/);
  }
});

test('recomputes the objective from the retained FEM output and checks its artifact digest',async()=>{
  let item=fixture();item.run.snapshot.history[0].value=0.75;item.run.snapshot.history[0].metadata.value=0.75;
  await assert.rejects(check(item),/saved result value|objective/);
  item=fixture();item.rawArtifacts.get('projects/fem/fem_runs/study-one/output/results.csv').sha256='0'.repeat(64);
  await assert.rejects(check(item),/csv artifact changed/);
  item=fixture();item.rawArtifacts.delete('projects/fem/fem_runs/study-one/request.json');
  await assert.rejects(check(item),/missing artifact/);
});

test('refuses ambiguous operations and any read error other than a definite missing file',async()=>{
  let item=fixture();item.run.currentEvaluation.operation={operationId:'unsettled'};
  await assert.rejects(check(item),/ambiguous/);
  item=fixture();item.run.currentEvaluation.lastObservedOperation.operationId='unknown';
  await assert.rejects(check(item),/unconfirmed/);
  item=fixture();const original=item.readDocument;
  item.readDocument=async path=>{if(path.endsWith('-e2.json')){const error=new Error('network');error.status=503;throw error;}return original(path);};
  await assert.rejects(check(item),/network/);
});

test('refuses changed pending parameters, settings and snapshot configuration',async()=>{
  let item=fixture();item.run.currentEvaluation.proposal.parameters.x+=0.01;
  await assert.rejects(check(item),/ambiguous/);
  item=fixture();item.run.settings.direction='maximize';
  await assert.rejects(check(item),/settings/);
  item=fixture();item.run.snapshot.config.seed=99;
  await assert.rejects(check(item),/configuration/);
});

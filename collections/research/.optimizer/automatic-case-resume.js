import {combineDetails} from './study-list.js';
import {replayProbes} from './probe-replay.js';
import {checkedPlanObjective} from './fem-plan-result.js';
import { sameTransportValue } from './checked-document-write.js';
import { createOptimizer, restoreOptimizer } from './optimizer.js';
import { optimizerConfiguration, splitFemPath, studySettings, validateFemBinding } from './fem-contract.js';
import { aggregateGradient, aggregateCaseValues, individualCase } from './fem-cases.js';
import { femArtifactPaths, stable } from './fem-result-common.js';
import { checkedStationaryObjective } from './fem-stationary-result.js';
import { checkedFrequencyObjective } from './fem-frequency-result.js';
import { checkFemGeometryArchive } from './mesh-archive.js';
import { isUnstartedAutomaticRun, isBetweenAutomaticEvaluations } from './startup-resume.js';

const hash = value => /^[a-f0-9]{64}$/.test(value || '');
const near = (a,b) => Number.isFinite(a) && Number.isFinite(b)
  && Math.abs(a-b) <= Math.max(Number.MIN_VALUE,2*Number.EPSILON*Math.max(Math.abs(a),Math.abs(b)));
const sameProposal = (a,b) => a?.index===b?.index && a?.parameters && b?.parameters
  && stable(Object.keys(a.parameters).sort())===stable(Object.keys(b.parameters).sort())
  && Object.keys(a.parameters).every(key=>near(a.parameters[key],b.parameters[key]));

/** Recheck all completed case evidence; resume only before a new case is created. */
export async function checkAutomaticCaseResume({run,runPath,settings,readDocument,readArtifact}) {
  if(typeof readDocument!=='function'||typeof readArtifact!=='function')throw new Error('Checked document and artifact readers are required.');
  const {folder:projectFolder,file}=splitFemPath(runPath), match=/^optimizer-run-([a-f0-9]{32})\.json$/.exec(file);
  const betweenEvaluations=isBetweenAutomaticEvaluations(run,settings);
  if(!match||run?.format!=='fullmeta-optimization-run/1'||run.mode!=='automatic'||(run.status!=='interrupted'&&!betweenEvaluations)
      ||!hash(run.sourceModelHash)||run.sourceModel!==settings.femModel
      ||stable(run.settings)!==stable(studySettings(settings)))
    throw new Error('The interrupted automatic run does not match these saved settings.');
  const source=await readDocument(settings.femModel);
  if(source.contentHash!==run.sourceModelHash)throw new Error('The original FEM source changed since this run was created.');
  const definition=validateFemBinding(settings,source.model).evaluationCases;
  if(!definition)throw new Error('The run has no evaluation case definition.');
  const id=match[1],optimizer=restoreOptimizer(run.snapshot),snapshot=optimizer.snapshot();
  if(snapshot.cancelled||stable(snapshot.config)!==stable(createOptimizer(optimizerConfiguration(settings)).snapshot().config))
    throw new Error('The saved optimizer configuration does not match these settings.');
  const pending=optimizer.proposal(),current=run.currentEvaluation,index=snapshot.history.length+1;
  const {folder:sourceFolder}=splitFemPath(settings.femModel);
  const beforeFirstProposal=isUnstartedAutomaticRun(run,settings);
  const prefix=beforeFirstProposal||betweenEvaluations?[]:(current?.completedCases??[]);
  if(!Array.isArray(prefix)||prefix.length>=definition.values.length)
    throw new Error('The pending multi-case evaluation is ambiguous; inspect its saved cases before continuing.');
  const nextCase=prefix.length+1;
  const candidatePath=`${sourceFolder}/bo-${id}-e${index}-c${nextCase}.json`;
  if(!beforeFirstProposal&&!betweenEvaluations&&(!pending||!current||current.phase!=='interrupted'||current.index!==index||current.candidatePath!==candidatePath
      ||!sameProposal(current.proposal,pending)||current.operation
      ||(current.currentCase&&(current.currentCase.index!==nextCase||current.currentCase.value!==definition.values[nextCase-1]))
      ||(prefix.length&&(!current.currentCase||!current.lastObservedOperation))))
    throw new Error('The pending multi-case evaluation is ambiguous; inspect its saved cases before continuing.');
  const verifyCase=async(row,evaluationIndex,parentProposal,n)=>{
      const item={index:evaluationIndex},suffix=`${id}-e${item.index}-c${n+1}`;
      const casePath=`${sourceFolder}/bo-${suffix}.json`,evidencePath=`${projectFolder}/optimizer-evaluation-${suffix}.json`;
      if(row?.index!==n+1||row.caseValue!==definition.values[n]||row.evidencePath!==evidencePath||!hash(row.evidenceHash))
        throw new Error(`Evaluation ${item.index} case ${n+1} identity changed.`);
      const savedCase=await readDocument(evidencePath),evidence=savedCase.model;
      const individual=individualCase(settings,parentProposal,row.caseValue);
      if(savedCase.contentHash!==row.evidenceHash||evidence?.format!=='fullmeta-optimizer-evaluation/1'
          ||evidence.sourceModel!==settings.femModel||evidence.sourceModelHash!==run.sourceModelHash
          ||(row.result?.candidatePath!==undefined&&row.result.candidatePath!==casePath)||evidence.candidatePath!==casePath||evidence.candidateHash!==row.result?.modelHash
          ||!sameProposal(evidence.proposal,individual.proposal))
        throw new Error(`Evaluation ${item.index} case ${n+1} evidence changed.`);
      const candidate=await readDocument(casePath);
      if(candidate.contentHash!==evidence.candidateHash||stable(candidate.model)!==stable(evidence.model))
        throw new Error(`Evaluation ${item.index} case ${n+1} candidate changed.`);
      const paths=femArtifactPaths({terminal:evidence.terminal,modelPath:casePath,operationId:row.result.operationId});
      if(paths.runDirectory!==row.result.runDirectory)throw new Error(`Evaluation ${item.index} case ${n+1} run identity changed.`);
      const artifactPaths={receipt:paths.receiptPath,request:paths.requestPath,csv:paths.csvPath,runModel:`${paths.runDirectory}/model.json`};
      for(const [kind,path] of Object.entries(artifactPaths)){
        const recorded=evidence.artifacts?.[kind];
        if(recorded?.path!==path||!hash(recorded.sha256)||!Number.isSafeInteger(recorded.bytes)||recorded.bytes<0)
          throw new Error(`Evaluation ${item.index} case ${n+1} ${kind} artifact identity is incomplete.`);
        const actual=await readArtifact(path);
        if(actual?.sha256!==recorded.sha256||actual.bytes!==recorded.bytes||typeof actual.text!=='string')
          throw new Error(`Evaluation ${item.index} case ${n+1} ${kind} artifact changed.`);
        let value=actual.text;
        if(kind!=='csv'){try{value=JSON.parse(value);}catch{throw new Error(`Evaluation ${item.index} case ${n+1} ${kind} artifact is invalid JSON.`);}}
        if(stable(value)!==stable(evidence[kind]))throw new Error(`Evaluation ${item.index} case ${n+1} ${kind} evidence changed.`);
      }
      const study=candidate.model.model?.study?.find(entry=>entry.id===settings.studyId);
      const checker=study?.type==='stationary'?checkedStationaryObjective:study?.type==='frequencyDomain'?checkedFrequencyObjective:checkedPlanObjective;
      if(!checker)throw new Error(`Evaluation ${item.index} case ${n+1} has an unsupported FEM study.`);
      const proposal=structuredClone(evidence.proposal),literal=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
      for(const variable of individual.settings.variables){
        const found=candidate.model.model?.parameters?.filter(entry=>entry.symbol===variable.name)||[];
        const expression=found[0]?.expression,actual=Number(expression);
        if(found.length!==1||typeof expression!=='string'||!literal.test(expression)||!near(actual,proposal.parameters?.[variable.name]))
          throw new Error(`Evaluation ${item.index} case ${n+1} candidate parameter changed.`);
        proposal.parameters[variable.name]=actual;
      }
      const checked=checker({terminal:evidence.terminal,receipt:evidence.receipt,request:evidence.request,
        runModel:evidence.runModel,csv:evidence.csv,model:candidate.model,modelPath:casePath,modelHash:candidate.contentHash,
        confirmedModelHash:evidence.candidateHash,settings:individual.settings,proposal,operationId:row.result.operationId});
      await replayProbes({settings:individual.settings,proposal,checked,evidence,checker,readDocument,readArtifact,projectFolder});
      for(const [key,value] of Object.entries(checked)){
        if(!(typeof value==='number'?near(row.result[key],value):key==='gradient'?sameTransportValue(row.result[key],value):stable(row.result[key])===stable(value)))
          throw new Error(`Evaluation ${item.index} case ${n+1} saved result ${key} changed.`);
      }
      const prefix=`${projectFolder}/optimizer-geometry-${suffix}`;
      checkFemGeometryArchive({archive:evidence.geometryArchive,receipt:evidence.receipt,runDirectory:paths.runDirectory,
        candidateName:`bo-${suffix}.json`,expectedPrefix:prefix});
      for(const artifact of evidence.geometryArchive.files){
        const archived=await readDocument(artifact.path);
        if(archived.contentHash!==artifact.documentHash)throw new Error(`Evaluation ${item.index} case ${n+1} mesh archive changed.`);
      }
      return {...checked,candidatePath:casePath,path:casePath,operationId:checked.operationId,operationContract:checked.operationContract,value:checked.value,gradient:checked.gradient};
  };
  let lastCase=null;
  for(const item of snapshot.history){
    const groupPath=`${projectFolder}/optimizer-evaluation-${id}-e${item.index}.json`,meta=item.metadata;
    if(item.status!=='success'||meta?.source!=='fem-cases'||meta.evidencePath!==groupPath||!hash(meta.evidenceHash)
        ||meta.objective!==settings.objective||meta.unit!==settings.objectiveUnit||meta.caseCount!==definition.values.length
        ||meta.aggregation!==definition.aggregation||!near(meta.value,item.value))
      throw new Error(`Evaluation ${item.index} has incomplete multi-case evidence.`);
    const saved=await readDocument(groupPath),group=saved.model;
    if(saved.contentHash!==meta.evidenceHash||group?.format!=='fullmeta-optimizer-case-evaluation/1'
        ||group.sourceModel!==settings.femModel||group.sourceModelHash!==run.sourceModelHash
        ||stable(group.evaluationCases)!==stable(definition)||!sameProposal(group.proposal,item)
        ||!Array.isArray(group.cases)||group.cases.length!==definition.values.length)
      throw new Error(`Evaluation ${item.index} multi-case evidence changed.`);
    const values=[],verified=[];
    for(let n=0;n<definition.values.length;n++){
      lastCase=await verifyCase(group.cases[n],item.index,group.proposal,n);
      values.push(lastCase.value); verified.push(lastCase);
    }
    if (['adam','adamw','lbfgs'].includes(settings.strategy)) {
      const {gradient}=aggregateGradient(settings,verified);
      if (Object.keys(gradient).some(k=>!near(gradient[k],meta.gradient?.[k])))
        throw new Error('Saved gradient does not match the FEM case evidence.');
    }
    const details=combineDetails(settings,verified,aggregateCaseValues);
    for(const [key,value] of Object.entries(details)){
      if((settings.limits?.length||meta[key]!==undefined)&&!sameTransportValue(value,meta[key]))
        throw Error('Saved case details changed for '+key+'.');
    }
    const result=aggregateCaseValues(values,definition.aggregation,settings.direction);
    if(!near(result,group.value)||!near(result,item.value))throw new Error(`Evaluation ${item.index} aggregate does not match its case evidence.`);
  }
  const verifiedPrefix=[];
  for(let n=0;n<prefix.length;n++){
    lastCase=await verifyCase(prefix[n],index,pending,n);
    verifiedPrefix.push(structuredClone(prefix[n]));
  }
  if(current?.lastObservedOperation){
    const observed=current.lastObservedOperation;
    if(!lastCase||observed.action!=='fem.studyRun'||observed.operationId!==lastCase.operationId||observed.document?.path!==lastCase.path)
      throw new Error('An unconfirmed FEM operation was observed; inspect it before continuing.');
    if(prefix.length&&(observed.document?.applicationId!=='fem'||stable(observed.identity)!==stable(lastCase.operationContract)))
      throw new Error('The completed case operation identity changed; inspect it before continuing.');
  }
  const pendingPaths=[`${projectFolder}/optimizer-evaluation-${id}-e${index}.json`];
  for(let n=prefix.length+1;n<=definition.values.length;n++){
    const suffix=`${id}-e${index}-c${n}`;
    pendingPaths.push(`${sourceFolder}/bo-${suffix}.json`,`${projectFolder}/optimizer-evaluation-${suffix}.json`,
      ...['cache','gmshLog','map','mesh','msh','report','source'].map(kind=>`${projectFolder}/optimizer-geometry-${suffix}-${kind}.json`));
  }
  for(const path of pendingPaths){
    let exists=true;
    try{await readDocument(path);}catch(error){if(error?.status===404)exists=false;else throw error;}
    if(exists)throw new Error(`Pending evaluation has an existing artifact: ${path}. Inspect it before continuing.`);
  }
  return {id,proposal:pending,candidatePath,completed:snapshot.history.length,beforeFirstProposal,betweenEvaluations,
    completedCases:verifiedPrefix,nextCaseIndex:prefix.length};
}

import {replayProbes} from './probe-replay.js';
import {checkedPlanObjective} from './fem-plan-result.js';
import { sameTransportValue } from './checked-document-write.js';
import {createOptimizer, restoreOptimizer} from './optimizer.js';
import {optimizerConfiguration, splitFemPath, studySettings} from './fem-contract.js';
import {femArtifactPaths, stable} from './fem-result-common.js';
import {checkFemGeometryArchive} from './mesh-archive.js';
import {checkedStationaryObjective} from './fem-stationary-result.js';
import {checkedFrequencyObjective} from './fem-frequency-result.js';
import {checkAutomaticCaseResume} from './automatic-case-resume.js';
import {isUnstartedAutomaticRun, isBetweenAutomaticEvaluations} from './startup-resume.js';

const hash = value => /^[a-f0-9]{64}$/.test(value || '');
const closeNumber = (a, b) => Number.isFinite(a) && Number.isFinite(b)
  && Math.abs(a-b) <= Math.max(Number.MIN_VALUE, 2*Number.EPSILON*Math.max(Math.abs(a),Math.abs(b)));
const sameProposal = (a,b) => a?.index===b?.index && a?.parameters && b?.parameters
  && stable(Object.keys(a.parameters).sort())===stable(Object.keys(b.parameters).sort())
  && Object.keys(a.parameters).every(key=>closeNumber(a.parameters[key],b.parameters[key]));

/**
 * Reconcile a stopped automatic run only when the next candidate was never
 * created. A partially created or dispatched candidate needs human review.
 * `readDocument` uses the ordinary workspace document service and must retain
 * HTTP status on errors; only a definite 404 is treated as an absent file.
 */
export async function checkAutomaticResume({run,runPath,settings,readDocument,readArtifact}) {
  if (settings?.evaluationCases !== undefined)
    return checkAutomaticCaseResume({run,runPath,settings,readDocument,readArtifact});
  if(typeof readDocument!=='function'||typeof readArtifact!=='function')throw new Error('Checked document and artifact readers are required.');
  const {folder:projectFolder,file}=splitFemPath(runPath);
  const match=/^optimizer-run-([a-f0-9]{32})\.json$/.exec(file);
  const betweenEvaluations=isBetweenAutomaticEvaluations(run,settings);
  if(!match||run?.format!=='fullmeta-optimization-run/1'||run.mode!=='automatic'||(run.status!=='interrupted'&&!betweenEvaluations)
    ||!hash(run.sourceModelHash)||run.sourceModel!==settings.femModel
    ||stable(run.settings)!==stable(studySettings(settings)))
    throw new Error('The interrupted automatic run does not match these saved settings.');
  const id=match[1], optimizer=restoreOptimizer(run.snapshot), snapshot=optimizer.snapshot();
  if(snapshot.cancelled||stable(snapshot.config)!==stable(createOptimizer(optimizerConfiguration(settings)).snapshot().config))
    throw new Error('The saved optimizer configuration does not match these settings.');
  const pending=optimizer.proposal(), current=run.currentEvaluation, index=snapshot.history.length+1;
  const {folder:sourceFolder}=splitFemPath(settings.femModel);
  const candidateName=`bo-${id}-e${index}.json`,candidatePath=`${sourceFolder}/${candidateName}`;
  const beforeFirstProposal=isUnstartedAutomaticRun(run,settings);
  if(!beforeFirstProposal&&!betweenEvaluations&&(!pending||!current||current.phase!=='interrupted'||current.index!==index
    ||current.candidatePath!==candidatePath||!sameProposal(current.proposal,pending)||current.operation)
    ) throw new Error('The pending evaluation is ambiguous; inspect its FEM operation before continuing.');
  const observed=current?.lastObservedOperation;
  if(observed){const previous=snapshot.history.at(-1);
    if(!previous||observed.action!=='fem.studyRun'||observed.operationId!==previous.metadata?.operationId
      ||observed.document?.path!==`${sourceFolder}/bo-${id}-e${previous.index}.json`)
      throw new Error('An unconfirmed FEM operation was observed; inspect it before continuing.');
  }
  for(const item of snapshot.history){
    const meta=item.metadata, prefix=`${projectFolder}/optimizer-geometry-${id}-e${item.index}`;
    const evidencePath=`${projectFolder}/optimizer-evaluation-${id}-e${item.index}.json`;
    const name=`bo-${id}-e${item.index}.json`, path=`${sourceFolder}/${name}`;
    if(item.status!=='success'||meta?.source!=='fem'||meta.evidencePath!==evidencePath||!hash(meta.evidenceHash)
      ||meta.objective!==settings.objective||meta.unit!==settings.objectiveUnit||meta.value!==item.value)
      throw new Error(`Evaluation ${item.index} has incomplete saved evidence.`);
    const savedEvidence=await readDocument(evidencePath), evidence=savedEvidence.model;
    if(savedEvidence.contentHash!==meta.evidenceHash||evidence?.format!=='fullmeta-optimizer-evaluation/1'
      ||evidence.sourceModel!==settings.femModel||evidence.sourceModelHash!==run.sourceModelHash
      ||(meta.candidatePath!==undefined&&meta.candidatePath!==path)||evidence.candidatePath!==path||evidence.candidateHash!==meta.modelHash
      ||!sameProposal(evidence.proposal,item))throw new Error(`Evaluation ${item.index} evidence changed.`);
    const candidate=await readDocument(path);
    if(candidate.contentHash!==evidence.candidateHash||stable(candidate.model)!==stable(evidence.model))
      throw new Error(`Evaluation ${item.index} candidate changed.`);
    const paths=femArtifactPaths({terminal:evidence.terminal,modelPath:path,operationId:meta.operationId});
    if(paths.runDirectory!==meta.runDirectory)throw new Error(`Evaluation ${item.index} run identity changed.`);
    const expectedArtifacts={receipt:paths.receiptPath,request:paths.requestPath,csv:paths.csvPath,
      runModel:`${paths.runDirectory}/model.json`};
    for(const [kind,artifactPath] of Object.entries(expectedArtifacts)){
      const recorded=evidence.artifacts?.[kind];
      if(recorded?.path!==artifactPath||!hash(recorded.sha256)||!Number.isSafeInteger(recorded.bytes)||recorded.bytes<0)
        throw new Error(`Evaluation ${item.index} ${kind} artifact identity is incomplete.`);
      const actual=await readArtifact(artifactPath);
      if(actual?.sha256!==recorded.sha256||actual.bytes!==recorded.bytes||typeof actual.text!=='string')
        throw new Error(`Evaluation ${item.index} ${kind} artifact changed.`);
      let value=actual.text;
      if(kind!=='csv'){try{value=JSON.parse(value);}catch{throw new Error(`Evaluation ${item.index} ${kind} artifact is invalid JSON.`);}}
      if(stable(value)!==stable(evidence[kind]))throw new Error(`Evaluation ${item.index} ${kind} evidence changed.`);
    }
    const study=candidate.model.model?.study?.find(row=>row.id===settings.studyId);
    const checker=study?.type==='stationary'?checkedStationaryObjective:study?.type==='frequencyDomain'?checkedFrequencyObjective:checkedPlanObjective;
    if(!checker)throw new Error(`Evaluation ${item.index} has an unsupported FEM study.`);
    // JSON transport through another implementation can move a stored double
    // by one floating-point step. Check that the candidate's literal still
    // represents the recorded proposal, then verify the actual literal that
    // was used by the solver against the request and receipt.
    const proposal=structuredClone(evidence.proposal),literal=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
    for(const variable of settings.variables){
      const matches=candidate.model.model?.parameters?.filter(row=>row.symbol===variable.name)||[];
      const expression=matches[0]?.expression, actual=Number(expression);
      if(matches.length!==1||typeof expression!=='string'||!literal.test(expression)
        ||!closeNumber(actual,proposal.parameters?.[variable.name]))
        throw new Error(`Evaluation ${item.index} candidate parameter does not match its proposal.`);
      proposal.parameters[variable.name]=actual;
    }
    const checked=checker({terminal:evidence.terminal,receipt:evidence.receipt,request:evidence.request,
      runModel:evidence.runModel,csv:evidence.csv,model:candidate.model,modelPath:path,modelHash:candidate.contentHash,
      confirmedModelHash:evidence.candidateHash,settings,proposal,operationId:meta.operationId});
    await replayProbes({settings:settings,proposal,checked,evidence,checker,readDocument,readArtifact,projectFolder});
      for(const [key,value] of Object.entries(checked)){
      const matches=typeof value==='number'?closeNumber(meta[key],value):key==='gradient'?sameTransportValue(meta[key],value):stable(meta[key])===stable(value);
      if(!matches)throw new Error(`Evaluation ${item.index} saved result ${key} does not match its FEM evidence.`);
    }
    if(!closeNumber(item.value,checked.value))throw new Error(`Evaluation ${item.index} objective does not match its FEM evidence.`);
    checkFemGeometryArchive({archive:evidence.geometryArchive,receipt:evidence.receipt,
      runDirectory:paths.runDirectory,candidateName:name,expectedPrefix:prefix});
    for(const artifact of evidence.geometryArchive.files){
      const archived=await readDocument(artifact.path);
      if(archived.contentHash!==artifact.documentHash)throw new Error(`Evaluation ${item.index} mesh archive changed.`);
    }
  }
  const pendingPaths=[candidatePath,`${projectFolder}/optimizer-evaluation-${id}-e${index}.json`,
    ...['cache','gmshLog','map','mesh','msh','report','source'].map(kind=>`${projectFolder}/optimizer-geometry-${id}-e${index}-${kind}.json`)];
  for(const path of pendingPaths){
    let exists=true;
    try{await readDocument(path);}catch(error){if(error?.status===404)exists=false;else throw error;}
    if(exists)throw new Error(`Pending evaluation has an existing artifact: ${path}. Inspect it before continuing.`);
  }
  return {id,proposal:pending,candidatePath,completed:snapshot.history.length,beforeFirstProposal,betweenEvaluations};
}

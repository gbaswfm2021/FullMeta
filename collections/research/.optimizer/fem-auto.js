import {checkedPlanObjective} from './fem-plan-result.js';
import {splitFemPath,validateFemBinding} from './fem-contract.js';
import {femArtifactPaths,stable} from './fem-result-common.js';
import {checkedFrequencyObjective} from './fem-frequency-result.js';
import {sensitivityFor} from './adjoint.js';
import {checkedStationaryObjective} from './fem-stationary-result.js';
import {checkFemGeometryArchive} from './mesh-archive.js';

/** Read bounded bytes from a workspace-confined artifact. */
export async function readFemBytes(path,{maxBytes=16*1024*1024}={}) {
  if(typeof path!=='string'||path.startsWith('/')||/[\\:?#\u0000-\u001f]/.test(path)
    ||path.split('/').some(part=>!part||part==='.'||part==='..')) throw new Error('Invalid FEM artifact path.');
  const response=await fetch(`/api/kernel/artifact?path=${encodeURIComponent(path)}`,{cache:'no-store'});
  if(!response.ok){let body;try{body=await response.json();}catch{/* Retain the HTTP status. */}
    throw new Error(body?.error||`Could not read the FEM artifact (${response.status}).`);}
  const declared=response.headers.get('content-length');
  if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>maxBytes))throw new Error('The FEM artifact exceeds the permitted size.');
  if(!response.body)throw new Error('The FEM artifact response has no body.');
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
    if(size>maxBytes){await reader.cancel();throw new Error('The FEM artifact exceeds the permitted size.');}chunks.push(value);}}
  finally{reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  return bytes;
}

/** Read a bounded UTF-8 artifact; execution still belongs to the FEM editor. */
export async function readFemArtifact(path,options={}) {
  const bytes=await readFemBytes(path,options);
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return {text:new TextDecoder('utf-8',{fatal:true}).decode(bytes),bytes:bytes.byteLength,
    sha256:Array.from(new Uint8Array(hash),value=>value.toString(16).padStart(2,'0')).join('')};
}

/** Execute one proposal via a visible registered FEM editor and verify its global result. */
export async function runFemEvaluation({editor,settings,proposal,sourceHash,candidateName,archivePrefix,readDocument,readArtifact=readFemArtifact,archiveGeometry,onCandidate=async()=>{}}) {
  if(!editor||typeof readDocument!=='function'||typeof readArtifact!=='function'||typeof archiveGeometry!=='function'||typeof onCandidate!=='function')
    throw new Error('An editor and checked document/artifact services are required.');
  if(typeof candidateName!=='string'||!/^bo-[a-f0-9]{32}-e[1-9][0-9]*(?:-c[1-9][0-9]*)?\.json$/.test(candidateName))
    throw new Error('Choose a unique optimizer candidate filename.');
  const {folder}=splitFemPath(settings.femModel),candidatePath=`${folder}/${candidateName}`;
  const loadSource=async()=>{const source=await readDocument(settings.femModel);
    if(source.contentHash!==sourceHash)throw new Error('The source FEM model changed; this run cannot continue.');
    validateFemBinding(settings,source.model);return source;};
  const source=await loadSource(),study=source.model.model.study.find(item=>item.id===settings.studyId);
  if(study?.parameterSweep||!['stationary','frequencyDomain','transient','eigenfrequency','propagationMode'].includes(study?.type))
    throw new Error('Automatic FEM evaluations currently require an unswept FEM Study.');
  const names=settings.variables.map(item=>item.name);
  if(!proposal?.parameters||Object.keys(proposal.parameters).length!==names.length||names.some(name=>!Number.isFinite(proposal.parameters[name])))
    throw new Error('The optimizer proposal does not match its design variables.');
  const snapshot=()=>editor.snapshot();
  const checkedSnapshot=async(path,{model,revision,clean=false}={})=>{const current=await snapshot(),state=current.state;
    if(state.document?.path!==path)throw new Error('The visible FEM document changed before the next operation.');
    if(revision!==undefined&&current.revision!==revision)throw new Error('The FEM editor changed during the current operation.');
    if(model!==undefined&&stable(state.document.model)!==stable(model))throw new Error('The visible FEM candidate changed unexpectedly.');
    if(clean&&(state.drafts?.settingsDirty||state.drafts?.jsonDirty
      ||state.drafts?.fields?.some(entry=>Boolean(entry?.[1]?.error))))
      throw new Error('Apply or discard the visible FEM draft before continuing.');
    return current;};
  const command=async(name,args={},options={})=>{await editor.waitUntilVisible();
    const current=await checkedSnapshot(options.path,options);return editor.dispatch(name,args,current.revision);};
  let current=await snapshot(),state=current.state;
  if(state.document?.path!==settings.femModel){
    const view=await editor.inspect();if(view.transactions?.unsaved)throw new Error('Save or discard changes in the FEM editor before continuing.');
    await command('document.open',{path:settings.femModel},{path:state.document.path,revision:current.revision,clean:true});
    current=await snapshot();state=current.state;
  }
  if(state.document?.path!==settings.femModel||state.document.contentHash!==sourceHash||stable(state.document.model)!==stable(source.model))
    throw new Error('The visible FEM editor does not show the saved source model.');
  let step=await command('document.saveAsDialog',{}, {path:settings.femModel,model:source.model,revision:current.revision,clean:true});
  step=await command('document.fileDialog.update',{kind:'saveAs',fields:{file:candidateName}},{path:settings.femModel,revision:step.revision});
  await command('document.fileDialog.submit',{kind:'saveAs'},{path:settings.femModel,revision:step.revision});
  current=await snapshot();state=current.state;
  const candidate=structuredClone(source.model),copyId=state.document?.model?.metadata?.id;
  if(typeof copyId!=='string'||copyId===candidate.metadata?.id||state.document?.path!==candidatePath)
    throw new Error('FEM did not open a distinct candidate model copy.');
  candidate.metadata.id=copyId;
  if(stable(state.document.model)!==stable(candidate))throw new Error('The FEM candidate copy differs from the source beyond its model ID.');
  await onCandidate({path:candidatePath,modelId:copyId});
  await loadSource();
  for(const variable of settings.variables){
    const matches=candidate.model.parameters.map((item,index)=>({item,index})).filter(entry=>entry.item.symbol===variable.name);
    if(matches.length!==1||matches[0].item.unit!==variable.unit)throw new Error(`The FEM parameter ${variable.name} changed.`);
    const index=matches[0].index,value=String(proposal.parameters[variable.name]);
    step=await command('field.set',{path:['model','parameters',index,'expression'],value,rawValue:value,valueType:'string'},
      {path:candidatePath,model:candidate,clean:true});
    await command('draft.apply',{}, {path:candidatePath,revision:step.revision});candidate.model.parameters[index].expression=value;
    current=await checkedSnapshot(candidatePath,{model:candidate,clean:true});state=current.state;
    if(stable(state.document?.model)!==stable(candidate))
      throw new Error(`The FEM candidate changed unexpectedly while setting ${variable.name}.`);
  }
  const sensitivity = sensitivityFor(settings);
  for(const key of ['meshMotion','sensitivity']){
    if(!study[key]||(key==='meshMotion'?settings.strategy!=='bayesian':sensitivity))continue;
    const ix=candidate.model.study.findIndex(s=>s.id===settings.studyId);
    step=await command('selection.select',{path:['model','study',ix]},{path:candidatePath,model:candidate,clean:true});
    step=await command('field.optional',{path:[key],present:false},{path:candidatePath,revision:step.revision});
    await command('draft.apply',{},{path:candidatePath,revision:step.revision});
    delete candidate.model.study[ix][key];
    await checkedSnapshot(candidatePath,{model:candidate,clean:true});
  }
  if (sensitivity && stable(study.sensitivity) !== stable(sensitivity)) {
    const index = candidate.model.study.findIndex(item => item.id === settings.studyId);
    step = await command('selection.select', {path:['model','study',index]}, {path:candidatePath,model:candidate,clean:true});
    if (!study.sensitivity) {
      step = await command('field.optional', {path:['sensitivity'],present:true}, {path:candidatePath,revision:step.revision});
    }
    for (const [key,value] of Object.entries(sensitivity)) {
      step = await command('field.change', {path:['sensitivity',key],value,rawValue:value,valueType:'string'},
        {path:candidatePath,revision:step.revision});
    }
    await command('draft.apply', {}, {path:candidatePath,revision:step.revision});
    candidate.model.study[index].sensitivity = sensitivity;
    await checkedSnapshot(candidatePath,{model:candidate,clean:true});
  }
  await command('document.save',{}, {path:candidatePath,model:candidate,clean:true});
  current=await checkedSnapshot(candidatePath,{model:candidate,clean:true});state=current.state;
  if(state.document?.path!==candidatePath||!/^[a-f0-9]{64}$/.test(state.document.contentHash||'')||stable(state.document.model)!==stable(candidate))
    throw new Error('The saved FEM candidate does not match the proposed parameters.');
  const candidateHash=state.document.contentHash;
  const studyIndex=candidate.model.study.findIndex(item=>item.id===settings.studyId);
  await command('selection.select',{path:['model','study',studyIndex]},{path:candidatePath,model:candidate,revision:current.revision,clean:true});
  await editor.waitUntilVisible();await loadSource();
  current=await checkedSnapshot(candidatePath,{model:candidate,clean:true});
  if(current.state.document.contentHash!==candidateHash)throw new Error('The saved FEM candidate changed before execution.');
  const view=await editor.inspect();
  if(view.document?.path!==candidatePath||view.revision!==current.revision
    ||stable(view.selection?.path)!==stable(['model','study',studyIndex]))throw new Error('The FEM Study selection changed before execution.');
  const actions=(view.nativeOperations?.actions||[]).filter(item=>item.execution?.operation==='fem.studyRun');
  if(actions.length!==1)throw new Error('The FEM editor does not offer one declared Study run action.');
  let execution;
  try{execution=await editor.nativeAction(actions[0].id,view.revision);}
  catch(error){
    // Never skip transport, identity, provenance, file, or user cancellation errors.
    if(!error.cancelled&&/inverts or collapses cell|singular matrix|failed to converge|Arnoldi converged 0|invalid element|negative jacobian|no finite modes|invalid geometry|zero volume|degenerate (cell|element)/i.test(error.message))
      error.designFailure=true;
    throw error;
  }
  if(execution.document?.path!==candidatePath||execution.modelHash!==candidateHash||stable(execution.model)!==stable(candidate)
    ||stable(execution.selection?.path)!==stable(['model','study',studyIndex]))
    throw new Error('The completed FEM operation does not match the proposed candidate.');
  const paths=femArtifactPaths({terminal:execution.terminal,modelPath:candidatePath,operationId:execution.operationId});
  const [receiptArtifact,requestArtifact,csvArtifact]=await Promise.all([
    readArtifact(paths.receiptPath),readArtifact(paths.requestPath),readArtifact(paths.csvPath)]);
  const checkArtifact=value=>{if(typeof value?.text!=='string'||!Number.isSafeInteger(value.bytes)||value.bytes<0||!/^[a-f0-9]{64}$/.test(value.sha256||''))
    throw new Error('The FEM artifact reader did not return checked bytes and a SHA-256 digest.');};
  for(const artifact of [receiptArtifact,requestArtifact,csvArtifact])checkArtifact(artifact);
  let receipt,request;try{receipt=JSON.parse(receiptArtifact.text);request=JSON.parse(requestArtifact.text);}
  catch(error){throw new Error(`A FEM run artifact is not valid JSON: ${error.message}`);}
  if(receipt?.artifacts?.csvBytes!==csvArtifact.bytes)throw new Error('The FEM CSV size does not match the completed run receipt.');
  const saved=await readDocument(candidatePath);await loadSource();
  if(saved.contentHash!==candidateHash||stable(saved.model)!==stable(candidate))throw new Error('The FEM candidate changed after execution.');
  const common={terminal:execution.terminal,receipt,request,csv:csvArtifact.text,model:candidate,modelPath:candidatePath,
    modelHash:candidateHash,confirmedModelHash:saved.contentHash,settings,proposal,operationId:execution.operationId};
  if(study.type==='stationary'&&request.modelFile!=='model.json')throw new Error('This FEM request does not name a supported run-local model.');
  const runModelArtifact=await readArtifact(`${paths.runDirectory}/model.json`);
  checkArtifact(runModelArtifact);
  let runModel;try{runModel=JSON.parse(runModelArtifact.text);}catch(error){throw new Error(`The run-local FEM model is not valid JSON: ${error.message}`);}
  const result=study.type==='stationary'?checkedStationaryObjective({...common,runModel}):study.type==='frequencyDomain'?checkedFrequencyObjective({...common,runModel}):checkedPlanObjective({...common,runModel});
  // Archive the receipt-identified shared mesh before another candidate can
  // invalidate that cache. A failed archive prevents accepting the result.
  const geometryArchive=await archiveGeometry({receipt,runDirectory:paths.runDirectory});
  checkFemGeometryArchive({archive:geometryArchive,receipt,runDirectory:paths.runDirectory,candidateName,expectedPrefix:archivePrefix});
  // Archiving can take time. Do not accept a result if either model changed
  // while the receipt-identified mesh artifacts were being preserved.
  await editor.waitUntilVisible();
  await loadSource();
  const afterArchive=await readDocument(candidatePath);
  if(afterArchive.contentHash!==candidateHash||stable(afterArchive.model)!==stable(candidate))
    throw new Error('The FEM candidate changed while its geometry was archived.');
  const visibleAfterArchive=await checkedSnapshot(candidatePath,{model:candidate,clean:true});
  if(visibleAfterArchive.state.document.contentHash!==candidateHash)
    throw new Error('The visible FEM candidate changed while its geometry was archived.');
  const artifact=({text,...metadata})=>metadata;
  return {result,evidence:{format:'fullmeta-optimizer-evaluation/1',sourceModel:settings.femModel,sourceModelHash:sourceHash,
    candidatePath,candidateHash,proposal:structuredClone(proposal),model:candidate,terminal:execution.terminal,
    receipt,request,csv:csvArtifact.text,runModel,geometryArchive,
    artifacts:{receipt:{path:paths.receiptPath,...artifact(receiptArtifact)},request:{path:paths.requestPath,...artifact(requestArtifact)},
      csv:{path:paths.csvPath,...artifact(csvArtifact)},runModel:{path:`${paths.runDirectory}/model.json`,...artifact(runModelArtifact)}}}};
}

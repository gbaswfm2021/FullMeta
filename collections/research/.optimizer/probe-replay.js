import {evaluateDesign} from './numerical.js';
import {sameTransportValue} from './checked-document-write.js';
import {splitFemPath} from './fem-contract.js';
import {checkFemGeometryArchive} from './mesh-archive.js';
import {femArtifactPaths,stable} from './fem-result-common.js';

// Rebuild each saved stencil with archived, checked FEM data. No solve is dispatched.
export async function replayProbes({settings,proposal,checked,evidence,checker,readDocument,readArtifact,projectFolder}){
  if(!['adam','adamw','lbfgs'].includes(settings.strategy)||
    (settings.gradientMethod!=='numerical'&&!(settings.verifyGradient&&proposal.index===1)))return;
  const main=structuredClone(evidence);
  const remaining=[...(main.verification?.probes??[]),...(main.differences?.probes??[])];
  const work=await evaluateDesign(settings,proposal,async(trial,probe,override)=>{
    if(!probe)return {result:checked,evidence:main};
    const ref=remaining.shift(),path=ref?.evidencePath;
    if(!path||splitFemPath(path).folder!==projectFolder||
      !/^optimizer-evaluation-[a-f0-9]{32}-e[1-9][0-9]*(-c[1-9][0-9]*)?\.json$/.test(splitFemPath(path).file))
      throw Error('Missing or invalid gradient probe path.');
    const doc=await readDocument(path),ev=doc.model;
    const suffix=splitFemPath(path).file.slice('optimizer-evaluation-'.length,-5);
    const candidateName='bo-'+suffix+'.json';
    if(doc.contentHash!==ref.evidenceHash||ev.sourceModel!==settings.femModel||ev.sourceModelHash!==evidence.sourceModelHash
      ||ev.candidatePath!==splitFemPath(settings.femModel).folder+'/'+candidateName
      ||!sameTransportValue(ev.proposal,trial))throw Error('Gradient probe no longer matches the proposal.');
    const saved=await readDocument(ev.candidatePath);
    if(saved.contentHash!==ev.candidateHash||stable(saved.model)!==stable(ev.model))throw Error('Gradient probe model changed.');
    const operationId=ev.receipt.operationId;
    const paths=femArtifactPaths({terminal:ev.terminal,modelPath:ev.candidatePath,operationId});
    for(const [key,target] of Object.entries({request:paths.requestPath,receipt:paths.receiptPath,csv:paths.csvPath,runModel:paths.runDirectory+'/model.json'})){
      const file=await readArtifact(target),entry=ev.artifacts[key];
      if(entry.path!==target||file.sha256!==entry.sha256||file.bytes!==entry.bytes||
        stable(key==='csv'?file.text:JSON.parse(file.text))!==stable(ev[key]))throw Error('Gradient probe artifact changed.');
    }
    checkFemGeometryArchive({archive:ev.geometryArchive,receipt:ev.receipt,runDirectory:paths.runDirectory,candidateName,expectedPrefix:projectFolder+'/optimizer-geometry-'+suffix});
    for(const file of ev.geometryArchive.files)if((await readDocument(file.path)).contentHash!==file.documentHash)throw Error('Gradient mesh archive changed.');
    const actual=structuredClone(trial);
    for(const name of Object.keys(actual.parameters))actual.parameters[name]=Number(ev.model.model.parameters.find(p=>p.symbol===name).expression);
    if(!sameTransportValue(actual.parameters,trial.parameters))throw Error('Gradient probe parameter changed.');
    const result=checker({...ev,settings:override??settings,proposal:actual,modelPath:ev.candidatePath,modelHash:ev.candidateHash,confirmedModelHash:saved.contentHash,operationId});
    return {result,evidence:ev,reference:{evidencePath:path,evidenceHash:doc.contentHash}};
  });
  if(remaining.length||['verification','differences'].some(k=>!sameTransportValue(work.evidence[k]??null,evidence[k]??null)))
    throw Error('The gradient stencil or its saved evidence changed.');
}

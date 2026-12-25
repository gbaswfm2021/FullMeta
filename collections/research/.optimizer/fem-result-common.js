import {responses,applyPenalty} from './objectives.js';
import { parseNumericCsv } from "@fullmeta/core/data/numeric-csv.js";
import { getCoreUnit } from '@fullmeta/core/core-rust/js/api.js';
import { splitFemPath, validateFemBinding } from './fem-contract.js';

const frequencyUnits = Object.freeze({pHz:1e-12,nHz:1e-9,'µHz':1e-6,mHz:1e-3,THz:1e12,PHz:1e15});
export const resultUnit = value => Object.hasOwn(frequencyUnits,value)
  ? {...getCoreUnit('Hz'),scale:frequencyUnits[value]} : getCoreUnit(value);
export const stable = value => Array.isArray(value) ? `[${value.map(stable).join(',')}]`
  : value && typeof value === 'object' ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`
  : JSON.stringify(value);
const safePath = path => typeof path === 'string' && path.length > 0 && !/[\\:?#\u0000-\u001f]/.test(path)
  && path.split('/').every(part => part && part !== '.' && part !== '..');
export const close = (actual, expected, scale = 1) => Number.isFinite(actual) && Number.isFinite(expected)
  && Math.abs(actual - expected) <= 1e-10 * Math.max(Math.abs(actual), Math.abs(expected), Math.abs(scale) * 1e-12, Number.MIN_VALUE);

/** Identify only the artifacts named by a checked terminal before reading files. */
export function femArtifactPaths({terminal,modelPath,operationId}) {
  const {folder} = splitFemPath(modelPath);
  if (terminal?.type !== 'complete' || terminal.state !== 'success' || !Number.isSafeInteger(terminal.totalPoints) || terminal.totalPoints<1 || terminal.completedPoints!==terminal.totalPoints)
    throw new Error('The FEM operation did not complete exactly one case.');
  if (terminal.operationContract?.id !== 'fem.studyRun' || terminal.operationContract.version !== 1
    || !/^[a-f0-9]{64}$/.test(terminal.operationContract.digest || '') || typeof operationId !== 'string' || !operationId
    || (terminal.operationId !== undefined && terminal.operationId !== operationId))
    throw new Error('The FEM operation identity is missing or invalid.');
  const runId = terminal.runId, runDirectory = terminal.runDirectory, csvName = terminal.csv;
  if (typeof runId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(runId)
    || !safePath(runDirectory) || !runDirectory.startsWith(`${folder}/`) || !runDirectory.endsWith(`/${runId}`)
    || !safePath(csvName) || !/^output\/[A-Za-z0-9][A-Za-z0-9._-]*\.csv$/i.test(csvName))
    throw new Error('The FEM run or CSV path is invalid.');
  const required = [`${runDirectory}/run.json`, `${runDirectory}/request.json`, `${runDirectory}/${csvName}`];
  if (!Array.isArray(terminal.outputFiles) || required.some(path => terminal.outputFiles.filter(item => item === path).length !== 1))
    throw new Error('The FEM terminal event does not identify the required checked artifacts.');
  return {runId,runDirectory,csvName,receiptPath:required[0],requestPath:required[1],csvPath:required[2]};
}

/** Check a completed one-case native operation against its saved candidate and receipt. */
export function checkedReceipt({terminal,receipt,model,modelPath,modelHash,confirmedModelHash,settings,operationId}, studyType) {
  const {runId,runDirectory,csvName}=femArtifactPaths({terminal,modelPath,operationId});
  const binding = validateFemBinding(settings, model);
  const study = model.model.study.find(item => item.id === binding.studyId);
  if (study.type !== studyType || study.parameterSweep) throw new Error(`The selected FEM study must be one unswept ${studyType} case.`);
  if (receipt?.schema !== 'fullmeta-run/1' || receipt.kind !== 'study' || receipt.state !== 'completed'
    || receipt.runId !== runId || receipt.study?.id !== settings.studyId || stable(receipt.study.snapshot)!==stable(study) || receipt.model?.file !== modelPath
    || receipt.operationId !== operationId || stable(receipt.operationContract) !== stable(terminal.operationContract)
    || !/^[a-f0-9]{64}$/.test(modelHash || '') || modelHash !== confirmedModelHash
    || !/^[a-f0-9]{64}$/.test(receipt.model.sha256 || '')
    || stable(receipt.model.snapshot) !== stable(model) || receipt.artifacts?.csv !== csvName
    || receipt.progress?.completedPoints !== terminal.completedPoints || receipt.progress?.totalPoints !== terminal.totalPoints)
    throw new Error('The FEM receipt does not match the completed candidate and study.');
  return {runId,runDirectory,csvName,study,modelHash,nativeModelHash:receipt.model.sha256,operationId,operationContract:structuredClone(terminal.operationContract)};
}

/** Read one real scalar global in its declared display unit. */
export function checkedScalarCsv(csv,settings,proposal) {
  const {headers,rows} = parseNumericCsv(csv, 'FEM global-variable CSV');
  if (!rows.length || ((settings.reduction??'Single')==='Single' && rows.length!==1)) throw new Error('The FEM global-variable CSV must contain exactly one row.');
  const row = rows[0], name = settings.objective;
  const {values,constraints}=responses(rows,headers,settings,proposal);
  let valueSI;
  switch(settings.reduction??'Single'){
    case 'Single':case 'First':valueSI=values[0];break;
    case 'Last':valueSI=values.at(-1);break;
    case 'Index':valueSI=values[(settings.sampleIndex??1)-1];break;
    case 'Mean':valueSI=values.reduce((a,b)=>a+b,0)/values.length;break;
    case 'RMS':valueSI=Math.sqrt(values.reduce((a,b)=>a+b*b,0)/values.length);break;
    case 'Minimum':valueSI=values.reduce((a,b)=>Math.min(a,b));break;
    case 'Maximum':valueSI=values.reduce((a,b)=>Math.max(a,b));break;
    default:throw Error('Unknown sample reduction.');
  }
  const scale=resultUnit(settings.objectiveUnit).scale;
  if (!(scale>0)||!Number.isFinite(valueSI/scale))throw Error('Invalid objective or sample number.');
  return applyPenalty({row,objective:name,unit:settings.objectiveUnit,valueSI,value:valueSI/scale},constraints,settings.direction);
}

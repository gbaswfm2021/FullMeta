import { sameTransportValue } from './checked-document-write.js';

/** Use only a case prefix already checked against the saved FEM evidence. */
export function checkedCasePrefix({checked,run,proposal,caseValues}) {
  if(!checked?.completedCases) return [];
  const verified=checked.completedCases;
  if(!Array.isArray(verified)) throw new Error('The verified case prefix is invalid.');
  if(!verified.length) return [];
  const current=run?.currentEvaluation, saved=current?.completedCases;
  if(!Array.isArray(caseValues)||!Array.isArray(saved)||verified.length>=caseValues.length
      ||checked.nextCaseIndex!==verified.length||current?.phase!=='resuming'||current.index!==proposal?.index
      ||current.operation||current.candidatePath!==checked.candidatePath
      ||current.currentCase?.index!==verified.length+1
      ||!sameTransportValue(current.currentCase?.value,caseValues[verified.length])
      ||!sameTransportValue(current.proposal,proposal)||!sameTransportValue(checked.proposal,proposal)
      ||!sameTransportValue(saved,verified)
      ||saved.some((item,n)=>item.index!==n+1||!sameTransportValue(item.caseValue,caseValues[n]))) {
    throw new Error('The saved FEM case prefix changed after verification.');
  }
  return structuredClone(saved);
}

/** Evaluate only cases after a checked prefix, persisting after each new case. */
export async function evaluateRemainingCases({caseValues,completedCases,runCase,onRecorded}) {
  if(!Array.isArray(caseValues)||!caseValues.length||!Array.isArray(completedCases)
      ||completedCases.length>=caseValues.length||typeof runCase!=='function'||typeof onRecorded!=='function'
      ||completedCases.some((row,n)=>row?.index!==n+1||!sameTransportValue(row.caseValue,caseValues[n])))
    throw new Error('The FEM case sequence is invalid.');
  const rows=structuredClone(completedCases);
  for(let index=rows.length;index<caseValues.length;index++){
    const row=await runCase({caseIndex:index,caseValue:caseValues[index],completedCases:structuredClone(rows)});
    if(row?.index!==index+1||(Object.hasOwn(row,'caseValue')&&!sameTransportValue(row.caseValue,caseValues[index])))
      throw new Error('The FEM case result does not match the requested case.');
    rows.push(row);
    await onRecorded(structuredClone(rows));
  }
  return rows;
}

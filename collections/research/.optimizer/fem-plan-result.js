import { parseNumericCsv } from "@fullmeta/core/data/numeric-csv.js";
import {checkedReceipt,checkedScalarCsv,stable,close} from './fem-result-common.js';

const plans={transient:'transient',eigenfrequency:'eigenfrequency',propagationMode:'propagation-mode'};
export function checkParameters(model,settings,proposal){
  if(Object.keys(proposal?.parameters??{}).length!==settings.variables.length)throw Error('Missing proposed parameters.');
  for(const v of settings.variables){
    const p=model.model.parameters.find(p=>p.symbol===v.name);
    if(!p||p.unit!==v.unit||!p.expression?.trim()||Number(p.expression)!==proposal.parameters[v.name])
      throw Error('Unexpected FEM design parameter '+v.name);
  }
}
export function checkedPlanObjective(args){
  const {request,receipt,model,runModel,settings,proposal,csv}=args;
  const type=model.model.study.find(s=>s.id===settings.studyId)?.type;
  const ctx=checkedReceipt(args,type);
  if(!Object.hasOwn(plans,type)||request.schema!=='fullmeta-'+plans[type]+'-study-plan/1'
    ||request.studyId!==settings.studyId||request.studyType!==type||request.profileId!==model.scenario.profileId
    ||stable(runModel)!==stable(model)||request.cases?.length!==1
    ||stable(request.cases[0].parameterOverrides)!==stable(model.model.parameters))
    throw Error('Unexpected study plan or run model.');
  checkParameters(model,settings,proposal);
  const {rows}=parseNumericCsv(csv,'FEM study data');
  if(type==='transient'){
    if(ctx.csvName!=='output/'+request.csvFilename||rows.some((r,i)=>r.case_index!==0||r.sample_index!==i||!Number.isFinite(r.t)))
      throw Error('Unexpected transient sample history.');
  }else{
    const modes=receipt.artifacts.modes;
    if(ctx.csvName!=='output/modes.csv'||rows.length!==modes?.length||rows.some((r,i)=>{
      const m=modes[i];
      if(m.caseIndex!==0||m.modeIndex!==i||r.case_index!==0||r.mode_index!==i)return true;
      if(type==='eigenfrequency')return !close(r.frequency_Hz,Math.abs(m.temporalEigenvalue.imaginaryPerSecond)/(2*Math.PI))
         ||!close(r.decay_per_s,-m.temporalEigenvalue.realPerSecond);
      return !close(r.wavenumber_re,m.longitudinalWavenumber.realRadPerMetre)||!close(r.wavenumber_im,m.longitudinalWavenumber.imaginaryRadPerMetre);
    }))throw Error('Mode samples disagree with solver records.');
  }
  const {row,...scalar}=checkedScalarCsv(csv,settings,proposal);
  const {runId,runDirectory,csvName,modelHash,nativeModelHash,operationId,operationContract}=ctx;
  return {runId,runDirectory,csvPath:runDirectory+'/'+csvName,modelHash,nativeModelHash,...scalar,operationId,operationContract};
}

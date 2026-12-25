import { parseNumericCsv } from "@fullmeta/core/data/numeric-csv.js";
import {checkParameters} from './fem-plan-result.js';
import {checkedReceipt,checkedScalarCsv,close,resultUnit,stable} from './fem-result-common.js';

/** Check one frequency-domain FEM result and read a selected real global variable in its declared unit.
 * The terminal event must be the returned result of the guarded FEM native action; all artifacts are
 * read using the paths from that event. This function does not itself run a solver or locate a plot.
 */
export function checkedFrequencyObjective({ terminal, receipt, request, runModel, csv, model, modelPath, modelHash, confirmedModelHash, settings, proposal, operationId }) {
  const context = checkedReceipt({terminal,receipt,model,modelPath,modelHash,confirmedModelHash,settings,operationId}, 'frequencyDomain');
  if(request?.modelConfiguration || request?.frequencyCases?.[0]?.caseOverrides?.modelConfiguration || terminal.totalPoints>1){
    checkParameters(model,settings,proposal);
    const {rows}=parseNumericCsv(csv,'Frequency response');
    if(request.studyId!==settings.studyId||request.solver!==model.scenario.profileId||stable(runModel)!==stable(model)
      ||'output/'+request.sweepCsv!==context.csvName||rows.length!==terminal.totalPoints||rows.length!==request.frequencyCases?.length)
      throw Error('Frequency response does not match the request.');
    for(const [i,r] of rows.entries()){
      const c=request.frequencyCases[i];
      const f=r.frequency_Hz??r.frequency_GHz*1e9;
      if(!close(f,c.frequencyHz,1)||stable(c.parameterOverrides)!==stable(model.model.parameters))
        throw Error('Unexpected frequency or parameter override.');
    }
    const {row,...scalar}=checkedScalarCsv(csv,settings,proposal);
    const {runId,runDirectory,csvName,nativeModelHash,operationContract}=context;
    return {runId,runDirectory,csvPath:runDirectory+'/'+csvName,modelHash,nativeModelHash,...scalar,operationId,operationContract};
  }
  if (request?.schema!=='fem-solver-request/1' || request.studyId !== settings.studyId
    || request.solver!==model.scenario?.profileId || request.modelFile!=='model.json' || stable(runModel)!==stable(model)
    || !Array.isArray(request.frequencyCases) || request.frequencyCases.length !== 1)
    throw new Error('The FEM solver request must contain exactly one case for the selected study.');
  const solverCase = request.frequencyCases[0];
  if(stable(solverCase.parameterOverrides)!==stable(model.model.parameters)
    || solverCase.caseOverrides?.modelFile!=='case-work/case-0001/model.json'
    || `output/${request.sweepCsv}`!==context.csvName)
    throw new Error('The FEM frequency case does not match the saved unswept candidate.');
  if (!proposal?.parameters || Object.keys(proposal.parameters).length !== settings.variables.length)
    throw new Error('The optimizer proposal does not match its design variables.');
  for (const variable of settings.variables) {
    const expected = proposal.parameters[variable.name], unit = resultUnit(variable.unit), actual = solverCase.globalParameters?.[variable.name];
    const dimensions = solverCase.globalParameterDimensions?.[variable.name];
    if (!Number.isFinite(expected) || !Array.isArray(dimensions) || dimensions.length !== unit.dimension.length
      || dimensions.some((value, index) => value !== unit.dimension[index]) || !close(actual, expected * unit.scale, unit.scale)) {
      throw new Error(`The FEM solver request does not match proposed parameter ${variable.name}.`);
    }
  }
  const {row,...scalar} = checkedScalarCsv(csv,settings,proposal), frequency = solverCase.frequencyHz;
  const hz=Object.hasOwn(row,'frequency_Hz'),ghz=Object.hasOwn(row,'frequency_GHz');
  if (!Number.isFinite(frequency) || frequency <= 0 || hz===ghz
    || (hz && Math.abs(row.frequency_Hz-frequency)>0.5e-12+1e-10*Math.abs(frequency))
    || (ghz && Math.abs(row.frequency_GHz*1e9-frequency)>5+1e-10*Math.abs(frequency))) {
    throw new Error('The FEM CSV frequency does not match the solver request.');
  }
  const {runId,runDirectory,csvName,nativeModelHash,operationContract}=context;
  return {runId,runDirectory,csvPath:`${runDirectory}/${csvName}`,modelHash,nativeModelHash,...scalar,operationId,operationContract};
}

import {checkedReceipt,checkedScalarCsv,stable} from './fem-result-common.js';

import {sensitivityFor,readGradient} from './adjoint.js';

/** Verify a single stationary scalar result against the saved proposal and run-local model. */
export function checkedStationaryObjective({terminal,receipt,request,runModel,csv,model,modelPath,modelHash,confirmedModelHash,settings,proposal,operationId}) {
  const context = checkedReceipt({terminal,receipt,model,modelPath,modelHash,confirmedModelHash,settings,operationId}, 'stationary');
  if (receipt.study?.type !== 'stationary' || request?.schema !== 'fem-solver-request/1'
    || request.studyId !== settings.studyId || request.solver !== model.scenario?.profileId
    || request.modelFile !== 'model.json' || request.outputDirectory !== 'output'
    || `output/${request.csvFilename}` !== context.csvName || stable(runModel) !== stable(model))
    throw new Error('The stationary solver request or run-local model does not match the saved candidate.');
  if (!proposal?.parameters || Object.keys(proposal.parameters).length !== settings.variables.length)
    throw new Error('The optimizer proposal does not match its design variables.');
  const literal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
  for (const variable of settings.variables) {
    const parameter = model.model.parameters.find(item => item.symbol === variable.name);
    const expected = proposal.parameters[variable.name], expression = parameter?.expression;
    if (!Number.isFinite(expected) || typeof expression !== 'string' || !literal.test(expression)
      || Number(expression) !== expected || parameter.unit !== variable.unit)
      throw new Error(`The stationary candidate does not contain proposed parameter ${variable.name} as a numeric literal in its declared unit.`);
  }
  if (['adam','adamw','lbfgs'].includes(settings.strategy) && stable(model.model.study.find(s=>s.id===settings.studyId)?.sensitivity) !== stable(sensitivityFor(settings)))
    throw new Error('The candidate sensitivity request does not match the gradient objective and design variables.');
  const {row,...scalar} = checkedScalarCsv(csv,settings,proposal);
  if (!Object.hasOwn(row,'case') || row.case !== 0) throw new Error('The stationary CSV does not identify its single case.');
  const {runId,runDirectory,csvName,nativeModelHash,operationContract}=context;
  return {runId,runDirectory,csvPath:`${runDirectory}/${csvName}`,modelHash,nativeModelHash,...scalar,...readGradient(row,settings),operationId,operationContract};
}

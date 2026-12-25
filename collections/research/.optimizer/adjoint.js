import {resultUnit} from './fem-result-common.js';

export function sensitivityFor(settings) {
  if (settings.gradientMethod==='numerical'||!['adam','adamw','lbfgs'].includes(settings.strategy)) return undefined;
  const names = settings.designNames ?? settings.variables.map(v => v.name);
  return {objective: settings.objective, parameters: names.join(', ')};
}

export function readGradient(row, settings) {
  if (settings.gradientMethod==='numerical'||!['adam','adamw','lbfgs'].includes(settings.strategy)) return {};
  const residual = row.adjoint_residual;
  if (!Number.isFinite(residual) || residual < 0 || residual > 1e-8)
    throw new Error('Missing or inaccurate FEM adjoint solution.');
  const names = settings.designNames ?? settings.variables.map(v => v.name);
  const gradient = Object.fromEntries(names.map(name => {
    const variable = settings.variables.find(v => v.name === name);
    const factor = resultUnit(variable.unit).scale / resultUnit(settings.objectiveUnit).scale;
    const raw = row['d_' + settings.objective + '_d_' + name];
    if (!Number.isFinite(raw) || !(factor > 0) || !Number.isFinite(raw * factor))
      throw new Error('Missing or invalid FEM sensitivity for ' + name);
    return [name,raw * factor];
  }));
  return {gradient, adjointResidual: residual};
}


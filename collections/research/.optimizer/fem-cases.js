/** Checks and composes repeated FEM cases for one shared design proposal. */
export function validateEvaluationCases(settings, fem) {
  const cases = settings?.evaluationCases;
  if (cases === undefined) return null;
  if (!cases || typeof cases !== 'object' || Array.isArray(cases)) {
    throw new Error('Evaluation cases must be an object.');
  }
  const { parameter, unit, values, aggregation } = cases;
  if (typeof parameter !== 'string' || !parameter.trim() || typeof unit !== 'string' || !unit.trim()) {
    throw new Error('Evaluation cases need a FEM parameter and its unit.');
  }
  if (!Array.isArray(values) || values.length < 2 || values.length > 100
      || values.some(value => !Number.isFinite(value)) || new Set(values).size !== values.length) {
    throw new Error('Enter 2 to 100 distinct, finite evaluation case values.');
  }
  if (!['mean', 'sum', 'worst'].includes(aggregation)) {
    throw new Error('Choose mean, sum, or worst-case aggregation.');
  }
  if (!['minimize', 'maximize'].includes(settings.direction)) {
    throw new Error('Choose the optimization direction before evaluating cases.');
  }
  if (settings.variables?.some(variable => variable.name === parameter)) {
    throw new Error('The case parameter cannot also be an optimized design variable.');
  }
  const matches = fem?.model?.parameters?.filter(item => item.symbol === parameter) || [];
  if (matches.length !== 1 || matches[0].unit !== unit) {
    throw new Error('The case parameter and unit must match exactly one FEM parameter.');
  }
  return { parameter, unit, values: [...values], aggregation };
}

/** Use the same design proposal for each case, adding only the case parameter. */
export function individualCase(settings, proposal, value) {
  const { evaluationCases, ...singleSettings } = settings;
  if (!evaluationCases || !evaluationCases.values.includes(value)
      || Object.hasOwn(proposal?.parameters || {}, evaluationCases.parameter)) {
    throw new Error('The proposed evaluation case is inconsistent with the shared design.');
  }
  return {
    settings: { ...singleSettings,
      ...(['adam','adamw','lbfgs'].includes(settings.strategy) ? {designNames: settings.variables.map(v => v.name)} : {}),
      variables: [...settings.variables,
      { name: evaluationCases.parameter, unit: evaluationCases.unit }] },
    proposal: { ...proposal, parameters: { ...proposal.parameters, [evaluationCases.parameter]: value } },
  };
}

/** Aggregate only completed, finite per-case objectives. */
export function aggregateCaseValues(values, aggregation, direction) {
  if (!Array.isArray(values) || !values.length || values.some(value => !Number.isFinite(value))) {
    throw new Error('Every evaluation case must return a finite objective.');
  }
  if (!['minimize', 'maximize'].includes(direction)) throw new Error('Invalid optimization direction for case aggregation.');
  let result;
  if (aggregation === 'worst' && direction === 'minimize') result = Math.max(...values);
  else if (aggregation === 'worst' && direction === 'maximize') result = Math.min(...values);
  else if (aggregation === 'sum' || aggregation === 'mean') {
    result = values.reduce((total, value) => total + (aggregation === 'mean' ? value / values.length : value), 0);
  } else throw new Error('Invalid evaluation case aggregation or optimization direction.');
  if (!Number.isFinite(result)) throw new Error('The aggregated case objective is not finite.');
  return result;
}

// A tied worst case uses the mean of its active gradients (a subgradient).
export function aggregateGradient(settings, results) {
  if (!['adam','adamw','lbfgs'].includes(settings.strategy)) return {};
  const method = settings.evaluationCases?.aggregation ?? 'mean';
  const value = aggregateCaseValues(results.map(r => r.value), method, settings.direction);
  const active = method === 'worst' ? results.filter(r => r.value === value) : results;
  const gradient = Object.fromEntries(settings.variables.map(({name}) => [name,
    aggregateCaseValues(active.map(r => r.gradient?.[name]), method === 'sum' ? 'sum' : 'mean', settings.direction)]));
  return {gradient};
}


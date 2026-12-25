import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateCaseValues, individualCase, validateEvaluationCases } from '../fem-cases.js';
import { validateFemBinding } from '../fem-contract.js';

const settings = {
  femModel: 'projects/example/fem_model.json', studyId: 'stationary',
  objective: 'boundaryError', objectiveUnit: '1', direction: 'minimize',
  variables: [{ name: 'inner', unit: 'W/(m*K)' }, { name: 'outer', unit: 'W/(m*K)' }],
  evaluationCases: { parameter: 'core', unit: 'W/(m*K)', values: [1, 5], aggregation: 'mean' },
};
const fem = { application: 'fem', model: {
  parameters: ['inner', 'outer', 'core'].map(symbol => ({ symbol, unit: 'W/(m*K)' })),
  variables: [{ symbol: 'boundaryError', unit: '1' }], study: [{ id: 'stationary', type: 'stationary' }],
} };

test('each core case receives the identical proposed design and only its own case value', () => {
  const proposal = { index: 3, parameters: { inner: 0.1, outer: 2.8 } };
  const first = individualCase(settings, proposal, 1), second = individualCase(settings, proposal, 5);
  assert.deepEqual(first.proposal.parameters, { inner: 0.1, outer: 2.8, core: 1 });
  assert.deepEqual(second.proposal.parameters, { inner: 0.1, outer: 2.8, core: 5 });
  assert.deepEqual(proposal.parameters, { inner: 0.1, outer: 2.8 });
  assert.equal(first.settings.evaluationCases, undefined);
  assert.equal(first.settings.variables.at(-1).name, 'core');
  assert.equal(validateFemBinding(settings, fem).evaluationCases.aggregation, 'mean');
});

test('case aggregation handles mean, sum and direction-aware worst cases', () => {
  assert.equal(aggregateCaseValues([1, 5], 'mean', 'minimize'), 3);
  assert.equal(aggregateCaseValues([1, 5], 'sum', 'minimize'), 6);
  assert.equal(aggregateCaseValues([1, 5], 'worst', 'minimize'), 5);
  assert.equal(aggregateCaseValues([1, 5], 'worst', 'maximize'), 1);
  assert.throws(() => aggregateCaseValues([1, NaN], 'mean', 'minimize'), /finite/);
  assert.throws(() => aggregateCaseValues([1, 5], 'worst', 'unknown'), /direction/);
});

test('rejects cases that cannot identify distinct, compatible FEM experiments', () => {
  const change = patch => ({ ...settings, evaluationCases: { ...settings.evaluationCases, ...patch } });
  assert.throws(() => validateEvaluationCases(change({ values: [1, 1] }), fem), /distinct/);
  assert.throws(() => validateEvaluationCases(change({ values: [1, Infinity] }), fem), /finite/);
  assert.throws(() => validateEvaluationCases(change({ parameter: 'inner' }), fem), /design variable/);
  assert.throws(() => validateEvaluationCases(change({ unit: 'K' }), fem), /parameter and unit/);
  assert.throws(() => validateEvaluationCases(change({ parameter: 'missing' }), fem), /parameter and unit/);
  assert.throws(() => individualCase(settings, { parameters: { core: 4 } }, 1), /inconsistent/);
});

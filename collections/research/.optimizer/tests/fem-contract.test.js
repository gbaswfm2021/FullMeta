import test from 'node:test';
import assert from 'node:assert/strict';
import { splitFemPath, femGlobalObjectives, validateFemBinding, studySettings } from '../fem-contract.js';

const settings = { femModel: 'projects/demo/fem_model.json', studyId: 'study', objective: 'power', objectiveUnit: 'W',
  variables: [{ name: 'radius', unit: 'mm', lower: 1, upper: 2, scale: 'linear' }] };
const fem = { application: 'fem', scenario: { profileId: 'acoustic-2d' }, model: {
  parameters: [{ symbol: 'radius', unit: 'mm' }], variables: [{ symbol: 'power', unit: 'W' }],
  study: [{ id: 'study', parameterSweep: { parameters: [] } }],
} };

test('requires canonical FEM paths in task directories', () => {
  assert.deepEqual(splitFemPath(settings.femModel), { folder: 'projects/demo', file: 'fem_model.json' });
  for (const path of ['projects/../other.json', '/projects/demo/a.json', 'applications/fem/a.json', 'projects/demo/a.json?x=1']) {
    assert.throws(() => splitFemPath(path));
  }
});

test('checks parameter and objective identities and units and records a source sweep', () => {
  const binding = validateFemBinding(settings, fem);
  assert.equal(binding.hasParameterSweep, true);
  assert.equal(binding.profileId, 'acoustic-2d');
  assert.throws(() => validateFemBinding({ ...settings, objectiveUnit: 'kW' }, fem), /objective unit/i);
  assert.throws(() => validateFemBinding({ ...settings, variables: [{ ...settings.variables[0], unit: 'm' }] }, fem), /unit/i);
  assert.throws(() => validateFemBinding({ ...settings, studyId: 'missing' }, fem), /study/i);
  assert.throws(() => validateFemBinding({ ...settings, objective: 'missing' }, fem), /objective/i);
  assert.throws(() => validateFemBinding(settings, { ...fem, application: 'other' }), /not a FEM model/i);
});

test('observation fields do not change the saved study identity', () => {
  assert.deepEqual(studySettings({ ...settings, manualObjectiveValue: 2, manualEvaluationIndex: 1 }), settings);
});

test('lists declared global variables independently of plot definitions', () => {
  const withoutPlots = structuredClone(fem);
  withoutPlots.model.variables.push({ symbol: 'temperature', unit: 'K', description: 'Mean temperature' });
  assert.deepEqual(femGlobalObjectives(withoutPlots), [
    { symbol: 'power', unit: 'W', description: '' },
    { symbol: 'temperature', unit: 'K', description: 'Mean temperature' },
  ]);
  assert.equal(validateFemBinding({ ...settings, objective: 'temperature', objectiveUnit: 'K' }, withoutPlots).objective, 'temperature');
  withoutPlots.model.variables.push({ symbol: 'power', unit: 'W' });
  assert.throws(() => femGlobalObjectives(withoutPlots), /not unique/);
});

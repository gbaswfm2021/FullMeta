import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const schemaUrl = new URL('../fem.schema.json', import.meta.url);
const schema = JSON.parse(readFileSync(schemaUrl, 'utf8'));
const app = await createApplicationPackage({ schemaUrl });

test('G2-08 harmonic sweep action blocks missing or stale prerequisites and prepares a valid route after repair', () => {
  const model = app.createModelDocument({
    modelId: 'G208HarmonicSweepPrerequisite',
    profileId: 'acoustic-2d',
    folder: 'projects/G208HarmonicSweepPrerequisite',
  });
  model.model.geometry.features.push({
    id: 'domain', name: 'Domain', type: 'rectangle',
    position: [{ expression: '0', unit: 'm' }, { expression: '0', unit: 'm' }],
    size: [{ expression: '1', unit: 'm' }, { expression: '1', unit: 'm' }],
  });
  let nextId = 0;
  const planFor = current => app.treeActionPlans({
    model: current,
    dimension: current.scenario.dimension,
    makeId: prefix => `${prefix}_g208_${++nextId}`,
    makeName: (_path, name) => name,
    cloneItem: () => { throw new Error('Harmonic sweep creation does not clone an item'); },
  });

  const studyTarget = planFor(model).menuTarget(null, ['model', 'study']);
  const studyInsertion = planFor(model).insertionForAction('add-harmonic-study', studyTarget);
  assert.ok(studyInsertion, 'the harmonic Study collection declares its normal insertion route');
  model.model.study.push(studyInsertion.item);
  const studyPath = ['model', 'study', 0];
  const expectedReason = 'Add a parameter and link this harmonic Study to the active Physics interface first.';

  const noParameterSnapshot = structuredClone(model);
  let plan = planFor(model);
  let target = plan.menuTarget(studyPath, null);
  assert.ok(plan.menuEntries(target).some(entry => entry.action === 'add-parameter-sweep'));
  assert.deepEqual(plan.actionAvailability('add-parameter-sweep', target), {
    disabled: true,
    reason: expectedReason,
  });
  assert.equal(plan.insertionForAction('add-parameter-sweep', target), null);
  assert.deepEqual(model, noParameterSnapshot, 'missing-parameter inspection does not mutate the model');

  model.model.parameters.push({
    id: 'driveParameter', name: 'Drive frequency', symbol: 'fDrive',
    expression: '25', unit: 'Hz', description: '',
  });
  model.model.study[0].physicsId = 'stalePhysics';
  const staleLinkSnapshot = structuredClone(model);
  plan = planFor(model);
  target = plan.menuTarget(studyPath, null);
  assert.deepEqual(plan.actionAvailability('add-parameter-sweep', target), {
    disabled: true,
    reason: expectedReason,
  });
  assert.equal(plan.insertionForAction('add-parameter-sweep', target), null);
  assert.deepEqual(model, staleLinkSnapshot, 'stale Physics-link inspection does not mutate the model');

  model.model.study[0].physicsId = model.model.physics.id;
  const repairedSnapshot = structuredClone(model);
  plan = planFor(model);
  target = plan.menuTarget(studyPath, null);
  assert.notEqual(plan.actionAvailability('add-parameter-sweep', target)?.disabled, true,
    'repairing the Study link makes the action available');
  const insertion = plan.insertionForAction('add-parameter-sweep', target);
  assert.deepEqual(insertion.settingsPath, ['model', 'study', 0, 'parameterSweep']);
  assert.equal(insertion.item.type, 'parameterSweep');
  assert.equal(insertion.item.parameters.length, 1);
  assert.equal(insertion.item.parameters[0].parameter, 'fDrive');
  assert.deepEqual(model, repairedSnapshot, 'preparing the sweep leaves the source model unchanged');

  const savedCandidate = structuredClone(model);
  savedCandidate.model.study[0].parameterSweep = insertion.item;
  assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(savedCandidate), [],
    'the prepared sweep validates after insertion into the Study document');

  const declared = schema['x-fullmeta-ui-tree'].actionMenus.find(menu =>
    menu.when?.scope === 'item' && JSON.stringify(menu.when.path) === JSON.stringify(['model', 'study', '*']));
  assert.ok(declared?.entries.some(entry => entry.action === 'add-parameter-sweep'),
    'the harmonic sweep action remains schema-declared on Study items');
});

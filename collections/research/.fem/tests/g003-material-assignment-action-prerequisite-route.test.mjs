import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });
const acousticContract = JSON.parse(readFileSync(
  new URL('../fem-rust/src/scenarios/acoustic2d.json', import.meta.url), 'utf8',
));

test('G0-03/G1-07 Add Material Assignment action repairs its missing-domain prerequisite and uses profile defaults', () => {
  const model = app.createModelDocument({
    modelId: 'G003MaterialAssignmentActionRoute',
    profileId: 'acoustic-2d',
    folder: 'projects/G003MaterialAssignmentActionRoute',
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
    makeId: prefix => `${prefix}_g003_${++nextId}`,
    makeName: (_path, name) => name,
    cloneItem: item => structuredClone(item),
  });
  const materialsPath = ['model', 'materials'];
  const prerequisiteReason = 'Add an unassigned domain selection and provide the active profile material defaults first.';

  const noDomainSnapshot = structuredClone(model);
  let plan = planFor(model);
  let target = plan.menuTarget(null, materialsPath);
  assert.ok(plan.menuEntries(target).some(entry => entry.action === 'add-material-assignment'));
  assert.deepEqual(plan.actionAvailability('add-material-assignment', target), {
    disabled: true,
    reason: prerequisiteReason,
  });
  assert.equal(plan.insertionForAction('add-material-assignment', target), null);
  assert.deepEqual(model, noDomainSnapshot, 'checking the missing-domain prerequisite does not mutate the model');

  model.model.selections.push({
    id: 'area', name: 'Area', entity: 'domain',
    addresses: [{ membership: { domain: 'inside' } }],
  });
  model.model.physics.domainSelectionIds = ['area'];
  const beforePreparation = structuredClone(model);
  plan = planFor(model);
  target = plan.menuTarget(null, materialsPath);
  assert.notEqual(plan.actionAvailability('add-material-assignment', target)?.disabled, true,
    'an unassigned domain selection and profile contract defaults enable the action');
  const insertion = plan.insertionForAction('add-material-assignment', target);
  assert.deepEqual(insertion.arrayPath, materialsPath, 'material assignment routes to model.materials');
  assert.equal(insertion.afterIndex, null);
  assert.equal(insertion.item.selectionId, 'area');
  const requiredDefaults = Object.fromEntries(acousticContract.schemaDocument['x-fem-scenario'].materials.properties
    .filter(property => property.optional !== true)
    .map(property => [property.key, property.default]));
  const actualDefaults = Object.fromEntries(Object.entries(insertion.item)
    .filter(([key]) => !['id', 'name', 'selectionId'].includes(key)));
  assert.deepEqual(actualDefaults, requiredDefaults, 'the shared factory uses the active contract defaults');
  assert.deepEqual(model, beforePreparation, 'planning the enabled action leaves the source model unchanged');

  const candidate = structuredClone(model);
  candidate.model.materials.push(insertion.item);
  assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(candidate), [],
  'inserting the prepared assignment yields a valid model');
  const assignedSnapshot = structuredClone(candidate);
  const assignedPlan = planFor(candidate);
  const assignedTarget = assignedPlan.menuTarget(null, materialsPath);
  assert.deepEqual(assignedPlan.actionAvailability('add-material-assignment', assignedTarget), {
    disabled: true,
    reason: prerequisiteReason,
  }, 'the same selection cannot receive a second material assignment');
  assert.deepEqual(candidate, assignedSnapshot, 'the duplicate-assignment guard is non-mutating');
});

test('material can be assigned before activating the thermal physics domain', () => {
  const model = app.createModelDocument({
    modelId: 'MaterialBeforePhysics', profileId: 'thermal-2d', folder: 'projects/MaterialBeforePhysics',
  });
  model.model.geometry.features.push({
    id: 'domain', name: 'Domain', type: 'rectangle',
    position: [{ expression: '0', unit: 'm' }, { expression: '0', unit: 'm' }],
    size: [{ expression: '1', unit: 'm' }, { expression: '1', unit: 'm' }],
  });
  model.model.selections.push({
    id: 'area', name: 'Area', entity: 'domain', addresses: [{ membership: { domain: 'inside' } }],
  });
  assert.deepEqual(model.model.physics.domainSelectionIds, []);
  const plan = app.treeActionPlans({
    model, dimension: model.scenario.dimension, makeId: prefix => prefix,
    makeName: (_path, name) => name, cloneItem: item => structuredClone(item),
  });
  const target = plan.menuTarget(null, ['model', 'materials']);
  assert.notEqual(plan.actionAvailability('add-material-assignment', target)?.disabled, true);
  const assignment = plan.insertionForAction('add-material-assignment', target).item;
  assert.equal(assignment.selectionId, 'area');
  assert.equal(Object.hasOwn(assignment, 'volumetricHeatCapacity'), false);
  model.model.materials.push(assignment);
  model.model.physics.domainSelectionIds = ['area'];
  assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(model), []);
});

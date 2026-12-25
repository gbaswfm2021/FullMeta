import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });
const q = (expression, unit = 'm') => ({ expression: String(expression), unit });

function planFor(model) {
  let nextId = 0;
  return app.treeActionPlans({
    model,
    dimension: model.scenario.dimension,
    makeId: prefix => `${prefix}G002Guard${++nextId}`,
    makeName: (_path, name) => name,
    cloneItem: item => structuredClone(item),
  });
}

test('G0-02 Delete selection is guarded by material and Physics consumers until each reference is repaired', () => {
  const model = app.createModelDocument({
    modelId: 'G002SelectionDeleteConsumerGuard',
    profileId: 'acoustic-2d',
    folder: 'projects/G002SelectionDeleteConsumerGuard',
  });
  model.model.geometry.features.push({
    id: 'domain', name: 'Domain', type: 'rectangle',
    position: [q(0), q(0)], size: [q(1), q(1)],
  });
  model.model.selections.push({
    id: 'domainSelection', name: 'Domain selection', entity: 'domain',
    addresses: [{ membership: { domain: 'inside' } }],
  });
  model.model.physics.domainSelectionIds = ['domainSelection'];
  const initialPlan = planFor(model);
  const material = initialPlan.insertionForAction(
    'add-material-assignment', initialPlan.menuTarget(null, ['model', 'materials']),
  );
  assert.ok(material?.item);
  model.model.materials.push(material.item);
  assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(model), [],
    'baseline model has valid material and Physics references');
  const original = structuredClone(model);

  const selectionPath = ['model', 'selections', 0];
  const firstPlan = planFor(model);
  const firstTarget = firstPlan.menuTarget(selectionPath, null);
  assert.ok(firstTarget);
  assert.deepEqual(firstPlan.actionAvailability('fem.delete-array-item', firstTarget), {
    disabled: true,
    reason: 'Cannot delete Domain selection: Material Assignment references domainSelection at model/materials/0/selectionId.',
  }, 'the material consumer prevents a dangling reference');
  assert.throws(() => firstPlan.executeAction('fem.delete-array-item', firstTarget),
    /Material Assignment references domainSelection/);

  const withoutMaterial = structuredClone(model);
  withoutMaterial.model.materials = [];
  assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(withoutMaterial), [
    '$.model.materials: Each active Physics domain must have a material assignment.',
  ], 'the intermediate draft accurately reports that its active Physics domain still lacks a material');
  const secondPlan = planFor(withoutMaterial);
  const secondTarget = secondPlan.menuTarget(selectionPath, null);
  assert.deepEqual(secondPlan.actionAvailability('fem.delete-array-item', secondTarget), {
    disabled: true,
    reason: 'Cannot delete Domain selection: Physics references domainSelection at model/physics/domainSelectionIds/0.',
  }, 'the independent Physics consumer remains guarded');

  const withoutConsumers = structuredClone(withoutMaterial);
  withoutConsumers.model.physics.domainSelectionIds = [];
  assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(withoutConsumers), [],
    'clearing the Physics consumer leaves a valid model');
  const repairedPlan = planFor(withoutConsumers);
  const repairedTarget = repairedPlan.menuTarget(selectionPath, null);
  assert.deepEqual(repairedPlan.actionAvailability('fem.delete-array-item', repairedTarget), {
    disabled: false,
    reason: '',
  });
  const deleted = repairedPlan.executeAction('fem.delete-array-item', repairedTarget);
  assert.equal(deleted.path, null);
  assert.deepEqual(deleted.document.model.selections, []);
  assert.deepEqual(deleted.document.model.geometry.features.map(feature => feature.id), ['domain']);
  assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(deleted.document), [],
    'deletion succeeds only after every dependent reference is cleared');
  assert.deepEqual(model, original, 'guard checks and action drafts leave the original model unchanged');
  assert.deepEqual(withoutMaterial.model.physics.domainSelectionIds, ['domainSelection'],
    'the independently repaired intermediate draft remains unchanged');
});

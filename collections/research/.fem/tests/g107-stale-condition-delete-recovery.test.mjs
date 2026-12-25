import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });

function planFor(model) {
  return app.treeActionPlans({
    model,
    dimension: model.scenario.dimension,
    makeId: prefix => `${prefix}_g107_delete`,
    makeName: (_path, name) => name,
    cloneItem: item => structuredClone(item),
  });
}

test('G1-07 stale Physics Delete reports a repairable diagnostic and succeeds after reopening the condition menu', () => {
  const model = app.createModelDocument({
    modelId: 'G107StaleConditionDeleteRecovery',
    profileId: 'acoustic-2d',
    folder: 'projects/G107StaleConditionDeleteRecovery',
  });
  model.model.geometry.features.push({
    id: 'domainRectangle', name: 'Domain rectangle', type: 'rectangle',
    position: [{ expression: '0', unit: 'm' }, { expression: '0', unit: 'm' }],
    size: [{ expression: '1', unit: 'm' }, { expression: '1', unit: 'm' }],
  });
  model.model.selections.push({
    id: 'domainSelection', name: 'Domain selection', entity: 'domain',
    addresses: [{ membership: { domainRectangle: 'inside' } }],
  });
  model.model.physics.domainSelectionIds = ['domainSelection'];

  let plan = planFor(model);
  const material = plan.insertionForAction(
    'add-material-assignment', plan.menuTarget(null, ['model', 'materials']),
  );
  assert.ok(material?.item, 'the active profile provides a material assignment');
  model.model.materials.push(material.item);
  assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(model), [], 'the deletion baseline is valid');

  plan = planFor(model);
  const physicsTarget = plan.menuTarget(['model', 'physics'], null);
  const sourceOutcome = plan.executeAction('add-domain-source', physicsTarget);
  const sourceId = sourceOutcome.path[2];
  assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(sourceOutcome.document), [],
    'the condition selected for deletion is valid');

  plan = planFor(sourceOutcome.document);
  const sourcePath = ['model', 'physics', sourceId];
  const stalePlan = plan;
  const staleTarget = stalePlan.menuTarget(sourcePath, null);
  assert.ok(stalePlan.menuEntries(staleTarget).some(entry => entry.action === 'fem.delete-condition'),
    'the condition menu declares Delete');
  assert.deepEqual(stalePlan.actionAvailability('fem.delete-condition', staleTarget), { disabled: false, reason: '' });

  sourceOutcome.document.model.physics[sourceId].id = 'sourceReplaced';
  const replacedSnapshot = structuredClone(sourceOutcome.document);
  const staleDiagnostic = {
    disabled: true,
    reason: 'The Physics condition or its document changed; reopen its menu.',
  };
  assert.deepEqual(stalePlan.actionAvailability('fem.delete-condition', staleTarget), staleDiagnostic,
    'a captured Delete target reports the specific repair instruction after its item identity changes');
  assert.throws(() => stalePlan.executeAction('fem.delete-condition', staleTarget),
    /The Physics condition or its document changed; reopen its menu\./,
    'dispatch rejects the stale Delete command with the same diagnostic');
  assert.deepEqual(sourceOutcome.document, replacedSnapshot, 'stale Delete does not mutate the replaced draft');

  plan = planFor(sourceOutcome.document);
  const repairedTarget = plan.menuTarget(sourcePath, null);
  assert.deepEqual(plan.actionAvailability('fem.delete-condition', repairedTarget), { disabled: false, reason: '' },
    'reopening the changed condition menu clears the stale-target diagnostic');
  const beforeDelete = structuredClone(sourceOutcome.document);
  const deleted = plan.executeAction('fem.delete-condition', repairedTarget);
  assert.equal(deleted.document.model.physics[sourceId], undefined, 'Delete removes the selected condition');
  assert.equal(deleted.path, null, 'Delete does not route Settings to an item that no longer exists');
  assert.deepEqual(sourceOutcome.document, beforeDelete, 'Delete returns a separate draft');
  assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(deleted.document), [],
    'the model remains valid after the action route completes');
});

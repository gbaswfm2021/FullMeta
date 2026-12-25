import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });

test('G1-07 stale Physics menu guard rejects a source action until its route is reopened', () => {
  const model = app.createModelDocument({
    modelId: 'G107StalePhysicsSourceAction',
    profileId: 'acoustic-2d',
    folder: 'projects/G107StalePhysicsSourceAction',
  });
  model.model.geometry.features.push({
    id: 'domain', name: 'Domain', type: 'rectangle',
    position: [{ expression: '0', unit: 'm' }, { expression: '0', unit: 'm' }],
    size: [{ expression: '1', unit: 'm' }, { expression: '1', unit: 'm' }],
  });
  model.model.selections.push({
    id: 'area', name: 'Area', entity: 'domain',
    addresses: [{ membership: { domain: 'inside' } }],
  });
  model.model.physics.domainSelectionIds = ['area'];
  let nextId = 0;
  const planFor = current => app.treeActionPlans({
    model: current,
    dimension: current.scenario.dimension,
    makeId: prefix => `${prefix}_g107_${++nextId}`,
    makeName: (_path, name) => name,
    cloneItem: item => structuredClone(item),
  });

  const originalPlan = planFor(model);
  const originalTarget = originalPlan.menuTarget(['model', 'physics'], null);
  assert.notEqual(originalPlan.actionAvailability('add-domain-source', originalTarget)?.disabled, true,
    'the selected domain enables the source action before the Physics item changes');

  model.model.physics.id = 'physicsReplaced';
  const changedSnapshot = structuredClone(model);
  assert.deepEqual(originalPlan.actionAvailability('add-domain-source', originalTarget), {
    disabled: true,
    reason: 'The Physics interface or its document changed; reopen its menu.',
  }, 'the captured root-menu target becomes stale when the Physics item identity changes');
  assert.throws(() => originalPlan.executeAction('add-domain-source', originalTarget),
    /The Physics interface or its document changed; reopen its menu\./,
    'stale dispatch is rejected with the same repair instruction');
  assert.deepEqual(model, changedSnapshot, 'stale inspection and rejected dispatch do not mutate the updated model');

  const reopenedPlan = planFor(model);
  const reopenedTarget = reopenedPlan.menuTarget(['model', 'physics'], null);
  assert.notEqual(reopenedPlan.actionAvailability('add-domain-source', reopenedTarget)?.disabled, true,
    'reopening the Physics menu captures the current item and repairs the route');
  const beforePreparation = structuredClone(model);
  const outcome = reopenedPlan.executeAction('add-domain-source', reopenedTarget);
  assert.deepEqual(outcome.path.slice(0, 2), ['model', 'physics']);
  const created = outcome.document.model.physics[outcome.path[2]];
  assert.equal(created.type, 'domainSource');
  assert.equal(created.selectionId, 'area');
  assert.deepEqual(model, beforePreparation, 'the repaired handler returns a draft and preserves its source');
});

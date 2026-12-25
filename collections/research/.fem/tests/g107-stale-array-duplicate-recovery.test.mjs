import assert from 'node:assert/strict';
import test from 'node:test';
import { cloneModelItemWithUniqueIds } from "@fullmeta/core/document/edit-transactions.js";
import { createApplicationPackage } from '../package.js';

const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });

test('G1-07 stale Geometry Duplicate reports a repair instruction and resumes from the reopened group target', () => {
  const model = app.createModelDocument({
    modelId: 'G107StaleArrayDuplicateRecovery',
    profileId: 'acoustic-2d',
    folder: 'projects/G107StaleArrayDuplicateRecovery',
  });
  model.model.geometry.features.push({
    id: 'domainUnion', name: 'Domain union', type: 'union', features: [
      { id: 'left', name: 'Left', type: 'rectangle',
        position: [{ expression: '0', unit: 'm' }, { expression: '0', unit: 'm' }],
        size: [{ expression: '1', unit: 'm' }, { expression: '1', unit: 'm' }] },
      { id: 'right', name: 'Right', type: 'rectangle',
        position: [{ expression: '1', unit: 'm' }, { expression: '0', unit: 'm' }],
        size: [{ expression: '1', unit: 'm' }, { expression: '1', unit: 'm' }] },
    ],
  });
  let nextId = 0;
  const planFor = current => app.treeActionPlans({
    model: current,
    dimension: current.scenario.dimension,
    makeId: prefix => `${prefix}_g107_array_${++nextId}`,
    makeName: (_path, name) => name,
    cloneItem: (item, path) => cloneModelItemWithUniqueIds(current, item, path),
  });

  const plan = planFor(model);
  const groupPath = ['model', 'geometry', 'features', 0];
  const staleTarget = plan.menuTarget(groupPath, null);
  assert.ok(plan.menuEntries(staleTarget).some(entry => entry.action === 'fem.duplicate-array-item'),
    'a selected Geometry group declares Duplicate item');
  assert.deepEqual(plan.actionAvailability('fem.duplicate-array-item', staleTarget), { disabled: false, reason: '' });

  model.model.geometry.features[0].id = 'domainUnionReplaced';
  const replacedSnapshot = structuredClone(model);
  const diagnostic = { disabled: true, reason: 'The item or its document changed; reopen its menu.' };
  assert.deepEqual(plan.actionAvailability('fem.duplicate-array-item', staleTarget), diagnostic,
    'the captured array target reports the repairable stale-item diagnostic');
  assert.throws(() => plan.executeAction('fem.duplicate-array-item', staleTarget),
    /The item or its document changed; reopen its menu\./,
    'stale Duplicate dispatch rejects with the same diagnostic');
  assert.deepEqual(model, replacedSnapshot, 'the rejected action leaves the replacement draft unchanged');

  const reopenedPlan = planFor(model);
  const reopenedTarget = reopenedPlan.menuTarget(groupPath, null);
  assert.deepEqual(reopenedPlan.actionAvailability('fem.duplicate-array-item', reopenedTarget),
    { disabled: false, reason: '' }, 'reopening the group menu clears the diagnostic');
  const beforeDispatch = structuredClone(model);
  const outcome = reopenedPlan.executeAction('fem.duplicate-array-item', reopenedTarget);
  assert.deepEqual(outcome.path, ['model', 'geometry', 'features', 1], 'the duplicate returns to the owning feature collection');
  const [source, copy] = outcome.document.model.geometry.features;
  assert.equal(source.id, 'domainUnionReplaced');
  assert.notEqual(copy.id, source.id);
  assert.notDeepEqual(copy.features.map(feature => feature.id), source.features.map(feature => feature.id),
    'the resumed group duplication allocates new child identities');
  assert.deepEqual(model, beforeDispatch, 'successful recovery returns a new draft and preserves the current source');
  assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(outcome.document), [],
    'the recovered Geometry duplicate validates');
});

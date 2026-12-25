import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });

test('G1-07 stale boundary-condition menu rejects Duplicate until its item route is reopened', () => {
  const model = app.createModelDocument({
    modelId: 'G107StaleBoundaryConditionAction',
    profileId: 'acoustic-2d',
    folder: 'projects/G107StaleBoundaryConditionAction',
  });
  model.model.physics.wallLoad = {
    id: 'wallLoad',
    name: 'Wall load',
    type: 'neumann',
    selectionId: 'wall',
    value: { expression: '2', unit: 'Pa/m' },
  };
  let nextId = 0;
  const planFor = current => app.treeActionPlans({
    model: current,
    dimension: current.scenario.dimension,
    makeId: prefix => `${prefix}_g107_${++nextId}`,
    makeName: (_path, name) => name,
    cloneItem: item => structuredClone(item),
  });

  const originalPlan = planFor(model);
  const originalTarget = originalPlan.menuTarget(['model', 'physics', 'wallLoad'], null);
  assert.ok(originalPlan.menuEntries(originalTarget).some(entry => entry.action === 'fem.duplicate-condition'),
    'ordinary boundary item menu includes Duplicate');
  assert.notEqual(originalPlan.actionAvailability('fem.duplicate-condition', originalTarget)?.disabled, true,
    'Duplicate is available before its item is replaced');

  model.model.physics.wallLoad.id = 'wallLoadReplacement';
  const changedSnapshot = structuredClone(model);
  assert.deepEqual(originalPlan.actionAvailability('fem.duplicate-condition', originalTarget), {
    disabled: true,
    reason: 'The Physics condition or its document changed; reopen its menu.',
  }, 'the captured boundary item target is rejected after its condition identity changes');
  assert.throws(() => originalPlan.executeAction('fem.duplicate-condition', originalTarget),
    /The Physics condition or its document changed; reopen its menu\./,
    'stale Duplicate dispatch reports the same repair instruction');
  assert.deepEqual(model, changedSnapshot, 'stale inspection and rejected dispatch leave the replaced item unchanged');

  const reopenedPlan = planFor(model);
  const reopenedTarget = reopenedPlan.menuTarget(['model', 'physics', 'wallLoad'], null);
  assert.notEqual(reopenedPlan.actionAvailability('fem.duplicate-condition', reopenedTarget)?.disabled, true,
    'reopening the boundary item menu captures the replacement and restores Duplicate');
  const beforeDispatch = structuredClone(model);
  const outcome = reopenedPlan.executeAction('fem.duplicate-condition', reopenedTarget);
  assert.deepEqual(outcome.path.slice(0, 2), ['model', 'physics']);
  const copy = outcome.document.model.physics[outcome.path[2]];
  assert.equal(copy.type, 'neumann');
  assert.equal(copy.selectionId, 'wall');
  assert.equal(copy.value.expression, '2');
  assert.notEqual(copy.id, model.model.physics.wallLoad.id);
  assert.deepEqual(model, beforeDispatch, 'repaired Duplicate returns a draft without mutating the source');
});

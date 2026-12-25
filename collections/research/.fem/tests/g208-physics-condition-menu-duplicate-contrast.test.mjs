import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });

test('G2-08 Physics condition item menu duplicates ordinary conditions and omits periodic duplication', () => {
  const model = app.createModelDocument({
    modelId: 'G208PhysicsConditionDuplicateContrast',
    profileId: 'acoustic-2d',
    folder: 'projects/G208PhysicsConditionDuplicateContrast',
  });
  model.model.physics.neumannLoad = {
    id: 'neumannLoad',
    name: 'Wall load',
    type: 'neumann',
    selectionId: 'wall',
    value: { expression: '2', unit: 'Pa/m' },
  };
  model.model.physics.periodicY = {
    id: 'periodicY',
    name: 'Periodic Y',
    type: 'periodicCondition',
    periodicPairId: 'pairY',
  };
  let nextId = 0;
  const plan = app.treeActionPlans({
    model,
    dimension: model.scenario.dimension,
    makeId: prefix => `${prefix}_copy${++nextId}`,
    makeName: (_path, name) => name,
    cloneItem: item => structuredClone(item),
  });
  const before = structuredClone(model);

  const ordinaryTarget = plan.menuTarget(['model', 'physics', 'neumannLoad'], null);
  const ordinaryEntries = plan.menuEntries(ordinaryTarget);
  assert.ok(ordinaryEntries.some(entry => entry.action === 'fem.duplicate-condition'),
    'ordinary condition context menu exposes Duplicate item');
  assert.deepEqual(plan.actionAvailability('fem.duplicate-condition', ordinaryTarget), {
    disabled: false,
    reason: '',
  });
  const duplicate = plan.executeAction('fem.duplicate-condition', ordinaryTarget);
  assert.deepEqual(duplicate.path, ['model', 'physics', 'neumannLoad_copy1']);
  assert.equal(duplicate.document.model.physics.neumannLoad_copy1.name, 'Wall load 2');
  assert.deepEqual(
    { ...duplicate.document.model.physics.neumannLoad_copy1, id: undefined, name: undefined },
    { ...model.model.physics.neumannLoad, id: undefined, name: undefined },
    'duplicate retains all contract/item values while assigning a unique ID and name',
  );
  assert.deepEqual(model, before, 'ordinary-condition duplication only returns a draft document');

  const periodicTarget = plan.menuTarget(['model', 'physics', 'periodicY'], null);
  const periodicEntries = plan.menuEntries(periodicTarget);
  assert.ok(!periodicEntries.some(entry => entry.action === 'fem.duplicate-condition'),
    'periodic condition context menu omits Duplicate item');
  assert.deepEqual(plan.actionAvailability('fem.duplicate-condition', periodicTarget), {
    disabled: true,
    reason: 'Periodic conditions cannot be duplicated.',
  }, 'the composed planner keeps a defensive guard even when the menu hides the action');
  assert.throws(() => plan.executeAction('fem.duplicate-condition', periodicTarget),
    /Periodic conditions cannot be duplicated\./,
    'direct dispatch is rejected by the same periodic-condition rule');
  assert.deepEqual(model, before, 'the hidden and rejected periodic route does not mutate the model');
});

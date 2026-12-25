import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });
const meshPath = ['model', 'mesh'];
const action = 'add-mesh-size-control';
const reason = 'Add an unused eligible named selection and set the maximum mesh size first.';

function planFor(model, makeId) {
  return app.treeActionPlans({
    model,
    dimension: model.scenario.dimension,
    makeId,
    makeName: (_path, name) => name,
    cloneItem: item => structuredClone(item),
  });
}

test('G0-03/G1-07 Mesh Size Control action filters ineligible and consumed selections, then routes with max-size defaults', () => {
  const model = app.createModelDocument({
    modelId: 'G003MeshSizeControlActionEligibility',
    profileId: 'acoustic-2d',
    folder: 'projects/G003MeshSizeControlActionEligibility',
  });
  let nextId = 0;
  const makeId = prefix => `${prefix}_g003_${++nextId}`;
  model.model.selections.push({ id: 'point', name: 'Point selection', entity: 'point' });

  let plan = planFor(model, makeId);
  let target = plan.menuTarget(meshPath, null);
  assert.ok(plan.menuEntries(target).some(entry => entry.action === action));
  assert.deepEqual(plan.actionAvailability(action, target), { disabled: true, reason });
  assert.equal(plan.insertionForAction(action, target), null,
    'a point selection alone is not eligible for a 2D mesh-size control');

  model.model.selections.push({ id: 'wall', name: 'Wall', entity: 'boundary' });
  const beforePreparation = structuredClone(model);
  plan = planFor(model, makeId);
  target = plan.menuTarget(meshPath, null);
  assert.notEqual(plan.actionAvailability(action, target)?.disabled, true,
    'a boundary selection enables the 2D mesh-size action');
  const insertion = plan.insertionForAction(action, target);
  assert.deepEqual(insertion.arrayPath, ['model', 'mesh', 'meshSizeControls']);
  assert.equal(insertion.afterIndex, null);
  assert.equal(insertion.item.selectionId, 'wall', 'the action skips the ineligible Point selection');
  assert.deepEqual(insertion.item.size, model.model.mesh.maxSize,
    'the new control copies the current global maximum mesh size');
  assert.notStrictEqual(insertion.item.size, model.model.mesh.maxSize,
    'the copied mesh-size quantity is independent of the source setting');
  assert.deepEqual(model, beforePreparation, 'planning the enabled action leaves its source unchanged');

  const assigned = structuredClone(model);
  assigned.model.mesh.meshSizeControls.push(insertion.item);
  plan = planFor(assigned, makeId);
  target = plan.menuTarget(meshPath, null);
  assert.deepEqual(plan.actionAvailability(action, target), { disabled: true, reason },
    'an already-assigned boundary cannot be reused');
  assigned.model.selections.push({ id: 'area', name: 'Area', entity: 'domain' });
  const beforeRepair = structuredClone(assigned);
  plan = planFor(assigned, makeId);
  target = plan.menuTarget(meshPath, null);
  assert.notEqual(plan.actionAvailability(action, target)?.disabled, true,
    'a new eligible unassigned domain selection repairs availability');
  const repaired = plan.insertionForAction(action, target);
  assert.deepEqual(repaired.arrayPath, ['model', 'mesh', 'meshSizeControls']);
  assert.equal(repaired.item.selectionId, 'area');
  assert.deepEqual(repaired.item.size, assigned.model.mesh.maxSize);
  assert.deepEqual(assigned, beforeRepair, 'the repaired preparation also leaves its source unchanged');
});

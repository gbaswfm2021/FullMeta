import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });

test('G0-03/G1-07 package Physics menu blocks consumed boundary actions and recovers with a second selection', () => {
  const model = app.createModelDocument({
    modelId: 'G003ConsumedBoundaryActionRepair',
    profileId: 'acoustic-3d',
    folder: 'projects/G003ConsumedBoundaryActionRepair',
  });
  model.model.selections.push({ id: 'wallA', name: 'Wall A', entity: 'boundary' });
  let nextId = 0;
  const planFor = current => app.treeActionPlans({
    model: current,
    dimension: current.scenario.dimension,
    makeId: prefix => `${prefix}_g003_${++nextId}`,
    makeName: (_path, name) => name,
    cloneItem: item => structuredClone(item),
  });
  const rootPath = ['model', 'physics'];
  const boundaryActions = ['add-dirichlet-boundary', 'add-neumann-boundary', 'add-impedance-boundary'];

  const initialSnapshot = structuredClone(model);
  let plan = planFor(model);
  let target = plan.menuTarget(rootPath, null);
  assert.notEqual(plan.actionAvailability('add-neumann-boundary', target)?.disabled, true,
    'an unused boundary selection enables Neumann');
  const added = plan.executeAction('add-neumann-boundary', target);
  assert.deepEqual(added.path.slice(0, 2), rootPath);
  const neumann = added.document.model.physics[added.path[2]];
  assert.equal(neumann.type, 'neumann');
  assert.equal(neumann.selectionId, 'wallA');
  assert.deepEqual(model, initialSnapshot, 'creating Neumann returns a separate draft document');

  const afterConsumption = structuredClone(added.document);
  plan = planFor(added.document);
  target = plan.menuTarget(rootPath, null);
  for (const action of boundaryActions) {
    assert.deepEqual(plan.actionAvailability(action, target), {
      disabled: true,
      reason: 'Add an unused boundary selection before adding this condition.',
    }, `${action} is blocked once the only boundary selection is consumed`);
  }
  assert.deepEqual(added.document, afterConsumption, 'consumed-selection checks do not mutate the draft');

  added.document.model.selections.push({ id: 'wallB', name: 'Wall B', entity: 'boundary' });
  const beforeRepairDispatch = structuredClone(added.document);
  plan = planFor(added.document);
  target = plan.menuTarget(rootPath, null);
  assert.notEqual(plan.actionAvailability('add-impedance-boundary', target)?.disabled, true,
    'adding another unused boundary selection repairs the prerequisite');
  const repaired = plan.executeAction('add-impedance-boundary', target);
  assert.deepEqual(repaired.path.slice(0, 2), rootPath);
  const impedance = repaired.document.model.physics[repaired.path[2]];
  assert.equal(impedance.type, 'impedance');
  assert.equal(impedance.selectionId, 'wallB', 'the repaired action binds the remaining unused selection');
  assert.deepEqual(added.document, beforeRepairDispatch, 'the repaired handler also preserves its input draft');
});

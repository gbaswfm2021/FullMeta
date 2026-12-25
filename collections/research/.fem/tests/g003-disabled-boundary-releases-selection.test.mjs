import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });

test('G0-03/G2-08 disabling a Physics boundary condition releases its selection to another action', () => {
  const model = app.createModelDocument({
    modelId: 'G003DisabledBoundaryReleasesSelection',
    profileId: 'acoustic-3d',
    folder: 'projects/G003DisabledBoundaryReleasesSelection',
  });
  model.model.selections.push({ id: 'wall', name: 'Wall', entity: 'boundary' });
  let nextId = 0;
  const planFor = current => app.treeActionPlans({
    model: current,
    dimension: current.scenario.dimension,
    makeId: prefix => `${prefix}_g003_${++nextId}`,
    makeName: (_path, name) => name,
    cloneItem: item => structuredClone(item),
  });
  const rootPath = ['model', 'physics'];
  const consumedReason = 'Add an unused boundary selection before adding this condition.';

  const initialSnapshot = structuredClone(model);
  let plan = planFor(model);
  let root = plan.menuTarget(rootPath, null);
  assert.notEqual(plan.actionAvailability('add-dirichlet-boundary', root)?.disabled, true);
  const dirichletAdded = plan.executeAction('add-dirichlet-boundary', root);
  assert.deepEqual(dirichletAdded.path.slice(0, 2), rootPath);
  const originalCondition = dirichletAdded.document.model.physics[dirichletAdded.path[2]];
  assert.equal(originalCondition.type, 'dirichlet');
  assert.equal(originalCondition.selectionId, 'wall');
  assert.deepEqual(model, initialSnapshot, 'Add Dirichlet returns a draft without mutating the source');

  plan = planFor(dirichletAdded.document);
  root = plan.menuTarget(rootPath, null);
  assert.deepEqual(plan.actionAvailability('add-neumann-boundary', root), {
    disabled: true,
    reason: consumedReason,
  }, 'an enabled condition consumes its selected boundary');
  const conditionTarget = plan.menuTarget(dirichletAdded.path, null);
  assert.ok(plan.menuEntries(conditionTarget).some(entry => entry.action === 'fem.toggle-condition'));
  assert.deepEqual(plan.actionAvailability('fem.toggle-condition', conditionTarget), {
    disabled: false,
    reason: '',
  });
  const beforeToggle = structuredClone(dirichletAdded.document);
  const disabled = plan.executeAction('fem.toggle-condition', conditionTarget);
  assert.equal(disabled.document.model.physics[dirichletAdded.path[2]].enabled, false);
  assert.deepEqual(dirichletAdded.document, beforeToggle, 'Disable returns a separate draft');

  plan = planFor(disabled.document);
  root = plan.menuTarget(rootPath, null);
  assert.notEqual(plan.actionAvailability('add-neumann-boundary', root)?.disabled, true,
    'disabling the condition releases its boundary to the shared Physics planner');
  const beforeNeumann = structuredClone(disabled.document);
  const neumannAdded = plan.executeAction('add-neumann-boundary', root);
  assert.deepEqual(neumannAdded.path.slice(0, 2), rootPath);
  assert.equal(disabled.document.model.physics[dirichletAdded.path[2]].enabled, false,
    'the original condition remains disabled in the returned draft');
  const neumann = neumannAdded.document.model.physics[neumannAdded.path[2]];
  assert.equal(neumann.type, 'neumann');
  assert.equal(neumann.selectionId, 'wall');
  assert.deepEqual(disabled.document, beforeNeumann, 'the second action also preserves its source draft');
});

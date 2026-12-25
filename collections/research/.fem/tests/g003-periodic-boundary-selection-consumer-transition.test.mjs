import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });

test('G0-03/G1-07 an active periodic condition consumes both endpoints and disabling it releases them', () => {
  const model = app.createModelDocument({
    modelId: 'G003PeriodicBoundaryConsumerTransition',
    profileId: 'acoustic-2d',
    folder: 'projects/G003PeriodicBoundaryConsumerTransition',
  });
  model.model.selections.push(
    { id: 'west', name: 'West', entity: 'boundary' },
    { id: 'east', name: 'East', entity: 'boundary' },
    { id: 'south', name: 'South', entity: 'boundary' },
  );
  model.model.mesh.periodicPairs = [{ id: 'pairX', lowerSelectionId: 'west', upperSelectionId: 'east' }];
  model.model.mesh.periodicPairIds = ['pairX'];
  let serial = 0;
  const planFor = current => app.treeActionPlans({
    model: current,
    dimension: current.scenario.dimension,
    makeId: prefix => `${prefix}_g003_periodic_${++serial}`,
    makeName: (_path, name) => name,
    cloneItem: item => structuredClone(item),
  });
  const rootPath = ['model', 'physics'];

  let plan = planFor(model);
  let root = plan.menuTarget(rootPath, null);
  const periodic = plan.executeAction('add-periodic-condition', root);
  const periodicId = periodic.path[2];
  assert.equal(periodic.document.model.physics[periodicId].periodicPairId, 'pairX');

  plan = planFor(periodic.document);
  root = plan.menuTarget(rootPath, null);
  assert.notEqual(plan.actionAvailability('add-neumann-boundary', root)?.disabled, true,
    'the independent third boundary remains available while the pair endpoints are consumed');
  const neumann = plan.executeAction('add-neumann-boundary', root);
  const neumannId = neumann.path[2];
  assert.equal(neumann.document.model.physics[neumannId].selectionId, 'south');

  plan = planFor(neumann.document);
  root = plan.menuTarget(rootPath, null);
  assert.deepEqual(plan.actionAvailability('add-dirichlet-boundary', root), {
    disabled: true,
    reason: 'Add an unused boundary selection before adding this condition.',
  }, 'the active periodic pair and Neumann condition consume all three boundaries');

  const periodicPath = ['model', 'physics', periodicId];
  const periodicTarget = plan.menuTarget(periodicPath, null);
  assert.deepEqual(plan.actionAvailability('fem.toggle-condition', periodicTarget), { disabled: false, reason: '' });
  const disabledPair = plan.executeAction('fem.toggle-condition', periodicTarget);
  assert.equal(disabledPair.document.model.physics[periodicId].enabled, false);
  assert.notEqual(disabledPair.document.model.physics[neumannId].enabled, false,
    'disabling the pair leaves the independent boundary condition enabled');

  plan = planFor(disabledPair.document);
  root = plan.menuTarget(rootPath, null);
  assert.notEqual(plan.actionAvailability('add-dirichlet-boundary', root)?.disabled, true,
    'disabling the periodic condition releases its endpoint selections');
  const dirichlet = plan.executeAction('add-dirichlet-boundary', root);
  assert.equal(dirichlet.document.model.physics[dirichlet.path[2]].selectionId, 'west',
    'the released endpoint becomes the first eligible ordinary boundary target');

  plan = planFor(dirichlet.document);
  root = plan.menuTarget(rootPath, null);
  const impedance = plan.executeAction('add-impedance-boundary', root);
  assert.equal(impedance.document.model.physics[impedance.path[2]].selectionId, 'east',
    'the remaining released endpoint is still eligible while the south boundary remains consumed');
  assert.equal(impedance.document.model.physics[neumannId].selectionId, 'south');
  assert.equal(impedance.document.model.physics[periodicId].enabled, false);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });

test('G0-02/G0-03 deleting an Integration Operator releases its named-selection reference', () => {
  const model = app.createModelDocument({
    modelId: 'G003SelectionDeleteIntegrationOperatorConsumer',
    profileId: 'acoustic-2d',
    folder: 'projects/G003SelectionDeleteIntegrationOperatorConsumer',
  });
  model.model.selections.push({
    id: 'probe', name: 'Probe point', entity: 'point',
    addresses: [{ point: { x: { expression: '0.5', unit: 'm' }, y: { expression: '0.5', unit: 'm' } } }],
  });
  model.model.integrationOperators.push({
    id: 'probeIntegral', name: 'Probe integral', type: 'integration', selectionId: 'probe',
  });
  let serial = 0;
  const planFor = current => app.treeActionPlans({
    model: current,
    dimension: current.scenario.dimension,
    makeId: prefix => `${prefix}_g003_integral_${++serial}`,
    makeName: (_path, name) => name,
    cloneItem: item => structuredClone(item),
  });
  const selectionPath = ['model', 'selections', 0];
  const operatorPath = ['model', 'integrationOperators', 0];
  const original = structuredClone(model);

  let plan = planFor(model);
  let target = plan.menuTarget(selectionPath, null);
  const blockedReason = 'Cannot delete Probe point: Probe integral references probe at model/integrationOperators/0/selectionId.';
  assert.deepEqual(plan.actionAvailability('fem.delete-array-item', target), {
    disabled: true,
    reason: blockedReason,
  }, 'the operator is reported as the concrete live reference blocking selection deletion');
  assert.throws(() => plan.executeAction('fem.delete-array-item', target), new RegExp(blockedReason.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    'dispatch rejects the referenced-selection deletion');
  assert.deepEqual(model, original, 'the blocked selection deletion does not mutate the model');

  plan = planFor(model);
  target = plan.menuTarget(operatorPath, null);
  assert.deepEqual(plan.actionAvailability('fem.delete-array-item', target), { disabled: false, reason: '' },
    'the unreferenced Integration Operator can be removed');
  const withoutOperator = plan.executeAction('fem.delete-array-item', target);
  assert.deepEqual(withoutOperator.document.model.integrationOperators, []);
  assert.equal(withoutOperator.document.model.selections[0].id, 'probe');

  plan = planFor(withoutOperator.document);
  target = plan.menuTarget(selectionPath, null);
  assert.deepEqual(plan.actionAvailability('fem.delete-array-item', target), { disabled: false, reason: '' },
    'removing the operator releases its selection reference');
  const withoutSelection = plan.executeAction('fem.delete-array-item', target);
  assert.deepEqual(withoutSelection.document.model.selections, []);
  assert.deepEqual(withoutSelection.document.model.integrationOperators, []);
  assert.deepEqual(model, original, 'both successful routes return drafts without changing the original model');
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });
const path = ['model', 'integrationOperators'];
const unavailableReason = 'Add an eligible named selection before creating an integration operator.';

function planFor(model, makeId) {
  return app.treeActionPlans({
    model,
    dimension: model.scenario.dimension,
    makeId,
    makeName: (_path, name) => name,
    cloneItem: item => structuredClone(item),
  });
}

test('G0-03/G1-07 integration-operator action selects dimension-eligible entities and routes the reference', () => {
  let nextId = 0;
  const twoD = app.createModelDocument({
    modelId: 'G003IntegrationOperator2DEntityRoute',
    profileId: 'acoustic-2d',
    folder: 'projects/G003IntegrationOperator2DEntityRoute',
  });
  const twoDMakeId = prefix => `${prefix}_2d_${++nextId}`;
  const checkTwoDUnavailable = baseline => {
    const plan = planFor(twoD, twoDMakeId);
    const target = plan.menuTarget(null, path);
    assert.ok(plan.menuEntries(target).some(entry => entry.action === 'add-integration-operator'));
    assert.deepEqual(plan.actionAvailability('add-integration-operator', target), {
      disabled: true,
      reason: unavailableReason,
    });
    assert.equal(plan.insertionForAction('add-integration-operator', target), null);
    assert.deepEqual(twoD, baseline, 'unavailable action checks do not mutate the 2D model');
  };
  checkTwoDUnavailable(structuredClone(twoD));
  twoD.model.selections.push({ id: 'edge2d', name: 'Edge-like selection', entity: 'edge' });
  checkTwoDUnavailable(structuredClone(twoD));
  twoD.model.selections.push({ id: 'point2d', name: 'Point selection', entity: 'point' });
  const twoDBaseline = structuredClone(twoD);
  let twoDPlan = planFor(twoD, twoDMakeId);
  let target = twoDPlan.menuTarget(null, path);
  assert.notEqual(twoDPlan.actionAvailability('add-integration-operator', target)?.disabled, true,
    'a point selection is eligible in 2D while an edge selection is not');
  const twoDInsertion = twoDPlan.insertionForAction('add-integration-operator', target);
  assert.deepEqual(twoDInsertion.arrayPath, path);
  assert.equal(twoDInsertion.item.name, 'Integration operator');
  assert.equal(twoDInsertion.item.selectionId, 'point2d');
  assert.deepEqual(twoD, twoDBaseline, 'preparing the 2D route leaves its source unchanged');

  const threeD = app.createModelDocument({
    modelId: 'G003IntegrationOperator3DEntityRoute',
    profileId: 'acoustic-3d',
    folder: 'projects/G003IntegrationOperator3DEntityRoute',
  });
  threeD.model.selections.push({ id: 'edge3d', name: 'Edge selection', entity: 'edge' });
  const threeDBaseline = structuredClone(threeD);
  const threeDMakeId = prefix => `${prefix}_3d_${++nextId}`;
  const threeDPlan = planFor(threeD, threeDMakeId);
  const threeDTarget = threeDPlan.menuTarget(null, path);
  assert.notEqual(threeDPlan.actionAvailability('add-integration-operator', threeDTarget)?.disabled, true,
    'an edge selection is eligible in 3D');
  const threeDInsertion = threeDPlan.insertionForAction('add-integration-operator', threeDTarget);
  assert.deepEqual(threeDInsertion.arrayPath, path);
  assert.equal(threeDInsertion.item.selectionId, 'edge3d');
  assert.deepEqual(threeD, threeDBaseline, 'preparing the 3D route leaves its source unchanged');
});

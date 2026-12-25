import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });
const q = (expression, unit = 'm') => ({ expression: String(expression), unit });

function createTwoDomainModel(profileId, dimension) {
  const suffix = `${dimension}D`;
  const model = app.createModelDocument({
    modelId: `G002GeometryDelete${suffix}`,
    profileId,
    folder: `projects/G002GeometryDelete${suffix}`,
  });
  const features = dimension === 2
    ? [
      { id: 'left', name: 'Left', type: 'rectangle', position: [q(0), q(0)], size: [q(1), q(1)] },
      { id: 'right', name: 'Right', type: 'rectangle', position: [q(1), q(0)], size: [q(1), q(1)] },
    ]
    : [
      { id: 'left', name: 'Left', type: 'box', position: [q(0), q(0), q(0)], size: [q(1), q(1), q(1)] },
      { id: 'right', name: 'Right', type: 'box', position: [q(1), q(0), q(0)], size: [q(1), q(1), q(1)] },
    ];
  model.model.geometry.features = features;
  model.model.selections = [{
    id: 'bothDomains', name: 'Both domains', entity: 'domain',
    addresses: [{ membership: { left: 'inside', right: 'inside' } }],
  }];
  model.model.physics.domainSelectionIds = ['bothDomains'];
  let nextId = 0;
  const planFor = current => app.treeActionPlans({
    model: current,
    dimension: current.scenario.dimension,
    makeId: prefix => `${prefix}G002${suffix}${++nextId}`,
    makeName: (_path, name) => name,
    cloneItem: item => structuredClone(item),
  });
  const plan = planFor(model);
  const materialTarget = plan.menuTarget(null, ['model', 'materials']);
  const material = plan.insertionForAction('add-material-assignment', materialTarget);
  assert.ok(material?.item, `${profileId} declares a material assignment factory`);
  model.model.materials.push(material.item);
  assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(model), [],
    `${profileId} two-domain source model is valid`);
  return { model, planFor };
}

test('G0-02 deleting a geometry feature cleans only its selection-membership reference and preserves a valid 2D/3D model', () => {
  for (const [profileId, dimension] of [['acoustic-2d', 2], ['acoustic-3d', 3]]) {
    const label = `${profileId}/${dimension}D`;
    const { model, planFor } = createTwoDomainModel(profileId, dimension);
    const before = structuredClone(model);
    const plan = planFor(model);
    const featurePath = ['model', 'geometry', 'features', 0];
    const target = plan.menuTarget(featurePath, null);
    assert.ok(target, `${label} geometry item resolves its FEM menu target`);
    assert.equal(plan.actionAvailability('fem.delete-array-item', target)?.disabled, false,
      `${label} unreferenced-by-other-collections geometry deletion is enabled`);

    const outcome = plan.executeAction('fem.delete-array-item', target);
    assert.equal(outcome.path, null, `${label} delete clears the selection route`);
    assert.deepEqual(outcome.document.model.geometry.features.map(feature => feature.id), ['right']);
    assert.deepEqual(outcome.document.model.selections[0].addresses, [
      { membership: { right: 'inside' } },
    ], `${label} deletion removes the stale membership key and preserves the sibling key`);
    assert.deepEqual(outcome.document.model.physics.domainSelectionIds, ['bothDomains']);
    assert.deepEqual(outcome.document.model.materials, before.model.materials,
      `${label} geometry deletion preserves the material assignment and its selection reference`);
    assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(outcome.document), [],
      `${label} cleaned candidate remains semantically valid`);
    assert.deepEqual(model, before, `${label} action planning/deletion leaves the source draft unchanged`);
  }
});

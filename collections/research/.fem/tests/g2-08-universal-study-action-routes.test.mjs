import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });
const profileIds = [
  'acoustic-2d', 'acoustic-3d', 'elastic-2d', 'elastic-3d',
  'em-2d', 'em-3d', 'thermal-2d', 'thermal-3d',
];

test('G2-08 Transient and Eigenfrequency Study actions bind and validate for all eight profiles', () => {
  let serial = 0;
  const actions = [
    {
      action: 'add-transient-study', type: 'transient',
      defaults: {
        startTime: { expression: '0', unit: 's' }, endTime: { expression: '1', unit: 's' },
        maxStep: { expression: '0.1', unit: 's' }, maxSteps: 1000,
        outputTimes: [{ expression: '0', unit: 's' }, { expression: '1', unit: 's' }],
      },
    },
    {
      action: 'add-eigenfrequency-study', type: 'eigenfrequency',
      defaults: {
        modeCount: 6, krylovDimension: 32, residualTolerance: 1e-8,
        shift: { real: { expression: '-1', unit: 'Hz' }, imaginary: { expression: '1', unit: 'Hz' } },
      },
    },
  ];

  for (const profileId of profileIds) {
    const modelId = `G208_${profileId.replaceAll('-', '_')}`;
    const model = app.createModelDocument({ profileId, modelId, folder: `projects/${modelId}` });
    const dimension = model.scenario.dimension;
    model.model.geometry.features.push({
      id: 'domain', name: 'Domain', type: dimension === 2 ? 'rectangle' : 'box',
      position: Array.from({ length: dimension }, () => ({ expression: '0', unit: 'm' })),
      size: Array.from({ length: dimension }, () => ({ expression: '1', unit: 'm' })),
    });
    const original = structuredClone(model);
    const plan = app.treeActionPlans({
      model, dimension,
      makeId: prefix => `${prefix}_g208_${++serial}`,
      makeName: (_path, name) => name,
      cloneItem: item => structuredClone(item),
    });
    const target = plan.menuTarget(null, ['model', 'study']);

    for (const { action, type, defaults } of actions) {
      assert.ok(plan.menuEntries(target).some(entry => entry.action === action), `${profileId} exposes ${action}`);
      const insertion = plan.insertionForAction(action, target);
      assert.ok(insertion, `${profileId} prepares ${action}`);
      assert.deepEqual(insertion.arrayPath, ['model', 'study']);
      assert.equal(insertion.afterIndex, null);
      assert.equal(insertion.item.type, type);
      assert.equal(insertion.item.physicsId, model.model.physics.id);
      assert.deepEqual(insertion.item[type === 'transient' ? 'time' : 'eigenfrequency'], defaults);

      const candidate = structuredClone(model);
      candidate.model.study.push(insertion.item);
      assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(candidate), [],
        `${profileId} ${type} action creates a valid linked Study`);
    }

    assert.deepEqual(model, original, `${profileId} action planning does not mutate the source model`);
  }
});

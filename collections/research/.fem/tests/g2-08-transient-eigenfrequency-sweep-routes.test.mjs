import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });
const profileIds = [
  'acoustic-2d', 'acoustic-3d', 'elastic-2d', 'elastic-3d',
  'em-2d', 'em-3d', 'thermal-2d', 'thermal-3d',
];
const sweepCases = [
  { studyAction: 'add-transient-study', studyType: 'transient', sweepAction: 'add-transient-parameter-sweep' },
  { studyAction: 'add-eigenfrequency-study', studyType: 'eigenfrequency', sweepAction: 'add-eigenfrequency-parameter-sweep' },
];

test('G2-08 Transient and Eigenfrequency sweep routes enforce prerequisites and validate across all profiles', () => {
  let serial = 0;
  const planFor = model => app.treeActionPlans({
    model, dimension: model.scenario.dimension,
    makeId: prefix => `${prefix}_g208_sweep_${++serial}`,
    makeName: (_path, name) => name,
    cloneItem: item => structuredClone(item),
  });

  for (const profileId of profileIds) {
    const modelId = `G208Sweep_${profileId.replaceAll('-', '_')}`;
    const model = app.createModelDocument({ profileId, modelId, folder: `projects/${modelId}` });
    const dimension = model.scenario.dimension;
    model.model.geometry.features.push({
      id: 'domain', name: 'Domain', type: dimension === 2 ? 'rectangle' : 'box',
      position: Array.from({ length: dimension }, () => ({ expression: '0', unit: 'm' })),
      size: Array.from({ length: dimension }, () => ({ expression: '1', unit: 'm' })),
    });
    model.model.parameters.push({ id: 'driveParameter', name: 'Drive parameter', symbol: 'pDrive', expression: '1', unit: '1', description: '' });

    for (const { studyAction, studyType, sweepAction } of sweepCases) {
      let plan = planFor(model);
      const collectionTarget = plan.menuTarget(null, ['model', 'study']);
      const studyInsertion = plan.insertionForAction(studyAction, collectionTarget);
      assert.ok(studyInsertion, `${profileId} prepares ${studyAction}`);
      const candidate = structuredClone(model);
      candidate.model.study.push(studyInsertion.item);
      const studyIndex = candidate.model.study.length - 1;
      const study = candidate.model.study[studyIndex];
      assert.equal(study.type, studyType);
      const studyPath = ['model', 'study', studyIndex];

      // A stale link must disable the action; restoring the live Physics ID enables it.
      study.physicsId = 'stalePhysics';
      plan = planFor(candidate);
      let target = plan.menuTarget(studyPath, null);
      assert.ok(plan.menuEntries(target).some(entry => entry.action === sweepAction), `${profileId} declares ${sweepAction}`);
      assert.equal(plan.actionAvailability(sweepAction, target)?.disabled, true, `${profileId} rejects a stale Physics link`);
      assert.equal(plan.insertionForAction(sweepAction, target), null);

      study.physicsId = candidate.model.physics.id;
      const preparedSnapshot = structuredClone(candidate);
      plan = planFor(candidate);
      target = plan.menuTarget(studyPath, null);
      assert.notEqual(plan.actionAvailability(sweepAction, target)?.disabled, true, `${profileId} enables the repaired route`);
      const sweep = plan.insertionForAction(sweepAction, target);
      assert.deepEqual(sweep.settingsPath, [...studyPath, 'parameterSweep']);
      assert.equal(sweep.item.type, 'parameterSweep');
      assert.equal(sweep.item.parameters.length, 1);
      assert.equal(sweep.item.parameters[0].parameter, 'pDrive');
      assert.deepEqual(candidate, preparedSnapshot, 'planning a sweep leaves the current document unchanged');

      const savedCandidate = structuredClone(candidate);
      savedCandidate.model.study[studyIndex].parameterSweep = sweep.item;
      assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(savedCandidate), [],
        `${profileId} ${studyType} sweep validates after insertion`);
    }
  }
});

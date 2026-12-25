import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const schemaUrl = new URL('../fem.schema.json', import.meta.url);
const schema = JSON.parse(readFileSync(schemaUrl, 'utf8'));
const app = await createApplicationPackage({ schemaUrl });

test('G2-08 Propagation Mode Study insertion binds the supported target and stays absent for thermal', () => {
  let serial = 0;
  const planFor = model => app.treeActionPlans({
    model, dimension: model.scenario.dimension,
    makeId: prefix => `${prefix}_g208_propagation_${++serial}`,
    makeName: (_path, name) => name,
    cloneItem: () => { throw new Error('Propagation Mode Study insertion must not clone a Study'); },
  });
  const electromagnetic = app.createModelDocument({ profileId: 'em-2d', modelId: 'G208PropagationAction', folder: 'projects/G208PropagationAction' });
  electromagnetic.model.physics.formulation = 'Full';
  electromagnetic.model.geometry.features.push({
    id: 'domain', name: 'Domain', type: 'rectangle',
    position: [{ expression: '0', unit: 'm' }, { expression: '0', unit: 'm' }],
    size: [{ expression: '1', unit: 'm' }, { expression: '1', unit: 'm' }],
  });
  const original = structuredClone(electromagnetic);
  let plan = planFor(electromagnetic);
  let target = plan.menuTarget(null, ['model', 'study']);
  assert.ok(plan.menuEntries(target).some(entry => entry.action === 'add-propagation-mode-study'),
    'the EM2D profile exposes the declared Propagation Mode Study action');
  const insertion = plan.insertionForAction('add-propagation-mode-study', target);
  assert.ok(insertion);
  assert.deepEqual(insertion.arrayPath, ['model', 'study']);
  assert.equal(insertion.afterIndex, null);
  assert.equal(insertion.item.type, 'propagationMode');
  assert.equal(insertion.item.physicsId, electromagnetic.model.physics.id);
  assert.deepEqual(insertion.item.propagationMode, {
    frequency: { expression: '1', unit: 'Hz' }, modeCount: 6, krylovDimension: 32, residualTolerance: 1e-8,
    shift: { real: { expression: '0', unit: 'rad/m' }, imaginary: { expression: '0', unit: 'rad/m' } },
  });
  assert.deepEqual(electromagnetic, original, 'planning the insertion leaves the current model unchanged');

  const candidate = structuredClone(electromagnetic);
  candidate.model.study.push(insertion.item);
  assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(candidate), [],
    'the generic route creates a structurally and semantically valid linked Study');

  const thermal = app.createModelDocument({ profileId: 'thermal-2d', modelId: 'G208ThermalNoPropagation', folder: 'projects/G208ThermalNoPropagation' });
  plan = planFor(thermal);
  target = plan.menuTarget(null, ['model', 'study']);
  assert.ok(!plan.menuEntries(target).some(entry => entry.action === 'add-propagation-mode-study'),
    'a profile without propagation mode does not expose the Add action');
  assert.equal(plan.insertionForAction('add-propagation-mode-study', target), null);

  const declaration = schema['x-fullmeta-ui-tree'].actionMenus.flatMap(menu => menu.entries)
    .find(entry => entry.action === 'add-propagation-mode-study');
  assert.equal(declaration?.factory, 'femStudy');
  assert.equal(declaration.variant.type, 'propagationMode');
});

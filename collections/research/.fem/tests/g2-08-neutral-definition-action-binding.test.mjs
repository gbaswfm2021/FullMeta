import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const schemaUrl = new URL('../fem.schema.json', import.meta.url);
const schema = JSON.parse(readFileSync(schemaUrl, 'utf8'));
const app = await createApplicationPackage({ schemaUrl });

test('definition collection actions bind to their FEM paths and generate unique valid rows', () => {
  const model = app.createModelDocument({
    modelId: 'G208DefinitionActionBinding',
    profileId: 'acoustic-2d',
    folder: 'projects/G208DefinitionActionBinding',
  });
  model.model.geometry.features.push({
    id: 'domainRectangle',
    name: 'Domain rectangle',
    type: 'rectangle',
    position: [{ expression: '0', unit: 'm' }, { expression: '0', unit: 'm' }],
    size: [{ expression: '1', unit: 'm' }, { expression: '1', unit: 'm' }],
  });
  model.model.parameters.push({ id: 'parameter1', name: 'p1', symbol: 'p1', expression: '1', unit: '1', description: '' });
  model.model.variables.push({ id: 'variable1', name: 'v1', symbol: 'v1', expression: '0', unit: '1', description: '' });
  model.model.pointwiseVariables.push({ id: 'pointwise1', name: 'u1', symbol: 'u1', expression: '0', unit: '1', description: '' });

  const cases = [
    {
      path: ['model', 'parameters'], property: 'parameters', action: 'add-parameter', label: 'Add parameter',
      expected: { name: 'p2', symbol: 'p2', expression: '1', unit: '1', description: '' },
    },
    {
      path: ['model', 'variables'], property: 'variables', action: 'add-global-variable', label: 'Add global variable',
      expected: { name: 'v2', symbol: 'v2', expression: '0', unit: '1', description: '' },
    },
    {
      path: ['model', 'pointwiseVariables'], property: 'pointwiseVariables', action: 'add-pointwise-variable', label: 'Add pointwise variable',
      expected: { name: 'u2', symbol: 'u2', expression: '0', unit: '1', description: '' },
    },
  ];
  let generatedId = 0;
  for (const item of cases) {
    const declaredMenu = schema['x-fullmeta-ui-tree'].actionMenus.find(menu =>
      menu.when?.scope === 'collection' && JSON.stringify(menu.when.path) === JSON.stringify(item.path));
    assert.ok(declaredMenu?.entries.some(entry => entry.action === item.action && entry.label === item.label),
      `${item.action} remains declared on ${item.path.join('/')}`);

    const before = structuredClone(model);
    const plan = app.treeActionPlans({
      model,
      dimension: model.scenario.dimension,
      makeId: prefix => `${prefix}_g208_${++generatedId}`,
      makeName: (_path, name) => name,
      cloneItem: () => { throw new Error('definition insertion does not clone an existing item'); },
    });
    const target = plan.menuTarget(null, item.path);
    assert.ok(target, `${item.label} has a collection target`);
    assert.ok(plan.menuEntries(target).some(entry => entry.action === item.action && entry.label === item.label),
      `${item.label} tasks through the current FEM planner`);
    const insertion = plan.insertionForAction(item.action, target);
    assert.ok(insertion, `${item.label} prepares an insertion`);
    assert.deepEqual(insertion.arrayPath, item.path);
    assert.equal(insertion.afterIndex, null);
    assert.deepEqual(model, before, 'preparing the action leaves the source model unchanged');
    assert.deepEqual({ ...insertion.item, id: undefined }, { id: undefined, ...item.expected },
      `${item.label} generates the declared default row and skips the existing symbol`);
    assert.match(insertion.item.id, new RegExp(`^${item.property === 'parameters' ? 'parameter' : item.property === 'variables' ? 'globalVariable' : 'pointwiseVariable'}_g208_`));

    const savedCandidate = structuredClone(model);
    savedCandidate.model[item.property].push(insertion.item);
    assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(savedCandidate), [],
      `${item.label} produces a row accepted in the saved model`);
  }
});

test('Periodic pair action exposes its selection prerequisite and prepares a valid pair', () => {
  const model = app.createModelDocument({
    modelId: 'G208PeriodicPairActionBinding',
    profileId: 'acoustic-2d',
    folder: 'projects/G208PeriodicPairActionBinding',
  });
  model.model.geometry.features.push({
    id: 'plate', name: 'Plate', type: 'rectangle',
    position: [{ expression: '0', unit: 'm' }, { expression: '0', unit: 'm' }],
    size: [{ expression: '1', unit: 'm' }, { expression: '1', unit: 'm' }],
  });
  const path = ['model', 'mesh'];
  const declaredMenu = schema['x-fullmeta-ui-tree'].actionMenus.find(menu =>
    menu.when?.scope === 'item' && JSON.stringify(menu.when.path) === JSON.stringify(path));
  assert.ok(declaredMenu?.entries.some(entry => entry.action === 'add-periodic-pair' && entry.label === 'Add periodic pair'));
  let generatedId = 0;
  const planFor = current => app.treeActionPlans({
    model: current,
    dimension: current.scenario.dimension,
    makeId: prefix => `${prefix}_g208_${++generatedId}`,
    makeName: (_path, name) => name,
    cloneItem: () => { throw new Error('Periodic pair creation does not clone an item'); },
  });
  const checkUnavailable = expectedModel => {
    const plan = planFor(model);
    const target = plan.menuTarget(path, null);
    assert.ok(plan.menuEntries(target).some(entry => entry.action === 'add-periodic-pair'));
    assert.deepEqual(plan.actionAvailability('add-periodic-pair', target), {
      disabled: true,
      reason: 'Add two distinct boundary selections before creating a periodic pair.',
    });
    assert.equal(plan.insertionForAction('add-periodic-pair', target), null);
    assert.deepEqual(model, expectedModel, 'checking the unavailable action does not mutate the model');
  };
  const initial = structuredClone(model);
  checkUnavailable(initial);

  model.model.selections.push({
    id: 'left', name: 'Left', entity: 'boundary', addresses: [{ membership: { plate: 'boundary' } }],
  });
  const oneSide = structuredClone(model);
  checkUnavailable(oneSide);

  model.model.selections.push({
    id: 'right', name: 'Right', entity: 'boundary', addresses: [{ membership: { plate: 'boundary' } }],
  });
  const beforePreparation = structuredClone(model);
  const plan = planFor(model);
  const target = plan.menuTarget(path, null);
  assert.notEqual(plan.actionAvailability('add-periodic-pair', target)?.disabled, true);
  const insertion = plan.insertionForAction('add-periodic-pair', target);
  assert.deepEqual(insertion.arrayPath, ['model', 'mesh', 'periodicPairs']);
  assert.equal(insertion.afterIndex, null);
  assert.equal(insertion.item.lowerSelectionId, 'left');
  assert.equal(insertion.item.upperSelectionId, 'right');
  assert.deepEqual(insertion.item.translation, [0, 0, 0].map(value => ({ expression: String(value), unit: 'm' })));
  assert.deepEqual(model, beforePreparation, 'preparing the pair leaves its source model unchanged');

  const savedCandidate = structuredClone(model);
  savedCandidate.model.mesh.periodicPairs.push(insertion.item);
  assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(savedCandidate), [],
    'the prepared pair validates after insertion into the saved model shape');
});

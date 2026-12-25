import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });
const q = expression => ({ expression: String(expression), unit: 'm' });
const folder = 'projects/G003MaterialAssignmentSave';

test('G0-03 prepared Add Material Assignment insertion survives the registered FEM Save payload and JSON round trip', async () => {
  const model = app.createModelDocument({
    modelId: 'G003MaterialAssignmentSave',
    profileId: 'acoustic-2d',
    folder,
  });
  model.model.geometry.features.push({
    id: 'domain', name: 'Domain', type: 'rectangle', position: [q(0), q(0)], size: [q(1), q(1)],
  });
  model.model.selections.push({
    id: 'domainSelection', name: 'Domain selection', entity: 'domain',
    addresses: [{ membership: { domain: 'inside' } }],
  });
  model.model.physics.domainSelectionIds = ['domainSelection'];
  let nextId = 0;
  const plan = app.treeActionPlans({
    model,
    dimension: model.scenario.dimension,
    makeId: prefix => `${prefix}G003MaterialSave${++nextId}`,
    makeName: (_path, name) => name,
    cloneItem: item => structuredClone(item),
  });
  const target = plan.menuTarget(null, ['model', 'materials']);
  assert.ok(plan.menuEntries(target).some(entry => entry.action === 'add-material-assignment'));
  const insertion = plan.insertionForAction('add-material-assignment', target);
  assert.ok(insertion?.item);
  assert.deepEqual(insertion.arrayPath, ['model', 'materials']);
  assert.equal(insertion.item.selectionId, 'domainSelection');
  const before = structuredClone(model);
  const outcome = structuredClone(model);
  outcome.model.materials.splice(insertion.afterIndex ?? outcome.model.materials.length, 0, insertion.item);
  assert.equal(outcome.model.materials.length, 1);
  assert.deepEqual(model, before, 'preparing/inserting the planner result into a draft leaves the opened model unchanged');
  assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(outcome), [],
    'the dispatched material assignment yields a valid Model 2 document');

  let savedRequest;
  await app.saveDocument({
    folder,
    file: 'fem_model.json',
    value: outcome,
    expectedHash: 'c'.repeat(64),
    async requestJson(url, options) {
      assert.equal(url, '/api/model/save');
      assert.equal(options.method, 'POST');
      savedRequest = JSON.parse(options.body);
      return { saved: true };
    },
  });
  assert.equal(savedRequest.folder, folder);
  assert.equal(savedRequest.file, 'fem_model.json');
  assert.equal(savedRequest.expectedContentHash, 'c'.repeat(64));
  assert.deepEqual(savedRequest.model, outcome, 'the registered Save route carries the exact prepared editor document');

  const reopened = JSON.parse(JSON.stringify(savedRequest.model));
  assert.deepEqual(reopened, outcome, 'the persisted JSON shape round-trips without normalization');
  assert.deepEqual(reopened.model.materials, outcome.model.materials);
  assert.equal(reopened.model.physics.domainSelectionIds[0], 'domainSelection');
  assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(reopened), [],
    'the reopened action result remains valid');
});

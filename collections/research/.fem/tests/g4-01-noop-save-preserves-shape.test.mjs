import '../../../tests/helpers/browser-dom.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createModelSaveSnapshot } from "@fullmeta/core/document/edit-transactions.js";
import { createDocumentController } from '@fullmeta/module/model-editor/widget.js';
import { createApplicationPackage } from '../package.js';

const reverseObjectKeys = value => {
  if (Array.isArray(value)) return value.map(reverseObjectKeys);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).reverse().map(([key, child]) => [key, reverseObjectKeys(child)]));
  return value;
};

test('G4-01 unchanged model Save preserves exact optional shape and does not rewrite the file', async () => {
  const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });
  const model = app.createModelDocument({ profileId: 'acoustic-2d', modelId: 'g401_noop_save', folder: 'projects/g401_noop_save' });
  model.model.geometry.features = [{
    id: 'domain', name: 'Domain', type: 'rectangle',
    position: [{ expression: '0', unit: 'm' }, { expression: '0', unit: 'm' }],
    size: [{ expression: '1', unit: 'm' }, { expression: '1', unit: 'm' }],
  }];
  delete model.model.physics.longitudinalWavenumber;
  const original = structuredClone(model);
  const serializedFile = JSON.stringify(reverseObjectKeys(original));
  const statuses = [];
  let writes = 0;
  const context = {
    model,
    loadedModelFolder: 'projects/g401_noop_save', loadedModelFile: 'fem_model.json',
    loadedModelSnapshot: serializedFile, loadedModelContentHash: 'b'.repeat(64),
    activeApplicationPackage: { ...app, saveDocument: async () => { writes++; return { success: true, file: 'projects/g401_noop_save/fem_model.json', contentHash: 'c'.repeat(64) }; } },
    currentSelectionIsLoaded: () => true,
    commitVisibleEditorState() {},
    createModelSaveSnapshot,
    updateModelPathDisplay() {}, syncModelActionAvailability() {}, setStatus: (...args) => statuses.push(args),
  };
  Object.assign(context, createDocumentController(context));
  context.validateFullMetaModel = value => app.modelEditorSchema.validateFullMetaModelWithRules(value);
  context.updateModelPathDisplay = () => {};
  context.syncModelActionAvailability = () => {};
  context.setStatus = (...args) => statuses.push(args);
  try {
    const result = await context.saveModel();
    assert.equal(writes, 0, 'a structurally identical document must not issue a file write');
    assert.deepEqual(result, original, 'Save returns the same ordered arrays and optional-member presence');
    assert.equal(Object.hasOwn(result.model.physics, 'longitudinalWavenumber'), false, 'an omitted optional member stays omitted');
    assert.equal(context.loadedModelSnapshot, serializedFile, 'no-op Save retains the loaded file snapshot');
    assert.equal(context.loadedModelContentHash, 'b'.repeat(64), 'no-op Save retains the loaded content hash');
    assert.deepEqual(statuses.at(-1), ['No editor changes to save. The document file was not rewritten.', 'good']);
  } finally {
    context.model = null;
  }
});


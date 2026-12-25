import assert from 'node:assert/strict';
import test from 'node:test';
import { modelWithSettingsItemDraft } from "@fullmeta/core/document/edit-transactions.js";
import { deleteTreeItem } from '@fullmeta/module/model-editor/controllers/tree-controller-actions.js';
import { createApplicationPackage } from '../package.js';

const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });

test('G2-08 Delete Parameter sweep removes only the optional sweep and returns to the model overview', () => {
  const model = app.createModelDocument({
    profileId: 'acoustic-2d', modelId: 'G208SweepDelete', folder: 'projects/G208SweepDelete',
  });
  model.model.geometry.features.push({
    id: 'domain', name: 'Domain', type: 'rectangle',
    position: [{ expression: '0', unit: 'm' }, { expression: '0', unit: 'm' }],
    size: [{ expression: '1', unit: 'm' }, { expression: '1', unit: 'm' }],
  });
  model.model.parameters.push({ id: 'driveParameter', name: 'Drive parameter', symbol: 'pDrive', expression: '1', unit: '1', description: '' });
  model.model.study.push(
    { id: 'transient', name: 'Transient', type: 'transient', physicsId: 'physics',
      time: { startTime: { expression: '0', unit: 's' }, endTime: { expression: '1', unit: 's' },
        maxStep: { expression: '0.1', unit: 's' }, maxSteps: 10, outputTimes: [{ expression: '0', unit: 's' }] },
      parameterSweep: { id: 'sweep', name: 'Transient sweep', type: 'parameterSweep', parameters: [] } },
    { id: 'harmonic', name: 'Harmonic', type: 'frequencyDomain', physicsId: 'physics',
      parameterSweep: { id: 'harmonicSweep', name: 'Harmonic sweep', type: 'parameterSweep', parameters: [
        { parameter: 'pDrive', values: { type: 'values', values: [{ expression: '1', unit: '1' }] } },
      ] } },
  );
  const original = structuredClone(model);
  const title = { textContent: '' }, pathLabel = { textContent: '' };
  const statuses = [], renderCalls = [];
  let serial = 0;
  const context = {
    model,
    selectedPath: ['model', 'study', 0, 'parameterSweep'],
    selectedCollection: ['model', 'study'], selectedLabel: 'Transient sweep',
    settingsDraft: { stale: true }, settingsDraftDirty: true,
    treeActionPlans() {
      return app.treeActionPlans({
        model: this.model, dimension: this.model.scenario.dimension,
        makeId: prefix => `${prefix}_g208_delete_${++serial}`,
        makeName: (_path, name) => name,
        cloneItem: item => structuredClone(item),
      });
    },
    valueAt(path) { return path.reduce((value, part) => value?.[part], this.model); },
    modelWithSettingsItemDraft,
    $(selector) { return selector === '#selection-title' ? title : pathLabel; },
    renderModel() { renderCalls.push('render'); },
    setStatus(message, kind) { statuses.push({ message, kind }); },
  };
  const path = ['model', 'study', 0, 'parameterSweep'];
  assert.deepEqual(context.treeActionPlans().objectPropertyDeletion(path), { fallbackName: 'Parameter sweep', parentName: 'Study' },
    'the Study sweep is a declared optional-object deletion target');

  deleteTreeItem(context, path);

  assert.equal(context.model.model.study[0].parameterSweep, undefined);
  assert.equal(context.model.model.study[0].id, 'transient');
  assert.equal(context.model.model.study[0].time.maxSteps, 10);
  assert.deepEqual(context.model.model.study[1], original.model.study[1], 'the neighboring Study and its sweep are untouched');
  assert.deepEqual(context.model.model.geometry, original.model.geometry, 'unrelated model branches are preserved');
  assert.deepEqual(model, original, 'the deletion transaction returns a new draft and preserves the saved source object');
  assert.equal(context.selectedPath, null);
  assert.equal(context.selectedCollection, null);
  assert.equal(context.selectedLabel, '');
  assert.equal(context.settingsDraft, null);
  assert.equal(context.settingsDraftDirty, false);
  assert.equal(title.textContent, 'Settings');
  assert.equal(pathLabel.textContent, 'No item selected');
  assert.equal(renderCalls.length, 1);
  assert.deepEqual(statuses, [{ message: 'Removed Transient sweep from its Study. Save to keep the change.', kind: 'good' }]);
  assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(context.model), [],
    'the model remains valid after the sweep-only deletion');
});

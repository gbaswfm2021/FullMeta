import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });
const folder = 'projects/G003GlobalVariablePlotSave';

test('G0-03 Global Variable Plot requires transient Study and variable, then saves the exact generated plot route', async () => {
  const model = app.createModelDocument({
    modelId: 'G003GlobalVariablePlotSave', profileId: 'acoustic-2d', folder,
  });
  const length = value => ({ expression: String(value), unit: 'm' });
  model.model.geometry.features.push({
    id: 'domain', name: 'Domain', type: 'rectangle',
    position: [length(0), length(0)], size: [length(1), length(1)],
  });
  model.model.study.push({
    id: 'transient', name: 'Transient', type: 'transient', physicsId: 'physics',
    time: {
      startTime: { expression: '0', unit: 's' },
      endTime: { expression: '1', unit: 's' },
      maxStep: { expression: '0.1', unit: 's' },
      maxSteps: 100,
      outputTimes: [{ expression: '0', unit: 's' }, { expression: '1', unit: 's' }],
    },
  });
  let nextId = 0;
  const planner = () => app.treeActionPlans({
    model,
    dimension: model.scenario.dimension,
    makeId: prefix => `${prefix}G003Plot${++nextId}`,
    makeName: (_path, name) => name,
    cloneItem: item => structuredClone(item),
  });
  let plan = planner();
  let target = plan.menuTarget(null, ['model', 'results']);
  assert.ok(target);
  assert.equal(plan.insertionForAction('add-global-variable-plot', target), null,
    'the Results command is unavailable until a usable global variable exists');
  assert.match(plan.actionAvailability('add-global-variable-plot', target)?.reason ?? '', /global variable/);

  model.model.variables.push({
    id: 'velocity', name: 'Velocity', symbol: 'v', expression: '1', unit: 'm/s', description: '',
  });
  plan = planner();
  target = plan.menuTarget(null, ['model', 'results']);
  const insertion = plan.insertionForAction('add-global-variable-plot', target);
  assert.ok(insertion?.item);
  assert.deepEqual(insertion.arrayPath, ['model', 'results']);
  assert.equal(insertion.afterIndex, null);
  assert.deepEqual(insertion.item, {
    id: insertion.item.id,
    name: 'Global variable plot',
    type: 'plot.sweep',
    datasets: [{
      id: insertion.item.datasets[0].id,
      name: 'Study data',
      source: { type: 'study', studyId: 'transient' },
      xColumn: 't', xUnit: 's', style: 'solid',
    }],
    series: [{
      id: insertion.item.series[0].id,
      name: 'v', column: 'v', unit: 'm/s', axis: 'left',
    }],
    output: { directory: 'plots', figureFilename: 'plot.svg' },
  });

  const draft = structuredClone(model);
  draft.model.results.splice(insertion.afterIndex ?? draft.model.results.length, 0, insertion.item);
  assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(draft), []);

  let savedRequest;
  await app.saveDocument({
    folder,
    file: 'fem_model.json',
    value: draft,
    expectedHash: 'd'.repeat(64),
    async requestJson(url, options) {
      assert.equal(url, '/api/model/save');
      assert.equal(options.method, 'POST');
      savedRequest = JSON.parse(options.body);
      return { saved: true };
    },
  });
  assert.equal(savedRequest.folder, folder);
  assert.equal(savedRequest.file, 'fem_model.json');
  assert.equal(savedRequest.expectedContentHash, 'd'.repeat(64));
  assert.deepEqual(savedRequest.model, draft);
  const reopened = JSON.parse(JSON.stringify(savedRequest.model));
  assert.deepEqual(reopened.model.results, [insertion.item]);
  assert.deepEqual(app.modelEditorSchema.validateFullMetaModelWithRules(reopened), []);
});

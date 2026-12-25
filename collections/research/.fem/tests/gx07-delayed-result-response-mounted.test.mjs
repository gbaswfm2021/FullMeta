import '../../../tests/helpers/browser-dom.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from '@fullmeta/module/shared/react/react-runtime.js';
import { resolveResultView } from '@fullmeta/graphics/result-view/widget.js';
import { createController as createGraphicsController } from '@fullmeta/module/model-editor/controllers/graphics-controller.js';
import { requestFieldResultSelection } from '../ui/result-selection.js';
import { createApplicationPackage } from '../package.js';
import { createWorkspaceController } from '@fullmeta/module/model-editor/widget.js';

const schemaUrl = new URL('../fem.schema.json', import.meta.url);
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};
const newArtifactPath = 'projects/gx07_delayed_field/fem_runs/new-run/new-temperature.json';
const newArtifactUrl = `/api/kernel/artifact?path=${encodeURIComponent(newArtifactPath)}`;

test('GX-07 late FEM field response cannot replace the newly selected Study/result Settings or scene', async () => {
  const app = await createApplicationPackage({ schemaUrl });
  const model = app.createModelDocument({ profileId: 'thermal-3d', modelId: 'gx07_delayed_field', folder: 'projects/gx07_delayed_field' });
  model.model.study = [
    { id: 'study_old', name: 'Old Stationary Study', type: 'stationary', physicsId: 'physics' },
    { id: 'study_new', name: 'New Stationary Study', type: 'stationary', physicsId: 'physics' },
  ];
  model.model.results = [
    { id: 'field_old', name: 'Old Temperature', type: 'field', quantity: { type: 'fieldComponent', component: 'T', part: 'real' } },
    { id: 'field_new', name: 'New Temperature', type: 'field', quantity: { type: 'fieldComponent', component: 'T', part: 'real' } },
  ];
  const originalModel = structuredClone(model);
  const oldAction = model.model.results[0], newAction = model.model.results[1];
  const oldResolve = deferred();
  const resolveBodies = [], artifactReads = [];
  const screen = document.createElement('div');
  screen.innerHTML = '<div id="geometry-view"></div><div id="geometry-note"></div><div id="results-view"></div><div id="results-note"></div><div id="result-chart"></div><div id="result-legend"></div><div id="result-message"></div><div id="results-toolbar"></div><div id="preview-summary"></div><div id="result-data-table"></div>';
  const settingsView = document.createElement('div');
  document.body.append(screen, settingsView);
  let disposePanels;
  act(() => { disposePanels = app.mountEditorPanels({ settingsView }); });
  let activeScene;
  const context = {
    model, modelLoadSequence: 1, loadedModelFolder: 'projects/gx07_delayed_field', loadedModelFile: 'fem_model.json',
    selectedPath: ['model', 'results', 0], activeGraphicsSceneId: 'field', resultRenderSequence: 0,
    activeResultActionId: null, resultActionLoading: false, fieldPlotState: app.resultPresentation.prepareField({
      raw: { dimension: 3, stationary: true, nodes: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], tetrahedra: [[0, 1, 2, 3]], fields: { T: { unit: 'K', real: [290, 291, 292, 293] } } },
      resolved: { modelFreshness: 'current', runId: 'old-run', studyId: 'study_old', studyName: 'Old Stationary Study', stationary: true },
      action: oldAction, model,
    }),
    fieldPlotLoadStatus: null, resultSelections: {}, resultTablesByAction: new Map(), sweepViewModes: {},
    activeApplicationPackage: app, activeApplicationGraphicsWidgets: app.graphicsWidgets,
    activeScenarioDimension: () => 3, graphicsResultScene: () => app.graphicsConsole.scenes.field,
    graphicsSceneForSelection: () => ({ scene: app.graphicsConsole.scenes.field }),
    resolveResultView, configureGraphicsWidget: (_widget, scene) => { activeScene = scene; },
    showResultViewSurface: ({ view }) => { activeScene = view.scene; },
    graphicsSceneForPath: () => ({ scene: app.graphicsConsole.scenes.field }), editorRolePath: () => ['model', 'results'],
    hasEditorRole: (_role, path) => path?.[0] === 'model' && path?.[1] === 'results',
    isResultPath: path => path?.[0] === 'model' && path?.[1] === 'results',
    valueAt: path => path?.[0] === 'model' && path?.[1] === 'results' ? model.model.results[Number(path[2])] : undefined,
    modelValueAtRole: role => role === 'result' ? model.model.results : undefined,
    isFieldResultAction: action => action?.type === 'field',
    $: selector => settingsView.querySelector(selector) || screen.querySelector(selector),
    editorEndpoint: () => '/api/resultResolve',
    requestResultJson: (url, options = {}) => {
      if (options.method === 'POST') {
        const body = JSON.parse(options.body);
        resolveBodies.push(body);
        if (body.actionId === oldAction.id) return oldResolve.promise;
        return Promise.resolve({
          action: { id: newAction.id }, modelFreshness: 'current', runId: 'new-run', studyId: 'study_new', studyName: 'New Stationary Study', stationary: true,
          url: newArtifactUrl, path: newArtifactPath,
        });
      }
      artifactReads.push(url);
      return Promise.resolve({
        dimension: 3, stationary: true, nodes: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]],
        tetrahedra: [[0, 1, 2, 3]], fields: { T: { unit: 'K', real: [320, 321, 322, 323] } },
      });
    },
    setResultActionSaveBusy() {}, modelEditorWorkflowCopy: key => key,
    renderFieldSettings: () => app.renderResultSettings(context), renderSettingsTable: () => app.renderResultSettings(context),
    drawPreview() {}, showResultMessage(message) { screen.querySelector('#result-message').textContent = message; },
    fieldPointLabel: state => app.resultAdapters.forModel(model).pointLabel(state),
    applicationResultAdapter: () => app.resultAdapters.forModel(model),
    profileCopy: (_key, fallback) => fallback, profileCopyFormat: (_key, vars, fallback) => fallback,
  };
  Object.assign(context, createGraphicsController(context));
  context.showResultMessage = message => { screen.dataset.error = message; };
  context.drawPreview = () => {};
  const routed = app.selectionActions({ loadResultAction: context.loadResultAction });

  try {
    act(() => app.renderResultSettings(context));
    requestFieldResultSelection(model, oldAction.id, { studyId: 'study_old' });
    let late;
    act(() => { late = routed.loadResult(oldAction); });
    assert.equal(context.activeResultActionId, oldAction.id);
    assert.equal(resolveBodies[0].studyId, 'study_old');

    context.selectedPath = ['model', 'results', 1];
    act(() => app.renderResultSettings(context));
    requestFieldResultSelection(model, newAction.id, { studyId: 'study_new' });
    await act(async () => { await routed.loadResult(newAction); });
    assert.equal(screen.dataset.error, undefined, screen.dataset.error);
    assert.equal(context.activeResultActionId, newAction.id);
    assert.equal(resolveBodies[1].studyId, 'study_new');
    assert.equal(context.fieldPlotState.actionId, newAction.id);
    assert.equal(context.fieldPlotState.resolved.studyId, 'study_new');
    assert.equal(context.fieldPlotState.data.runId, 'new-run');
    assert.deepEqual(artifactReads, [newArtifactUrl]);
    assert.equal(activeScene, app.graphicsConsole.scenes.field);

    await act(async () => { oldResolve.resolve({
      action: { id: oldAction.id }, modelFreshness: 'current', runId: 'old-run-late', studyId: 'study_old', studyName: 'Old Stationary Study', stationary: true,
      url: `/api/kernel/artifact?path=${encodeURIComponent('projects/gx07_delayed_field/fem_runs/old-run/old-temperature.json')}`, path: 'projects/gx07_delayed_field/fem_runs/old-run/old-temperature.json',
    }); await late; });
    assert.equal(context.activeResultActionId, newAction.id);
    assert.equal(context.fieldPlotState.actionId, newAction.id);
    assert.equal(context.fieldPlotState.resolved.studyId, 'study_new');
    assert.equal(context.fieldPlotState.data.runId, 'new-run');
    assert.deepEqual(artifactReads, [newArtifactUrl], 'the stale resolver must not trigger an artifact fetch');
    assert.equal(activeScene, app.graphicsConsole.scenes.field);
    act(() => app.renderResultSettings(context));
    const status = settingsView.querySelector('[data-model-editor-extension="resultSettings"] [role="status"]');
    assert.match(status.textContent, /New Stationary Study · run new-run/);
    assert.equal(settingsView.querySelector('[data-model-editor-extension="resultSettings"] select')?.value, 'study_new');
    assert.deepEqual(model, originalModel, 'result selection and late response do not modify task JSON');
  } finally {
    act(() => disposePanels()); screen.remove(); settingsView.remove();
  }
});

test('GX-07 late field response is invalidated when the editor returns to a newly opened document geometry scene', async () => {
  const app = await createApplicationPackage({ schemaUrl });
  const model = app.createModelDocument({ profileId: 'thermal-3d', modelId: 'gx07_document_switch', folder: 'projects/gx07_document_switch' });
  const action = { id: 'field_old_doc', name: 'Old document temperature', type: 'field', quantity: { type: 'fieldComponent', component: 'T', part: 'real' } };
  model.model.results = [action];
  const oldResolve = deferred();
  let deferResponse = true;
  const artifactReads = [];
  const screen = document.createElement('div');
  screen.innerHTML = '<div id="geometry-view"></div><div id="geometry-note"></div><div id="results-view"></div><div id="results-note"></div><div id="result-chart"></div><div id="result-legend"></div><div id="result-message"></div><div id="results-toolbar"></div><div id="preview-summary"></div><div id="result-data-table"></div><div id="graphics-selection-context"></div>';
  const settingsView = document.createElement('div');
  document.body.append(screen, settingsView);
  let disposePanels;
  act(() => { disposePanels = app.mountEditorPanels({ settingsView }); });
  const context = {
    model, loadedModelFolder: 'projects/gx07_document_switch', loadedModelFile: 'fem_model.json',
    selectedPath: ['model', 'results', 0], activeGraphicsSceneId: 'field', resultRenderSequence: 0,
    activeResultActionId: null, resultActionLoading: false, fieldPlotState: null, fieldPlotLoadStatus: null,
    resultSelections: {}, resultTablesByAction: new Map(), sweepViewModes: {},
    activeApplicationPackage: app, activeApplicationGraphicsWidgets: app.graphicsWidgets,
    activeScenarioDimension: () => 3, graphicsResultScene: () => app.graphicsConsole.scenes.field,
    graphicsSceneForSelection: () => ({ scene: app.graphicsConsole.scenes.field }),
    resolveResultView, configureGraphicsWidget() {}, showResultViewSurface() {},
    graphicsSceneForPath: () => ({ scene: app.graphicsConsole.scenes.field }), editorRolePath: () => ['model', 'results'],
    hasEditorRole: (_role, path) => path?.[0] === 'model' && path?.[1] === 'results',
    isResultPath: path => path?.[0] === 'model' && path?.[1] === 'results',
    valueAt: path => path?.[0] === 'model' && path?.[1] === 'results' ? model.model.results[Number(path[2])] : undefined,
    modelValueAtRole: role => role === 'result' ? model.model.results : undefined,
    isFieldResultAction: item => item?.type === 'field',
    $: selector => settingsView.querySelector(selector) || screen.querySelector(selector),
    editorEndpoint: () => '/api/resultResolve',
    requestResultJson: (_url, options = {}) => {
      if (options.method === 'POST') {
        if (!deferResponse) return Promise.reject(new Error('unexpected resolver request'));
        deferResponse = false;
        return oldResolve.promise;
      }
      artifactReads.push(_url);
      return Promise.resolve({ dimension: 3, stationary: true, nodes: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], tetrahedra: [[0, 1, 2, 3]], fields: { T: { unit: 'K', real: [290, 291, 292, 293] } } });
    },
    setResultActionSaveBusy() {}, modelEditorWorkflowCopy: key => key,
    renderFieldSettings: () => app.renderResultSettings(context), renderSettingsTable: () => app.renderResultSettings(context),
    drawPreview() {}, showResultMessage(message) { screen.dataset.error = message; },
    fieldPointLabel: state => app.resultAdapters.forModel(model).pointLabel(state),
    applicationResultAdapter: () => app.resultAdapters.forModel(model),
    profileCopy: (_key, fallback) => fallback, profileCopyFormat: (_key, _vars, fallback) => fallback,
    schemaGraphicsContextHost: { hidden: false },
    showGraphicsForSelection() {},
  };
  Object.assign(context, createGraphicsController(context), createWorkspaceController(context));
  context.showGraphicsForSelection = () => {};
  context.graphicsSceneForPath = () => ({ scene: app.graphicsConsole.scenes.field });
  context.isFieldResultAction = item => item?.type === 'field';
  context.showResultSurface = () => {};
  context.showResultMessage = message => { screen.dataset.error = message; };
  context.activeScenarioDimension = () => 3;
  try {
    const pending = context.loadResultAction(action);
    assert.equal(context.activeResultActionId, action.id);
    const nextModel = app.createModelDocument({ profileId: 'thermal-3d', modelId: 'gx07_new_document', folder: 'projects/gx07_new_document' });
    context.model = nextModel;
    context.selectedPath = null;
    const sequenceBeforeSwitch = context.resultRenderSequence;
    act(() => context.showDefaultGraphicsScene());
    assert.ok(context.resultRenderSequence > sequenceBeforeSwitch, 'opening the new model geometry scene invalidates in-flight result work');
    assert.equal(context.activeResultActionId, null);
    await act(async () => {
      oldResolve.resolve({ action: { id: action.id }, modelFreshness: 'current', runId: 'old-doc-run', studyId: 'study', studyName: 'Old document study', stationary: true, url: '/api/kernel/artifact?path=old-doc.json', path: 'old-doc.json' });
      await pending;
    });
    assert.equal(context.fieldPlotState, null, 'the old document field must not enter the new document state');
    assert.deepEqual(artifactReads, [], 'stale resolution must not fetch its field artifact');
    assert.equal(context.activeResultActionId, null);
  } finally {
    act(() => disposePanels()); screen.remove(); settingsView.remove();
  }
});

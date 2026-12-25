import './../../../tests/helpers/browser-dom.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from '@fullmeta/module/shared/react/react-runtime.js';
import { mountGraphicsControls } from '@fullmeta/module/shared/react/surfaces.js';
import { graphicsLayerForRole, graphicsLayerInput, graphicsSceneInputs } from '@fullmeta/graphics/graphics-console/widget.js';
import { mountWidget as mountGraphicsConsole } from '@fullmeta/graphics/graphics-console/widget.js';
import { mountWidget as mountPlotTable } from '@fullmeta/graphics/plot-table/widget.js';
import { resolveResultView } from '@fullmeta/graphics/result-view/widget.js';
import { createDocumentController, createWorkspaceController } from '@fullmeta/module/model-editor/widget.js';
import { parseMeshArtifact } from '../js/mesh-artifact.js';
import { meshPrimitives } from '../ui/geometry-scene.js';
import { createApplicationPackage } from '../package.js';

const schemaUrl = new URL('../fem.schema.json', import.meta.url);

test('GX-04 registered FEM scene controls retain independent layer state across Structure, Field, Plot and Table', async () => {
  const app = await createApplicationPackage({ schemaUrl });
  const model = app.createModelDocument({ profileId: 'thermal-3d', modelId: 'gx04_fem_scene_cycle', folder: 'projects/gx04_fem_scene_cycle' });
  model.model.results = [{ id: 'field', name: 'Temperature', type: 'field', quantity: { type: 'fieldComponent', component: 'T', part: 'real' } }];
  model.model.study = [{ id: 'stationary', name: 'Stationary', type: 'stationary', physicsId: 'physics' }];
  const modelBefore = structuredClone(model);
  const controlsHost = document.createElement('div');
  controlsHost.innerHTML = '<div id="geometry-controls"></div><span id="graphics-widget-title"></span>';
  const navigationHost = document.createElement('div');
  const plotTableHost = document.createElement('div');
  document.body.append(controlsHost, navigationHost, plotTableHost);
  const projectPath = 'projects/gx04_fem_scene_cycle/fem_model.json';
  const preferenceKey = `fullmeta.modelEditor.graphics/${encodeURIComponent(projectPath)}`;
  window.sessionStorage.removeItem(preferenceKey);

  const scenes = app.graphicsConsole.scenes;
  const meshText = [
    'FULLMETA_MESH/1', 'V,0,0,0,0', 'V,1,1,0,0', 'V,2,0,1,0', 'V,3,0,0,1',
    'T,1,0,1,2,3,1', 'FULLMETA_MESH_DATA_END',
  ].join('\n');
  const previewMesh = parseMeshArtifact(meshText, 'spec-derived/GX-04/preview.mesh');
  const checkedMesh = parseMeshArtifact(meshText, 'spec-derived/GX-04/checked.mesh');
  const selectedRecipe = model.model.results[0];
  const fieldData = app.resultPresentation.prepareField({
    raw: { dimension: 3, nodes: checkedMesh.nodes, tetrahedra: checkedMesh.cells.map(cell => cell.nodes), fields: { T: { unit: 'K', real: [300, 301, 302, 304] } } },
    resolved: { stationary: true, studyId: 'stationary', runId: 'study-checked', modelFreshness: 'current' },
    action: selectedRecipe, model,
  });
  const tabularEntry = { id: 'checked-sweep', name: 'Checked sweep', view: {
    columns: [{ key: 'run', label: 'Run' }, { key: 'Tmax', label: 'Tmax (K)' }],
    rows: [{ run: 'study-checked', Tmax: 307.5 }],
  } };
  const context = {
    model, modelLoadSequence: 1, loadedModelFolder: 'projects/gx04_fem_scene_cycle', loadedModelFile: 'fem_model.json',
    selectedPath: ['model', 'geometry', 'features', '0'], activeGraphicsSceneId: 'structure', previewMesh,
    camera: { yaw: 0.37, pitch: -0.24, zoom: 1.65, panX: 13, panY: -8 },
    fieldPlotState: { resolved: { meshArtifact: checkedMesh, runId: 'study-checked' } },
    activeApplicationPackage: {
      ...app,
      modelEditorUi: { previewLayerRole: 'mesh' },
      graphicsControlAvailability: () => ({ mesh: { disabled: false }, edges: { disabled: false } }),
    },
    activeApplicationGraphicsWidgets: app.graphicsWidgets, graphicsControlState: new Map(),
    graphicsSceneInputsFor: () => ({}), graphicsProfile: () => ({ widgets: { geometry: { showSceneControls: true } } }),
    openedDocumentPath: () => projectPath, $: selector => controlsHost.querySelector(selector),
    mountGraphicsControls, graphicsLayerForRole, resetPreviewCamera() {}, drawPreview() {},
  };
  Object.assign(context, createDocumentController(context), createWorkspaceController(context));
  context.activeComponentId = () => 'model';

  let navigation;
  let selectedSceneId = 'structure';
  const navPath = ['x-fullmeta-ui-graphicsConsole'];
  const navView = () => ({ definition: app.graphicsConsole, path: navPath, selectedSceneId });
  const commands = [];
  const chooseScene = (id, path) => {
    const cameraBefore = structuredClone(context.camera);
    const button = [...navigationHost.querySelectorAll('button')].find(item => item.textContent === scenes[id].label);
    assert.ok(button, `registered scene ${id} has a mounted selector`);
    act(() => button.click());
    assert.deepEqual(commands.pop(), { type: 'widget.action', widget: 'graphicsConsole', path: navPath, action: 'selectScene', args: { id } });
    selectedSceneId = id;
    act(() => navigation.update({ view: navView(), onCommand: command => commands.push(command) }));
    context.activeGraphicsSceneId = id;
    context.selectedPath = path;
    if (id === 'structure' || id === 'field') act(() => context.configureGraphicsWidget('geometry', scenes[id]));
    assert.deepEqual(context.camera, cameraBefore, `switching to ${id} leaves the current camera view intact`);
  };
  const mountSceneSelection = () => {
    act(() => { navigation = mountGraphicsConsole(navigationHost, { view: navView(), onCommand: command => commands.push(command) }); });
  };
  const checked = () => ['geometry', 'mesh', 'edges'].map(role => controlsHost.querySelector(`#show-${role}`)?.checked);
  const toggle = role => act(() => controlsHost.querySelector(`#show-${role}`).click());
  const capturePreview = sceneId => {
    const strokes = [], fills = [];
    const canvas = { getBoundingClientRect: () => ({ width: 640, height: 480 }), getContext: () => drawContext, setAttribute() {} };
    const drawContext = new Proxy({
      canvas,
      fill() { fills.push(this.fillStyle); },
      stroke() { strokes.push(this.strokeStyle); },
      createLinearGradient: () => ({ addColorStop() {} }),
    }, { get: (target, property) => target[property] ?? (() => {}) });
    const result = app.renderPreview({
      model, previewCanvas: canvas, previewContext: drawContext, activeApplicationPackage: app,
      activeGraphicsSceneId: sceneId,
      graphicsSceneInputsFor: scene => scene === scenes.field ? { fieldData, previewMesh } : { previewMesh },
      checkedMeshForField: () => checkedMesh,
      graphicsVisibility: role => controlsHost.querySelector(`#show-${role}`)?.checked ?? true,
    });
    return { result, strokes, fills, meshStyles: meshPrimitives(checkedMesh, { field: sceneId === 'field', edges: controlsHost.querySelector('#show-edges')?.checked }) };
  };
  let plotTable;
  try {
    mountSceneSelection();
    act(() => context.configureGraphicsWidget('geometry', scenes.structure));
    assert.deepEqual(checked(), [true, false, true]);
    toggle('mesh');
    toggle('edges');
    toggle('geometry');
    assert.deepEqual(checked(), [false, true, false], 'Geometry, Mesh, and Edges each retain their independent selection');
    assert.equal(controlsHost.querySelector('#show-edges').disabled, false, 'Edges is available when Mesh is visible');
    let capture = capturePreview('structure');
    assert.ok(capture.result.layers.includes('mesh'));
    assert.ok(capture.meshStyles.length > 0 && capture.meshStyles.every(primitive => primitive.stroke === 'none'), 'Edges off suppresses mesh wire styles while Mesh remains visible');

    chooseScene('field', ['model', 'results', '0']);
    assert.deepEqual(checked(), [false, true, false], 'Field carries the same document view preferences');
    const runtime = { previewMesh, fieldPlotState: context.fieldPlotState };
    const fieldInputs = graphicsSceneInputs(scenes.field, { model, runtime, selectedItem: { value: selectedRecipe }, selectedRecipe });
    const structureInputs = graphicsSceneInputs(scenes.structure, { model, runtime, selectedItem: { value: { id: 'feature' } } });
    assert.equal(graphicsLayerInput(scenes.field, 'mesh', fieldInputs), checkedMesh);
    assert.equal(graphicsLayerInput(scenes.structure, 'mesh', structureInputs), previewMesh);
    capture = capturePreview('field');
    assert.ok(capture.result.layers.includes('field'), 'Field scene paints its checked field layer');
    assert.ok(capture.result.layers.includes('mesh'), 'Field Mesh binds the checked result mesh');
    assert.ok(!capture.result.layers.includes('geometry'), 'Geometry visibility is independent from the field and mesh');
    assert.ok(capture.meshStyles.length > 0 && capture.meshStyles.every(primitive => primitive.stroke === 'none'), 'Field edges remain hidden while their separate preference is off');

    toggle('geometry');
    toggle('edges');
    assert.deepEqual(checked(), [true, true, true]);
    capture = capturePreview('field');
    assert.ok(capture.result.layers.includes('geometry'));
    assert.ok(capture.result.layers.includes('field'));
    assert.ok(capture.result.layers.includes('mesh'));
    assert.ok(capture.meshStyles.some(primitive => primitive.stroke !== 'none'), 'Edges on with Mesh on creates mesh wire styles');
    toggle('mesh');
    assert.deepEqual(checked(), [true, false, true], 'Edges preference is retained when Mesh is temporarily unavailable');
    capture = capturePreview('field');
    assert.ok(capture.result.layers.includes('field'));
    assert.ok(!capture.result.layers.includes('mesh'), 'Mesh off hides the checked mesh surface');
    assert.ok(capture.meshStyles.some(primitive => primitive.stroke !== 'none'), 'Edges preference remains selected when Mesh is temporarily hidden');

    chooseScene('globalPlot', ['model', 'results', '1']);
    assert.deepEqual(resolveResultView({ scene: scenes.globalPlot, widgets: app.graphicsWidgets, selectedTabId: 'plot' }).activeTab.id, 'plot');
    act(() => { plotTable = mountPlotTable(plotTableHost, { view: {
      scene: scenes.globalPlot,
      inputs: { plotData: [tabularEntry], tableData: [tabularEntry] },
      saveInfo: { enabled: false, reason: 'No figure action is declared for this test.' },
    } }); });
    assert.equal(plotTableHost.querySelector('[data-plot-table-tab="plot"]')?.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(resolveResultView({ scene: scenes.globalPlot, widgets: app.graphicsWidgets, selectedTabId: 'table' }).activeTab.id, 'table');
    act(() => plotTableHost.querySelector('[data-plot-table-tab="table"]').click());
    assert.equal(plotTableHost.querySelector('[data-plot-table-tab="table"]')?.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(context.camera, { yaw: 0.37, pitch: -0.24, zoom: 1.65, panX: 13, panY: -8 }, 'switching to Table preserves the current camera view');
    assert.match(plotTableHost.textContent, /study-checked/);
    assert.match(plotTableHost.textContent, /307\.5/);
    act(() => plotTableHost.querySelector('[data-plot-table-tab="plot"]').click());
    assert.equal(plotTableHost.querySelector('[data-plot-table-tab="plot"]')?.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(context.camera, { yaw: 0.37, pitch: -0.24, zoom: 1.65, panX: 13, panY: -8 }, 'switching back to Plot preserves the current camera view');

    chooseScene('field', ['model', 'results', '0']);
    assert.deepEqual(checked(), [true, false, true]);
    chooseScene('structure', ['model', 'geometry', 'features', '0']);
    assert.deepEqual(checked(), [true, false, true], 'the full return path restores the default view after explicit restoration');
    assert.deepEqual(model, modelBefore, 'scene and tab transitions do not mutate model data');
  } finally {
    act(() => plotTable?.dispose());
    act(() => navigation?.dispose());
    act(() => context.graphicsControlSurface?.dispose());
    controlsHost.remove(); navigationHost.remove(); plotTableHost.remove();
    window.sessionStorage.removeItem(preferenceKey);
  }
});

test('GX-05 FEM scene bindings preserve selected field view and manual layer state after delayed structure restore', async () => {
  const app = await createApplicationPackage({ schemaUrl });
  const model = app.createModelDocument({ profileId: 'thermal-3d', modelId: 'gx05_fem_delayed', folder: 'projects/gx05_fem_delayed' });
  model.model.results = [{ id: 'field', name: 'Temperature', type: 'field', quantity: { type: 'fieldComponent', component: 'T', part: 'real' } }];
  const host = document.createElement('div');
  host.innerHTML = '<div id="geometry-controls"></div><span id="graphics-widget-title"></span>';
  document.body.append(host);
  const projectPath = 'projects/gx05_fem_delayed/fem_model.json';
  const preferenceKey = `fullmeta.modelEditor.graphics/${encodeURIComponent(projectPath)}`;
  window.sessionStorage.removeItem(preferenceKey);

  const structure = app.graphicsConsole.scenes.structure;
  const field = app.graphicsConsole.scenes.field;
  const globalPlot = app.graphicsConsole.scenes.globalPlot;
  const previewMesh = { nodes: 4, cells: 1, id: 'preview-mesh' };
  const checkedMesh = { nodes: 4, cells: 1, id: 'checked-result-mesh' };
  let finishRestore;
  const camera = { yaw: 0.4, pitch: 0.2, zoom: 1.5, panX: 0, panY: 0 };
  const context = {
    model,
    modelLoadSequence: 1,
    loadedModelFolder: 'projects/gx05_fem_delayed',
    loadedModelFile: 'fem_model.json',
    selectedPath: ['model', 'geometry', 'features', '0'],
    camera,
    previewMesh: null,
    fieldPlotState: { resolved: { meshArtifact: checkedMesh, runId: 'study-checked' } },
    activeApplicationPackage: {
      ...app,
      modelEditorUi: { previewLayerRole: 'mesh' },
      graphicsControlAvailability: () => ({ mesh: { disabled: false }, edges: { disabled: false } }),
      restorePreview: request => new Promise(resolve => {
        finishRestore = () => {
          request.showMesh(previewMesh, 'model', request.model, 'geometry.geo');
          resolve();
        };
      }),
    },
    activeApplicationGraphicsWidgets: app.graphicsWidgets,
    graphicsControlState: new Map(),
    graphicsSceneInputsFor: () => ({}),
    graphicsProfile: () => ({ widgets: { geometry: { showSceneControls: true } } }),
    openedDocumentPath: () => projectPath,
    $: selector => host.querySelector(selector),
    mountGraphicsControls,
    graphicsLayerForRole,
    resetPreviewCamera() {},
    drawPreview() {},
  };
  Object.assign(context, createDocumentController(context), createWorkspaceController(context));
  context.activeComponentId = () => 'model';

  const selectScene = (sceneId, scene, path) => act(() => {
    context.activeGraphicsSceneId = sceneId;
    context.selectedPath = path;
    context.configureGraphicsWidget('geometry', scene);
  });
  const checked = () => ['geometry', 'mesh', 'edges'].map(role => host.querySelector(`#show-${role}`).checked);
  try {
    selectScene('structure', structure, ['model', 'geometry', 'features', '0']);
    assert.deepEqual(checked(), [true, false, true]);
    const delayed = context.restoreApplicationPreview(1);

    selectScene('field', field, ['model', 'results', '0']);
    act(() => {
      host.querySelector('#show-geometry').click();
      host.querySelector('#show-mesh').click();
      host.querySelector('#show-edges').click();
    });
    assert.deepEqual(checked(), [false, true, false]);

    await act(async () => { finishRestore(); await delayed; });
    assert.equal(context.previewMesh, previewMesh);
    assert.equal(context.activeGraphicsSceneId, 'field');
    assert.deepEqual(context.selectedPath, ['model', 'results', '0']);
    assert.equal(context.camera, camera);
    assert.deepEqual(checked(), [false, true, false]);

    const runtime = { previewMesh, fieldPlotState: { resolved: { meshArtifact: checkedMesh, runId: 'study-checked' } } };
    const fieldInputs = graphicsSceneInputs(field, { model, runtime, selectedItem: { value: model.model.results[0] }, selectedRecipe: model.model.results[0] });
    const structureInputs = graphicsSceneInputs(structure, { model, runtime, selectedItem: { value: model.model.geometry.features[0] } });
    assert.equal(graphicsLayerInput(field, 'mesh', fieldInputs), checkedMesh, 'Field Mesh must use the checked result mesh, not the delayed preview mesh');
    assert.equal(graphicsLayerInput(structure, 'mesh', structureInputs), previewMesh, 'Structure Mesh must use the geometry preview mesh');

    const widgets = app.graphicsWidgets;
    assert.deepEqual(resolveResultView({ scene: globalPlot, widgets, selectedTabId: 'plot' }).activeTab.id, 'plot');
    assert.deepEqual(resolveResultView({ scene: globalPlot, widgets, selectedTabId: 'table' }).activeTab.id, 'table');
    assert.deepEqual(model.model.results, [{ id: 'field', name: 'Temperature', type: 'field', quantity: { type: 'fieldComponent', component: 'T', part: 'real' } }], 'scene/layer transitions leave model data unchanged');
  } finally {
    act(() => context.graphicsControlSurface?.dispose());
    host.remove();
    window.sessionStorage.removeItem(preferenceKey);
  }
});

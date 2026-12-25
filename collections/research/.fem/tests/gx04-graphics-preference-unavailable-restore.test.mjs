import '../../../tests/helpers/browser-dom.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from '@fullmeta/module/shared/react/react-runtime.js';
import { mountGraphicsControls } from '@fullmeta/module/shared/react/surfaces.js';
import { graphicsLayerForRole } from '@fullmeta/graphics/graphics-console/widget.js';
import { createDocumentController, createWorkspaceController } from '@fullmeta/module/model-editor/widget.js';
import { createApplicationPackage } from '../package.js';

test('GX-04 unavailable Mesh and Edges retain manual preferences and restore when the mesh returns', async () => {
  const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });
  const model = app.createModelDocument({ profileId: 'thermal-3d', modelId: 'gx04_mesh_availability', folder: 'projects/gx04_mesh_availability' });
  let meshAvailable = true;
  const host = document.createElement('div');
  host.innerHTML = '<div id="geometry-controls"></div><span id="graphics-widget-title"></span>';
  document.body.append(host);
  const path = 'projects/gx04_mesh_availability/fem_model.json';
  const prefKey = `fullmeta.modelEditor.graphics/${encodeURIComponent(path)}`;
  window.sessionStorage.removeItem(prefKey);
  const context = {
    loadedModelFolder: 'projects/gx04_mesh_availability', loadedModelFile: 'fem_model.json',
    model, selectedPath: ['model', 'geometry', 'features', '0'], activeGraphicsSceneId: 'structure',
    previewMesh: { nodes: 4, cells: 1 }, graphicsControlState: new Map(),
    activeApplicationPackage: {
      ...app,
      modelEditorUi: { previewLayerRole: 'mesh' },
      graphicsControlAvailability: () => meshAvailable
        ? { mesh: { disabled: false }, edges: { disabled: false } }
        : { mesh: { disabled: true, reason: 'Build a mesh or load a checked field result first.' }, edges: { disabled: true, reason: 'Build a mesh or load a checked field result first.' } },
    },
    activeApplicationGraphicsWidgets: app.graphicsWidgets,
    graphicsSceneInputsFor: () => ({}), graphicsProfile: () => ({ widgets: { geometry: { showSceneControls: true } } }),
    $: selector => host.querySelector(selector),
    mountGraphicsControls, graphicsLayerForRole, drawPreview() {}, resetPreviewCamera() {},
  };
  Object.assign(context, createDocumentController(context), createWorkspaceController(context));
  context.activeComponentId = () => 'model';
  const scene = app.graphicsConsole.scenes.structure;
  const configure = () => act(() => context.configureGraphicsWidget('geometry', scene));
  const read = () => ['geometry', 'mesh', 'edges'].map(role => host.querySelector(`#show-${role}`));
  const toggle = role => act(() => host.querySelector(`#show-${role}`).click());
  try {
    configure();
    assert.deepEqual(read().map(control => control.checked), [true, false, true]);
    toggle('mesh');
    toggle('edges');
    assert.deepEqual(read().map(control => control.checked), [true, true, false]);

    meshAvailable = false;
    configure();
    let [geometry, mesh, edges] = read();
    assert.deepEqual([geometry.checked, mesh.checked, edges.checked], [true, true, false], 'temporarily unavailable controls preserve the manual values');
    assert.equal(mesh.disabled, true);
    assert.equal(edges.disabled, true);
    assert.equal(mesh.title, 'Build a mesh or load a checked field result first.');
    assert.equal(edges.title, mesh.title);
    act(() => { mesh.click(); edges.click(); });
    assert.deepEqual(read().map(control => control.checked), [true, true, false], 'disabled controls reject clicks without losing the stored preference');

    meshAvailable = true;
    configure();
    [geometry, mesh, edges] = read();
    assert.deepEqual([geometry.checked, mesh.checked, edges.checked], [true, true, false], 'restoring mesh availability reenables controls with the retained manual values');
    assert.equal(mesh.disabled, false);
    assert.equal(edges.disabled, false);
    const stored = JSON.parse(window.sessionStorage.getItem(prefKey));
    assert.deepEqual(new Map(stored.values), new Map([['geometry', true], ['mesh', true], ['edges', false]]));
  } finally {
    act(() => context.graphicsControlSurface?.dispose());
    host.remove();
    window.sessionStorage.removeItem(prefKey);
  }
});

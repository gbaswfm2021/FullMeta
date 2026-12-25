import './../../../tests/helpers/browser-dom.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from '@fullmeta/module/shared/react/react-runtime.js';
import { mountGraphicsControls } from '@fullmeta/module/shared/react/surfaces.js';
import { graphicsLayerForRole } from '@fullmeta/graphics/graphics-console/widget.js';
import { createDocumentController, createWorkspaceController } from '@fullmeta/module/model-editor/widget.js';
import { createApplicationPackage } from '../package.js';

const schemaUrl = new URL('../fem.schema.json', import.meta.url);

test('GX-04 document-scoped graphics preferences restore independently after switching models', async () => {
  const app = await createApplicationPackage({ schemaUrl });
  const model = app.createModelDocument({ profileId: 'thermal-3d', modelId: 'gx04_document_preferences', folder: 'projects/gx04_document_preferences' });
  const host = document.createElement('div');
  host.innerHTML = '<div id="geometry-controls"></div><span id="graphics-widget-title"></span>';
  document.body.append(host);
  const pathA = 'projects/gx04_document_preferences/a/fem_model.json';
  const pathB = 'projects/gx04_document_preferences/b/fem_model.json';
  const key = path => `fullmeta.modelEditor.graphics/${encodeURIComponent(path)}`;
  for (const path of [pathA, pathB]) window.sessionStorage.removeItem(key(path));
  let openedPath = pathA;
  const context = {
    loadedModelFolder: 'projects/gx04_document_preferences/a',
    loadedModelFile: 'fem_model.json',
    model,
    activeGraphicsSceneId: 'structure',
    selectedPath: ['model', 'geometry', 'features', '0'],
    activeApplicationPackage: {
      ...app,
      modelEditorUi: { previewLayerRole: 'mesh' },
      graphicsControlAvailability: () => ({ mesh: { disabled: false }, edges: { disabled: false } }),
    },
    activeApplicationGraphicsWidgets: app.graphicsWidgets,
    graphicsControlState: new Map(),
    graphicsSceneInputsFor: () => ({}),
    graphicsProfile: () => ({ widgets: { geometry: { showSceneControls: true } } }),
    $: selector => host.querySelector(selector),
    mountGraphicsControls,
    graphicsLayerForRole,
    resetPreviewCamera() {},
    drawPreview() {},
  };
  Object.assign(context, createDocumentController(context), createWorkspaceController(context));
  context.activeComponentId = () => 'model';
  const scene = app.graphicsConsole.scenes.structure;
  const openPath = path => {
    openedPath = path;
    context.loadedModelFolder = path.slice(0, path.lastIndexOf('/'));
    context.loadedModelFile = path.slice(path.lastIndexOf('/') + 1);
  };
  const configure = () => act(() => context.configureGraphicsWidget('geometry', scene));
  const checked = () => ['geometry', 'mesh', 'edges'].map(role => host.querySelector(`#show-${role}`).checked);
  const toggle = role => act(() => host.querySelector(`#show-${role}`).click());
  try {
    configure();
    assert.deepEqual(checked(), [true, false, true], 'document A starts with declared layer defaults');
    toggle('geometry'); toggle('mesh'); toggle('edges');
    assert.deepEqual(checked(), [false, true, false], 'document A stores its independent manual preferences');

    openPath(pathB);
    configure();
    assert.deepEqual(checked(), [true, false, true], 'document B starts with its own declared defaults');
    toggle('geometry');
    assert.deepEqual(checked(), [false, false, true], 'document B can store a different preference set');

    openPath(pathA);
    configure();
    assert.deepEqual(checked(), [false, true, false], 'returning to document A restores A without borrowing B preferences');
    openPath(pathB);
    configure();
    assert.deepEqual(checked(), [false, false, true], 'returning to document B restores B independently');

    const storedA = JSON.parse(window.sessionStorage.getItem(key(pathA)));
    const storedB = JSON.parse(window.sessionStorage.getItem(key(pathB)));
    assert.notDeepEqual(storedA.values, storedB.values, 'preferences persist under distinct canonical document keys');
  } finally {
    act(() => context.graphicsControlSurface?.dispose());
    host.remove();
    window.sessionStorage.removeItem(key(pathA));
    window.sessionStorage.removeItem(key(pathB));
  }
});

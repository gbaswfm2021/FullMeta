import '../../../tests/helpers/browser-dom.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';
import { readCheckedResultMesh } from '../js/mesh-artifact.js';

const schemaUrl = new URL('../fem.schema.json', import.meta.url);
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('GX-04 checked field keeps its fallback surface after checked-mesh failure and enables wires on retry', async () => {
  let reads = 0;
  const meshText = [
    'FULLMETA_MESH/2', 'V,0,0,0,0', 'V,1,1,0,0', 'V,2,0,1,0', 'Q,1,0,1,2,7', 'FULLMETA_MESH_DATA_END',
  ].join('\n');
  const app = await createApplicationPackage({
    schemaUrl,
    resolveArtifact: async (url, options) => {
      reads++;
      assert.equal(options.responseType, 'text');
      assert.equal(options.cache, 'no-store');
      if (reads === 1) throw new Error('temporary checked-mesh read failure');
      return meshText;
    },
  });
  const model = app.createModelDocument({ profileId: 'acoustic-2d', modelId: 'gx04_checked_mesh_retry', folder: 'projects/gx04_checked_mesh_retry' });
  const action = { id: 'pressure', name: 'Pressure', type: 'field', quantity: { type: 'fieldComponent', component: 'p', part: 'real' } };
  model.model.results = [action];
  const raw = { dimension: 2, frequencyHz: 3000, nodes: [[0, 0], [1, 0], [0, 1]], triangles: [[0, 1, 2]], fields: { p: { unit: 'Pa', real: [0, 1, 2] } } };
  const resolved = { modelFreshness: 'current', stationary: true, studyId: 'stationary', runId: 'run-1', caseIndex: 0,
    meshArtifact: { url: '/api/kernel/artifact?path=checked.mesh', path: 'checked.mesh', runId: 'run-1', caseIndex: 0 } };
  const makeState = () => app.resultPresentation.prepareField({ raw, resolved, action, model });
  const failedState = makeState();
  const context = {
    model, fieldPlotState: failedState, selectedPath: ['model', 'results', '0'],
    $: () => null,
    isResultPath: path => path?.[0] === 'model' && path?.[1] === 'results',
    valueAt: path => path?.[0] === 'model' && path?.[1] === 'results' ? model.model.results[Number(path[2])] : undefined,
    fieldPointLabel: () => 'Stationary', loadResultAction: async () => {}, drawPreview() {},
  };
  const scene = app.graphicsConsole.scenes.field;
  const availability = state => app.graphicsControlAvailability({ model, scene, inputs: { fieldData: state } });
  const draw = state => {
    const fills = [], strokes = [];
    const canvas = { getBoundingClientRect: () => ({ width: 640, height: 480 }), getContext: () => ctx, setAttribute() {} };
    const ctx = new Proxy({ canvas, fill() { fills.push(this.fillStyle); }, stroke() { strokes.push(this.strokeStyle); }, createLinearGradient: () => ({ addColorStop() {} }) },
      { get: (target, property) => target[property] ?? (() => {}) });
    return { scene: app.renderPreview({ model, previewCanvas: canvas, previewContext: ctx, activeApplicationPackage: app,
      activeGraphicsSceneId: 'field', graphicsSceneInputsFor: () => ({ fieldData: state }),
      graphicsVisibility: role => role === 'mesh' || role === 'edges' }), fills, strokes };
  };
  try {
    app.renderResultSettings(context);
    assert.equal(availability(failedState).edges.reason, 'Loading the checked result mesh…');
    await tick(); await tick();
    assert.equal(reads, 1);
    assert.deepEqual(availability(failedState).mesh, { disabled: false, reason: '' }, 'field cell topology still supports the filled mesh layer');
    assert.deepEqual(availability(failedState).edges, { disabled: true, reason: 'temporary checked-mesh read failure' }, 'only checked wires become unavailable');
    assert.equal(failedState.data.cells.length, 1, 'the checked field and its own topology remain ready after wire-artifact failure');
    const fallback = draw(failedState);
    assert.ok(fallback.scene.layers.includes('field'), 'the field layer stays rendered after the checked mesh wire artifact fails');
    assert.ok(fallback.fills.includes('rgba(129,153,175,0.13)'), 'the field cells supply a fallback surface fill');
    assert.ok(!fallback.strokes.includes('rgba(163,185,204,0.36)'), 'failed checked wires are not drawn');

    const retriedState = makeState();
    context.fieldPlotState = retriedState;
    app.renderResultSettings(context);
    assert.equal(availability(retriedState).edges.reason, 'Loading the checked result mesh…');
    await tick(); await tick();
    assert.equal(reads, 2);
    assert.deepEqual(availability(retriedState).edges, { disabled: false, reason: '' }, 'a later checked mesh response restores the wire layer');
    const restored = draw(retriedState);
    assert.ok(restored.scene.layers.includes('field'));
    assert.ok(restored.fills.includes('rgba(129,153,175,0.12)'), 'the checked mesh replaces the fallback surface');
    assert.ok(restored.strokes.includes('rgba(163,185,204,0.36)'), 'the recovered checked mesh provides wire edges');
  } finally {

  }
});


test('GX-04 checked mesh dimension mismatch is rejected and a matching dimension is accepted', async () => {
  const app = await createApplicationPackage({ schemaUrl });
  const model = app.createModelDocument({ profileId: 'acoustic-2d', modelId: 'gx04_checked_mesh_dimension', folder: 'projects/gx04_checked_mesh_dimension' });
  const action = { id: 'pressure', name: 'Pressure', type: 'field', quantity: { type: 'fieldComponent', component: 'p', part: 'real' } };
  const raw = { dimension: 2, frequencyHz: 3000, nodes: [[0, 0], [1, 0], [0, 1]], triangles: [[0, 1, 2]], fields: { p: { unit: 'Pa', real: [0, 1, 2] } } };
  const path = 'projects/gx04_checked_mesh_dimension/fem_runs/run-1/mesh.mesh';
  const resolved = { modelFreshness: 'current', stationary: true, studyId: 'stationary', runId: 'run-1', caseIndex: 0, meshArtifact: { url: '/api/kernel/artifact?path=mesh.mesh', path, runId: 'run-1', caseIndex: 0 } };
  const state = app.resultPresentation.prepareField({ raw, resolved, action, model });
  const volumeMesh = ['FULLMETA_MESH/1', 'V,0,0,0,0', 'V,1,1,0,0', 'V,2,0,1,0', 'V,3,0,0,1', 'T,1,0,1,2,3,1', 'FULLMETA_MESH_DATA_END'].join('\n');
  const surfaceMesh = ['FULLMETA_MESH/2', 'V,0,0,0,0', 'V,1,1,0,0', 'V,2,0,1,0', 'Q,1,0,1,2,1', 'FULLMETA_MESH_DATA_END'].join('\n');
  await assert.rejects(readCheckedResultMesh(state, async () => volumeMesh), new RegExp(path.replace(/[.*+?^{}()|[\]\\]/g, '\\$&') + ': mesh dimension differs from the checked field dimension\.'));
  assert.equal(state.data.dimension, 2, 'rejecting an incompatible overlay does not discard or rewrite the checked field');
  const mesh = await readCheckedResultMesh(state, async () => surfaceMesh);
  assert.equal(mesh.dimension, 2);
  assert.equal(mesh.surfaces.length, 1);
});

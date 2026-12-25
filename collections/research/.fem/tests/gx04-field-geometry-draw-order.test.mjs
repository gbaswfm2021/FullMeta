import '../../../tests/helpers/browser-dom.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const schemaUrl = new URL('../fem.schema.json', import.meta.url);

test('GX-04 field scene draws CAD outlines after the field surface', async () => {
  const app = await createApplicationPackage({ schemaUrl });
  const model = app.createModelDocument({ profileId: 'acoustic-2d', modelId: 'gx04_field_geometry_order', folder: 'projects/gx04_field_geometry_order' });
  model.model.geometry.features = [{
    id: 'domain', name: 'Domain', type: 'rectangle',
    position: [{ expression: '0', unit: 'm' }, { expression: '0', unit: 'm' }],
    size: [{ expression: '1', unit: 'm' }, { expression: '1', unit: 'm' }],
  }];
  const action = { id: 'pressure', name: 'Pressure', type: 'field', quantity: { type: 'fieldComponent', component: 'p', part: 'real' } };
  model.model.results = [action];
  const fieldData = app.resultPresentation.prepareField({
    raw: { dimension: 2, frequencyHz: 1000, nodes: [[0, 0], [1, 0], [0, 1]], triangles: [[0, 1, 2]], fields: { p: { unit: 'Pa', real: [0, 1, 2] } } },
    resolved: { modelFreshness: 'current', runId: 'gx04-field-geometry-order', studyId: 'harmonic', stationary: false, frequencyHz: 1000 },
    action, model,
  });
  const drawTrace = [];
  const canvas = { width: 0, height: 0, getBoundingClientRect: () => ({ width: 640, height: 480 }), setAttribute() {} };
  const context = new Proxy({
    canvas,
    fill() { drawTrace.push({ kind: 'fill', style: this.fillStyle }); },
    stroke() { drawTrace.push({ kind: 'stroke', style: this.strokeStyle }); },
    createLinearGradient: () => ({ addColorStop() {} }),
  }, { get: (target, property) => target[property] ?? (() => {}), set: (target, property, value) => { target[property] = value; return true; } });
  canvas.getContext = () => context;
  const result = app.renderPreview({
    model, previewCanvas: canvas, previewContext: context, activeApplicationPackage: app, activeGraphicsSceneId: 'field',
    graphicsSceneInputsFor: () => ({ fieldData }), graphicsVisibility: role => role === 'field' || role === 'geometry',
    fieldPointLabel: () => '1000 Hz',
  });

  assert.ok(result.layers.indexOf('field') >= 0 && result.layers.indexOf('geometry') > result.layers.indexOf('field'), 'field and CAD are separate composited scene layers in the expected order');
  const fieldFill = drawTrace.findIndex(call => call.kind === 'fill' && call.style !== '#0c141e');
  const geometryOutline = drawTrace.findIndex(call => call.kind === 'stroke' && call.style === '#8ea4b7');
  assert.ok(fieldFill >= 0, 'the field surface contributes filled canvas calls');
  assert.ok(geometryOutline > fieldFill, 'CAD outlines are painted after the field fill and remain visible on top');
});

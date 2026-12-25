import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const schemaUrl = new URL('../fem.schema.json', import.meta.url);

test('G2-07 canonical and permuted 2D artifacts produce the same FEM preview draw trace', async () => {
  const app = await createApplicationPackage({ schemaUrl });
  const model = app.createModelDocument({ profileId: 'acoustic-2d', modelId: 'g207_render_equivalence', folder: 'projects/g207_render_equivalence' });
  model.model.study = [{ id: 'harmonic', name: 'Harmonic', type: 'frequencyDomain' }];
  const action = { id: 'pressure', name: 'Pressure', type: 'field', quantity: { type: 'fieldComponent', component: 'p', part: 'real' } };
  model.model.results = [action];
  const canonical = {
    dimension: 2, frequencyHz: 3000,
    nodes: [[0, 0, 0], [2, 0, 0], [0, 1, 0]], triangles: [[0, 1, 2]],
    fields: { p: { unit: 'Pa', real: [1, 2, 3] } },
  };
  const permuted = {
    ...canonical, coordinateOrder: ['y', 'z', 'x'], origin: [3, 0, -4],
    nodes: canonical.nodes.map(([x, y, z]) => [y - 3, z, x + 4]),
  };
  const render = raw => {
    const state = app.resultPresentation.prepareField({ raw,
      resolved: { modelFreshness: 'current', runId: 'same-run', studyId: 'harmonic', studyName: 'Harmonic', stationary: false },
      action, model,
    });
    const trace = [];
    const canvas = { width: 0, height: 0, getBoundingClientRect: () => ({ width: 640, height: 480 }), setAttribute() {} };
    const context = new Proxy({ canvas,
      fill() { trace.push(['fill', this.fillStyle]); },
      stroke() { trace.push(['stroke', this.strokeStyle, this.lineWidth]); },
      createLinearGradient: () => ({ addColorStop() {} }),
    }, { get: (target, property) => target[property] ?? (() => {}), set: (target, property, value) => { target[property] = value; return true; } });
    canvas.getContext = () => context;
    const view = app.renderPreview({ model, previewCanvas: canvas, previewContext: context, activeApplicationPackage: app,
      activeGraphicsSceneId: 'field', selectedPath: ['model', 'results', 0],
      graphicsSceneInputsFor: () => ({ fieldData: state }), graphicsVisibility: role => role === 'field',
      fieldPointLabel: () => '3000 Hz',
    });
    return { layers: view.layers, trace };
  };

  const expected = render(canonical);
  const actual = render(permuted);
  assert.deepEqual(actual, expected, 'solver-axis permutation and origin must not change the FEM canvas draw result');
  assert.ok(expected.layers.includes('field'));
  assert.ok(expected.trace.some(([kind]) => kind === 'fill'), 'the preview draws the field surface, not only normalized metadata');
});

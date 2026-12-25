import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';
import { activeModelSchema } from '../schema-documents.js';
import { normalizeFieldArtifact } from '../js/result-adapters.js';
import { prepareFieldSurfaces } from '../ui/field-surfaces.js';

test('G2-07 2D adapter maps a permuted 3D solver frame back to the same rendered section', async () => {
  const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });
  const { schema: modelSchema } = activeModelSchema();
  const model = app.createModelDocument({ profileId: 'acoustic-2d', modelId: 'G207PermutedFrame', folder: 'projects/G207PermutedFrame' });
  model.model.physics.formulation = 'pressure';
  model.model.study = [{ id: 'harmonic', name: 'Harmonic', type: 'frequencyDomain' }];
  const action = { id: 'pressure', type: 'field', quantity: { type: 'fieldComponent', component: 'p', part: 'real' } };
  const canonical = {
    dimension: 2, frequencyHz: 3000,
    nodes: [[0, 0, 0], [2, 0, 0], [0, 1, 0]], triangles: [[0, 1, 2]],
    fields: { p: { unit: 'Pa', real: [1, 2, 3] } },
  };
  // Solver coordinates are ordered [y,z,x]. The saved origin maps this local
  // frame back to model coordinates while leaving the section on model z=0.
  const permuted = {
    ...canonical, coordinateOrder: ['y', 'z', 'x'], origin: [3, 0, -4],
    nodes: canonical.nodes.map(([x, y, z]) => [y - 3, z, x + 4]),
  };
  const normalize = raw => normalizeFieldArtifact(raw, {
    model, modelSchema, action, artifactPath: 'spec-derived/G2-07/permuted-2d.json',
  });
  const canonicalData = normalize(canonical);
  const permutedData = normalize(permuted);
  assert.equal(permutedData.dimension, 2);
  assert.deepEqual(permutedData.nodes, canonicalData.nodes);
  assert.deepEqual(permutedData.cells, canonicalData.cells);
  assert.deepEqual(permutedData.fields.p, canonicalData.fields.p);
  assert.deepEqual(prepareFieldSurfaces(permutedData, action), prepareFieldSurfaces(canonicalData, action));
});

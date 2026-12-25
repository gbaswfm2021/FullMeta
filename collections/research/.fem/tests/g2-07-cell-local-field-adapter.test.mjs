import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';
import { activeModelSchema } from '../schema-documents.js';
import { normalizeFieldArtifact } from '../js/result-adapters.js';
import { prepareFieldSurfaces } from '../ui/field-surfaces.js';

test('G2-07 preserves cell-local field values on shared nodes through normalization and rendering', async () => {
  const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });
  const { schema: modelSchema } = activeModelSchema();
  const model = app.createModelDocument({ profileId: 'acoustic-2d', modelId: 'G207CellLocalField', folder: 'projects/G207CellLocalField' });
  model.model.study = [{ id: 'harmonic', name: 'Harmonic', type: 'frequencyDomain' }];
  const action = { id: 'pressure', type: 'field', quantity: { type: 'fieldComponent', component: 'p', part: 'real' } };
  const raw = {
    dimension: 2, frequencyHz: 3000,
    nodes: [[0, 0], [1, 0], [0, 1], [1, 1]],
    triangles: [[0, 1, 2], [1, 3, 2]],
    // Deliberately discontinuous values at shared nodes 1 and 2.
    cellFields: { p: { unit: 'Pa', real: [[1, 2, 3], [20, 4, 5]] } },
  };
  const data = normalizeFieldArtifact(raw, {
    model, modelSchema, action, artifactPath: 'spec-derived/G2-07/cell-local-pressure.json',
  });
  const prepared = prepareFieldSurfaces(data, action);
  assert.equal(data.fields.p, undefined);
  assert.deepEqual(data.cellFields.p.real, [[1, 2, 3], [20, 4, 5]]);
  assert.equal(prepared.surfaces.length, 2);
  assert.deepEqual(prepared.surfaces.map(surface => surface.vertices.map(vertex => vertex.value)), [[1, 2, 3], [20, 4, 5]]);
  assert.notEqual(prepared.surfaces[0].vertices[1].value, prepared.surfaces[1].vertices[0].value,
    'the same global node may carry distinct local values on adjacent cells');
});

test('stationary displacement fields do not require a harmonic frequency', async () => {
  const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });
  const { schema: modelSchema } = activeModelSchema();
  const model = app.createModelDocument({ profileId: 'elastic-3d', modelId: 'StationaryField', folder: 'projects/StationaryField' });
  model.model.study = [{ id: 'static', type: 'stationary' }];
  model.model.physics.frequency = { expression: '1', unit: 'Hz' };
  const action = { id: 'lift', type: 'field', quantity: { type: 'fieldComponent', component: 'uz', part: 'real' }, deformationScale: 1 };
  const component = real => ({ unit: 'm', real });
  const raw = { dimension: 3, nodes: [[0,0,0],[1,0,0],[0,1,0],[0,0,1]], tetrahedra: [[0,1,2,3]],
    fields: { ux: component([0,0,0,0]), uy: component([0,0,0,0]), uz: component([0,0,0,0.1]) } };
  const data = normalizeFieldArtifact(raw, { model, modelSchema, action, resolved: { studyId:'static', stationary:true }, artifactPath:'stationary.json' });
  assert.equal(data.stationary, true);
  assert.equal(data.frequencyHz, undefined);
  assert.deepEqual(prepareFieldSurfaces(data, action).displayNodes[3], [0,0,1.1]);
});

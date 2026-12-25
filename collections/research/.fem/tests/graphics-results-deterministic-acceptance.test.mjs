import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';
import { activeModelSchema } from '../schema-documents.js';
import { normalizeFieldArtifact } from '../js/result-adapters.js';
import { fieldChoiceRecords } from '../js/field-choices.js';
import { fieldColorRange, fieldQuantityLabel, prepareFieldSurfaces, resolveCutPlanes } from '../ui/field-surfaces.js';
import { meshPreviewSurfaces, parseMeshArtifact } from '../js/mesh-artifact.js';
import { meshPrimitives } from '../ui/geometry-scene.js';
import { drawColorbar } from '@fullmeta/graphics/colorbar/runtime.js';
import { drawSceneView } from '@fullmeta/graphics/scene-view/runtime.js';
import { fieldColor } from '@fullmeta/module/shared/plots/field-color.js';

const schemaUrl = new URL('../fem.schema.json', import.meta.url);

test('GX-08 exposes only sampled/eligible field quantities and keeps 2D fields uncut', async () => {
  const app = await createApplicationPackage({ schemaUrl });
  const { schema: activeSchema } = activeModelSchema();
  const modelSchema = structuredClone(activeSchema);
  const scenario = modelSchema.$defs.femProfiles['acoustic-2d']['x-fem-scenario'];
  const catalog = scenario.fields.formulations.pressure;
  catalog.derivedFieldVariables.push(
    { symbol: 'specZeroZ', unit: 'm/s', zeroInDimensions: [2] },
    { symbol: 'specNoSamples', unit: 'm/s' },
  );
  scenario.materials.properties.push({ symbol: 'specHiddenMaterial', unit: '1', plottable: false });

  const model = app.createModelDocument({ profileId: 'acoustic-2d', modelId: 'Gx08Deterministic', folder: 'projects/Gx08Deterministic' });
  model.model.study = [{ id: 'harmonic', name: 'Harmonic', type: 'frequencyDomain' }];
  model.model.physics.frequency = { expression: '3000', unit: 'Hz' };
  model.model.pointwiseVariables = [{ id: 'twiceP', name: 'Twice pressure', symbol: 'twiceP', expression: '2*p', unit: 'Pa' }];
  const action = { id: 'field', name: 'Pressure field', type: 'field', quantity: { type: 'fieldComponent', component: 'p', part: 'real' } };
  model.model.results = [action];
  const raw = {
    dimension: 2, frequencyHz: 3000,
    nodes: [[0, 0], [1, 0], [0, 1]], triangles: [[0, 1, 2]],
    fields: {
      p: { unit: 'Pa', real: [1, 2, 3], imag: [0.5, 1, 1.5] },
      // Even a stored, all-zero sample is excluded when the scenario declares
      // this component zero throughout the active dimension.
      specZeroZ: { unit: 'm/s', real: [0, 0, 0] },
    },
  };
  const checked = normalizeFieldArtifact(raw, {
    model, modelSchema, action,
    resolved: { studyId: 'harmonic', runId: 'spec-gx08', modelFreshness: 'current', fieldEvaluation: { definitions: model.model.pointwiseVariables, parameters: {} } },
    artifactPath: 'spec-derived/GX-08/pressure.json',
  });
  const choices = fieldChoiceRecords({
    source: { path: ['fieldQuantities'] }, model, modelSchema, settingsDraft: action,
    state: { isCurrent: true, actionId: 'field', data: checked },
  });

  assert.deepEqual(choices.slice(0, 3).map(choice => choice.label), ['Re(p)', 'Im(p)', '|p|']);
  assert(!choices.some(choice => ['specZeroZ', 'specHiddenMaterial'].includes(choice.value.component)));
  const missing = choices.filter(choice => choice.value.component === 'specNoSamples');
  assert.equal(missing.length, 3);
  assert(missing.every(choice => choice.disabled && choice.reason.includes('no values')));
  assert(choices.some(choice => choice.label === 'Re(twiceP)' && !choice.disabled));
  assert.deepEqual(checked.fields.twiceP.real, [2, 4, 6]);
  const surface = prepareFieldSurfaces(checked, action);
  assert.deepEqual(surface.cutPlanes, {});
  assert.equal(surface.surfaces.length, 1);
  assert.deepEqual(surface.surfaces[0].faces, [[0, 1, 2]]);
});

test('GX-09 normalizes checked source metadata and omits absent optional metadata', async () => {
  await createApplicationPackage({ schemaUrl });
  const { schema: modelSchema } = activeModelSchema();
  const model = {
    scenario: { profileId: 'thermal-3d', dimension: 3 },
    model: { physics: { formulation: 'T' }, study: [{ id: 'stationary', type: 'stationary' }] },
  };
  const action = { id: 'temperature', type: 'field', quantity: { type: 'fieldComponent', component: 'T', part: 'real' } };
  const raw = {
    nodes: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]],
    tetrahedra: [[0, 1, 2, 3]],
    fields: { T: { unit: 'K', real: [300, 301, 302, 303] } },
    studyId: 'stationary', runId: 'run-gx09', solver: 'spec-solver', relativeResidual: 1e-12,
    discretization: { fieldFormulation: 'T', elementOrder: 1 }, unknowns: 4,
  };
  const normalize = artifact => normalizeFieldArtifact(artifact, {
    model, modelSchema, action, artifactPath: 'spec-derived/GX-09/temperature.json',
    resolved: { stationary: true, studyId: 'stationary', runId: 'run-gx09' },
  });
  const checked = normalize(raw);
  assert.equal(checked.stationary, true);
  assert.equal(checked.nodes.length, 4);
  assert.equal(checked.cells.length, 1);
  assert.equal(checked.studyId, 'stationary');
  assert.equal(checked.runId, 'run-gx09');
  assert.equal(checked.solver, 'spec-solver');
  assert.equal(checked.relativeResidual, 1e-12);
  assert.deepEqual(checked.discretization, { fieldFormulation: 'T', elementOrder: 1 });
  assert.equal(checked.unknowns, 4);

  const withoutOptional = normalize(Object.fromEntries(Object.entries(raw).filter(([key]) => !['solver', 'relativeResidual', 'discretization', 'unknowns'].includes(key))));
  for (const key of ['solver', 'relativeResidual', 'discretization', 'unknowns', 'linearSolveResidual'])
    assert.equal(Object.hasOwn(withoutOptional, key), false, `${key} should be absent when the checked artifact omits it`);
});

test('GX-10 cuts the specified tetrahedron identically after coordinate permutation and origin shift', async () => {
  await createApplicationPackage({ schemaUrl });
  const { schema: modelSchema } = activeModelSchema();
  const model = { scenario: { profileId: 'thermal-3d', dimension: 3 }, model: { physics: { formulation: 'T' }, study: [{ id: 'stationary', type: 'stationary' }] } };
  const action = { quantity: { component: 'T', part: 'real' }, cutPlanePositions: { x: { mode: 'explicitValues', coordinate: { expression: '1000', unit: 'mm' } } } };
  const artifact = JSON.parse(readFileSync(new URL('./fixtures/gx10-tetrahedral-field.json', import.meta.url), 'utf8'));
  const normalize = input => normalizeFieldArtifact(input, { model, modelSchema, action, artifactPath: 'spec-derived/GX-10/field.json', resolved: { stationary: true, studyId: 'stationary', runId: 'spec-gx10' } });
  const canonical = normalize(artifact);
  const surface = prepareFieldSurfaces(canonical, action);
  const xCut = surface.byAxis.x[0];
  const corners = xCut.vertices.map(({ position, value }) => [...position, value]).sort((a, b) => a[1] - b[1] || a[2] - b[2]);
  assert.equal(xCut.faces.length, 2);
  assert.deepEqual(corners, [[1, 0, 0, 1], [1, 0, 0.5, 2.5], [1, 0.5, 0, 2], [1, 0.5, 0.5, 3.5]]);
  assert.deepEqual(Object.values(surface.cutPlanes).map(plane => plane.coordinate), [1, 0.5, 0.5]);

  const transformed = normalize({
    ...artifact, coordinateOrder: ['y', 'z', 'x'], origin: [3, -4, 5],
    nodes: artifact.nodes.map(([x, y, z]) => [y - 3, z + 4, x - 5]),
  });
  assert.deepEqual(prepareFieldSurfaces(transformed, action), surface);
  assert.throws(() => resolveCutPlanes(canonical, { x: { mode: 'explicitValues', coordinate: { expression: '2500', unit: 'mm' } } }), /X cut plane: coordinate 2\.5 m is outside \[0, 2\] m/);
});

test('GX-11 computes percentiles over expanded triangle corners and labels the same color range', () => {
  const fan = (values, faces) => ({ vertices: values.map(value => ({ value })), faces });
  const occurrenceValues = Array.from({ length: 201 }, (_, index) => index);
  const occurrenceFaces = Array.from({ length: 67 }, (_, index) => [3 * index, 3 * index + 1, 3 * index + 2]);
  assert.deepEqual(fieldColorRange([fan(occurrenceValues, occurrenceFaces)], 'magnitude'), [0, 197]);
  assert.deepEqual(fieldColorRange([fan(occurrenceValues, occurrenceFaces)], 'real'), [4, 196]);
  assert.deepEqual(fieldColorRange([fan(occurrenceValues, occurrenceFaces)], 'imaginary'), [4, 196]);

  const shared = fan([0, 2, 3, 4, 5, 6, 90, 100],
    Array.from({ length: 40 }, (_, index) => [0, 1 + index % 5, 1 + (index + 1) % 5]).concat([[0, 6, 7]]));
  const expanded = shared.faces.flatMap(face => face.map(index => shared.vertices[index].value)).sort((a, b) => a - b);
  const expectedOccurrenceRange = [expanded[Math.floor(.02 * (expanded.length - 1))], expanded[Math.floor(.98 * (expanded.length - 1))]];
  const unique = [...new Set(expanded)].sort((a, b) => a - b);
  const uniqueRange = [unique[Math.floor(.02 * (unique.length - 1))], unique[Math.floor(.98 * (unique.length - 1))]];
  assert.deepEqual(fieldColorRange([shared], 'real'), expectedOccurrenceRange);
  assert.notDeepEqual(expectedOccurrenceRange, uniqueRange, 'the unequal-valence shared corner must distinguish occurrence weighting from vertex deduplication');
  assert.deepEqual(fieldColorRange([fan([5, 5, 5], [[0, 1, 2]])], 'real'), [5, 6]);
  const pressureRoundoff = [1 - 8.46e-14, 1, 1 + 8.46e-14];
  const [pressureMin, pressureMax] = fieldColorRange([fan(pressureRoundoff, [[0, 1, 2]])], 'real');
  assert.equal(pressureMin.toFixed(2), '0.99');
  assert.equal(pressureMax.toFixed(2), '1.01');

  const colors = [], labels = [];
  const context = {
    createLinearGradient() { return { addColorStop(position, color) { colors.push({ position, color }); } }; },
    fillRect() {}, strokeRect() {}, save() {}, translate() {}, rotate() {}, restore() {}, fillText(text) { labels.push(text); },
  };
  const range = [5, 6], quantity = { component: 'T', part: 'real' };
  drawColorbar({ context, width: 900, height: 500, range, label: fieldQuantityLabel(quantity), units: 'K', color: fieldColor });
  assert.deepEqual(labels, [6, 5, 'Re(T) (K)']);
  assert.equal(colors.length, 21);
  assert.equal(colors[0].color, fieldColor(5, range));
  assert.equal(colors.at(-1).color, fieldColor(6, range));
});

test('GX-16 preserves tagged face order/styles and uses one stable paint subset for fill and edges', () => {
  const volume = parseMeshArtifact(`FULLMETA_MESH/1
V,0,0,0,0
V,1,1,0,0
V,2,0,1,0
V,3,0,0,1
V,4,0,0,-1
T,1,0,1,2,3,1
T,2,0,1,2,4,2
F,1,0,1,3,3
I,1,0,1,2,1,2
FULLMETA_MESH_DATA_END`);
  assert.deepEqual(volume.surfaces.map(({ nodes, kind, tag }) => [nodes, kind, tag]), [
    [[0, 1, 3], 'boundary', 3], [[0, 1, 2], 'interface', 1], [[0, 2, 3], 'exterior', 1],
    [[1, 2, 3], 'exterior', 1], [[0, 1, 4], 'exterior', 2], [[0, 2, 4], 'exterior', 2], [[1, 2, 4], 'exterior', 2],
  ]);
  const surface = parseMeshArtifact(`FULLMETA_MESH/2
V,0,0,0,0
V,1,1,0,0
V,2,0,1,0
V,3,1,1,0
Q,9,0,1,2,-2
Q,4,1,3,2,5
FULLMETA_MESH_DATA_END`);
  assert.deepEqual(surface.surfaces.map(({ id, tag, nodes }) => [id, tag, nodes]), [[9, -2, [0, 1, 2]], [4, 5, [1, 3, 2]]]);

  const capture = (mesh, opts) => {
    const calls = [];
    const context = {
      canvas: { getBoundingClientRect: () => ({ width: 900, height: 500 }) },
      clearRect() {}, fillRect() {}, save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
      fill() { calls.push(['fill', this.fillStyle]); }, stroke() { calls.push(['stroke', this.strokeStyle, this.lineWidth]); },
    };
    drawSceneView({ context, scene: { dimension: mesh.dimension, primitives: meshPrimitives(mesh, opts) }, project: point => point });
    return calls;
  };
  const tagStyle = tag => [`hsla(${tag * 47},70%,55%,0.10)`, `hsla(${tag * 47},75%,65%,0.55)`];
  const interfaceStyle = ['rgba(72,215,178,0.12)', 'rgba(72,215,178,0.72)'];
  const neutral = ['rgba(129,153,175,0.12)', 'rgba(163,185,204,0.36)'];
  const expected = (styles, edges = true) => styles.flatMap(([fill, stroke]) => [['fill', fill], ...(edges ? [['stroke', stroke, .7]] : [])]);
  assert.deepEqual(capture(volume, { edges: true }), expected([tagStyle(2), tagStyle(2), tagStyle(2), interfaceStyle, tagStyle(3), tagStyle(1), tagStyle(1)]));
  assert.deepEqual(capture(surface, { edges: true }), expected([tagStyle(2), tagStyle(5)]));
  for (const mesh of [volume, surface]) for (const edges of [true, false])
    assert.deepEqual(capture(mesh, { edges, field: true }), expected(mesh.surfaces.map(() => neutral), edges));

  const large = { ...surface, surfaces: Array.from({ length: 18001 }, (_, index) => ({ ...surface.surfaces[index % 2], index })) };
  const sampled = meshPreviewSurfaces(large);
  assert.equal(sampled.total, 18001);
  assert.equal(sampled.stride, 2);
  assert.deepEqual(sampled.surfaces.map(face => face.index), Array.from({ length: 9001 }, (_, index) => index * 2));
  for (const edges of [true, false]) {
    const painted = capture({ ...large, surfaces: sampled.surfaces }, { edges });
    assert.equal(painted.filter(call => call[0] === 'fill').length, 9001);
    assert.equal(painted.filter(call => call[0] === 'stroke').length, edges ? 9001 : 0);
  }
});

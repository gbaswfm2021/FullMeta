// G0-02 shared selection-consumer case: mesh-size controls reject point selections in 2D and 3D.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const crate = path.resolve(__dirname, '..');
const app = path.resolve(crate, '..');
const workspace = path.resolve(app, '../..');
const executable = process.env.FULLMETA_FEM_EXE || path.join(app, '.runtime/x86_64-pc-windows-gnu/release/fullmeta-fem.exe');
const env = { ...process.env, FULLMETA_ROOT: workspace, FULLMETA_MODEL_SCHEMA_FILE: path.join(app, 'fem.schema.json') };
for (const key of ['FULLMETA_CORE_DLL', 'FULLMETA_MODEL_DLL', 'FULLMETA_CONTRACTS_DLL']) delete env[key];
if (process.env.FULLMETA_FEM_EXE) for (const [key, file] of [['FULLMETA_CORE_DLL', 'fullmeta_core.dll'], ['FULLMETA_MODEL_DLL', 'fullmeta_model.dll'], ['FULLMETA_CONTRACTS_DLL', 'fullmeta_operation_contracts.dll']]) {
  const candidate = path.join(path.dirname(executable), file);
  if (fs.existsSync(candidate)) env[key] = candidate;
}
const registry = JSON.parse(fs.readFileSync(path.join(crate, 'src/scenarios/registry.json'), 'utf8'));
const q = (expression, unit = 'm') => ({ expression: String(expression), unit });
const contracts = new Map();
for (const profileId of ['acoustic-2d', 'acoustic-3d']) {
  const entry = registry.packages.find(item => item.id === profileId);
  contracts.set(profileId, JSON.parse(fs.readFileSync(path.join(crate, 'src/scenarios', entry.file), 'utf8')).schemaDocument['x-fem-scenario']);
}
let createModelDocument;

test('mesh-size control selection references reject point entities and clear after repair in 2D and 3D', async t => {
  ({ createModelDocument } = await import(pathToFileURL(path.join(app, 'js/project-factory.js')).href));
  const outcomes = [];
  for (const [profileId, dimension] of [['acoustic-2d', 2], ['acoustic-3d', 3]]) {
    const scenario = contracts.get(profileId);
    const featureId = dimension === 2 ? 'plate' : 'solid';
    const feature = dimension === 2
      ? { id: featureId, name: 'Plate', type: 'rectangle', position: [q(0), q(0)], size: [q(1), q(1)] }
      : { id: featureId, name: 'Solid', type: 'box', position: [q(0), q(0), q(0)], size: [q(1), q(1), q(1)] };
    const model = createModelDocument({ modelId: `G002MeshControlPoint${dimension}D`, profileId, folder: 'projects/acceptance' }, {
      applicationId: 'fem', schemaPath: 'applications/fem/fem.schema.json', profiles: {
        [profileId]: { ...scenario.profile, elementFamily: dimension === 2 ? 'triangle' : 'tetrahedron',
          formulation: scenario.profile.formulations[0], starterDefaults: scenario.starterDefaults },
      },
    });
    model.model.geometry.features = [feature];
    model.model.geometry.tolerance = q(1e-7);
    model.model.selections = [
      { id: 'domain', name: 'Domain', entity: 'domain', addresses: [{ membership: { [featureId]: 'inside' } }] },
      { id: 'point', name: 'Point', entity: 'point', addresses: [{ membership: { [featureId]: 'boundary' } }] },
      { id: 'boundary', name: 'Boundary', entity: 'boundary', addresses: [{ membership: { [featureId]: 'boundary' } }] },
    ];
    const material = { id: 'material', name: 'Material', selectionId: 'domain' };
    for (const property of scenario.materials.properties) material[property.key] = structuredClone(property.default);
    model.model.materials = [material];
    model.model.physics.domainSelectionIds = ['domain'];
    model.model.mesh.elementFamily = dimension === 2 ? 'triangle' : 'tetrahedron';
    model.model.mesh.meshSizeControls = [{ id: 'control', name: 'Control', selectionId: 'point', size: q(0.005) }];

    const badInput = structuredClone(model);
    const source = JSON.stringify(badInput);
    const badRun = spawnSync(executable, ['--validate', '-'], { cwd: workspace, env, encoding: 'utf8', input: source, timeout: 120000, windowsHide: true });
    assert.ifError(badRun.error);
    assert.ok(badRun.status === 0 || badRun.status === 1, `unexpected native validation exit ${badRun.status}: ${badRun.stderr}`);
    const bad = JSON.parse(badRun.stdout);
    const expected = `$.model.selections[1].entity: A ${dimension}D mesh control target must be a ${dimension === 2 ? 'domain or boundary' : 'domain, boundary, or edge'} selection.`;
    assert.equal(bad.valid, false, `${profileId} must reject a point entity used as a mesh-size target`);
    assert.deepEqual(bad.errors, [expected], `${profileId} reports the precise cross-reference eligibility diagnostic`);

    model.model.mesh.meshSizeControls[0].selectionId = 'boundary';
    const repairedRun = spawnSync(executable, ['--validate', '-'], { cwd: workspace, env, encoding: 'utf8', input: JSON.stringify(model), timeout: 120000, windowsHide: true });
    assert.ifError(repairedRun.error);
    assert.equal(repairedRun.status, 0, `${profileId} repaired model validation failed: ${repairedRun.stderr}\n${repairedRun.stdout}`);
    const repaired = JSON.parse(repairedRun.stdout);
    assert.equal(repaired.valid, true);
    assert.deepEqual(repaired.errors, []);
    outcomes.push({ profileId, dimension, rejectedEntity: 'point', repairedEntity: 'boundary', expectedDiagnostic: expected, input: badInput, rejected: bad, repairedInput: model, repaired });
  }
  assert.equal(outcomes.length, 2);
  const artifactDir = process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR;
  if (artifactDir) {
    fs.mkdirSync(artifactDir, { recursive: true });
    fs.writeFileSync(path.join(artifactDir, 'matrix.json'), `${JSON.stringify(outcomes, null, 2)}\n`);
  }
});




// G0-02 current native validation parity for a construction surface in a 3D domain group.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');

const crate = path.resolve(__dirname, '..');
const app = path.resolve(crate, '..');
const workspace = path.resolve(app, '../..');
const executable = process.env.FULLMETA_FEM_EXE
  || path.join(crate, 'target/fem-local-bundle/x86_64-pc-windows-gnu/release/fullmeta-fem.exe');
const env = { ...process.env, FULLMETA_ROOT: workspace, FULLMETA_MODEL_SCHEMA_FILE: path.join(app, 'fem.schema.json') };
for (const key of ['FULLMETA_CORE_DLL', 'FULLMETA_MODEL_DLL', 'FULLMETA_CONTRACTS_DLL']) delete env[key];
if (process.env.FULLMETA_FEM_EXE) {
  for (const [key, file] of [['FULLMETA_CORE_DLL', 'fullmeta_core.dll'], ['FULLMETA_MODEL_DLL', 'fullmeta_model.dll'], ['FULLMETA_CONTRACTS_DLL', 'fullmeta_operation_contracts.dll']]) {
    const candidate = path.join(path.dirname(executable), file);
    if (fs.existsSync(candidate)) env[key] = candidate;
  }
}

const registry = JSON.parse(fs.readFileSync(path.join(crate, 'src/scenarios/registry.json'), 'utf8'));
const registration = registry.packages.find(item => item.id === 'acoustic-3d');
const scenario = JSON.parse(fs.readFileSync(path.join(crate, 'src/scenarios', registration.file), 'utf8')).schemaDocument['x-fem-scenario'];
const q = expression => ({ expression: String(expression), unit: 'm' });

function validate(model) {
  const result = spawnSync(executable, ['--validate', '-'], {
    cwd: workspace,
    env,
    input: JSON.stringify(model),
    encoding: 'utf8',
    timeout: 120000,
    windowsHide: true,
  });
  assert.ifError(result.error);
  assert.ok([0, 1].includes(result.status), `${result.stderr}\n${result.stdout}`);
  return { document: JSON.parse(result.stdout), exitStatus: result.status };
}

test('native validator rejects a 3D construction surface child in a domain Union and accepts a volume-child repair', async () => {
  const { createModelDocument } = await import(pathToFileURL(path.join(app, 'js/project-factory.js')).href);
  const profileId = 'acoustic-3d';
  const model = createModelDocument({
    modelId: 'G002NativeConstructionSurfaceChild3D',
    profileId,
    folder: 'projects/G002NativeConstructionSurfaceChild3D',
  }, {
    applicationId: 'fem', schemaPath: 'applications/fem/fem.schema.json',
    profiles: {
      [profileId]: {
        ...scenario.profile, elementFamily: 'tetrahedron', formulation: scenario.profile.formulations[0],
        starterDefaults: scenario.starterDefaults,
      },
    },
  });
  const child = (id, type) => type === 'diskSurface'
    ? { id, name: id, type, center: [q(0), q(0), q(0)], normal: [0, 0, 1], radius: q(0.5) }
    : { id, name: id, type: 'box', position: [q(0), q(0), q(0)], size: [q(1), q(1), q(1)] };
  model.model.geometry.tolerance = q(1e-7);
  model.model.geometry.features = [{
    id: 'assembly', name: 'Volume union', type: 'union',
    features: [child('first', 'box'), child('second', 'box')],
  }];
  model.model.selections = [{
    id: 'domain', name: 'Domain', entity: 'domain',
    addresses: [{ membership: { assembly: 'inside' } }],
  }];
  const material = { id: 'material', name: 'Material', selectionId: 'domain' };
  for (const property of scenario.materials.properties) material[property.key] = structuredClone(property.default);
  model.model.materials = [material];
  model.model.physics.domainSelectionIds = ['domain'];
  model.model.physics.formulation = scenario.profile.formulations[0];
  model.model.physics.frequency = { expression: '100', unit: 'Hz' };
  model.model.mesh.elementFamily = 'tetrahedron';
  model.model.mesh.minSize = q(0.2);
  model.model.mesh.maxSize = q(0.35);

  const invalid = structuredClone(model);
  invalid.model.geometry.features[0].features[0] = child('constructionDisk', 'diskSurface');
  const rejected = validate(invalid);
  const expected = '$.model.geometry.features[0].features[0].type: Construction geometry cannot be a child of a domain group.';
  assert.equal(rejected.exitStatus, 1, 'native CLI returns failure status for an invalid model');
  assert.equal(rejected.document.valid, false, 'native validation rejects the construction surface child');
  assert.deepEqual(rejected.document.errors, [expected], 'only the expected child-type diagnostic is emitted');

  const repaired = structuredClone(invalid);
  repaired.model.geometry.features[0].features[0] = child('replacementVolume', 'box');
  const accepted = validate(repaired);
  assert.equal(accepted.exitStatus, 0, 'native CLI succeeds for the repaired model');
  assert.equal(accepted.document.valid, true, JSON.stringify(accepted.document));
  assert.deepEqual(accepted.document.errors, [], 'replacing the child with a volume primitive clears the exact error');
});

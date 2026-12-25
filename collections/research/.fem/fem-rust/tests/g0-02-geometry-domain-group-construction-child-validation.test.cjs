// G0-02 current native validation parity for a 2D construction child in a domain group.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {spawnSync} = require('node:child_process');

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
const registration = registry.packages.find(item => item.id === 'acoustic-2d');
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

test('native validator rejects a 2D construction child in a domain Union and accepts a domain-child repair', async () => {
  const { createModelDocument } = await import(pathToFileURL(path.join(app, 'js/project-factory.js')).href);
  const profileId = 'acoustic-2d';
  const model = createModelDocument({
    modelId: 'G002NativeConstructionChildRule', profileId, folder: 'projects/G002NativeConstructionChildRule',
  }, {
    applicationId: 'fem', schemaPath: 'applications/fem/fem.schema.json',
    profiles: {
      [profileId]: {
        ...scenario.profile, elementFamily: 'triangle', formulation: scenario.profile.formulations[0],
        starterDefaults: scenario.starterDefaults,
      },
    },
  });
  const child = (id, type) => type === 'lineSegment'
    ? { id, name: id, type, start: [q(0), q(0)], end: [q(1), q(0)] }
    : { id, name: id, type: 'rectangle', position: [q(0), q(0)], size: [q(1), q(1)] };
  const makeValidBase = () => {
    model.model.geometry.tolerance = q(1e-7);
    model.model.geometry.features = [{
      id: 'assembly', name: 'Domain union', type: 'union',
      features: [child('first', 'rectangle'), child('second', 'rectangle')],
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
    model.model.mesh.elementFamily = 'triangle';
    model.model.mesh.minSize = q(0.1);
    model.model.mesh.maxSize = q(0.2);
  };

  makeValidBase();
  const invalid = structuredClone(model);
  invalid.model.geometry.features[0].features[0] = child('constructionLine', 'lineSegment');
  const rejected = validate(invalid);
  const expected = '$.model.geometry.features[0].features[0].type: Construction geometry cannot be a child of a domain group.';
  assert.equal(rejected.exitStatus, 1, 'native CLI returns failure status for an invalid model');
  assert.equal(rejected.document.valid, false, 'native validation rejects the authored construction child');
  assert.deepEqual(rejected.document.errors, [expected], 'only the expected child-type diagnostic is emitted');

  const repaired = structuredClone(invalid);
  repaired.model.geometry.features[0].features[0] = child('replacementDomain', 'rectangle');
  const accepted = validate(repaired);
  assert.equal(accepted.exitStatus, 0, 'native CLI succeeds for the repaired model');
  assert.equal(accepted.document.valid, true, JSON.stringify(accepted.document));
  assert.deepEqual(accepted.document.errors, [], 'replacing the child with a domain primitive clears the exact error');
});

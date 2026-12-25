// G0-02 native --validate reference guard for scenario-declared domain sources.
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
const q = (expression, unit) => ({ expression: String(expression), unit });

function validate(document, profileId, state) {
  const result = spawnSync(executable, ['--validate', '-'], {
    cwd: workspace,
    env,
    input: JSON.stringify(document),
    encoding: 'utf8',
    timeout: 120000,
    windowsHide: true,
  });
  assert.ifError(result.error);
  assert.ok([0, 1].includes(result.status), `${profileId}/${state}: ${result.stderr}\n${result.stdout}`);
  return { ...JSON.parse(result.stdout), exitStatus: result.status };
}

test('native --validate rejects unknown enabled Domain Source references and suppresses the diagnostic when disabled across all profiles', async () => {
  assert.ok(fs.existsSync(executable), `native FEM executable exists: ${executable}`);
  const { createModelDocument } = await import(pathToFileURL(path.join(app, 'js/project-factory.js')).href);
  const outcomes = [];

  for (const registration of registry.packages) {
    const contract = JSON.parse(fs.readFileSync(path.join(crate, 'src/scenarios', registration.file), 'utf8'));
    const scenario = contract.schemaDocument['x-fem-scenario'];
    const physicsContract = contract.schemaDocument['x-fem-physics'];
    const profileId = registration.id;
    const dimension = scenario.profile.dimension;
    const formulation = scenario.profile.formulations[0];
    const defaults = physicsContract.boundaryDefaultsByFormulation?.[formulation]?.domainSource;
    assert.ok(defaults, `${profileId}/${formulation} declares Domain Source defaults`);

    const model = createModelDocument({
      modelId: `G002NativeDomainSourceReference_${profileId.replaceAll('-', '_')}`,
      profileId,
      folder: `projects/acceptance/G002NativeDomainSourceReference/${profileId}`,
    }, {
      applicationId: 'fem',
      schemaPath: 'applications/fem/fem.schema.json',
      profiles: {
        [profileId]: {
          ...scenario.profile,
          elementFamily: dimension === 2 ? 'triangle' : 'tetrahedron',
          formulation,
          starterDefaults: scenario.starterDefaults,
        },
      },
    });

    const geometryId = dimension === 2 ? 'domainShape' : 'domainSolid';
    model.model.geometry.tolerance = q('1e-7', 'm');
    model.model.geometry.features = [dimension === 2
      ? { id: geometryId, name: 'Domain shape', type: 'rectangle', position: [q(0, 'm'), q(0, 'm')], size: [q(1, 'm'), q(1, 'm')] }
      : { id: geometryId, name: 'Domain solid', type: 'box', position: [q(0, 'm'), q(0, 'm'), q(0, 'm')], size: [q(1, 'm'), q(1, 'm'), q(1, 'm')] }];
    model.model.selections = [{
      id: 'knownDomain', name: 'Known domain', entity: 'domain',
      addresses: [{ membership: { [geometryId]: 'inside' } }],
    }];
    const material = { id: 'material', name: 'Material', selectionId: 'knownDomain' };
    for (const property of scenario.materials.properties) material[property.key] = structuredClone(property.default);
    model.model.materials = [material];
    model.model.physics.domainSelectionIds = ['knownDomain'];
    model.model.physics.formulation = formulation;
    if (model.model.physics.frequency === undefined) model.model.physics.frequency = structuredClone(scenario.starterDefaults.physics.frequency);
    model.model.mesh.elementFamily = dimension === 2 ? 'triangle' : 'tetrahedron';
    model.model.mesh.minSize = q('0.1', 'm');
    model.model.mesh.maxSize = q('0.2', 'm');

    const invalidEnabled = structuredClone(model);
    invalidEnabled.model.physics.probeSource = {
      id: 'probeSource', name: 'Probe Domain Source', type: 'domainSource', enabled: true,
      selectionId: 'unknownDomain', ...structuredClone(defaults),
    };
    const expected = '$.model.physics.probeSource.selectionId: An enabled Domain Source must reference an existing domain selection.';
    const rejected = validate(invalidEnabled, profileId, 'enabled');
    assert.equal(rejected.exitStatus, 1, `${profileId} enabled unknown source is rejected`);
    assert.equal(rejected.valid, false, `${profileId} enabled unknown source is invalid`);
    assert.deepEqual(rejected.errors, [expected], `${profileId} reports only the exact source-reference diagnostic`);

    const disabled = structuredClone(invalidEnabled);
    disabled.model.physics.probeSource.enabled = false;
    const accepted = validate(disabled, profileId, 'disabled');
    assert.equal(accepted.exitStatus, 0, `${profileId} disabled unknown source is accepted`);
    assert.equal(accepted.valid, true, `${profileId} disabled unknown source leaves an otherwise valid model`);
    assert.deepEqual(accepted.errors, [], `${profileId} disabled source suppresses the reference diagnostic`);
    outcomes.push({ profileId, formulation, expected, enabled: rejected, disabled: accepted });
  }

  assert.equal(outcomes.length, 8, 'all eight registered scenario profiles were checked');
});

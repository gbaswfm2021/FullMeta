import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, readFile, rm, writeFile, copyFile, cp, stat } from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createModelDocument } from '../js/project-factory.js';

const root = path.resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const runtimeSource = path.join(root, 'applications/fem/.runtime/x86_64-pc-windows-gnu/release');
const gmsh = path.join(root, 'applications/fem/fem-rust/vendor/gmsh-4.15.2/gmsh-4.15.2-Windows64/gmsh.exe');
const quantity = value => ({ expression: String(value), unit: 'm' });
const vector = (...values) => values.map(quantity);

function buildModel(profile, folder) {
  const { dimension, formulations, physics, id } = profile.metadata.profile;
  const featureId = `shape_${id.replaceAll('-', '_')}`;
  const family = dimension === 2 ? 'triangle' : 'tetrahedron';
  const feature = dimension === 2
    ? { id: featureId, name: 'Acceptance domain', type: 'rectangle', position: vector(0, 0), size: vector(1, 1) }
    : { id: featureId, name: 'Acceptance domain', type: 'box', position: vector(0, 0, 0), size: vector(1, 1, 1) };
  const model = createModelDocument({ modelId: `Mesh_${id.replaceAll('-', '_')}`, profileId: id, folder }, {
    applicationId: 'fem', schemaPath: 'applications/fem/fem.schema.json',
    profiles: { [id]: {
      ...profile.metadata.profile,
      elementFamily: family,
      formulation: formulations[0],
      starterDefaults: profile.metadata.starterDefaults,
    } },
  });
  model.model.geometry.features = [feature];
  model.model.selections = [{ id: 'domain', name: 'Domain', entity: 'domain', addresses: [{ membership: { [featureId]: 'inside' } }] }];
  const material = { id: 'material', name: 'Material', selectionId: 'domain' };
  for (const property of profile.metadata.materials.properties) material[property.key] = structuredClone(property.default);
  model.model.materials = [material];
  model.model.physics.domainSelectionIds = ['domain'];
  model.model.physics.formulation = formulations[0];
  if (physics !== 'thermal') model.model.physics.frequency = { expression: '100', unit: 'Hz' };
  model.model.mesh.elementFamily = family;
  model.model.mesh.minSize = quantity(1);
  model.model.mesh.maxSize = quantity(1);
  model.model.mesh.gmsh.optimize = false;
  model.model.mesh.gmsh.optimizeNetgen = false;
  model.model.mesh.gmsh.smoothing = 0;
  return { model, featureId, dimension, family, formulation: formulations[0] };
}

function invoke(executable, args, env, input) {
  const result = spawnSync(executable, args, {
    cwd: env.FULLMETA_ROOT,
    env,
    input: input === undefined ? undefined : JSON.stringify(input),
    encoding: 'utf8',
    windowsHide: true,
    timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return result;
}

function invokeAsync(executable, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd: env.FULLMETA_ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', settled = false;
    const timeout = setTimeout(() => child.kill(), 120_000);
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve(result);
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('error', error => finish(error));
    child.once('close', (status, signal) => finish(null, { status, signal, stdout, stderr }));
  });
}

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

async function retainBytes(directory, name, bytes) {
  const target = path.join(directory, name);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, bytes);
  return { bytes: bytes.length, sha256: sha256(bytes) };
}

async function retainSource(directory, name, sourcePath) {
  return retainBytes(directory, name, await readFile(sourcePath));
}

test('native mesh contracts validate and mesh each registered FEM profile from a spec-derived starter', { timeout: 180_000 }, async t => {
  const retainedRoot = process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR
    ? path.resolve(root, process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR)
    : null;
  if (retainedRoot) {
    try {
      await stat(retainedRoot);
      assert.fail(`Refusing to overwrite existing retained-evidence directory: ${retainedRoot}`);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await mkdir(retainedRoot, { recursive: true });
  }
  const scratch = path.join(root, '.scratch/native-profile-mesh-contracts');
  await mkdir(scratch, { recursive: true });
  const directory = await mkdtemp(path.join(scratch, 'case-'));
  const marker = path.join(directory, '.fullmeta-fixture-owner.json');
  await writeFile(marker, JSON.stringify({ owner: 'fem-native-profile-mesh-acceptance', directory }, null, 2) + '\n', { flag: 'wx' });
  const install = path.join(directory, 'install');
  const modelFolder = path.join(install, 'models');
  const appFolder = path.join(install, 'applications/fem');
  const schema = path.join(appFolder, 'fem.schema.json');
  const scenarios = path.join(appFolder, 'fem-rust/src/scenarios');
  const localRuntime = path.join(appFolder, '.runtime/x86_64-pc-windows-gnu/release');
  await mkdir(modelFolder, { recursive: true });
  await mkdir(path.join(install, 'platform/method'), { recursive: true });
  await mkdir(path.join(install, 'platform/contracts'), { recursive: true });
  await cp(path.join(root, 'applications/fem/fem-rust/src/scenarios'), scenarios, { recursive: true });
  await copyFile(path.join(root, 'applications/fem/fem.schema.json'), schema);
  await copyFile(path.join(root, 'applications/fem/native-operations.json'), path.join(appFolder, 'native-operations.json'));
  await copyFile(path.join(root, 'platform/method/method.schema.json'), path.join(install, 'platform/method/method.schema.json'));
  await copyFile(path.join(root, '.core/contracts/fullmeta-model-runtime-1.schema.json'), path.join(install, '.core/contracts/fullmeta-model-runtime-1.schema.json'));
  await mkdir(localRuntime, { recursive: true });
  for (const name of ['fullmeta-fem.exe', 'fullmeta_core.dll', 'fullmeta_model.dll', 'fullmeta_operation_contracts.dll'])
    await copyFile(path.join(runtimeSource, name), path.join(localRuntime, name));

  const registry = JSON.parse(await readFile(path.join(scenarios, 'registry.json'), 'utf8'));
  const packages = await Promise.all(registry.packages.map(async row => {
    const packagePath = path.join(scenarios, row.file);
    return { row, metadata: JSON.parse(await readFile(packagePath, 'utf8')).schemaDocument['x-fem-scenario'] };
  }));
  const executable = path.join(localRuntime, 'fullmeta-fem.exe');
  const env = {
    ...process.env,
    FULLMETA_ROOT: install,
    FULLMETA_MODEL_SCHEMA_FILE: schema,
    FULLMETA_GMSH_PATH: gmsh,
    FULLMETA_CORE_DLL: path.join(localRuntime, 'fullmeta_core.dll'),
    FULLMETA_MODEL_DLL: path.join(localRuntime, 'fullmeta_model.dll'),
    FULLMETA_CONTRACTS_DLL: path.join(localRuntime, 'fullmeta_operation_contracts.dll'),
  };
  const evidence = [];
  const retainedProfiles = [];
  const retainedProfileArtifacts = new Map();
  let passed = false;
  try {
    const cases = packages.map(({ row, metadata }) => {
      const id = row.id;
      const fileName = `${id}.json`;
      const modelPath = path.join(modelFolder, fileName);
      const generated = buildModel({ metadata, formulations: metadata.profile.formulations }, 'models');
      const perModelEnv = { ...env, FULLMETA_DOCUMENT: modelPath, FULLMETA_MODEL_FOLDER: 'models', FULLMETA_MODEL_FILE: fileName };
      return { id, fileName, modelPath, generated, perModelEnv, formulations: metadata.profile.formulations };
    });
    for (const { id, modelPath, generated, perModelEnv } of cases) {
      await writeFile(modelPath, JSON.stringify(generated.model, null, 2) + '\n');

      const profileEvidenceDirectory = retainedRoot ? path.join(retainedRoot, id) : null;
      const profileArtifacts = {};
      retainedProfileArtifacts.set(id, { directory: profileEvidenceDirectory, files: profileArtifacts });
      const retain = async (name, bytes) => {
        if (!profileEvidenceDirectory) return;
        profileArtifacts[name] = await retainBytes(profileEvidenceDirectory, name, bytes);
      };
      if (profileEvidenceDirectory) {
        await mkdir(profileEvidenceDirectory, { recursive: true });
        const registration = registry.packages.find(row => row.id === id);
        await retainSource(profileEvidenceDirectory, 'scenario.json', path.join(scenarios, registration.file))
          .then(hash => { profileArtifacts['scenario.json'] = hash; });
        await retain('model.json', Buffer.from(JSON.stringify(generated.model, null, 2) + '\n'));
      }

      const valid = invoke(executable, ['--validate', '-'], perModelEnv, generated.model);
      assert.equal(valid.status, 0, `${id} validation should accept its declared dimension and formulation: ${valid.stdout}\n${valid.stderr}`);
      const validResult = JSON.parse(valid.stdout);
      assert.equal(validResult.valid, true, `${id} validation receipt`);
      await retain('validation.json', Buffer.from(valid.stdout));

      const wrongDimension = structuredClone(generated.model);
      wrongDimension.scenario.dimension = generated.dimension === 2 ? 3 : 2;
      const dimensionFailure = invoke(executable, ['--validate', '-'], perModelEnv, wrongDimension);
      assert.equal(dimensionFailure.status, 1, `${id} must reject a dimension that disagrees with its scenario declaration`);
      assert.equal(JSON.parse(dimensionFailure.stdout).valid, false);
      await retain('wrong-dimension.model.json', Buffer.from(JSON.stringify(wrongDimension, null, 2) + '\n'));
      await retain('wrong-dimension.validation.json', Buffer.from(dimensionFailure.stdout));

      for (const malformedDimension of [generated.dimension + 0.5, String(generated.dimension)]) {
        const malformed = structuredClone(generated.model);
        malformed.scenario.dimension = malformedDimension;
        const malformedFailure = invoke(executable, ['--validate', '-'], perModelEnv, malformed);
        assert.equal(malformedFailure.status, 1, `${id} must reject non-integer or non-numeric dimension ${JSON.stringify(malformedDimension)}`);
        assert.equal(JSON.parse(malformedFailure.stdout).valid, false, `${id} malformed dimension receipt`);
        const label = typeof malformedDimension === 'string' ? 'string' : 'fractional';
        await retain(`malformed-${label}-dimension.model.json`, Buffer.from(JSON.stringify(malformed, null, 2) + '\n'));
        await retain(`malformed-${label}-dimension.validation.json`, Buffer.from(malformedFailure.stdout));
      }

      const wrongFormulation = structuredClone(generated.model);
      wrongFormulation.model.physics.formulation = '__unsupported_acceptance_formulation__';
      const formulationFailure = invoke(executable, ['--validate', '-'], perModelEnv, wrongFormulation);
      assert.equal(formulationFailure.status, 1, `${id} must reject an undeclared formulation`);
      assert.equal(JSON.parse(formulationFailure.stdout).valid, false);
      await retain('wrong-formulation.model.json', Buffer.from(JSON.stringify(wrongFormulation, null, 2) + '\n'));
      await retain('wrong-formulation.validation.json', Buffer.from(formulationFailure.stdout));
    }

    // Each profile owns a separate model and artifact directory. Keep the
    // mesher invocations bounded so independent native cases overlap without
    // launching eight Gmsh jobs at once on memory-constrained developer PCs.
    let nextCase = 0;
    const meshWorker = async () => {
      while (nextCase < cases.length) {
        const { id, generated, modelPath, perModelEnv, formulations } = cases[nextCase++];
        const profileArtifacts = retainedProfileArtifacts.get(id)?.files ?? {};
        const outputDirectory = `artifacts/${id}`;
        const compiled = await invokeAsync(executable, ['--mesh-only', modelPath, '--output-dir', outputDirectory], perModelEnv);
        assert.equal(compiled.status, 0, `${id} mesh compilation: ${compiled.stdout}\n${compiled.stderr}`);
        const receipt = JSON.parse(compiled.stdout);
        const mapPath = path.resolve(install, receipt.geometry.mapPath);
        const map = JSON.parse(await readFile(mapPath, 'utf8'));
        assert.equal(map.dimension, generated.dimension, `${id} model-map dimension`);
        const reportPath = mapPath.replace(/-model-map\.json$/, '-mesh-report.json');
        const report = JSON.parse(await readFile(reportPath, 'utf8'));
        const cellKey = generated.dimension === 2 ? 'triangles' : 'tetrahedra';
        const otherCellKey = generated.dimension === 2 ? 'tetrahedra' : 'triangles';
        const expectedElements = report[cellKey];
        assert.ok(Number.isInteger(report.nodes) && report.nodes > 0, `${id} must produce nodes`);
        assert.ok(Number.isInteger(expectedElements) && expectedElements > 0, `${id} must produce the expected cell family`);
        assert.ok(!Number.isInteger(report[otherCellKey]) || report[otherCellKey] === 0, `${id} must not produce the other cell family`);
        for (const artifact of [receipt.geometry.geoPath, receipt.geometry.mapPath, receipt.mesh.mesh, receipt.mesh.msh]) {
          assert.equal(path.resolve(install, artifact).startsWith(path.resolve(install, outputDirectory) + path.sep), true, `${id} artifact containment`);
          assert.ok((await stat(path.resolve(install, artifact))).size > 0, `${id} artifact ${artifact} must be nonempty`);
        }
        if (retainedRoot) {
          const profileEvidenceDirectory = path.join(retainedRoot, id);
          const artifactPaths = [
            ['mesh-only.json', null, Buffer.from(compiled.stdout)],
            ['geometry.geo', path.resolve(install, receipt.geometry.geoPath)],
            ['geometry-map.json', path.resolve(install, receipt.geometry.mapPath)],
            ['mesh-report.json', reportPath],
            ['mesh.msh', path.resolve(install, receipt.mesh.msh)],
            ['mesh.vtu', path.resolve(install, receipt.mesh.mesh)],
          ];
          for (const [name, sourcePath, explicitBytes] of artifactPaths) {
            const bytes = explicitBytes ?? await readFile(sourcePath);
            profileArtifacts[name] = await retainBytes(profileEvidenceDirectory, name, bytes);
          }
          const profileManifest = {
            caseId: `G0-02-MODEL2-BASE-MESH-${id}`,
            profileId: id,
            expected: { dimension: generated.dimension, elementFamily: generated.family,
              positiveNodeCount: true, positiveExpectedCellCount: true, otherTopDimensionalCellCount: 0,
              wrongDimensionRejected: true, malformedDimensionsRejected: true, undeclaredFormulationRejected: true },
            observed: { dimension: map.dimension, elementFamily: generated.family, nodes: report.nodes,
              cells: expectedElements, wrongDimensionRejected: true, malformedDimensionsRejected: true,
              undeclaredFormulationRejected: true },
            artifacts: profileArtifacts,
          };
          await retainBytes(profileEvidenceDirectory, 'manifest.json', Buffer.from(JSON.stringify(profileManifest, null, 2) + '\n'));
          retainedProfiles.push({ profileId: id, manifest: `${id}/manifest.json`, nodes: report.nodes,
            cells: expectedElements, dimension: map.dimension, elementFamily: generated.family });
        }
        evidence.push({
          profile: id,
          declaredDimension: generated.dimension,
          serializedDimension: generated.model.scenario.dimension,
          declaredFormulations: formulations,
          selectedFormulation: generated.formulation,
          nativeValidation: 'passed',
          wrongDimensionRejected: true,
          undeclaredFormulationRejected: true,
          meshDimension: map.dimension,
          elementFamily: generated.family,
          nodes: report.nodes,
          cells: expectedElements,
          outputDirectory,
        });
      }
    };
    const workers = Array.from({ length: Math.min(2, cases.length) }, () => meshWorker());
    const outcomes = await Promise.allSettled(workers);
    const failed = outcomes.find(outcome => outcome.status === 'rejected');
    if (failed) throw failed.reason;
    if (retainedRoot) {
      const runtimeFiles = ['fullmeta-fem.exe', 'fullmeta_core.dll', 'fullmeta_model.dll', 'fullmeta_operation_contracts.dll'];
      const runtimeHashes = {};
      for (const name of runtimeFiles) runtimeHashes[name] = sha256(await readFile(path.join(localRuntime, name)));
      const schemaBytes = await readFile(schema);
      const acceptanceLedger = JSON.parse(await readFile(path.join(root, 'applications/fem/implementation/acceptance-progress.json'), 'utf8'));
      await writeFile(path.join(retainedRoot, 'manifest.json'), JSON.stringify({
        caseId: 'G0-02-MODEL2-BASE-MESH-ALL-PROFILES-01',
        candidate: { frontendRevision: acceptanceLedger.candidate.frontendRevision,
          nativeOperationDigest: acceptanceLedger.candidate.nativeOperationDigest,
          nativeBundleSha256: acceptanceLedger.candidate.nativeBundleSha256,
          scenarioContractsSha256: acceptanceLedger.candidate.scenarioContractsSha256,
          nativeExecutableSha256: runtimeHashes['fullmeta-fem.exe'], runtimeDllsSha256: runtimeHashes,
          modelSchemaSha256: sha256(schemaBytes), gmshSha256: sha256(await readFile(gmsh)) },
        observedProfileCount: retainedProfiles.length,
        profileCases: retainedProfiles,
        limits: ['Generated Model 2 inputs and native validate/mesh-only routes only. No visible UI, editor Save/reopen, FEM Study solve, or result-graphics claim.'],
      }, null, 2) + '\n');
    }
    passed = true;
  } finally {
    if (passed) {
      const owner = JSON.parse(await readFile(marker, 'utf8'));
      assert.equal(owner.owner, 'fem-native-profile-mesh-acceptance');
      assert.equal(owner.directory, directory);
      await rm(directory, { recursive: true, force: true });
    } else {
      await writeFile(path.join(directory, 'acceptance-failure.json'), JSON.stringify(evidence, null, 2) + '\n');
      t.diagnostic(`Owned failed fixture retained at ${directory}`);
    }
  }
  t.diagnostic(`${evidence.length} profile contracts; valid mesh, wrong-dimension and wrong-formulation cases per profile`);
});

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createModelDocument } from '../../js/project-factory.js';

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(testDirectory, '../..');
const femRustRoot = path.join(appRoot, 'fem-rust');
const bundle = path.join(femRustRoot, 'target', 'fem-local-bundle', 'x86_64-pc-windows-gnu', 'release');
const runtimeFiles = ['fullmeta-fem.exe', 'fullmeta_core.dll', 'fullmeta_model.dll', 'fullmeta_operation_contracts.dll'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function createThermalModel(scenarioPackage) {
  const profile = scenarioPackage.schemaDocument['x-fem-scenario'];
  const model = createModelDocument({
    modelId: 'F207RetryIdentity',
    profileId: 'thermal-2d',
    folder: 'projects/retry-identity',
  }, {
    applicationId: 'fem',
    schemaPath: 'applications/fem/fem.schema.json',
    profiles: {
      'thermal-2d': {
        ...profile.profile,
        elementFamily: 'triangle',
        formulation: 'T',
        starterDefaults: profile.starterDefaults,
      },
    },
  });
  const quantity = (expression, unit) => ({ expression: String(expression), unit });
  model.model.geometry.features = [{
    id: 'rectangle',
    name: 'Unit square',
    type: 'rectangle',
    position: [quantity(0, 'm'), quantity(0, 'm')],
    size: [quantity(1, 'm'), quantity(1, 'm')],
  }];
  model.model.selections = [
    { id: 'domain', name: 'Domain', entity: 'domain', addresses: [{ membership: { rectangle: 'inside' } }] },
    { id: 'left', name: 'Left edge', entity: 'boundary', addresses: [{ membership: { rectangle: 'boundary' } }], coordinateExpression: 'x' },
  ];
  const material = { id: 'solid', name: 'Solid', selectionId: 'domain' };
  for (const property of profile.materials.properties) {
    if (Object.hasOwn(property, 'default')) material[property.key] = structuredClone(property.default);
  }
  model.model.materials = [material];
  model.model.mesh.elementFamily = 'triangle';
  model.model.mesh.minSize = quantity(2, 'm');
  model.model.mesh.maxSize = quantity(2, 'm');
  model.model.mesh.gmsh.optimize = false;
  model.model.mesh.gmsh.optimizeNetgen = false;
  model.model.mesh.gmsh.smoothing = 0;
  model.model.physics.domainSelectionIds = ['domain'];
  model.model.physics.leftTemperature = {
    id: 'leftTemperature',
    name: 'Fixed left temperature',
    type: 'dirichlet',
    selectionId: 'left',
    value: quantity(300, 'K'),
  };
  Object.assign(model.model.study[0], {
    id: 'stationary',
    physicsId: 'physics',
    discretization: { fieldFormulation: 'T', elementOrder: 1 },
    solver: { backend: 'faer', ordering: 'default', threads: 1, constitutiveQuadrature: 'centroid' },
    output: { csvFilename: 'temperature.csv', fieldFiles: true },
  });
  return model;
}

function listFiles(root) {
  const result = [];
  const visit = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(target);
      else result.push([path.relative(root, target).replaceAll('\\', '/'), sha(fs.readFileSync(target))]);
    }
  };
  visit(root);
  return result.sort(([left], [right]) => left.localeCompare(right));
}

test('F2-07: durable retry identity reuses exact completion and rejects conflicting or stale reservations', { timeout: 120000 }, () => {
  for (const name of runtimeFiles) assert.ok(fs.statSync(path.join(bundle, name)).isFile(), `Build the FEM-local release bundle first: ${name}`);

  const tempRoot = fs.mkdtempSync(path.join(femRustRoot, 'target', 'operation-retry-identity-'));
  try {
    const fixtureApp = path.join(tempRoot, 'applications', 'fem');
    const fixtureProject = path.join(tempRoot, 'projects', 'retry-identity');
    const otherProject = path.join(tempRoot, 'projects', 'other-project');
    const failedProject = path.join(tempRoot, 'projects', 'failed-retry');
    const cancelledProject = path.join(tempRoot, 'projects', 'cancelled-retry');
    const fixtureRuntime = path.join(fixtureApp, '.runtime', 'x86_64-pc-windows-gnu', 'release');
    const fixtureScenarios = path.join(fixtureApp, 'fem-rust', 'src', 'scenarios');
    fs.mkdirSync(fixtureRuntime, { recursive: true });
    fs.mkdirSync(fixtureProject, { recursive: true });
    fs.mkdirSync(otherProject, { recursive: true });
    fs.mkdirSync(failedProject, { recursive: true });
    fs.mkdirSync(cancelledProject, { recursive: true });
    for (const name of runtimeFiles) {
      const source = name === 'fullmeta-fem.exe' && process.env.FEM_OPERATION_TEST_EXECUTABLE
        ? path.resolve(process.env.FEM_OPERATION_TEST_EXECUTABLE)
        : path.join(bundle, name);
      assert.ok(fs.statSync(source).isFile(), `Missing native test input: ${source}`);
      fs.copyFileSync(source, path.join(fixtureRuntime, name));
    }
    fs.copyFileSync(path.join(appRoot, 'fem.schema.json'), path.join(fixtureApp, 'fem.schema.json'));
    fs.cpSync(path.join(femRustRoot, 'src', 'scenarios'), fixtureScenarios, { recursive: true });

    const modelPath = path.join(fixtureProject, 'fem_model.json');
    const renamedPath = path.join(fixtureProject, 'renamed_model.json');
    const scenarioPackage = JSON.parse(fs.readFileSync(path.join(femRustRoot, 'src', 'scenarios', 'thermal2d.json'), 'utf8'));
    const model = createThermalModel(scenarioPackage);
    const operationId = 'f2-07-retry-identity';
    const gmsh = path.join(femRustRoot, 'vendor', 'gmsh-4.15.2', 'gmsh-4.15.2-Windows64', 'gmsh.exe');

    const invoke = (documentPath, documentModel, studyId, options = {}) => {
      fs.writeFileSync(documentPath, JSON.stringify(documentModel));
      const file = path.basename(documentPath);
      const folder = path.relative(tempRoot, path.dirname(documentPath)).replaceAll('\\', '/');
      const env = {
        ...process.env,
        FULLMETA_ROOT: tempRoot,
        FULLMETA_MODEL_SCHEMA_FILE: path.join(fixtureApp, 'fem.schema.json'),
        FULLMETA_MODEL_FOLDER: folder,
        FULLMETA_MODEL_FILE: file,
        FULLMETA_DOCUMENT: documentPath,
        FULLMETA_RUNS_DIRECTORY: 'fem_runs',
        FULLMETA_STUDY_ID: studyId,
        FULLMETA_OPERATION_ID: options.operationId ?? operationId,
        FULLMETA_OPERATION_CONTRACT: JSON.stringify({ id: 'fem.studyRun', version: 1 }),
        FULLMETA_GMSH_PATH: options.gmshPath ?? gmsh,
      };
      for (const name of ['FULLMETA_CORE_DLL', 'FULLMETA_MODEL_DLL', 'FULLMETA_CONTRACTS_DLL']) delete env[name];
      const child = spawnSync(path.join(fixtureRuntime, 'fullmeta-fem.exe'), ['--server'], {
        cwd: tempRoot,
        env,
        input: JSON.stringify(documentModel),
        encoding: 'utf8',
        timeout: 90000,
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024,
      });
      assert.equal(child.error, undefined, child.error?.message);
      assert.equal(child.signal, null, child.stderr);
      const events = child.stdout.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
      return { status: child.status, events, stderr: child.stderr };
    };

    const completed = invoke(modelPath, model, 'stationary');
    assert.equal(completed.status, 0, `${JSON.stringify(completed.events)}\n${completed.stderr}`);
    const completion = completed.events.at(-1);
    assert.equal(completion.type, 'complete', JSON.stringify(completed.events));
    assert.equal(completion.state, 'success');
    assert.match(completion.runId, /^study-[a-f0-9]{64}$/);
    const runDirectory = path.join(fixtureProject, 'fem_runs', completion.runId);
    const baseline = listFiles(runDirectory);
    assert.ok(baseline.some(([name]) => name === 'run.json'));

    const completedRetry = invoke(modelPath, model, 'stationary');
    assert.equal(completedRetry.status, 0, JSON.stringify(completedRetry.events));
    const reused = completedRetry.events.at(-1);
    assert.equal(reused.type, 'complete', JSON.stringify(completedRetry.events));
    assert.equal(reused.reused, true, 'an exact completed retry must reuse its saved completion');
    assert.equal(completedRetry.events.some(event => event.type === 'start'), false, 'reuse must not start another dispatcher run');
    assert.deepEqual(listFiles(runDirectory), baseline, 'an exact completed retry must not rewrite saved run outputs');

    const missingArtifact = completion.outputFiles.find(name => !name.endsWith('/run.json') && !name.endsWith('\\run.json') && !name.endsWith('/.operation-completion.json') && !name.endsWith('\\.operation-completion.json'));
    assert.ok(missingArtifact, 'completed run must report at least one numerical artifact');
    const outputPath = path.resolve(tempRoot, missingArtifact);
    const outputBytes = fs.readFileSync(outputPath);
    fs.rmSync(outputPath);
    const missingArtifactRetry = invoke(modelPath, model, 'stationary');
    assert.equal(missingArtifactRetry.status, 1, JSON.stringify(missingArtifactRetry.events));
    assert.ok(missingArtifactRetry.events.flatMap(event => event.diagnostics ?? []).some(issue => issue.code === 'OPERATION_ARTIFACT_MISSING'), JSON.stringify(missingArtifactRetry.events));
    assert.equal(missingArtifactRetry.events.some(event => event.type === 'start'), false, 'missing saved output must be rejected before dispatch');
    fs.writeFileSync(outputPath, outputBytes);

    const receiptPath = path.join(runDirectory, '.operation-completion.json');
    const receiptBytes = fs.readFileSync(receiptPath);
    fs.rmSync(receiptPath);
    const missingReceiptRetry = invoke(modelPath, model, 'stationary');
    assert.equal(missingReceiptRetry.status, 1, JSON.stringify(missingReceiptRetry.events));
    assert.ok(missingReceiptRetry.events.flatMap(event => event.diagnostics ?? []).some(issue => issue.code === 'OPERATION_ARTIFACT_MISSING'), JSON.stringify(missingReceiptRetry.events));
    assert.equal(missingReceiptRetry.events.some(event => event.type === 'start'), false, 'missing completion receipt must be rejected before dispatch');
    fs.writeFileSync(receiptPath, receiptBytes);

    const indexPath = path.join(tempRoot, '.fullmeta-fem-operation-index', `${sha(Buffer.from(operationId))}.json`);
    const indexBytes = fs.readFileSync(indexPath);
    const conflictingIndex = JSON.parse(indexBytes.toString('utf8'));
    conflictingIndex.operationContract.digest = 'f'.repeat(64);
    fs.writeFileSync(indexPath, JSON.stringify(conflictingIndex));
    const persistedContractConflict = invoke(modelPath, model, 'stationary');
    assert.equal(persistedContractConflict.status, 1, JSON.stringify(persistedContractConflict.events));
    assert.ok(persistedContractConflict.events.flatMap(event => event.diagnostics ?? []).some(issue => issue.code === 'OPERATION_ID_CONFLICT'), JSON.stringify(persistedContractConflict.events));
    assert.equal(persistedContractConflict.events.some(event => event.type === 'start'), false, 'a persisted operation-contract identity conflict must terminate before dispatch');
    fs.writeFileSync(indexPath, indexBytes);

    const crossProjectPath = path.join(otherProject, 'fem_model.json');
    const crossProjectConflict = invoke(crossProjectPath, model, 'stationary');
    assert.equal(crossProjectConflict.status, 1, JSON.stringify(crossProjectConflict.events));
    assert.ok(crossProjectConflict.events.flatMap(event => event.diagnostics ?? []).some(issue => issue.code === 'OPERATION_ID_CONFLICT'), JSON.stringify(crossProjectConflict.events));
    assert.equal(crossProjectConflict.events.some(event => event.type === 'start'), false, 'cross-project conflict must terminate before run or worker dispatch');
    assert.equal(fs.existsSync(path.join(otherProject, 'fem_runs')), false, 'cross-project reuse must be rejected before creating run storage or dispatching a worker');

    const recordPath = path.join(runDirectory, 'run.json');
    const recordText = fs.readFileSync(recordPath, 'utf8');
    const previousContractRecord = JSON.parse(recordText);
    previousContractRecord.operationContract.digest = '0'.repeat(64);
    fs.writeFileSync(recordPath, JSON.stringify(previousContractRecord));
    const contractConflict = invoke(modelPath, model, 'stationary');
    assert.equal(contractConflict.status, 1, JSON.stringify(contractConflict.events));
    assert.ok(contractConflict.events.flatMap(event => event.diagnostics ?? []).some(issue => issue.code === 'OPERATION_INDEX_INVALID'), JSON.stringify(contractConflict.events));
    assert.equal(contractConflict.events.some(event => event.type === 'start'), false, 'an index/manifest conflict must terminate before dispatch');
    fs.writeFileSync(recordPath, recordText);

    const changedStudy = structuredClone(model);
    changedStudy.model.study[0].id = 'changed-study';
    const studyConflict = invoke(modelPath, changedStudy, 'changed-study');
    assert.equal(studyConflict.status, 1, JSON.stringify(studyConflict.events));
    assert.ok(studyConflict.events.flatMap(event => event.diagnostics ?? []).some(issue => issue.code === 'OPERATION_ID_CONFLICT'), JSON.stringify(studyConflict.events));
    assert.equal(studyConflict.events.some(event => event.type === 'start'), false, 'changed Study conflict must terminate before dispatch');
    assert.deepEqual(listFiles(runDirectory), baseline, 'A changed-Study retry must leave the prior run untouched.');

    const documentConflict = invoke(renamedPath, model, 'stationary');
    assert.equal(documentConflict.status, 1, JSON.stringify(documentConflict.events));
    assert.ok(documentConflict.events.flatMap(event => event.diagnostics ?? []).some(issue => issue.code === 'OPERATION_ID_CONFLICT'), JSON.stringify(documentConflict.events));
    assert.equal(documentConflict.events.some(event => event.type === 'start'), false, 'same-folder rename conflict must terminate before dispatch');
    assert.deepEqual(listFiles(runDirectory), baseline, 'A changed-document retry must leave the prior run untouched.');
    assert.deepEqual(fs.readdirSync(path.join(fixtureProject, 'fem_runs')).filter(name => name !== 'mesh'), [completion.runId], 'Conflicting retries must not create another Study run folder.');

    fs.rmSync(runDirectory, { recursive: true, force: true });
    const staleRetry = invoke(modelPath, model, 'stationary');
    assert.equal(staleRetry.status, 1, JSON.stringify(staleRetry.events));
    assert.ok(staleRetry.events.flatMap(event => event.diagnostics ?? []).some(issue => issue.code === 'OPERATION_INDEX_INCOMPLETE'), JSON.stringify(staleRetry.events));
    assert.equal(staleRetry.events.some(event => event.type === 'start'), false, 'stale reservation must terminate before dispatch');
    assert.equal(fs.existsSync(runDirectory), false, 'a stale index must never launch replacement work implicitly');
    assert.deepEqual(fs.readdirSync(path.join(fixtureProject, 'fem_runs')).filter(name => name !== 'mesh'), [], 'stale retry must not create a replacement run folder');

    const failedOperationId = 'f2-07-failed-terminal';
    const failedModelPath = path.join(failedProject, 'fem_model.json');
    const failedModel = structuredClone(model);
    failedModel.metadata.id = 'F207FailedRetry';
    const failedFirst = invoke(failedModelPath, failedModel, 'stationary', {
      operationId: failedOperationId,
      gmshPath: path.join(tempRoot, 'missing-gmsh.exe'),
    });
    assert.equal(failedFirst.status, 1, JSON.stringify(failedFirst.events));
    assert.equal(failedFirst.events.some(event => event.type === 'start'), true, 'the failed-run setup must enter the real Study dispatcher');
    const failedTerminal = failedFirst.events.at(-1);
    assert.ok(['error', 'complete'].includes(failedTerminal.type), JSON.stringify(failedFirst.events));
    assert.notEqual(failedTerminal.type, 'complete', 'the deliberately unavailable mesh executable must fail the Study');
    const failedRunId = failedFirst.events.find(event => event.type === 'start').runId;
    const failedRunDirectory = path.join(failedProject, 'fem_runs', failedRunId);
    assert.equal(JSON.parse(fs.readFileSync(path.join(failedRunDirectory, 'run.json'), 'utf8')).state, 'failed');
    const failedRunBaseline = listFiles(failedRunDirectory);
    const failedRetry = invoke(failedModelPath, failedModel, 'stationary', { operationId: failedOperationId });
    assert.equal(failedRetry.status, 1, JSON.stringify(failedRetry.events));
    assert.ok(failedRetry.events.flatMap(event => event.diagnostics ?? []).some(issue => issue.code === 'OPERATION_PREVIOUSLY_FAILED'), JSON.stringify(failedRetry.events));
    assert.equal(failedRetry.events.some(event => event.type === 'start'), false, 'a failed terminal retry must not dispatch another run');
    assert.deepEqual(listFiles(failedRunDirectory), failedRunBaseline, 'a failed terminal retry must leave the prior run record and outputs untouched');

    const cancelledOperationId = 'f2-07-cancelled-terminal';
    const cancelledModelPath = path.join(cancelledProject, 'fem_model.json');
    const cancelledModel = structuredClone(model);
    cancelledModel.metadata.id = 'F207CancelledRetry';
    const cancelledFirst = invoke(cancelledModelPath, cancelledModel, 'stationary', { operationId: cancelledOperationId });
    assert.equal(cancelledFirst.status, 0, JSON.stringify(cancelledFirst.events));
    const cancelledCompletion = cancelledFirst.events.at(-1);
    assert.equal(cancelledCompletion.type, 'complete');
    const cancelledRunDirectory = path.join(cancelledProject, 'fem_runs', cancelledCompletion.runId);
    const cancelledRecordPath = path.join(cancelledRunDirectory, 'run.json');
    const cancelledRecord = JSON.parse(fs.readFileSync(cancelledRecordPath, 'utf8'));
    cancelledRecord.state = 'cancelled';
    cancelledRecord.error = 'Study stopped by user.';
    fs.writeFileSync(cancelledRecordPath, JSON.stringify(cancelledRecord));
    const cancelledRunBaseline = listFiles(cancelledRunDirectory);
    const cancelledRetry = invoke(cancelledModelPath, cancelledModel, 'stationary', { operationId: cancelledOperationId });
    assert.equal(cancelledRetry.status, 1, JSON.stringify(cancelledRetry.events));
    assert.equal(cancelledRetry.events.at(-1).type, 'cancelled', JSON.stringify(cancelledRetry.events));
    assert.equal(cancelledRetry.events.at(-1).reused, true, JSON.stringify(cancelledRetry.events));
    assert.equal(cancelledRetry.events.some(event => event.type === 'start'), false, 'a cancelled terminal retry must not dispatch another run');
    assert.deepEqual(listFiles(cancelledRunDirectory), cancelledRunBaseline, 'a cancelled terminal retry must not rewrite the prior run record or outputs');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

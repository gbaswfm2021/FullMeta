import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import * as fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createModelDocument } from '../../js/project-factory.js';

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(testDirectory, '../..');
const bundle = path.join(appRoot, 'fem-rust', 'target', 'fem-local-bundle', 'x86_64-pc-windows-gnu', 'release');
const runtimeFiles = ['fullmeta-fem.exe', 'fullmeta_core.dll', 'fullmeta_model.dll', 'fullmeta_operation_contracts.dll'];

function compileProbe(tempRoot, probeBinary) {
  const probeSource = path.join(tempRoot, 'worker-probe.rs');
  fs.writeFileSync(probeSource, String.raw`
use std::{env, fs::{self, OpenOptions}, io::Write, path::PathBuf, thread, time::{Duration, Instant}};
fn append(path: &str, line: &str) { let mut file = OpenOptions::new().create(true).append(true).open(path).unwrap(); writeln!(file, "{line}").unwrap(); }
fn main() {
    let mode = env::var("FULLMETA_PREPARATION_PROBE_MODE").unwrap_or_default();
    if mode == "worker" {
        fs::write(env::var("FULLMETA_PREPARATION_PROBE_MARKER").unwrap(), std::process::id().to_string()).unwrap();
        return;
    }
    if mode != "gmsh" { return; }
    let pid = std::process::id();
    append(&env::var("FULLMETA_PREPARATION_PROBE_LOG").unwrap(), &format!("start {pid}"));
    fs::write(env::var("FULLMETA_PREPARATION_PROBE_STARTED").unwrap(), pid.to_string()).unwrap();
    let release = PathBuf::from(env::var("FULLMETA_PREPARATION_PROBE_RELEASE").unwrap());
    let deadline = Instant::now() + Duration::from_secs(30);
    while !release.exists() && Instant::now() < deadline { thread::sleep(Duration::from_millis(10)); }
    append(&env::var("FULLMETA_PREPARATION_PROBE_LOG").unwrap(), &format!("end {pid}"));
    std::process::exit(if release.exists() { 3 } else { 4 });
}
`);
  const compile = spawnSync('rustc', ['--edition=2024', '--target', 'x86_64-pc-windows-gnu', '-C', 'linker=gcc.exe', probeSource, '-o', probeBinary], { encoding: 'utf8', timeout: 30000 });
  assert.equal(compile.error, undefined, compile.error?.message);
  assert.equal(compile.status, 0, `${compile.stdout}\n${compile.stderr}`);
}

function createThermalModel(contract, modelId, folder) {
  const meta = contract.schemaDocument['x-fem-scenario'];
  const formulation = meta.profile.formulations[0];
  const model = createModelDocument({ modelId, profileId: contract.id, folder }, {
    applicationId: 'fem',
    schemaPath: 'applications/fem/fem.schema.json',
    profiles: { [contract.id]: { ...meta.profile, elementFamily: 'triangle', formulation, starterDefaults: meta.starterDefaults } },
  });
  const quantity = expression => ({ expression: String(expression), unit: 'm' });
  model.model.geometry.features.push({ id: 'plate', name: 'Plate', type: 'rectangle',
    position: [quantity(0), quantity(0)], size: [quantity(1), quantity(1)] });
  model.model.selections.push({ id: 'domain', name: 'Domain', entity: 'domain',
    addresses: [{ membership: { plate: 'inside' } }] });
  const material = { id: 'material', name: 'Material', selectionId: 'domain' };
  for (const property of meta.materials.properties) {
    if (property.default !== undefined) material[property.key] = structuredClone(property.default);
  }
  model.model.materials.push(material);
  model.model.physics.domainSelectionIds = ['domain'];
  model.model.study[0].id = 'stationary';
  return model;
}

test('G5-02: registered Study run terminates before resolving a missing or unsupported preparation or numerical worker', () => {
  for (const name of runtimeFiles) assert.ok(fs.statSync(path.join(bundle, name)).isFile(), `Build the FEM-local release bundle first: ${name}`);

  const tempRoot = fs.mkdtempSync(path.join(appRoot, 'fem-rust', 'target', 'preparation-route-'));
  try {
    const fixtureApp = path.join(tempRoot, 'applications', 'fem');
    const fixtureProject = path.join(tempRoot, 'projects', 'route-registration-missing');
    const fixtureRuntime = path.join(fixtureApp, '.runtime', 'x86_64-pc-windows-gnu', 'release');
    const fixtureScenarios = path.join(fixtureApp, 'fem-rust', 'src', 'scenarios');
    fs.mkdirSync(fixtureRuntime, { recursive: true });
    fs.mkdirSync(fixtureProject, { recursive: true });
    for (const name of runtimeFiles) fs.copyFileSync(path.join(bundle, name), path.join(fixtureRuntime, name));
    const probeBinary = path.join(fixtureRuntime, 'worker-probe.exe');
    compileProbe(tempRoot, probeBinary);
    fs.copyFileSync(path.join(appRoot, 'fem.schema.json'), path.join(fixtureApp, 'fem.schema.json'));
    fs.cpSync(path.join(appRoot, 'fem-rust', 'src', 'scenarios'), fixtureScenarios, { recursive: true });

    // This actual child executable creates a marker if the dispatcher launches
    // it. A registered-route positive control verifies the probe; missing and
    // unsupported declarations must terminate before launch.
    const thermalPath = path.join(fixtureScenarios, 'thermal2d.json');
    const thermal = JSON.parse(fs.readFileSync(thermalPath, 'utf8'));
    // Remove the in-process generic declaration in this isolated fixture so
    // the normal external-program guard accepts our marker worker executable.
    delete thermal.schemaDocument['x-fem-scenario'].execution;
    thermal.schemaContributions['x-fullmeta-runtime'].externalPrograms.solverThermal2d.executable =
      '.runtime/x86_64-pc-windows-gnu/release/worker-probe.exe';
    fs.writeFileSync(thermalPath, JSON.stringify(thermal));
    const workerMarker = path.join(tempRoot, 'numerical-worker-dispatched.txt');

    const modelText = JSON.stringify(createThermalModel(thermal, 'RouteMissing', 'projects/route-registration-missing'));
    const model = JSON.parse(modelText);
    fs.writeFileSync(path.join(fixtureProject, 'fem_model.json'), modelText);

    const invoke = (operationId) => {
      const env = {
        ...process.env,
        FULLMETA_ROOT: tempRoot,
        FULLMETA_MODEL_SCHEMA_FILE: path.join(fixtureApp, 'fem.schema.json'),
        FULLMETA_MODEL_FOLDER: 'projects/route-registration-missing',
        FULLMETA_MODEL_FILE: 'fem_model.json',
        FULLMETA_DOCUMENT: path.join(fixtureProject, 'fem_model.json'),
        FULLMETA_RUNS_DIRECTORY: 'fem_runs',
        FULLMETA_STUDY_ID: 'stationary',
        FULLMETA_OPERATION_ID: operationId,
        FULLMETA_OPERATION_CONTRACT: JSON.stringify({ id: 'fem.studyRun', version: 1 }),
        FULLMETA_PREPARATION_PROBE_MODE: 'worker',
        FULLMETA_PREPARATION_PROBE_MARKER: workerMarker,
      };
      for (const name of ['FULLMETA_CORE_DLL', 'FULLMETA_MODEL_DLL', 'FULLMETA_CONTRACTS_DLL']) delete env[name];

      const run = spawnSync(path.join(fixtureRuntime, 'fullmeta-fem.exe'), ['--server'], {
        cwd: tempRoot,
        env,
        input: JSON.stringify(model),
        encoding: 'utf8',
        timeout: 30000,
      });
      assert.equal(run.error, undefined, run.error?.message);
      assert.equal(run.signal, null, run.stderr);
      assert.equal(run.status, 1, `Expected the rejected operation to exit unsuccessfully.\n${run.stdout}\n${run.stderr}`);

      const events = run.stdout.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
      assert.equal(events[0]?.type, 'start', run.stdout);
      const terminal = events.at(-1);
      assert.equal(terminal?.type, 'error', run.stdout);
      assert.equal(terminal?.state, 'error', run.stdout);
      assert.equal(terminal?.diagnostics?.[0]?.code, 'STUDY_EXECUTION_FAILED', run.stdout);
      assert.equal(terminal?.diagnostics?.[0]?.stage, 'study', run.stdout);
      assert.equal(terminal?.diagnostics?.[0]?.operationId, operationId, run.stdout);
      return terminal;
    };

    const positiveControl = invoke('g5-02-worker-probe-positive-control');
    assert.match(positiveControl?.message ?? '', /Study worker exited without a terminal event/);
    assert.ok(fs.existsSync(workerMarker), 'The valid registered route must launch the instrumented worker probe.');
    fs.rmSync(workerMarker);

    delete thermal.capabilities.study.preparationByProfile['thermal-2d'];
    delete thermal.schemaDocument['x-fem-capabilities'].study.preparationByProfile['thermal-2d'];
    fs.writeFileSync(thermalPath, JSON.stringify(thermal));
    const missing = invoke('g5-02-missing-preparation-route');
    assert.match(missing?.message ?? '', /Profile thermal-2d, Study stationary, preparation: preparationByProfile registration is missing\./);
    assert.equal(fs.existsSync(workerMarker), false, 'Missing registration must terminate before the numerical worker process starts.');

    thermal.capabilities.study.preparationByProfile['thermal-2d'] = { kind: 'unregisteredPlan' };
    thermal.schemaDocument['x-fem-capabilities'].study.preparationByProfile['thermal-2d'] = { kind: 'unregisteredPlan' };
    fs.writeFileSync(thermalPath, JSON.stringify(thermal));
    const unsupported = invoke('g5-02-unsupported-preparation-route');
    assert.match(unsupported?.message ?? '', /Profile thermal-2d, Study stationary, preparation: unsupported preparation kind Some\("unregisteredPlan"\)\./);
    assert.equal(fs.existsSync(workerMarker), false, 'Unsupported preparation must terminate before the numerical worker process starts.');

    const runFolders = fs.readdirSync(path.join(fixtureProject, 'fem_runs'));
    assert.equal(runFolders.length, 3, 'Each registered operation should persist its terminal run record.');
    const expectedRecords = [
      ['g5-02-worker-probe-positive-control', /worker exited without a terminal event/],
      ['g5-02-missing-preparation-route', /Profile thermal-2d, Study stationary, preparation: preparationByProfile registration is missing\./],
      ['g5-02-unsupported-preparation-route', /Profile thermal-2d, Study stationary, preparation: unsupported preparation kind Some\("unregisteredPlan"\)\./],
    ];
    for (const [operationId, expectedError] of expectedRecords) {
      const runFolder = 'study-' + createHash('sha256').update(operationId).digest('hex');
      assert.ok(runFolders.includes(runFolder), `Missing run for ${operationId}`);
      const runDirectory = path.join(fixtureProject, 'fem_runs', runFolder);
      const record = JSON.parse(fs.readFileSync(path.join(runDirectory, 'run.json'), 'utf8'));
      assert.equal(record.operationId, operationId);
      assert.equal(record.runId, runFolder);
      assert.equal(record.study.id, 'stationary');
      assert.equal(record.state, 'failed');
      assert.match(record.error, expectedError);
      assert.deepEqual(record.artifacts, {});
      assert.equal(fs.existsSync(path.join(runDirectory, 'output')), false, 'No numerical output may be created after route rejection.');
    }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('G5-02: one active task preparation owns the mesh-worker slot under a concurrent registered request', async () => {
  for (const name of runtimeFiles) assert.ok(fs.statSync(path.join(bundle, name)).isFile(), `Build the FEM-local release bundle first: ${name}`);

  const tempRoot = fs.mkdtempSync(path.join(appRoot, 'fem-rust', 'target', 'preparation-concurrency-'));
  try {
    const fixtureApp = path.join(tempRoot, 'applications', 'fem');
    const fixtureProject = path.join(tempRoot, 'projects', 'single-project');
    const fixtureRuntime = path.join(fixtureApp, '.runtime', 'x86_64-pc-windows-gnu', 'release');
    const fixtureScenarios = path.join(fixtureApp, 'fem-rust', 'src', 'scenarios');
    fs.mkdirSync(fixtureRuntime, { recursive: true });
    fs.mkdirSync(fixtureProject, { recursive: true });
    for (const name of runtimeFiles) fs.copyFileSync(path.join(bundle, name), path.join(fixtureRuntime, name));
    fs.copyFileSync(path.join(appRoot, 'fem.schema.json'), path.join(fixtureApp, 'fem.schema.json'));
    fs.cpSync(path.join(appRoot, 'fem-rust', 'src', 'scenarios'), fixtureScenarios, { recursive: true });
    const thermal = JSON.parse(fs.readFileSync(path.join(fixtureScenarios, 'thermal2d.json'), 'utf8'));
    const modelText = JSON.stringify(createThermalModel(thermal, 'RouteConcurrency', 'projects/single-project'));
    const model = JSON.parse(modelText);
    fs.writeFileSync(path.join(fixtureProject, 'fem_model.json'), modelText);

    // A gated Gmsh-compatible process records its real invocation and holds
    // the first generic scenario worker inside the coordinator's preparation
    // lock. The competing request must be rejected before it invokes Gmsh.
    const probeBinary = path.join(fixtureRuntime, 'worker-probe.exe');
    compileProbe(tempRoot, probeBinary);

    const startedPath = path.join(tempRoot, 'gmsh-started.txt');
    const releasePath = path.join(tempRoot, 'release-gmsh.txt');
    const probeLog = path.join(tempRoot, 'gmsh-processes.log');
    const commonEnv = {
      ...process.env,
      FULLMETA_ROOT: tempRoot,
      FULLMETA_MODEL_SCHEMA_FILE: path.join(fixtureApp, 'fem.schema.json'),
      FULLMETA_MODEL_FOLDER: 'projects/single-project',
      FULLMETA_MODEL_FILE: 'fem_model.json',
      FULLMETA_DOCUMENT: path.join(fixtureProject, 'fem_model.json'),
      FULLMETA_RUNS_DIRECTORY: 'fem_runs',
      FULLMETA_STUDY_ID: 'stationary',
      FULLMETA_OPERATION_CONTRACT: JSON.stringify({ id: 'fem.studyRun', version: 1 }),
      FULLMETA_GMSH_PATH: probeBinary,
      FULLMETA_PREPARATION_PROBE_MODE: 'gmsh',
      FULLMETA_PREPARATION_PROBE_LOG: probeLog,
      FULLMETA_PREPARATION_PROBE_STARTED: startedPath,
      FULLMETA_PREPARATION_PROBE_RELEASE: releasePath,
    };
    for (const name of ['FULLMETA_CORE_DLL', 'FULLMETA_MODEL_DLL', 'FULLMETA_CONTRACTS_DLL']) delete commonEnv[name];

    const startRequest = (operationId) => {
      const child = spawn(path.join(fixtureRuntime, 'fullmeta-fem.exe'), ['--server'], {
        cwd: tempRoot,
        env: { ...commonEnv, FULLMETA_OPERATION_ID: operationId },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      child.stdoutText = '';
      child.stderrText = '';
      child.stdout.setEncoding('utf8').on('data', (chunk) => { child.stdoutText += chunk; });
      child.stderr.setEncoding('utf8').on('data', (chunk) => { child.stderrText += chunk; });
      child.stdin.end(JSON.stringify(model));
      const closed = once(child, 'close').then(([status, signal]) => ({ status, signal, stdout: child.stdoutText, stderr: child.stderrText }));
      return { child, closed };
    };
    const waitFor = async (predicate, description) => {
      const deadline = Date.now() + 30000;
      while (!predicate() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
      assert.ok(predicate(), `Timed out waiting for ${description}.`);
    };

    const first = startRequest('g5-02-concurrency-first');
    await waitFor(() => fs.existsSync(startedPath), 'first Study worker to enter Gmsh');
    assert.ok(fs.existsSync(path.join(fixtureProject, '.fullmeta-run.lock')), 'The first worker must hold the real task preparation lock.');

    const second = startRequest('g5-02-concurrency-second');
    const secondResult = await second.closed;
    assert.equal(secondResult.signal, null, secondResult.stderr);
    assert.equal(secondResult.status, 1, `${secondResult.stdout}\n${secondResult.stderr}`);
    const secondEvents = secondResult.stdout.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    const secondTerminal = secondEvents.at(-1);
    assert.equal(secondTerminal?.type, 'error', secondResult.stdout);
    assert.match(secondTerminal?.message ?? '', /Another active FullMeta run or mesh operation holds/);
    assert.equal(fs.readFileSync(probeLog, 'utf8').trim().split(/\r?\n/).filter((line) => line.startsWith('start ')).length, 1,
      'Only the lock owner may dispatch the mesh worker during concurrent preparation.');

    fs.writeFileSync(releasePath, 'release');
    const firstResult = await first.closed;
    assert.equal(firstResult.signal, null, firstResult.stderr);
    assert.equal(firstResult.status, 1, `${firstResult.stdout}\n${firstResult.stderr}`);
    const firstEvents = firstResult.stdout.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    const firstTerminal = firstEvents.at(-1);
    assert.equal(firstTerminal?.type, 'error', firstResult.stdout);
    assert.match(firstTerminal?.message ?? '', /Gmsh failed/);
    const invocations = fs.readFileSync(probeLog, 'utf8').trim().split(/\r?\n/);
    assert.equal(invocations.filter((line) => line.startsWith('start ')).length, 1);
    assert.equal(invocations.filter((line) => line.startsWith('end ')).length, 1);
    assert.equal(fs.existsSync(path.join(fixtureProject, '.fullmeta-run.lock')), false, 'The lock must be released after terminal preparation failure.');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

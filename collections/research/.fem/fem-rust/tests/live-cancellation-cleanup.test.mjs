import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createModelDocument } from '../../js/project-factory.js';

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(testDirectory, '../..');
const workspace = path.resolve(appRoot, '../..');
const scratch = path.join(workspace, '.scratch');
const bundle = path.join(appRoot, 'fem-rust/target/fem-local-bundle/x86_64-pc-windows-gnu/release');
const debugExecutable = path.join(appRoot, 'fem-rust/target/fem-local-native/x86_64-pc-windows-gnu/debug/fullmeta-fem.exe');
const femExecutable = process.env.FEM_CANCEL_CLEANUP_EXECUTABLE
  ? path.resolve(workspace, process.env.FEM_CANCEL_CLEANUP_EXECUTABLE)
  : debugExecutable;
const kernel = path.join(workspace, 'platform/kernel-server-rust/.build/kernel-cancel-cleanup/debug/fullmeta-kernel.exe');
const runtimeFiles = ['fullmeta-fem.exe', 'fullmeta_core.dll', 'fullmeta_model.dll', 'fullmeta_operation_contracts.dll'];

function buildKernel() {
  const result = spawnSync('cargo', ['+stable-x86_64-pc-windows-gnu', 'build', '--offline', '--manifest-path', 'platform/kernel-server-rust/Cargo.toml', '--target-dir', 'platform/kernel-server-rust/.build/kernel-cancel-cleanup'], {
    cwd: workspace, encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 8 * 1024 * 1024,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout || result.error?.message);
}

function compileBlockingMeshCompiler(output) {
  const source = `${output}.rs`;
  fs.writeFileSync(source, String.raw`
use std::{env, fs, thread, time::Duration};
fn main() {
    fs::write(env::var("FEM_CANCEL_MESH_MARKER").unwrap(), std::process::id().to_string()).unwrap();
    loop { thread::sleep(Duration::from_secs(1)); }
}
`);
  const result = spawnSync('rustc', ['+stable-x86_64-pc-windows-gnu', '--crate-name', 'blocking_gmsh', '--target', 'x86_64-pc-windows-gnu', source, '-o', output], {
    cwd: workspace, encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 2 * 1024 * 1024,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout || result.error?.message);
}

function createThermalModel(contract, folder) {
  const profile = contract.schemaDocument['x-fem-scenario'].profile;
  const model = createModelDocument({ modelId: 'CancelCleanup', profileId: 'thermal-2d', folder }, {
    applicationId: 'fem', schemaPath: 'applications/fem/fem.schema.json',
    profiles: { 'thermal-2d': { ...profile, elementFamily: 'triangle', formulation: 'T', starterDefaults: contract.schemaDocument['x-fem-scenario'].starterDefaults } },
  });
  const q = (expression, unit) => ({ expression: String(expression), unit });
  model.model.geometry.features = [{ id: 'rectangle', name: 'Plate', type: 'rectangle',
    position: [q(0, 'm'), q(0, 'm')], size: [q(1, 'm'), q(1, 'm')] }];
  model.model.selections = [{ id: 'domain', name: 'Domain', entity: 'domain', addresses: [{ membership: { rectangle: 'inside' } }] }];
  const material = { id: 'solid', name: 'Solid', selectionId: 'domain' };
  for (const property of contract.schemaDocument['x-fem-scenario'].materials.properties) {
    if (Object.hasOwn(property, 'default')) material[property.key] = structuredClone(property.default);
  }
  model.model.materials = [material];
  model.model.mesh.elementFamily = 'triangle';
  model.model.mesh.minSize = q(1, 'm');
  model.model.mesh.maxSize = q(1, 'm');
  model.model.mesh.gmsh.optimize = false;
  model.model.mesh.gmsh.optimizeNetgen = false;
  model.model.mesh.gmsh.smoothing = 0;
  model.model.physics.domainSelectionIds = ['domain'];
  model.model.study[0].id = 'stationary';
  model.model.study[0].discretization = { fieldFormulation: 'T', elementOrder: 1 };
  model.model.study[0].solver = { backend: 'faer', ordering: 'default', threads: 1, constitutiveQuadrature: 'centroid' };
  model.model.study[0].output = { csvFilename: 'temperature.csv', fieldFiles: true };
  return model;
}

function availablePort() {
  return new Promise((resolve, reject) => {
    const listener = net.createServer();
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const port = listener.address().port;
      listener.close(error => error ? reject(error) : resolve(port));
    });
  });
}

function sha(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function listFiles(root) {
  const files = [];
  const visit = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(file);
      else files.push([path.relative(root, file).replaceAll('\\', '/'), sha(fs.readFileSync(file))]);
    }
  };
  visit(root);
  return files.sort(([left], [right]) => left.localeCompare(right));
}

test('G1-01: live FEM cancellation removes run-owned staging and preserves an earlier result', {
  skip: process.platform !== 'win32', timeout: 180000,
}, async () => {
  buildKernel();
  for (const name of runtimeFiles) assert.ok(fs.statSync(path.join(bundle, name)).isFile(), `Build the FEM-local release bundle first: ${name}`);
  fs.mkdirSync(scratch, { recursive: true });
  const temporary = fs.mkdtempSync(path.join(scratch, `fem-live-cancel-cleanup-${randomUUID()}-`));
  const root = path.join(temporary, 'install');
  const folder = `projects/cancel_cleanup_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const project = path.join(root, folder);
  const marker = path.join(temporary, 'gmsh-entered.txt');
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  let server;
  let runReader;
  let activeOperationId;
  let origin;
  let serverOutput = '';

  try {
    const femApp = path.join(root, 'applications/fem');
    const runtime = path.join(femApp, '.runtime/x86_64-pc-windows-gnu/release');
    fs.mkdirSync(runtime, { recursive: true });
    fs.mkdirSync(project, { recursive: true });
    for (const name of runtimeFiles) {
      const source = name === 'fullmeta-fem.exe' ? femExecutable : path.join(bundle, name);
      assert.ok(fs.statSync(source).isFile(), `Missing current test input: ${source}`);
      fs.copyFileSync(source, path.join(runtime, name));
    }
    fs.copyFileSync(path.join(appRoot, 'fem.schema.json'), path.join(femApp, 'fem.schema.json'));
    fs.copyFileSync(path.join(appRoot, 'native-operations.json'), path.join(femApp, 'native-operations.json'));
    fs.cpSync(path.join(appRoot, 'fem-rust/src/scenarios'), path.join(femApp, 'fem-rust/src/scenarios'), { recursive: true });
    const scenario = JSON.parse(fs.readFileSync(path.join(appRoot, 'fem-rust/src/scenarios/thermal2d.json'), 'utf8'));
    const modelPath = path.join(project, 'fem_model.json');
    const model = createThermalModel(scenario, folder);
    fs.writeFileSync(modelPath, JSON.stringify(model));

    const priorRun = path.join(project, 'fem_runs/study-prior-completed');
    fs.mkdirSync(path.join(priorRun, 'output'), { recursive: true });
    fs.writeFileSync(path.join(priorRun, 'run.json'), JSON.stringify({ runId: 'study-prior-completed', state: 'completed' }));
    fs.writeFileSync(path.join(priorRun, 'output/result.csv'), 'prior-result,unchanged\n');
    const priorBaseline = listFiles(priorRun);

    const blockingMeshCompiler = path.join(runtime, 'blocking-mesh.exe');
    compileBlockingMeshCompiler(blockingMeshCompiler);
    const schemaPath = path.join(femApp, 'fem.schema.json');
    const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
    schema['x-fullmeta-runtime'].externalPrograms.mesh.executable = '.runtime/x86_64-pc-windows-gnu/release/blocking-mesh.exe';
    fs.writeFileSync(schemaPath, JSON.stringify(schema));
    const port = await availablePort();
    origin = `http://127.0.0.1:${port}`;
    server = spawn(kernel, ['--root', root, '--port', String(port)], {
      cwd: root, env: { ...process.env, FEM_CANCEL_MESH_MARKER: marker },
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const appendServerOutput = chunk => { serverOutput = `${serverOutput}${chunk.toString()}`.slice(-8000); };
    server.stdout.on('data', appendServerOutput);
    server.stderr.on('data', appendServerOutput);
    let startupError = '';
    let ready = false;
    for (let attempt = 0; attempt < 400; attempt++) {
      try {
        const response = await fetch(`${origin}/api/server/status`);
        if (response.ok) { ready = true; break; }
        startupError = `status returned ${response.status}`;
      } catch (error) { startupError = error.message; }
      if (server.exitCode !== null) break;
      await delay(25);
    }
    assert.ok(ready, `Kernel failed to start (${startupError})${serverOutput ? `\n${serverOutput}` : ''}`);

    const operationId = `cancel-cleanup-${randomUUID()}`;
    activeOperationId = operationId;
    const runId = `study-${sha(Buffer.from(operationId))}`;
    const headers = {
      origin, 'content-type': 'application/json', 'x-fullmeta-model-schema': 'applications/fem/fem.schema.json',
      'x-fullmeta-model-folder': encodeURIComponent(folder), 'x-fullmeta-model-file': encodeURIComponent('fem_model.json'),
      'x-fullmeta-study-id': 'stationary', 'x-fullmeta-document': encodeURIComponent(`${folder}/fem_model.json`),
      'x-fullmeta-operation-id': operationId,
    };
    const runResponsePromise = fetch(`${origin}/api/model/study/run`, { method: 'POST', headers, body: JSON.stringify(model), signal: AbortSignal.timeout(60000) });
    const runResponse = await runResponsePromise;
    assert.equal(runResponse.status, 200);
    assert.match(runResponse.headers.get('content-type') ?? '', /application\/x-ndjson/i);
    const reader = runResponse.body.getReader();
    runReader = reader;
    const events = [];
    let streamText = '';
    const readEvents = (async () => {
      const decoder = new TextDecoder();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        streamText += decoder.decode(value, { stream: true });
        const lines = streamText.split(/\r?\n/);
        streamText = lines.pop() ?? '';
        for (const line of lines.filter(Boolean)) events.push(JSON.parse(line));
      }
      if (streamText.trim()) events.push(JSON.parse(streamText));
    })();

    const deadline = Date.now() + 30000;
    while (!fs.existsSync(marker) && Date.now() < deadline) await delay(20);
    assert.ok(fs.existsSync(marker), `FEM Study did not reach the blocking mesh compiler. ${serverOutput}`);
    const runs = path.join(project, 'fem_runs');
    const stagingNames = fs.readdirSync(runs).filter(name => name.startsWith('.geometry-') && name.endsWith('-stationary'));
    assert.equal(stagingNames.length, 1, `expected one active Study geometry staging folder, found ${stagingNames.join(', ')}`);
    const staging = path.join(runs, stagingNames[0]);
    const runDirectory = path.join(runs, runId);
    assert.ok(fs.statSync(staging).isDirectory(), 'the run-owned geometry staging directory must exist before cancellation');
    assert.equal(JSON.parse(fs.readFileSync(path.join(runDirectory, 'run.json'), 'utf8')).state, 'running');

    // Seed the other private paths owned by the same in-flight run so the
    // cancellation action is checked against their exact cleanup contract.
    const caseGeometry = path.join(runs, `.case-geometry-${runId}-0001`);
    const caseWork = path.join(runDirectory, 'case-work/case-0001');
    fs.mkdirSync(caseWork, { recursive: true });
    fs.writeFileSync(path.join(caseWork, 'model.json'), '{}');
    fs.mkdirSync(caseGeometry, { recursive: true });
    fs.writeFileSync(path.join(caseGeometry, 'temporary.geo'), '// interrupted sweep geometry');
    fs.writeFileSync(path.join(runDirectory, '.run-record-1234-9.tmp'), 'interrupted write');
    const cancel = await fetch(`${origin}/api/model/operation/cancel`, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ operationId }),
    });
    const cancelBody = await cancel.text();
    assert.equal(cancel.status, 200, cancelBody);
    await readEvents;
    const terminal = events.at(-1);
    assert.equal(terminal?.type, 'cancelled', JSON.stringify(events));
    assert.equal(terminal?.state, 'cancelled');
    const cancelledRecord = JSON.parse(fs.readFileSync(path.join(runDirectory, 'run.json'), 'utf8'));
    assert.equal(cancelledRecord.state, 'cancelled');
    assert.equal(fs.existsSync(staging), false, 'cancelled run geometry staging must be removed');
    assert.equal(fs.existsSync(caseGeometry), false, 'cancelled run sweep-geometry staging must be removed');
    assert.equal(fs.existsSync(path.join(runDirectory, 'case-work')), false, 'cancelled run case-work must be removed');
    assert.equal(fs.existsSync(path.join(runDirectory, '.run-record-1234-9.tmp')), false, 'cancelled run record temporary must be removed');
    assert.deepEqual(listFiles(priorRun), priorBaseline, 'cancelling the new run must not change an earlier completed result');
  } finally {
    if (server && server.exitCode === null && activeOperationId && origin) {
      await fetch(`${origin}/api/model/operation/cancel`, {
        method: 'POST', headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({ operationId: activeOperationId }), signal: AbortSignal.timeout(10000),
      }).catch(() => {});
    }
    if (runReader) await Promise.race([runReader.cancel().catch(() => {}), delay(2000)]);
    if (server && server.exitCode === null) {
      server.kill();
      await Promise.race([once(server, 'exit'), delay(2000)]);
    }
    const resolved = path.resolve(temporary);
    assert.ok(resolved.startsWith(path.resolve(scratch) + path.sep), `refusing cleanup outside scratch: ${resolved}`);
    let removalError;
    for (let attempt = 0; attempt < 6; attempt++) {
      try { fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); removalError = undefined; break; }
      catch (error) { removalError = error; await delay(150); }
    }
    if (removalError) throw removalError;
  }
});

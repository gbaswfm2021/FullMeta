// Manual same-candidate full-solver comparison for SP-01.
// Run after building the FEM-local release bundle:
//   node applications/fem/fem-rust/tests/sparse-route-fullsolve-benchmark.mjs
// Set SPARSE_BENCH_REPEATS to change the measured repetitions (default: 3).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createModelDocument } from '../../js/project-factory.js';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const applicationRoot = path.resolve(packageRoot, '..');
const bundle = path.join(packageRoot, 'target', 'fem-local-bundle', 'x86_64-pc-windows-gnu', 'release');
const executable = path.join(bundle, 'fullmeta-fem.exe');
const gmsh = path.join(packageRoot, 'vendor', 'gmsh-4.15.2', 'gmsh-4.15.2-Windows64', 'gmsh.exe');
assert(fs.existsSync(executable), `Missing FEM-local release executable: ${executable}`);
assert(fs.existsSync(gmsh), `Missing bundled Gmsh executable: ${gmsh}`);

const repeats = Number(process.env.SPARSE_BENCH_REPEATS ?? 3);
assert(Number.isInteger(repeats) && repeats >= 3 && repeats <= 9, 'SPARSE_BENCH_REPEATS must be an integer from 3 through 9.');
const maxElementSize = Number(process.env.SPARSE_BENCH_MAX_SIZE ?? 0.025);
assert(Number.isFinite(maxElementSize) && maxElementSize >= 0.008 && maxElementSize <= 0.1,
  'SPARSE_BENCH_MAX_SIZE must be between 0.008 and 0.1 m.');
const sha256 = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const scalar = (expression, unit) => ({ expression: String(expression), unit });
const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};
const temp = fs.mkdtempSync(path.join(packageRoot, 'target', 'sparse-fullsolve-benchmark-'));

try {
  const runtime = path.join(temp, '.runtime', 'x86_64-pc-windows-gnu', 'release');
  const scenarios = path.join(temp, 'fem-rust', 'src', 'scenarios');
  fs.mkdirSync(runtime, { recursive: true });
  fs.mkdirSync(scenarios, { recursive: true });
  fs.mkdirSync(path.join(temp, 'projects'), { recursive: true });
  fs.copyFileSync(executable, path.join(runtime, 'fullmeta-fem.exe'));
  for (const name of ['fullmeta_core.dll', 'fullmeta_model.dll', 'fullmeta_operation_contracts.dll']) {
    const source = path.join(bundle, name);
    assert(fs.existsSync(source), `Missing FEM-local runtime DLL: ${source}`);
    fs.copyFileSync(source, path.join(runtime, name));
  }
  fs.cpSync(path.join(packageRoot, 'src', 'scenarios'), scenarios, { recursive: true });
  const schemaPath = path.join(temp, 'fem.schema.json');
  fs.copyFileSync(path.join(applicationRoot, 'fem.schema.json'), schemaPath);

  const scenario = JSON.parse(fs.readFileSync(path.join(scenarios, 'thermal2d.json'), 'utf8'));
  const metadata = scenario.schemaDocument['x-fem-scenario'];
  const profileId = 'thermal-2d';
  const model = createModelDocument({ modelId: 'SparseRouteBenchmark', profileId, folder: 'projects/template' }, {
    applicationId: 'fem', schemaPath: 'applications/fem/fem.schema.json',
    profiles: { [profileId]: { ...metadata.profile, elementFamily: 'triangle', formulation: 'T', starterDefaults: metadata.starterDefaults } },
  });
  model.model.geometry.features.push({
    id: 'plate', name: 'Plate', type: 'rectangle',
    position: [scalar(0, 'm'), scalar(0, 'm')], size: [scalar(1, 'm'), scalar(1, 'm')],
  });
  model.model.selections.push(
    { id: 'domain', name: 'Domain', entity: 'domain', addresses: [{ membership: { plate: 'inside' } }] },
    { id: 'boundary', name: 'Boundary', entity: 'boundary', addresses: [{ membership: { plate: 'boundary' } }] },
  );
  model.model.mesh.maxSize = scalar(maxElementSize, 'm');
  model.model.mesh.minSize = scalar(maxElementSize * 0.4, 'm');
  model.model.materials.push({
    id: 'material', name: 'Material', selectionId: 'domain',
    thermalConductivity: scalar(1, 'W/(m*K)'),
  });
  model.model.physics.domainSelectionIds = ['domain'];
  model.model.physics.source = {
    id: 'source', name: 'Heat generation', type: 'domainSource', selectionId: 'domain',
    values: scenario.schemaDocument['x-fem-physics'].boundaryDefaultsByFormulation.T.domainSource.values
      .map(value => ({ ...value, expression: '1000' })),
  };
  model.model.physics.wall = {
    id: 'wall', name: 'Fixed temperature', type: 'dirichlet', selectionId: 'boundary',
    value: { expression: '293.15', unit: 'K' },
  };
  model.model.study = [{
    id: 'study', name: 'Stationary benchmark', type: 'stationary', physicsId: 'physics',
    discretization: { fieldFormulation: 'T', elementOrder: 1 },
    solver: { backend: 'rivrs', ordering: 'metis', threads: 1, constitutiveQuadrature: 'standard' },
  }];

  const samples = { structured: [], general: [] };
  let referenceMesh = null;
  let referenceField = null;
  let activeUnknowns = null;
  let matrixSlots = null;
  let elementSlots = null;
  let residualMax = 0;
  const runOne = (route, repetition, measured) => {
    const project = `projects/${route}-${String(repetition).padStart(2, '0')}`;
    fs.mkdirSync(path.join(temp, project), { recursive: true });
    const document = structuredClone(model);
    fs.writeFileSync(path.join(temp, project, 'fem_model.json'), JSON.stringify(document));
    const env = {
      ...process.env,
      FULLMETA_ROOT: temp,
      FULLMETA_MODEL_SCHEMA_FILE: schemaPath,
      FULLMETA_PREFLIGHT_MODEL_SHA256: '',
      FULLMETA_MODEL_FOLDER: project,
      FULLMETA_STUDY_ID: 'study',
      FULLMETA_GMSH_PATH: gmsh,
      FULLMETA_FEM_FORCE_GENERAL_SOLVER: route === 'general' ? '1' : '0',
      FULLMETA_FEM_DETAILED_STAGE_TIMINGS: '1',
    };
    delete env.FULLMETA_CORE_DLL;
    delete env.FULLMETA_MODEL_DLL;
    delete env.FULLMETA_CONTRACTS_DLL;
    const run = spawnSync(path.join(runtime, 'fullmeta-fem.exe'), ['--server'], {
      env, input: JSON.stringify(document), encoding: 'utf8', timeout: 300_000,
    });
    assert.equal(run.status, 0, `${route}/${repetition}: ${run.error ?? ''}\n${run.stdout}\n${run.stderr}`);
    const events = run.stdout.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
    const complete = events.find(event => event.type === 'complete' && event.state === 'success');
    assert(complete, `${route}/${repetition}: ${run.stdout}`);
    const runDirectory = path.join(temp, ...complete.runDirectory.split('/'));
    const record = JSON.parse(fs.readFileSync(path.join(runDirectory, 'run.json'), 'utf8'));
    const stdout = fs.readFileSync(path.join(runDirectory, record.artifacts.stdout), 'utf8');
    const summary = stdout.match(/(\d+) unknowns · (\d+) triangles · residual ([\deE+.-]+)/);
    const pattern = stdout.match(/\((\d+) matrix slots, (\d+) element slots\)/);
    assert(summary && pattern, `${route}/${repetition}: solver log lacks DOF, residual, or sparse-pattern metadata.\n${stdout}`);
    const stageRows = fs.readFileSync(path.join(runDirectory, record.solver.stageTimings), 'utf8').trim().split(/\r?\n/).slice(1);
    const stages = Object.fromEntries(stageRows.map(line => {
      const [, , stage, duration] = line.split(',');
      return [stage, Number(duration)];
    }));
    for (const stage of ['assembly', 'symbolic-analysis', 'factorization', 'solve']) {
      assert(Number.isFinite(stages[stage]), `${route}/${repetition}: missing ${stage} stage timing; got ${JSON.stringify(stages)} from ${stageRows.join(' | ')}`);
    }
    const output = JSON.parse(fs.readFileSync(path.join(runDirectory, record.artifacts.fields), 'utf8'));
    assert.equal(output.fields.T.real.length, output.nodes.length);
    const meshSignature = JSON.stringify({ nodes: output.nodes, triangles: output.triangles });
    if (referenceMesh === null) referenceMesh = meshSignature;
    else assert.equal(meshSignature, referenceMesh, 'route and repetition must use the same deterministic mesh');
    const field = output.fields.T.real;
    if (referenceField === null) referenceField = field;
    else for (let i = 0; i < field.length; i++) {
      assert(Math.abs(field[i] - referenceField[i]) <= 1e-9 * Math.max(1, Math.abs(referenceField[i])),
        `${route}/${repetition}: solution differs from the reference at node ${i}.`);
    }
    const unknowns = Number(summary[1]);
    const matrixNnz = Number(pattern[1]);
    const elementNnz = Number(pattern[2]);
    const residual = Number(summary[3]);
    assert(Number.isFinite(residual) && residual < 1e-8, `${route}/${repetition}: residual ${residual}`);
    if (activeUnknowns === null) activeUnknowns = unknowns;
    else assert.equal(unknowns, activeUnknowns);
    if (matrixSlots === null) matrixSlots = matrixNnz;
    else assert.equal(matrixNnz, matrixSlots);
    if (elementSlots === null) elementSlots = elementNnz;
    else assert.equal(elementNnz, elementSlots);
    residualMax = Math.max(residualMax, residual);
    const profile = stdout.match(/profile: rivrs .* (?:factorization|route).*$/m)?.[0] ??
      stdout.match(/profile: rivrs .*$/m)?.[0] ?? 'route line not found';
    const factorizationCount = stageRows.filter(line => line.split(',')[2] === 'factorization').length;
    assert.equal(factorizationCount, 1, 'a stationary solve must factor the matrix once');
    if (measured) samples[route].push({
      stages,
      solverMs: ['assembly', 'symbolic-analysis', 'factorization', 'solve'].reduce((sum, key) => sum + stages[key], 0),
      profile,
    });
  };

  // Warm each path once, then alternate routes to reduce ordering and thermal drift.
  runOne('structured', 'warmup', false);
  runOne('general', 'warmup', false);
  for (let repetition = 1; repetition <= repeats; repetition++) {
    const order = repetition % 2 ? ['structured', 'general'] : ['general', 'structured'];
    for (const route of order) runOne(route, repetition, true);
  }

  const report = {
    executableSha256: sha256(executable),
    backend: 'rivrs', ordering: 'metis', threads: 1,
    formulation: 'Thermal2D T, P1 triangles', mesh: `1 m × 1 m; max element size ${maxElementSize} m`,
    repetitionsPerRoute: repeats,
    dofs: activeUnknowns,
    matrixSlots: matrixSlots,
    elementSlots: elementSlots,
    factorizationCountPerSolve: 1,
    maximumRelativeResidual: residualMax,
    routes: Object.fromEntries(Object.entries(samples).map(([route, values]) => [route, {
      medianStageMs: Object.fromEntries(['assembly', 'symbolic-analysis', 'factorization', 'solve'].map(stage =>
        [stage, median(values.map(value => value.stages[stage]))])),
      medianSolverTotalMs: median(values.map(value => value.solverMs)),
      observedProfiles: [...new Set(values.map(value => value.profile))],
    }])),
    fieldAgreement: 'all released nodal temperatures matched within 1e-9 relative scaling',
  };
  console.log(JSON.stringify(report, null, 2));
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}

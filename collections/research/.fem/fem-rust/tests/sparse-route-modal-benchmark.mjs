// Manual shifted-mode comparison using a prepared synthetic FEM worker case.
// Run after building the FEM-local release bundle.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const rust = fileURLToPath(new URL('../', import.meta.url));
const fem = path.resolve(rust, '..');
const release = path.join(rust, 'target/fem-local-bundle/x86_64-pc-windows-gnu/release');
const scratch = fs.mkdtempSync(path.join(rust, 'target/modal-route-'));
const sha = value => createHash('sha256').update(value).digest('hex');
const sorted = value => Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, item]) => [key, sorted(item)])) : value;
const write = (name, value) => fs.writeFileSync(path.join(scratch, name), JSON.stringify(value));
const quantity = (expression, unit) => ({ expression: String(expression), unit });
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const runtime = path.join(scratch, '.runtime/x86_64-pc-windows-gnu/release');
const executable = path.join(runtime, 'fullmeta-fem.exe');

function createMesh(divisions) {
  const side = divisions + 1;
  const node = (i, j) => j * side + i;
  const lines = ['FULLMETA_MESH/2'];
  const cells = [];
  for (let j = 0; j <= divisions; j++) for (let i = 0; i <= divisions; i++) {
    lines.push(`V,${node(i, j)},${i / divisions},${j / divisions},0`);
  }
  for (let j = 0; j < divisions; j++) for (let i = 0; i < divisions; i++) {
    const bl = node(i, j), br = node(i + 1, j), tl = node(i, j + 1), tr = node(i + 1, j + 1);
    cells.push([bl, br, tr], [bl, tr, tl]);
  }
  for (const [index, cell] of cells.entries()) lines.push(`Q,${index},${cell.join(',')},7`);
  let edgeIndex = 0;
  for (let i = 0; i < divisions; i++) {
    for (const [a, b] of [[node(i, 0), node(i + 1, 0)], [node(divisions, i), node(divisions, i + 1)],
      [node(i + 1, divisions), node(i, divisions)], [node(0, i + 1), node(0, i)]]) {
      lines.push(`E,${edgeIndex++},${a},${b},8`);
    }
  }
  fs.writeFileSync(path.join(scratch, 'mesh.txt'), `${lines.join('\n')}\n`);
  write('map.json', { physicalGroups: [{ selectionId: 'domain', physicalTag: 7 }],
    boundarySelections: [{ id: 'wall', physicalTag: 8 }],
    domainCellSelections: { domain: cells.map((_, index) => index) } });
  const adjacency = Array.from({ length: side ** 2 }, () => new Set());
  const interior = index => index % side > 0 && index % side < divisions
    && Math.floor(index / side) > 0 && Math.floor(index / side) < divisions;
  for (const cell of cells) for (const left of cell) for (const right of cell) {
    if (interior(left) && interior(right)) adjacency[left].add(right);
  }
  return { nodes: side ** 2, triangles: cells.length, dofs: (divisions - 1) ** 2,
    freeGraphSlots: adjacency.reduce((sum, row) => sum + row.size, 0) };
}

try {
  fs.mkdirSync(runtime, { recursive: true });
  for (const name of ['fullmeta-fem.exe', 'fullmeta_core.dll', 'fullmeta_model.dll', 'fullmeta_operation_contracts.dll']) {
    fs.copyFileSync(path.join(release, name), path.join(runtime, name));
  }
  fs.cpSync(path.join(rust, 'src/scenarios'), path.join(scratch, 'fem-rust/src/scenarios'), { recursive: true });
  const schema = path.join(scratch, 'fem.schema.json');
  fs.copyFileSync(path.join(fem, 'fem.schema.json'), schema);
  const backend = 'rivrs', ordering = 'metis', threads = 1, krylov = 24, tolerance = 1e-8;
  const exact = -2 * Math.PI ** 2;
  for (const divisions of [24, 48]) {
    const mesh = createMesh(divisions);
    for (const imaginary of [0, 1]) {
      const shift = { realPerSecond: -18, imaginaryPerSecond: imaginary };
      const model = { scenario: { profileId: 'thermal-2d' }, model: {
        parameters: [], mesh: { periodicPairIds: [] }, materials: [{ id: 'material', selectionId: 'domain',
          thermalConductivity: quantity(1, 'W/(m*K)'), volumetricHeatCapacity: quantity(1, 'W*s/(m^3*K)') }],
        physics: { id: 'physics', formulation: 'T', wall: { id: 'wall', type: 'dirichlet',
          selectionId: 'wall', value: quantity(0, 'K') } },
        study: [{ id: 'study', type: 'eigenfrequency', physicsId: 'physics', eigenfrequency: {
          modeCount: 1, krylovDimension: krylov, residualTolerance: tolerance,
          shift: { real: quantity(shift.realPerSecond, 'Hz'), imaginary: quantity(imaginary, 'Hz') } } }],
      } };
      const modelText = JSON.stringify(sorted(model));
      fs.writeFileSync(path.join(scratch, 'model.json'), modelText);
      write('case.json', { schema: 'fullmeta-eigenfrequency-case/1', studyType: 'eigenfrequency',
        solver: 'thermal-2d', studyId: 'study', caseIndex: 0, modelFile: 'model.json',
        meshFile: 'mesh.txt', modelMapFile: 'map.json', outputDirectory: 'out', fieldFiles: false,
        solverSettings: { fieldFormulation: 'T', elementOrder: 1, constitutiveQuadrature: 'standard',
          solverThreads: threads, solverBackend: backend, solverOrdering: ordering,
          residualTolerance: tolerance, modeCount: 1, krylovDimension: krylov },
        case: { globalParameters: {}, globalParameterDimensions: {}, parameterOverrides: [], shift } });
      const env = { ...process.env, FULLMETA_MODEL_SCHEMA_FILE: schema,
        FULLMETA_PREFLIGHT_MODEL_SHA256: sha(modelText), FULLMETA_FEM_DETAILED_STAGE_TIMINGS: '1' };
      for (const key of ['FULLMETA_CORE_DLL', 'FULLMETA_MODEL_DLL', 'FULLMETA_CONTRACTS_DLL']) delete env[key];
      const samples = { structured: [], general: [] };
      const profiles = new Set();
      let reference;
      let maximumResidual = 0;
      for (let repetition = 0; repetition < 4; repetition++) {
        const routes = repetition % 2 ? ['general', 'structured'] : ['structured', 'general'];
        for (const route of routes) {
          const started = performance.now();
          const result = spawnSync(executable,
            ['--scenario-runtime', 'scalarSimplexP1', 'thermal-2d', '--solve', path.join(scratch, 'case.json')],
            { env: { ...env, FULLMETA_FEM_FORCE_GENERAL_SOLVER: route === 'general' ? '1' : '0' },
              encoding: 'utf8', timeout: 120_000 });
          const elapsed = performance.now() - started;
          assert.equal(result.status, 0, `${result.error ?? ''}\n${result.stdout}\n${result.stderr}`);
          const marker = result.stdout.split(/\r?\n/).find(line => line.startsWith('FULLMETA_EIGENFREQUENCY_MODE '));
          assert(marker, result.stdout);
          const mode = JSON.parse(marker.slice('FULLMETA_EIGENFREQUENCY_MODE '.length));
          const { realPerSecond: rate, imaginaryPerSecond: imag } = mode.temporalEigenvalue;
          assert(Math.abs(rate - exact) < 0.01 * Math.abs(exact) && Math.abs(imag) < 1e-8, marker);
          assert(mode.relativeResidual < tolerance, marker);
          reference ??= rate;
          assert(Math.abs(reference - rate) < 1e-8, marker);
          maximumResidual = Math.max(maximumResidual, mode.relativeResidual);
          for (const line of result.stdout.split(/\r?\n/).filter(line => /profile:/.test(line))) {
            profiles.add(`${route}: ${line.replace(/\s+\d+(\.\d+)?s\b/g, '')}`);
          }
          if (repetition > 0) samples[route].push(elapsed);
        }
      }
      console.log(JSON.stringify({ executableSha256: sha(fs.readFileSync(executable)), backend, ordering, threads,
        divisions, ...mesh, shift, exact, computedRate: reference, maximumResidual, krylov,
        timingScope: 'native worker elapsed including process startup and assembly',
        samplesMs: samples, medianWorkerMs: { structured: median(samples.structured), general: median(samples.general) },
        reportedProfiles: [...profiles] }));
    }
  }
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}

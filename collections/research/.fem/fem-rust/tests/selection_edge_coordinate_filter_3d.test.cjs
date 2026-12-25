// G0-02 case: 3D edge selection keeps only edges on a coordinate zero set.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');

const crate = path.resolve(__dirname, '..');
const app = path.resolve(crate, '..');
const workspace = path.resolve(app, '../..');
const executable = process.env.FULLMETA_FEM_EXE
  || path.join(crate, 'target/fem-local-bundle/x86_64-pc-windows-gnu/release/fullmeta-fem.exe');
const gmsh = path.join(crate, 'vendor/gmsh-4.15.2/gmsh-4.15.2-Windows64/gmsh.exe');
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

function run(file, args, options = {}) {
  const result = spawnSync(file, args, {
    cwd: workspace, env, encoding: 'utf8', timeout: 120000, windowsHide: true, ...options,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, `${file} ${args.join(' ')}\n${result.stderr}\n${result.stdout}`);
  return result.stdout;
}

function parseSelectedLines(file) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const nodes = new Map();
  const physicalNames = new Map();
  const selected = [];
  let index = lines.indexOf('$PhysicalNames');
  assert.ok(index >= 0, 'mesh contains physical names');
  let count = Number(lines[++index]);
  for (let row = 0; row < count; row++) {
    const match = lines[++index].trim().match(/^(\d+)\s+(\d+)\s+"(.*)"$/);
    if (match) physicalNames.set(`${Number(match[1])}:${Number(match[2])}`, match[3]);
  }
  index = lines.indexOf('$Nodes');
  assert.ok(index >= 0, 'mesh contains nodes');
  count = Number(lines[++index]);
  for (let row = 0; row < count; row++) {
    const values = lines[++index].trim().split(/\s+/).map(Number);
    nodes.set(values[0], values.slice(1, 4));
  }
  index = lines.indexOf('$Elements');
  assert.ok(index >= 0, 'mesh contains elements');
  count = Number(lines[++index]);
  for (let row = 0; row < count; row++) {
    const values = lines[++index].trim().split(/\s+/).map(Number);
    if (values[1] !== 1 || values[3] !== 1) continue;
    selected.push(values.slice(3 + values[2]).map(id => nodes.get(id)));
  }
  return { physicalNames, selected };
}

function edgeKey(points) {
  let axis = -1;
  for (let current = 0; current < 3; current++) {
    if (Math.abs(points[0][current] - points[1][current]) > 1e-8) {
      if (axis >= 0) return null;
      axis = current;
    }
  }
  if (axis < 0) return null;
  const fixed = points[0].map((value, current) => current === axis ? null : `${current}=${Math.round(value)}`)
    .filter(Boolean).sort();
  return `${axis}|${fixed.join(',')}`;
}

test('G0-02 3D edge coordinate filter selects only the four box edges on z=0', async t => {
  const { createModelDocument } = await import(pathToFileURL(path.join(app, 'js/project-factory.js')).href);
  const profileId = 'acoustic-3d';
  const model = createModelDocument({
    modelId: 'G002EdgeCoordinateFilter3D', profileId, folder: 'projects/G002EdgeCoordinateFilter3D',
  }, {
    applicationId: 'fem', schemaPath: 'applications/fem/fem.schema.json',
    profiles: {
      [profileId]: {
        ...scenario.profile, elementFamily: 'tetrahedron', formulation: scenario.profile.formulations[0],
        starterDefaults: scenario.starterDefaults,
      },
    },
  });
  model.model.geometry.tolerance = q(1e-7);
  model.model.geometry.features = [{
    id: 'box', name: 'Box', type: 'box', position: [q(0), q(0), q(0)], size: [q(1), q(1), q(1)],
  }];
  model.model.selections = [
    { id: 'domain', name: 'Box domain', entity: 'domain', addresses: [{ membership: { box: 'inside' } }] },
    { id: 'bottomEdges', name: 'Bottom edges', entity: 'edge', coordinateExpression: 'z',
      addresses: [{ membership: { box: 'boundary' } }] },
  ];
  const material = { id: 'material', name: 'Material', selectionId: 'domain' };
  for (const property of scenario.materials.properties) material[property.key] = structuredClone(property.default);
  model.model.materials = [material];
  model.model.physics.domainSelectionIds = ['domain'];
  model.model.physics.formulation = scenario.profile.formulations[0];
  model.model.physics.frequency = { expression: '100', unit: 'Hz' };
  model.model.mesh.elementFamily = 'tetrahedron';
  model.model.mesh.minSize = q(0.3);
  model.model.mesh.maxSize = q(0.7);
  model.model.mesh.gmsh = {
    algorithm3D: 1, elementOrder: 1, optimize: false, optimizeNetgen: false,
    optimizeThreshold: 0.3, smoothing: 0, threads: 1,
  };

  const validation = JSON.parse(run(executable, ['--validate', '-'], { input: JSON.stringify(model) }));
  assert.equal(validation.valid, true, JSON.stringify(validation));
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fullmeta-g0-02-edge-filter-3d-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const inputPath = path.join(directory, 'model.json');
  fs.writeFileSync(inputPath, `${JSON.stringify(model, null, 2)}\n`);
  const compiled = JSON.parse(run(executable, ['compile', inputPath, '--output-dir', directory, '--overwrite']));
  const map = JSON.parse(fs.readFileSync(compiled.mapPath, 'utf8'));
  assert.equal(map.edgeSelections.length, 1);
  assert.equal(map.edgeSelections[0].id, 'bottomEdges');
  assert.equal(map.edgeSelections[0].entity, 'edge');
  assert.deepEqual(map.edgeSelections[0].addresses, ['*']);
  const meshPath = path.join(directory, 'output.msh');
  run(gmsh, [compiled.geoPath, '-3', '-format', 'msh2', '-save_all', '-o', meshPath, '-v', '2']);
  const mesh = parseSelectedLines(meshPath);
  assert.equal(mesh.physicalNames.get('1:1'), 'Bottom edges');
  assert.ok(mesh.selected.length > 0, 'the coordinate filter selects line elements');
  assert.ok(mesh.selected.every(points => points.length === 2 && points.every(([, , z]) => Math.abs(z) < 1e-8)),
    'every selected edge segment lies on z=0');
  const edgeKeys = [...new Set(mesh.selected.map(edgeKey).filter(Boolean))].sort();
  assert.equal(edgeKeys.length, 4, 'the z=0 face has four selected box edges');

  const artifactRoot = process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR;
  if (artifactRoot) {
    fs.mkdirSync(artifactRoot, { recursive: true });
    const files = {
      'model.json': Buffer.from(`${JSON.stringify(model, null, 2)}\n`),
      'validation.json': Buffer.from(`${JSON.stringify(validation, null, 2)}\n`),
      'compile.json': Buffer.from(`${JSON.stringify({ geometryHash: compiled.geometryHash,
        edgeSelections: map.edgeSelections }, null, 2)}\n`),
      'geometry.geo': fs.readFileSync(compiled.geoPath),
      'geometry-map.json': fs.readFileSync(compiled.mapPath),
      'mesh.msh': fs.readFileSync(meshPath),
      'edge-observation.json': Buffer.from(`${JSON.stringify({
        selectionId: 'bottomEdges', coordinateExpression: 'z', physicalName: mesh.physicalNames.get('1:1'),
        selectedLineElements: mesh.selected.length, distinctBoxEdges: edgeKeys,
      }, null, 2)}\n`),
    };
    const artifacts = {};
    for (const [name, bytes] of Object.entries(files)) {
      fs.writeFileSync(path.join(artifactRoot, name), bytes);
      artifacts[name] = { bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
    }
    fs.writeFileSync(path.join(artifactRoot, 'manifest.json'), `${JSON.stringify({
      caseId: 'G0-02-MODEL2-SELECTION-3D-EDGE-COORDINATE-FILTER-01', profileId, dimension: 3,
      expected: { entity: 'edge', filterZeroSet: 'z=0', selectedEdges: 4 },
      observed: { selectedLineElements: mesh.selected.length, distinctSelectedEdges: edgeKeys.length,
        allSelectedSegmentsOnZ0: true, geometryHash: compiled.geometryHash }, artifacts,
    }, null, 2)}\n`);
  }
});

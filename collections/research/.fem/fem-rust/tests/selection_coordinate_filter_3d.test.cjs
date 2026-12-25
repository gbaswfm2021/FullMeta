// G0-02 case: a 3D boundary selection keeps only entities on its coordinate zero set.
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

function parseSelectedSurfaceTriangles(file) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const nodes = new Map();
  const physicalNames = new Map();
  const triangles = [];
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
    if (values[1] !== 2 || values[3] !== 1) continue;
    const nodeIds = values.slice(3 + values[2]);
    const points = nodeIds.map(id => nodes.get(id));
    triangles.push({
      points,
      center: [0, 1, 2].map(axis => points.reduce((sum, point) => sum + point[axis], 0) / points.length),
    });
  }
  return { physicalNames, triangles };
}

test('G0-02 3D boundary coordinate filter selects only the box face z=1', async t => {
  const { createModelDocument } = await import(pathToFileURL(path.join(app, 'js/project-factory.js')).href);
  const profileId = 'acoustic-3d';
  const model = createModelDocument({
    modelId: 'G002CoordinateFilter3D', profileId, folder: 'projects/G002CoordinateFilter3D',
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
    { id: 'top', name: 'Top face', entity: 'boundary', coordinateExpression: 'z-1',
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
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fullmeta-g0-02-filter-3d-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const inputPath = path.join(directory, 'model.json');
  fs.writeFileSync(inputPath, `${JSON.stringify(model, null, 2)}\n`);
  const compiled = JSON.parse(run(executable, ['compile', inputPath, '--output-dir', directory, '--overwrite']));
  const map = JSON.parse(fs.readFileSync(compiled.mapPath, 'utf8'));
  assert.equal(map.boundarySelections.length, 1);
  assert.equal(map.boundarySelections[0].id, 'top');
  assert.equal(map.boundarySelections[0].entity, 'face');
  assert.deepEqual(map.boundarySelections[0].addresses, ['*']);

  const meshPath = path.join(directory, 'output.msh');
  run(gmsh, [compiled.geoPath, '-3', '-format', 'msh2', '-save_all', '-o', meshPath, '-v', '2']);
  const mesh = parseSelectedSurfaceTriangles(meshPath);
  assert.equal(mesh.physicalNames.get('2:1'), 'Top face');
  assert.ok(mesh.triangles.length > 0, 'the coordinate filter selects triangles');
  assert.ok(mesh.triangles.every(({ points, center: [, , z] }) =>
    points.every(point => Math.abs(point[2] - 1) < 1e-8) && Math.abs(z - 1) < 1e-8),
  'every selected surface triangle lies on z=1');

  const artifactRoot = process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR;
  if (artifactRoot) {
    fs.mkdirSync(artifactRoot, { recursive: true });
    const files = {
      'model.json': Buffer.from(`${JSON.stringify(model, null, 2)}\n`),
      'validation.json': Buffer.from(`${JSON.stringify(validation, null, 2)}\n`),
      'compile.json': Buffer.from(`${JSON.stringify({ geometryHash: compiled.geometryHash,
        boundarySelections: map.boundarySelections }, null, 2)}\n`),
      'geometry.geo': fs.readFileSync(compiled.geoPath),
      'geometry-map.json': fs.readFileSync(compiled.mapPath),
      'mesh.msh': fs.readFileSync(meshPath),
      'surface-observation.json': Buffer.from(`${JSON.stringify({
        selectionId: 'top', coordinateExpression: 'z-1', physicalName: mesh.physicalNames.get('2:1'),
        selectedTriangleCount: mesh.triangles.length, allSelectedTrianglesOnZ1: true,
      }, null, 2)}\n`),
    };
    const artifacts = {};
    for (const [name, bytes] of Object.entries(files)) {
      fs.writeFileSync(path.join(artifactRoot, name), bytes);
      artifacts[name] = { bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
    }
    fs.writeFileSync(path.join(artifactRoot, 'manifest.json'), `${JSON.stringify({
      caseId: 'G0-02-MODEL2-SELECTION-3D-BOUNDARY-COORDINATE-FILTER-01', profileId, dimension: 3,
      expected: { entity: 'boundary', filterZeroSet: 'z-1=0', selectedFace: 'z=1' },
      observed: { selectedTriangleCount: mesh.triangles.length, allSelectedTrianglesOnZ1: true,
        geometryHash: compiled.geometryHash }, artifacts,
    }, null, 2)}\n`);
  }
});

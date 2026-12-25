// G0-02 native Model 2 input/output case for a 2D Boolean intersection.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {spawnSync} = require('node:child_process');

const crate = path.resolve(__dirname, '..');
const app = path.resolve(crate, '..');
const workspace = path.resolve(app, '../..');
const executable = process.env.FULLMETA_FEM_EXE || path.join(app, '.runtime/x86_64-pc-windows-gnu/release/fullmeta-fem.exe');
const gmsh = path.join(crate, 'vendor/gmsh-4.15.2/gmsh-4.15.2-Windows64/gmsh.exe');
const env = {...process.env, FULLMETA_ROOT: workspace, FULLMETA_MODEL_SCHEMA_FILE: path.join(app, 'fem.schema.json')};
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
const q = expression => ({expression: String(expression), unit: 'm'});
const rectangle = (id, position, size) => ({
  id, name: id, type: 'rectangle', position: position.map(q), size: size.map(q),
});

function run(file, args, options = {}) {
  const result = spawnSync(file, args, {cwd: workspace, env, encoding: 'utf8', timeout: 120000, windowsHide: true, ...options});
  assert.ifError(result.error);
  assert.equal(result.status, 0, `${file} ${args.join(' ')}\n${result.stderr}\n${result.stdout}`);
  return result.stdout;
}

function parseTriangles(file) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const nodes = new Map();
  const triangles = [];
  let index = lines.indexOf('$Nodes');
  assert.ok(index >= 0, 'Gmsh output contains nodes');
  let count = Number(lines[++index]);
  for (let row = 0; row < count; row++) {
    const values = lines[++index].trim().split(/\s+/).map(Number);
    nodes.set(values[0], values.slice(1, 4));
  }
  index = lines.indexOf('$Elements');
  assert.ok(index >= 0, 'Gmsh output contains elements');
  count = Number(lines[++index]);
  for (let row = 0; row < count; row++) {
    const values = lines[++index].trim().split(/\s+/).map(Number);
    if (values[1] !== 2) continue;
    const nodeIds = values.slice(3 + values[2]);
    triangles.push({
      physicalTag: values[3],
      center: [0, 1].map(axis => nodeIds.reduce((sum, id) => sum + nodes.get(id)[axis], 0) / nodeIds.length),
    });
  }
  return triangles;
}

test('G0-02 2D Boolean intersection compiles and meshes only the common domain', async t => {
  const {createModelDocument} = await import(pathToFileURL(path.join(app, 'js/project-factory.js')).href);
  const profileId = 'acoustic-2d';
  const model = createModelDocument({
    modelId: 'G002BooleanIntersection2D', profileId, folder: 'projects/G002BooleanIntersection2D',
  }, {
    applicationId: 'fem', schemaPath: 'applications/fem/fem.schema.json',
    profiles: {
      [profileId]: {
        ...scenario.profile, elementFamily: 'triangle', formulation: scenario.profile.formulations[0],
        starterDefaults: scenario.starterDefaults,
      },
    },
  });
  const left = rectangle('left', [0, 0], [1, 1]);
  const right = rectangle('right', [0.5, 0.25], [1, 0.5]);
  model.model.geometry.tolerance = q(1e-7);
  model.model.geometry.features = [{
    id: 'overlap', name: 'Rectangle overlap', type: 'intersection', features: [left, right],
  }];
  model.model.selections = [{
    id: 'overlapDomain', name: 'Overlap domain', entity: 'domain',
    addresses: [{membership: {overlap: 'inside', left: 'inside', right: 'inside'}}],
  }];
  const material = {id: 'material', name: 'Material', selectionId: 'overlapDomain'};
  for (const property of scenario.materials.properties) material[property.key] = structuredClone(property.default);
  model.model.materials = [material];
  model.model.physics.domainSelectionIds = ['overlapDomain'];
  model.model.physics.formulation = scenario.profile.formulations[0];
  model.model.physics.frequency = {expression: '100', unit: 'Hz'};
  model.model.mesh.elementFamily = 'triangle';
  model.model.mesh.minSize = q(0.1);
  model.model.mesh.maxSize = q(0.2);

  const source = JSON.stringify(model);
  const validation = JSON.parse(run(executable, ['--validate', '-'], {input: source}));
  assert.equal(validation.valid, true, JSON.stringify(validation));

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fullmeta-g0-02-intersection-2d-'));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  const inputPath = path.join(directory, 'model.json');
  fs.writeFileSync(inputPath, source);
  const compiled = JSON.parse(run(executable, ['compile', inputPath, '--output-dir', directory, '--overwrite']));
  const map = JSON.parse(fs.readFileSync(compiled.mapPath, 'utf8'));
  assert.deepEqual(map.domainFeatureIds, ['overlap', 'left', 'right'], 'the geometry map retains the Boolean node and both operands');
  assert.deepEqual(map.physicalGroups.map(group => [group.id, group.selectionId, group.physicalTag]),
    [['material', 'overlapDomain', 1]], 'the overlap material uses its declared physical group');
  const meshPath = path.join(directory, 'output.msh');
  run(gmsh, [compiled.geoPath, '-2', '-format', 'msh2', '-save_all', '-o', meshPath, '-v', '2']);
  const allTriangles = parseTriangles(meshPath);
  const selectedTriangles = allTriangles.filter(row => row.physicalTag === 1);
  assert.ok(selectedTriangles.length > 0, 'intersection produces selected material triangles');
  assert.ok(selectedTriangles.every(({center: [x, y]}) => x > 0.5 - 1e-8 && x < 1 + 1e-8 && y > 0.25 - 1e-8 && y < 0.75 + 1e-8),
    'all selected triangle centroids lie inside both rectangle operands');
  assert.ok(allTriangles.every(({physicalTag}) => physicalTag === 1),
    'every emitted domain triangle belongs to the material physical group for the selected overlap');

  const artifactRoot = process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR;
  if (artifactRoot) {
    fs.mkdirSync(artifactRoot, {recursive: true});
    const entries = [
      ['model.json', Buffer.from(`${JSON.stringify(model, null, 2)}\n`)],
      ['validation.json', Buffer.from(`${JSON.stringify(validation, null, 2)}\n`)],
      ['compile.json', Buffer.from(`${JSON.stringify({geometryHash: compiled.geometryHash, domainFeatureIds: map.domainFeatureIds,
        physicalGroups: map.physicalGroups}, null, 2)}\n`)],
      ['geometry.geo', fs.readFileSync(compiled.geoPath)],
      ['geometry-map.json', fs.readFileSync(compiled.mapPath)],
      ['mesh.msh', fs.readFileSync(meshPath)],
    ];
    const manifest = {caseId: 'G0-02-MODEL2-GEOMETRY-2D-INTERSECTION-01', profileId, dimension: 2,
      expected: {selectedDomain: 'intersection(left, right)', centroidBounds: {x: [0.5, 1], y: [0.25, 0.75]}},
      observed: {selectedTriangleCount: selectedTriangles.length, totalTriangleCount: allTriangles.length,
        selectedCentroidsWithinOverlap: true, geometryHash: compiled.geometryHash}, artifacts: {}};
    for (const [name, bytes] of entries) {
      fs.writeFileSync(path.join(artifactRoot, name), bytes);
      manifest.artifacts[name] = {bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex')};
    }
    fs.writeFileSync(path.join(artifactRoot, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  }
});

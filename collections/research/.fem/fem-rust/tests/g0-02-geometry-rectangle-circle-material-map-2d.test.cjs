// G0-02 Model 2 geometry/selection composite: two 2D primitive domains share one material selection.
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
const registration = registry.packages.find(item => item.id === 'acoustic-2d');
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

test('G0-02 rectangle and circle domains share one material group and retain both map entries', async t => {
  const { createModelDocument } = await import(pathToFileURL(path.join(app, 'js/project-factory.js')).href);
  const profileId = 'acoustic-2d';
  const model = createModelDocument({
    modelId: 'G002RectangleCircleMap2D', profileId, folder: 'projects/G002RectangleCircleMap2D',
  }, {
    applicationId: 'fem', schemaPath: 'applications/fem/fem.schema.json',
    profiles: {
      [profileId]: {
        ...scenario.profile, elementFamily: 'triangle', formulation: scenario.profile.formulations[0],
        starterDefaults: scenario.starterDefaults,
      },
    },
  });
  model.model.geometry.tolerance = q(1e-7);
  model.model.geometry.features = [
    { id: 'rectangle', name: 'Rectangle', type: 'rectangle', position: [q(0), q(0)], size: [q(1), q(1)] },
    { id: 'disk', name: 'Disk', type: 'circle', center: [q(3), q(0.5)], radius: q(0.5) },
  ];
  model.model.selections = [{
    id: 'bothDomains', name: 'Rectangle and disk', entity: 'domain',
    addresses: [
      { membership: { rectangle: 'inside', disk: 'outside' } },
      { membership: { rectangle: 'outside', disk: 'inside' } },
    ],
  }];
  const material = { id: 'material', name: 'Material', selectionId: 'bothDomains' };
  for (const property of scenario.materials.properties) material[property.key] = structuredClone(property.default);
  model.model.materials = [material];
  model.model.physics.domainSelectionIds = ['bothDomains'];
  model.model.physics.formulation = scenario.profile.formulations[0];
  model.model.physics.frequency = { expression: '100', unit: 'Hz' };
  model.model.mesh.elementFamily = 'triangle';
  model.model.mesh.minSize = q(0.12);
  model.model.mesh.maxSize = q(0.2);

  const source = JSON.stringify(model);
  const validation = JSON.parse(run(executable, ['--validate', '-'], { input: source }));
  assert.equal(validation.valid, true, JSON.stringify(validation));

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fullmeta-g0-02-rectangle-circle-2d-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const inputPath = path.join(directory, 'model.json');
  fs.writeFileSync(inputPath, source);
  const compiled = JSON.parse(run(executable, ['compile', inputPath, '--output-dir', directory, '--overwrite']));
  const map = JSON.parse(fs.readFileSync(compiled.mapPath, 'utf8'));
  assert.deepEqual(map.domainFeatureIds, ['rectangle', 'disk'],
    'the geometry map retains both independent top-dimensional primitives in authored order');
  assert.deepEqual(map.physicalGroups.map(group => [group.id, group.selectionId, group.physicalTag]),
    [['material', 'bothDomains', 1]], 'one material group covers the combined named domain selection');

  const meshPath = path.join(directory, 'output.msh');
  run(gmsh, [compiled.geoPath, '-2', '-format', 'msh2', '-save_all', '-o', meshPath, '-v', '2']);
  const triangles = parseTriangles(meshPath);
  const inRectangle = ({ center: [x, y] }) => x > 0 && x < 1 && y > 0 && y < 1;
  const inDisk = ({ center: [x, y] }) => (x - 3) ** 2 + (y - 0.5) ** 2 < 0.25;
  assert.ok(triangles.length > 0);
  assert.ok(triangles.every(({ physicalTag }) => physicalTag === 1),
    `all domain triangles use the declared material group; tags=${JSON.stringify([...new Set(triangles.map(row => row.physicalTag))])}; map=${JSON.stringify(map)}; declarations=${fs.readFileSync(compiled.geoPath, 'utf8').split(/\r?\n/).filter(line => line.includes('Physical Surface'))}; unassignedCenters=${JSON.stringify(triangles.filter(row=>row.physicalTag!==1).map(row=>row.center).slice(0,10))}`);
  assert.ok(triangles.some(inRectangle), 'the rectangle contributes material triangles');
  assert.ok(triangles.some(inDisk), 'the filled circle contributes material triangles');
  assert.ok(triangles.every(row => inRectangle(row) || inDisk(row)),
    'all emitted triangle centroids lie in one of the two separate Model 2 domains');

  const artifactRoot = process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR;
  if (artifactRoot) {
    const caseDirectory = path.join(artifactRoot, 'rectangle-circle');
    fs.mkdirSync(caseDirectory, { recursive: true });
    const entries = [
      ['model.json', Buffer.from(`${JSON.stringify(model, null, 2)}\n`)],
      ['validation.json', Buffer.from(`${JSON.stringify(validation, null, 2)}\n`)],
      ['compile.json', Buffer.from(`${JSON.stringify({ geometryHash: compiled.geometryHash,
        domainFeatureIds: map.domainFeatureIds, physicalGroups: map.physicalGroups }, null, 2)}\n`)],
      ['geometry.geo', fs.readFileSync(compiled.geoPath)],
      ['geometry-map.json', fs.readFileSync(compiled.mapPath)],
      ['mesh.msh', fs.readFileSync(meshPath)],
    ];
    const manifest = {
      caseId: 'G0-02-MODEL2-GEOMETRY-RECTANGLE-CIRCLE-MATERIAL-MAP-2D-01', profileId, dimension: 2,
      expected: { domainFeatureIds: ['rectangle', 'disk'], oneMaterialSelection: 'bothDomains' },
      observed: { domainFeatureIds: map.domainFeatureIds, triangleCount: triangles.length,
        physicalTags: [...new Set(triangles.map(row => row.physicalTag))],
        rectangleRepresented: true, circleRepresented: true,
        allCentroidsInDeclaredDomains: true, geometryHash: compiled.geometryHash },
      artifacts: {},
    };
    for (const [name, bytes] of entries) {
      fs.writeFileSync(path.join(caseDirectory, name), bytes);
      manifest.artifacts[name] = {
        bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      };
    }
    fs.writeFileSync(path.join(caseDirectory, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  }
});

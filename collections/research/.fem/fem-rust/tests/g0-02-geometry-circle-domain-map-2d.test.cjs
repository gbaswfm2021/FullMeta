// G0-02 native Model 2 geometry-map invariant: a 2D circle is a filled domain.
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

test('G0-02 2D circle geometry maps and meshes as a filled top-dimensional domain', async t => {
  const { createModelDocument } = await import(pathToFileURL(path.join(app, 'js/project-factory.js')).href);
  const profileId = 'acoustic-2d';
  const model = createModelDocument({
    modelId: 'G002CircleDomainMap2D', profileId, folder: 'projects/G002CircleDomainMap2D',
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
  model.model.geometry.features = [{
    id: 'disk', name: 'Filled disk', type: 'circle', center: [q(0), q(0)], radius: q(1),
  }];
  model.model.selections = [{
    id: 'diskDomain', name: 'Disk domain', entity: 'domain',
    addresses: [{ membership: { disk: 'inside' } }],
  }];
  const material = { id: 'material', name: 'Material', selectionId: 'diskDomain' };
  for (const property of scenario.materials.properties) material[property.key] = structuredClone(property.default);
  model.model.materials = [material];
  model.model.physics.domainSelectionIds = ['diskDomain'];
  model.model.physics.formulation = scenario.profile.formulations[0];
  model.model.physics.frequency = { expression: '100', unit: 'Hz' };
  model.model.mesh.elementFamily = 'triangle';
  model.model.mesh.minSize = q(0.12);
  model.model.mesh.maxSize = q(0.2);

  const source = JSON.stringify(model);
  const validation = JSON.parse(run(executable, ['--validate', '-'], { input: source }));
  assert.equal(validation.valid, true, JSON.stringify(validation));

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fullmeta-g0-02-circle-domain-2d-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const inputPath = path.join(directory, 'model.json');
  fs.writeFileSync(inputPath, source);
  const compiled = JSON.parse(run(executable, ['compile', inputPath, '--output-dir', directory, '--overwrite']));
  const map = JSON.parse(fs.readFileSync(compiled.mapPath, 'utf8'));
  assert.deepEqual(map.domainFeatureIds, ['disk'], 'the primitive circle is retained as a top-dimensional domain');
  assert.deepEqual(map.physicalGroups.map(group => [group.id, group.selectionId, group.physicalTag]),
    [['material', 'diskDomain', 1]], 'the disk material resolves to its selected physical group');

  const meshPath = path.join(directory, 'output.msh');
  run(gmsh, [compiled.geoPath, '-2', '-format', 'msh2', '-save_all', '-o', meshPath, '-v', '2']);
  const triangles = parseTriangles(meshPath);
  assert.ok(triangles.length > 0, 'the filled disk produces top-dimensional triangles');
  assert.ok(triangles.every(({ physicalTag }) => physicalTag === 1),
    'all disk triangles belong to the selected material group');
  assert.ok(triangles.every(({ center: [x, y] }) => x * x + y * y < 1 + 1e-8),
    'all triangle centroids lie inside the analytic unit disk');
  assert.ok(triangles.some(({ center: [x, y] }) => x * x + y * y > 0.5),
    'the mesh spans the outer part of the disk rather than degenerating to its center');

  const artifactRoot = process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR;
  if (artifactRoot) {
    const caseDirectory = path.join(artifactRoot, 'circle-domain');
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
      caseId: 'G0-02-MODEL2-GEOMETRY-CIRCLE-DOMAIN-2D-01', profileId, dimension: 2,
      expected: { feature: { id: 'disk', type: 'circle', center: [0, 0], radius: 1 }, cellFamily: 'triangle' },
      observed: { domainFeatureIds: map.domainFeatureIds, triangleCount: triangles.length,
        selectedPhysicalTags: [...new Set(triangles.map(row => row.physicalTag))],
        centroidsInsideUnitDisk: true, geometryHash: compiled.geometryHash },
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

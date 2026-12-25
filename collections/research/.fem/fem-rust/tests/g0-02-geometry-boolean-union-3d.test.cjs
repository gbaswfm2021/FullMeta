// G0-02 native Model 2 input/output case for a 3D Boolean union.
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
const registration = registry.packages.find(item => item.id === 'acoustic-3d');
const scenario = JSON.parse(fs.readFileSync(path.join(crate, 'src/scenarios', registration.file), 'utf8')).schemaDocument['x-fem-scenario'];
const q = expression => ({ expression: String(expression), unit: 'm' });
const box = (id, position, size) => ({
  id, name: id, type: 'box', position: position.map(q), size: size.map(q),
});

function run(file, args, options = {}) {
  const result = spawnSync(file, args, {
    cwd: workspace, env, encoding: 'utf8', timeout: 120000, windowsHide: true, ...options,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, `${file} ${args.join(' ')}\n${result.stderr}\n${result.stdout}`);
  return result.stdout;
}

function parseTetrahedra(file) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const nodes = new Map();
  const tetrahedra = [];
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
    if (values[1] !== 4) continue;
    const nodeIds = values.slice(3 + values[2]);
    tetrahedra.push({
      physicalTag: values[3],
      center: [0, 1, 2].map(axis => nodeIds.reduce((sum, id) => sum + nodes.get(id)[axis], 0) / nodeIds.length),
    });
  }
  return tetrahedra;
}

test('G0-02 3D Boolean union validates as Model 2 and meshes both selected box operands', async t => {
  const { createModelDocument } = await import(pathToFileURL(path.join(app, 'js/project-factory.js')).href);
  const profileId = 'acoustic-3d';
  const model = createModelDocument({
    modelId: 'G002BooleanUnion3D', profileId, folder: 'projects/G002BooleanUnion3D',
  }, {
    applicationId: 'fem', schemaPath: 'applications/fem/fem.schema.json',
    profiles: {
      [profileId]: {
        ...scenario.profile, elementFamily: 'tetrahedron', formulation: scenario.profile.formulations[0],
        starterDefaults: scenario.starterDefaults,
      },
    },
  });
  const first = box('first', [0, 0, 0], [1, 1, 1]);
  const second = box('second', [2, 0, 0], [1, 1, 1]);
  model.model.geometry.tolerance = q(1e-7);
  model.model.geometry.features = [{
    id: 'assembly', name: 'Box union', type: 'union', features: [first, second],
  }];
  model.model.selections = [{
    id: 'unionDomain', name: 'Union domain', entity: 'domain',
    addresses: [
      { membership: { assembly: 'inside', first: 'inside', second: 'outside' } },
      { membership: { assembly: 'inside', first: 'outside', second: 'inside' } },
    ],
  }];
  const material = { id: 'material', name: 'Material', selectionId: 'unionDomain' };
  for (const property of scenario.materials.properties) material[property.key] = structuredClone(property.default);
  model.model.materials = [material];
  model.model.physics.domainSelectionIds = ['unionDomain'];
  model.model.physics.formulation = scenario.profile.formulations[0];
  model.model.physics.frequency = { expression: '100', unit: 'Hz' };
  model.model.mesh.elementFamily = 'tetrahedron';
  model.model.mesh.minSize = q(0.2);
  model.model.mesh.maxSize = q(0.35);

  const source = JSON.stringify(model);
  const validation = JSON.parse(run(executable, ['--validate', '-'], { input: source }));
  assert.equal(validation.valid, true, JSON.stringify(validation));

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fullmeta-g0-02-union-3d-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const inputPath = path.join(directory, 'model.json');
  fs.writeFileSync(inputPath, source);
  const compiled = JSON.parse(run(executable, ['compile', inputPath, '--output-dir', directory, '--overwrite']));
  const map = JSON.parse(fs.readFileSync(compiled.mapPath, 'utf8'));
  assert.deepEqual(map.domainFeatureIds, ['assembly', 'first', 'second'],
    'the geometry map retains the Boolean node and both operands');
  assert.deepEqual(map.physicalGroups.map(group => [group.id, group.selectionId, group.physicalTag]),
    [['material', 'unionDomain', 1]], 'the union material uses its declared physical group');
  const meshPath = path.join(directory, 'output.msh');
  run(gmsh, [compiled.geoPath, '-3', '-format', 'msh2', '-save_all', '-o', meshPath, '-v', '2']);
  const allTetrahedra = parseTetrahedra(meshPath);
  const selected = allTetrahedra.filter(row => row.physicalTag === 1);
  const inFirst = ({ center: [x, y, z] }) => x > -1e-8 && x < 1 + 1e-8
    && y > -1e-8 && y < 1 + 1e-8 && z > -1e-8 && z < 1 + 1e-8;
  const inSecond = ({ center: [x, y, z] }) => x > 2 - 1e-8 && x < 3 + 1e-8
    && y > -1e-8 && y < 1 + 1e-8 && z > -1e-8 && z < 1 + 1e-8;
  assert.ok(selected.length > 0, 'union produces selected material tetrahedra');
  assert.ok(selected.some(inFirst), 'the first operand contributes tetrahedra to the union');
  assert.ok(selected.some(inSecond), 'the second operand contributes tetrahedra to the union');
  assert.ok(selected.every(item => inFirst(item) || inSecond(item)), 'all selected centroids lie in one operand');
  assert.ok(allTetrahedra.every(({ physicalTag }) => physicalTag === 1),
    'every emitted volume tetrahedron belongs to the material group for the selected union');

  const artifactRoot = process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR;
  if (artifactRoot) {
    const caseDirectory = path.join(artifactRoot, 'union');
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
      caseId: 'G0-02-MODEL2-GEOMETRY-BOOLEAN-UNION-3D-01', profileId, dimension: 3,
      expected: { selectedDomain: 'union(first, second)', operandBounds: [
        { x: [0, 1], y: [0, 1], z: [0, 1] }, { x: [2, 3], y: [0, 1], z: [0, 1] },
      ] },
      observed: { selectedTetrahedronCount: selected.length, totalTetrahedronCount: allTetrahedra.length,
        bothOperandsRepresented: true, allSelectedCentroidsWithinOperands: true, geometryHash: compiled.geometryHash },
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

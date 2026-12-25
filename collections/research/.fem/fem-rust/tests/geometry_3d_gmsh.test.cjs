// Run after building FEM: node --test applications/fem/fem-rust/tests/geometry_3d_gmsh.test.cjs
// FULLMETA_FEM_EXE can select a candidate executable before it is staged.
// FULLMETA_TEST_GMSH can select the matching installed Gmsh executable.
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
const gmsh = process.env.FULLMETA_TEST_GMSH || path.join(crate, 'vendor/gmsh-4.15.2/gmsh-4.15.2-Windows64/gmsh.exe');
const env = {...process.env, FULLMETA_ROOT: workspace, FULLMETA_MODEL_SCHEMA_FILE: path.join(app, 'fem.schema.json')};
for (const key of ['FULLMETA_CORE_DLL', 'FULLMETA_MODEL_DLL', 'FULLMETA_CONTRACTS_DLL']) delete env[key];
if (process.env.FULLMETA_FEM_EXE) {
  // Keep an isolated candidate executable paired with its own DLL bundle,
  // rather than silently resolving an older library from FULLMETA_ROOT.
  for (const [key,file] of [['FULLMETA_CORE_DLL','fullmeta_core.dll'],['FULLMETA_MODEL_DLL','fullmeta_model.dll'],['FULLMETA_CONTRACTS_DLL','fullmeta_operation_contracts.dll']]) {
    const candidate=path.join(path.dirname(executable),file);
    if (fs.existsSync(candidate)) env[key]=candidate;
  }
}

const registry = JSON.parse(fs.readFileSync(path.join(crate, 'src/scenarios/registry.json'), 'utf8'));
const profiles = registry.packages.map(item => JSON.parse(fs.readFileSync(path.join(crate, 'src/scenarios', item.file), 'utf8')).schemaDocument['x-fem-scenario'].profile);
const profiles2d = profiles.filter(item => item.dimension === 2).map(item => item.id);
const profiles3d = profiles.filter(item => item.dimension === 3).map(item => item.id);
const profile3d = profiles3d[0];

const quantity = n => ({expression: String(n), unit: 'm'});
const vector = (...values) => values.map(quantity);
const box = (id, position, size) => ({id, name:id, type:'box', position:vector(...position), size:vector(...size)});
const rectangle = (id, position, size) => ({id, name:id, type:'rectangle', position:vector(...position), size:vector(...size)});
const selection = (id, entity, membership) => ({id, name:id, entity, addresses:[{membership}]});
const material = selectionId => ({id:'material', name:'Material', selectionId});
function model(profile, dimension, features, selections, active, materials) {
  return {modelFormat:'fem-model/2', metadata:{id:'geometry-regression', name:'Geometry regression'}, scenario:{profileId:profile, dimension},
    model:{parameters:[], geometry:{tolerance:quantity(1e-7), features}, selections, materials, physics:{domainSelectionIds:active},
      mesh:{elementFamily:dimension===3?'tetrahedron':'triangle', periodicPairs:[], meshSizeControls:[], minSize:quantity(0.3), maxSize:quantity(0.7),
        gmsh:{algorithm3D:1, elementOrder:1, optimize:false, optimizeNetgen:false, optimizeThreshold:0.3, smoothing:0, threads:1}}}};
}

function run(file, args) {
  const result = spawnSync(file, args, {cwd:workspace, env, encoding:'utf8', timeout:120000, windowsHide:true});
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, `${file} ${args.join(' ')}\n${result.stderr}\n${result.stdout}`);
  return result.stdout;
}
function compile(directory, value, program=executable) {
  fs.mkdirSync(directory, {recursive:true});
  const input = path.join(directory, 'model.json');
  fs.writeFileSync(input, JSON.stringify(value));
  const result = JSON.parse(run(program, ['compile', input, '--output-dir', directory, '--overwrite']));
  return {...result, geo:fs.readFileSync(result.geoPath, 'utf8'), map:JSON.parse(fs.readFileSync(result.mapPath, 'utf8')), directory};
}
function mesh(result, dimension=3) {
  const file = path.join(result.directory, 'output.msh');
  run(gmsh, [result.geoPath, `-${dimension}`, '-format', 'msh2', '-save_all', '-o', file, '-v', '2']);
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/), nodes = new Map(), elements = [];
  let i = lines.indexOf('$Nodes'); assert.ok(i>=0, 'mesh has nodes');
  let count = Number(lines[++i]);
  for (let n=0; n<count; n++) { const row=lines[++i].trim().split(/\s+/).map(Number); nodes.set(row[0], row.slice(1,4)); }
  i=lines.indexOf('$Elements'); assert.ok(i>=0, 'mesh has elements'); count=Number(lines[++i]);
  for (let n=0; n<count; n++) {
    const row=lines[++i].trim().split(/\s+/).map(Number), type=row[1], tags=row[2];
    if (type!==1 && type!==2 && type!==4) continue;
    const ids=row.slice(3+tags);
    elements.push({type, tag:row[3], center:[0,1,2].map(axis=>ids.reduce((sum,id)=>sum+nodes.get(id)[axis],0)/ids.length)});
  }
  return elements;
}
function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(), 'fullmeta-geometry-'));
  t.after(()=>fs.rmSync(dir, {recursive:true, force:true}));
  return dir;
}
function assertSelected(elements, maxX) {
  const volumes=elements.filter(item=>item.type===4);
  assert.ok(volumes.length, 'expected tetrahedra');
  assert.ok(volumes.every(item=>item.tag===1 && item.center[0]<maxX), 'unselected volume or unassigned material was meshed');
}
function assertHollow(elements) {
  const volumes=elements.filter(item=>item.type===4), faces=elements.filter(item=>item.type===2 && item.tag===1);
  assert.ok(volumes.length, 'expected tetrahedra');
  assert.ok(volumes.every(item=>item.tag===1 && !item.center.every(v=>v>1+1e-5 && v<3-1e-5)), 'the hollow core was meshed');
  assert.ok(faces.some(item=>item.center.every(v=>v>=1-1e-5 && v<=3+1e-5)), 'the inner-wall physical selection was lost');
}
const outer=box('outer',[0,0,0],[4,4,4]), inner=box('inner',[1,1,1],[2,2,2]);
const first=box('first',[0,0,0],[1,1,1]), second=box('second',[2,0,0],[1,1,1]);

test('3D periodic surfaces compile and mesh using translated matching faces', t=>{
  const domain=selection('domain','domain',{first:'inside'});
  const lower={...selection('lo','boundary',{first:'boundary'}),coordinateExpression:'x'};
  const upper={...selection('hi','boundary',{first:'boundary'}),coordinateExpression:'x-1'};
  const value=model('thermal-3d',3,[first],[domain,lower,upper],['domain'],[material('domain')]);
  value.model.mesh.periodicPairIds=['pair'];
  value.model.mesh.periodicPairs=[{id:'pair',name:'Pair',lowerSelectionId:'lo',upperSelectionId:'hi',translation:vector(1,0,0)}];
  const result=compile(fixture(t),value);
  assert.match(result.geo,/Periodic Surface/);
  assert.ok(mesh(result).some(item=>item.type===4), 'periodic box must contain tetrahedra');
});

for (const profile of profiles3d) test(`${profile}: preserve inner wall and omit inactive core`, t=>{
  const domain=selection('shell','domain',{outer:'inside',inner:'outside'}), wall=selection('wall','boundary',{outer:'inside',inner:'boundary'});
  assertHollow(mesh(compile(fixture(t),model(profile,3,[outer,inner],[domain,wall],['shell'],[material('shell')]))));
});

test('single union: mesh only the selected child', t=>{
  const group={id:'assembly',name:'Assembly',type:'union',features:[first,second]};
  const domain=selection('part','domain',{assembly:'inside',first:'inside',second:'outside'});
  const result=compile(fixture(t),model(profile3d,3,[group],[domain],['part'],[material('part')]));
  assert.doesNotMatch(result.geo,/domainFeatureProbe0\[\]/);
  assert.match(result.geo,/domainFeatureMembership0\[\] \+= \{1\};/);
  assert.match(result.geo,/domainNestedProbe0\[\]/);
  assertSelected(mesh(result),1.5);
});

test('single union: classify a hollow nested feature by CAD overlap', t=>{
  const group={id:'assembly',name:'Assembly',type:'union',features:[outer,inner]};
  const domain=selection('shell','domain',{assembly:'inside',outer:'inside',inner:'outside'});
  const wall=selection('wall','boundary',{assembly:'inside',outer:'inside',inner:'boundary'});
  assertHollow(mesh(compile(fixture(t),model(profile3d,3,[group],[domain,wall],['shell'],[material('shell')]))));
});

test('nested unions: retain membership through multiple Boolean levels', t=>{
  const third=box('third',[4,0,0],[1,1,1]);
  const subgroup={id:'subgroup',name:'Subgroup',type:'union',features:[first,second]};
  const group={id:'assembly',name:'Assembly',type:'union',features:[subgroup,third]};
  const domain=selection('part','domain',{assembly:'inside',subgroup:'inside',first:'inside',second:'outside',third:'outside'});
  assertSelected(mesh(compile(fixture(t),model(profile3d,3,[group],[domain],['part'],[material('part')]))),1.5);
});

test('single intersection: preserve the selected overlap', t=>{
  const overlap=box('overlap',[0.5,0,0],[1,1,1]);
  const group={id:'assembly',name:'Assembly',type:'intersection',features:[first,overlap]};
  const domain=selection('part','domain',{assembly:'inside',first:'inside',overlap:'inside'});
  const volumes=mesh(compile(fixture(t),model(profile3d,3,[group],[domain],['part'],[material('part')]))).filter(item=>item.type===4);
  assert.ok(volumes.length, 'expected tetrahedra in the intersection');
  assert.ok(volumes.every(item=>item.tag===1 && item.center[0]>0.5 && item.center[0]<1));
});

test('multiple features: remove unselected volumes', t=>{
  const domain=selection('part','domain',{first:'inside',second:'outside'});
  assertSelected(mesh(compile(fixture(t),model(profile3d,3,[first,second],[domain],['part'],[material('part')]))),1.5);
});

test('3D selection treats an omitted membership key like explicit outside', async t=>{
  const {createModelDocument}=await import(pathToFileURL(path.join(app,'js/project-factory.js')).href);
  const scenarioPackage=registry.packages.find(item=>item.id==='acoustic-3d');
  const metadata=JSON.parse(fs.readFileSync(path.join(crate,'src/scenarios',scenarioPackage.file),'utf8')).schemaDocument['x-fem-scenario'];
  const makeModel = explicitOutside => {
    const profile='acoustic-3d';
    const value=createModelDocument({modelId:'SelectionOutsideOmission',profileId:profile,folder:'projects/acceptance'}, {
      applicationId:'fem',schemaPath:'applications/fem/fem.schema.json',
      profiles:{[profile]:{...metadata.profile,elementFamily:'tetrahedron',formulation:metadata.profile.formulations[0],starterDefaults:metadata.starterDefaults}}
    });
    const sourceMaterial={id:'material',name:'Material',selectionId:'part'};
    for(const property of metadata.materials.properties) sourceMaterial[property.key]=structuredClone(property.default);
    value.model.geometry.tolerance=quantity(1e-7);
    value.model.geometry.features=[first,second];
    value.model.selections=[selection('part','domain',explicitOutside ? {first:'inside',second:'outside'} : {first:'inside'})];
    value.model.materials=[sourceMaterial];
    value.model.physics.domainSelectionIds=['part'];
    value.model.physics.formulation=metadata.profile.formulations[0];
    value.model.physics.frequency={expression:'100',unit:'Hz'};
    value.model.mesh.elementFamily='tetrahedron';
    value.model.mesh.minSize=quantity(0.3);
    value.model.mesh.maxSize=quantity(0.7);
    value.model.mesh.gmsh={algorithm3D:1,elementOrder:1,optimize:false,optimizeNetgen:false,optimizeThreshold:0.3,smoothing:0,threads:1};
    return value;
  };
  const runCase = (name, value) => {
    const directory = fixture(t), input = path.join(directory,'model.json');
    const source = JSON.stringify(value);
    fs.writeFileSync(input,source);
    const validationRun = spawnSync(executable,['--validate','-'],{cwd:workspace,env,encoding:'utf8',input:source,timeout:120000,windowsHide:true});
    assert.ifError(validationRun.error);
    assert.equal(validationRun.status,0,validationRun.stderr || validationRun.stdout);
    const validation = JSON.parse(validationRun.stdout);
    assert.equal(validation.valid,true,JSON.stringify(validation));
    const compiled = compile(directory,value);
    const elements = mesh(compiled);
    const tetrahedra = elements.filter(row=>row.type===4);
    assert.ok(tetrahedra.length>0,'the selected domain produces tetrahedra');
    assert.ok(tetrahedra.every(row=>row.tag===1 && row.center[0]<1.5),
      'the missing membership key means the second Box is outside the selected domain');
    const canonicalMesh = tetrahedra.map(row=>[row.type,row.tag,...row.center.map(x=>Number(x.toFixed(12)))])
      .sort((a,b)=>a[2]-b[2] || a[3]-b[3] || a[4]-b[4]);
    const result = {name,directory,value,source,validation,compiled,elements,tetrahedra,canonicalMesh};
    const destination = process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR;
    if (destination) {
      const target = path.join(destination,name);
      fs.mkdirSync(target,{recursive:true});
      const outputs = {
        'model.json':Buffer.from(`${JSON.stringify(value,null,2)}\n`),
        'validation.json':Buffer.from(`${JSON.stringify(validation,null,2)}\n`),
        'compile.json':Buffer.from(`${JSON.stringify({geometryHash:compiled.geometryHash,domainFeatureIds:compiled.map.domainFeatureIds,
          geometryFeatures:compiled.map.geometryFeatures,physicalGroups:compiled.map.physicalGroups},null,2)}\n`),
        'geometry.geo':fs.readFileSync(compiled.geoPath),
        'geometry-map.json':fs.readFileSync(compiled.mapPath),
        'mesh.msh':fs.readFileSync(path.join(directory,'output.msh')),
      };
      const hashes = {};
      for (const [filename,bytes] of Object.entries(outputs)) {
        fs.writeFileSync(path.join(target,filename),bytes);
        hashes[filename]={bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
      }
      result.artifactHashes=hashes;
    }
    return result;
  };

  const omitted=runCase('omitted-membership',makeModel(false));
  const explicit=runCase('explicit-outside',makeModel(true));
  assert.equal(omitted.compiled.geo,explicit.compiled.geo,'both address forms compile to the same geometry input');
  assert.deepEqual(omitted.compiled.map.domainSelections[0].addresses[0].membership,{first:'inside'},
    'the map preserves the omitted key');
  assert.deepEqual(explicit.compiled.map.domainSelections[0].addresses[0].membership,{first:'inside',second:'outside'},
    'the map preserves the authored explicit Outside key');
  assert.deepEqual(omitted.compiled.map.physicalGroups,explicit.compiled.map.physicalGroups,
    'both address forms produce the same material membership');
  assert.deepEqual(omitted.canonicalMesh,explicit.canonicalMesh,'both address forms select the same tetrahedra');
  const destination=process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR;
  if(destination){
    const manifest={caseId:'G0-02-MODEL2-SELECTION-3D-OMITTED-KEY-VS-EXPLICIT-OUTSIDE-01',
      specification:'applications/fem/docs/fullmeta-model-2.md#selections-and-mesh',
      expected:{omittedMembershipKeyMeans:'outside',selectedFeatureIds:['first'],
        omittedAndExplicitOutsideCompileAndMeshEquivalently:true},
      observed:{omitted:{valid:omitted.validation.valid,geometryHash:omitted.compiled.geometryHash,tetrahedra:omitted.tetrahedra.length,artifacts:omitted.artifactHashes},
        explicit:{valid:explicit.validation.valid,geometryHash:explicit.compiled.geometryHash,tetrahedra:explicit.tetrahedra.length,artifacts:explicit.artifactHashes},
        compiledGeometryEqual:true,rawMembershipDistinctionPreserved:true,
        physicalGroupsEqual:true,selectedTetrahedraEqual:true}};
    fs.writeFileSync(path.join(destination,'manifest.json'),`${JSON.stringify(manifest,null,2)}\n`);
  }
});

test('empty Physics preserves the complete geometry', t=>{
  const result=compile(fixture(t),model(profile3d,3,[first,second],[],[],[]));
  assert.ok(!result.geo.includes('inactiveVolumes[]'));
  const volumes=mesh(result).filter(item=>item.type===4);
  assert.ok(volumes.some(item=>item.center[0]<1.5) && volumes.some(item=>item.center[0]>1.5));
});

test('single primitive keeps the original meshing path', t=>{
  const domain=selection('part','domain',{first:'inside'});
  const dir=fixture(t), value=model(profile3d,3,[first],[domain],['part'],[material('part')]);
  const result=compile(path.join(dir,'candidate'),value);
  if (process.env.FULLMETA_BASELINE_EXE) assert.equal(result.geo,compile(path.join(dir,'baseline'),value,process.env.FULLMETA_BASELINE_EXE).geo);
  assert.ok(!result.geo.includes('inactiveVolumes[]'));
  assertSelected(mesh(result),1.5);
});

test('disjoint Box and Cylinder address rows mesh both domains under one material selection', async t=>{
  const {createModelDocument}=await import(pathToFileURL(path.join(app,'js/project-factory.js')).href);
  const scenarioPackage=registry.packages.find(item=>item.id===profile3d);
  const metadata=JSON.parse(fs.readFileSync(path.join(crate,'src/scenarios',scenarioPackage.file),'utf8')).schemaDocument['x-fem-scenario'];
  const boxDomain=box('boxDomain',[0,0,0],[1,1,1]);
  const cylinderDomain={id:'cylinderDomain',name:'Cylinder domain',type:'cylinder',base:vector(2,0,0),axis:[0,0,1],height:quantity(1),radius:quantity(0.35)};
  const bothDomains={...selection('bothDomains','domain',{}),addresses:[
    {membership:{boxDomain:'inside',cylinderDomain:'outside'}},
    {membership:{boxDomain:'outside',cylinderDomain:'inside'}}
  ]};
  const value=createModelDocument({modelId:'G002BoxCylinder20261206',profileId:profile3d,folder:'projects/acceptance'}, {
    applicationId:'fem',schemaPath:'applications/fem/fem.schema.json',
    profiles:{[profile3d]:{...metadata.profile,elementFamily:'tetrahedron',formulation:metadata.profile.formulations[0],starterDefaults:metadata.starterDefaults}}
  });
  value.model.geometry.tolerance=quantity(1e-7);
  value.model.geometry.features=[boxDomain,cylinderDomain];
  value.model.selections=[bothDomains];
  const sourceMaterial={id:'material',name:'Material',selectionId:'bothDomains'};
  for(const property of metadata.materials.properties)sourceMaterial[property.key]=structuredClone(property.default);
  value.model.materials=[sourceMaterial];
  value.model.physics.domainSelectionIds=['bothDomains'];
  value.model.physics.formulation=metadata.profile.formulations[0];
  value.model.physics.frequency={expression:'100',unit:'Hz'};
  value.model.mesh.elementFamily='tetrahedron';
  value.model.mesh.minSize=quantity(0.3);
  value.model.mesh.maxSize=quantity(0.7);
  value.model.mesh.gmsh={algorithm3D:1,elementOrder:1,optimize:false,optimizeNetgen:false,optimizeThreshold:0.3,smoothing:0,threads:1};
  const source=JSON.stringify(value);
  const validationRun=spawnSync(executable,['--validate','-'],{cwd:workspace,env,encoding:'utf8',input:source,timeout:120000,windowsHide:true});
  assert.ifError(validationRun.error);
  assert.equal(validationRun.status,0,validationRun.stderr || validationRun.stdout);
  const validation=JSON.parse(validationRun.stdout);
  assert.equal(validation.valid,true,JSON.stringify(validation));
  const result=compile(fixture(t),value);
  const elements=mesh(result);
  assert.deepEqual(result.map.domainFeatureIds,['boxDomain','cylinderDomain']);
  assert.deepEqual(result.map.geometryFeatures.map(row=>row.id),['boxDomain','cylinderDomain']);
  assert.deepEqual(result.map.physicalGroups.map(row=>[row.id,row.selectionId,row.physicalTag]),[['material','bothDomains',1]]);
  const tetrahedra=elements.filter(row=>row.type===4);
  const boxCells=tetrahedra.filter(row=>row.center[0]<1.000001);
  const cylinderCells=tetrahedra.filter(row=>row.center[0]>1.3 && row.center[0]<2.7);
  assert.ok(boxCells.length>0,'the first address must select tetrahedra in the Box');
  assert.ok(cylinderCells.length>0,'the second address must select tetrahedra in the Cylinder');
  assert.ok(tetrahedra.every(row=>row.tag===1),'both selected domains must receive the same material physical tag');

  const destination=process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR;
  if(destination){
    const target=path.join(destination,'box-cylinder-material-mesh');
    fs.mkdirSync(target,{recursive:true});
    const outputs={
      'model.json':Buffer.from(`${JSON.stringify(value,null,2)}\n`),
      'validation.json':Buffer.from(`${JSON.stringify(validation,null,2)}\n`),
      'compile.json':Buffer.from(`${JSON.stringify({geometryHash:result.geometryHash,domainFeatureIds:result.map.domainFeatureIds,
        geometryFeatures:result.map.geometryFeatures,physicalGroups:result.map.physicalGroups,
        tetrahedra:{total:tetrahedra.length,box:boxCells.length,cylinder:cylinderCells.length}},null,2)}\n`),
      'geometry.geo':fs.readFileSync(result.geoPath),
      'geometry-map.json':fs.readFileSync(result.mapPath),
      'mesh.msh':fs.readFileSync(path.join(result.directory,'output.msh')),
    };
    const hashes={};
    for(const [filename,bytes] of Object.entries(outputs)){
      fs.writeFileSync(path.join(target,filename),bytes);
      hashes[filename]={bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
    }
    const manifest={caseId:'G0-02-MODEL2-GEOM-3D-BOX-CYLINDER-MATERIAL-01',
      specification:'applications/fem/docs/fullmeta-model-2.md#selections-and-mesh',
      expected:{valid:true,selectedFeatureIds:['boxDomain','cylinderDomain'],oneMaterialSelectionId:'bothDomains',
        selectedVolumeTetrahedraInBothFeatures:true,allSelectedTetrahedraUsePhysicalTag:1},
      observed:{valid:validation.valid,domainFeatureIds:result.map.domainFeatureIds,
        physicalGroups:result.map.physicalGroups,tetrahedra:{total:tetrahedra.length,box:boxCells.length,cylinder:cylinderCells.length}},
      artifacts:hashes};
    fs.writeFileSync(path.join(target,'manifest.json'),`${JSON.stringify(manifest,null,2)}\n`);
  }
});

const constructionFeatures = [
  {
    type:'lineSegment',
    feature:{id:'construction-line',name:'Construction line',type:'lineSegment',start:vector(5,1,1),end:vector(6,1,1)},
    curves:1,
    surfaces:0
  },
  {
    type:'circleCurve',
    feature:{id:'construction-circle',name:'Construction circle',type:'circleCurve',center:vector(5,1,1),radius:quantity(0.5)},
    curves:4,
    surfaces:0
  },
  {
    type:'diskSurface',
    feature:{id:'construction-disk',name:'Construction disk',type:'diskSurface',center:vector(6,1,1),normal:[0,0,1],radius:quantity(0.5)},
    curves:4,
    surfaces:1
  },
  {
    type:'planeRectangle',
    feature:{id:'construction-rectangle',name:'Construction rectangle',type:'planeRectangle',origin:vector(5,0,0),uVector:vector(1,0,0),vVector:vector(0,1,0)},
    curves:4,
    surfaces:1
  }
];

for (const item of constructionFeatures) test(`3D ${item.type}: preserve construction geometry while meshing the selected domain`,t=>{
  const domain=selection('part','domain',{first:'inside'});
  const value=model(profile3d,3,[first,item.feature],[domain],['part'],[material('part')]);
  const result=compile(fixture(t),value);
  const construction=result.map.constructionFeatures.find(row=>row.id===item.feature.id);
  assert.ok(construction, 'construction feature is preserved in the geometry map');
  assert.equal(construction.type,item.type);
  assert.equal(construction.name,item.feature.name);
  assert.equal(construction.gmshCurves.length,item.curves);
  assert.equal(construction.gmshSurface ? 1 : 0,item.surfaces);
  assert.ok(!result.map.domainFeatureIds.includes(item.feature.id), 'construction feature is not a domain address bit');
  assert.ok(!result.map.geometryFeatures.some(row=>row.id===item.feature.id), 'construction feature is not reported as a volume domain');
  assert.match(result.geo,new RegExp(`// ${item.feature.name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}`));
  const elements=mesh(result);
  assert.ok(elements.some(row=>row.type===4 && row.tag===1), 'the selected material volume still produces tetrahedra');
});

test('3D boundary selection identifies an ineligible construction disk', t=>{
  const disk = constructionFeatures.find(item => item.type === 'diskSurface').feature;
  const domain = selection('part', 'domain', {first: 'inside'});
  const boundary = selection('diskBoundary', 'boundary', {[disk.id]: 'boundary'});
  const directory = fixture(t);
  const input = path.join(directory, 'model.json');
  fs.writeFileSync(input, JSON.stringify(model(profile3d, 3, [first, disk], [domain, boundary], ['part'], [material('part')])));
  const result = spawnSync(executable, ['compile', input, '--output-dir', directory, '--overwrite'], {
    cwd: workspace, env, encoding: 'utf8', timeout: 120000, windowsHide: true,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /selection diskBoundary\.addresses\[0\]\.membership: construction feature "construction-disk" cannot be used as a 3D volume boundary/);
});

for (const profile of profiles2d) test(`${profile}: 2D geometry still meshes`, t=>{
  const domain=selection('part','domain',{plate:'inside'});
  const dir=fixture(t), value=model(profile,2,[rectangle('plate',[0,0],[1,1])],[domain],['part'],[material('part')]);
  const result=compile(path.join(dir,'candidate'),value);
  if (process.env.FULLMETA_BASELINE_EXE) assert.equal(result.geo,compile(path.join(dir,'baseline'),value,process.env.FULLMETA_BASELINE_EXE).geo);
  assert.ok(mesh(result,2).some(item=>item.type===2 && item.tag===1), 'expected material triangles');
});

test('changing the Physics domain changes the mesh cache key', t=>{
  const a=selection('a','domain',{first:'inside',second:'outside'}), b=selection('b','domain',{first:'outside',second:'inside'});
  const original=model(profile3d,3,[first,second],[a,b],['a'],[material('a')]), changed=structuredClone(original);
  changed.model.physics.domainSelectionIds=['b'];
  const dir=fixture(t), left=compile(path.join(dir,'left'),original), right=compile(path.join(dir,'right'),changed);
  assert.notEqual(left.geometryHash,right.geometryHash);
});

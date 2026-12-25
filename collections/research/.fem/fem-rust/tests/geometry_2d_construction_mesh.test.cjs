// Contract-derived regression for 2D domains accompanied by standalone curves.
// Run after building FEM: node --test applications/fem/fem-rust/tests/geometry_2d_construction_mesh.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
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
  for (const [key,file] of [['FULLMETA_CORE_DLL','fullmeta_core.dll'],['FULLMETA_MODEL_DLL','fullmeta_model.dll'],['FULLMETA_CONTRACTS_DLL','fullmeta_operation_contracts.dll']]) {
    const candidate=path.join(path.dirname(executable),file);
    if (fs.existsSync(candidate)) env[key]=candidate;
  }
}

const registry = JSON.parse(fs.readFileSync(path.join(crate, 'src/scenarios/registry.json'), 'utf8'));
const scenarioContracts = registry.packages
  .map(item => JSON.parse(fs.readFileSync(path.join(crate, 'src/scenarios', item.file), 'utf8')).schemaDocument['x-fem-scenario']);
const scenarioByProfile = new Map(scenarioContracts.map(contract => [contract.profile.id, contract]));
const profiles2d = scenarioContracts.filter(contract => contract.profile.dimension === 2).map(contract => contract.profile.id);
const q = expression => ({expression:String(expression), unit:'m'});
const feature = (id,name,type,extra) => ({id,name,type,...extra});

function baseModel(profile, metadata, createModelDocument) {
  const {formulations,physics} = metadata.profile;
  const model = createModelDocument({modelId:`curveMesh_${profile.replaceAll('-','_')}`,profileId:profile,folder:'projects'}, {
    applicationId:'fem',schemaPath:'applications/fem/fem.schema.json',
    profiles:{[profile]:{...metadata.profile,elementFamily:'triangle',formulation:formulations[0],starterDefaults:metadata.starterDefaults}}
  });
  const material={id:'plateMaterial',name:'Plate material',selectionId:'plateDomain'};
  for(const property of metadata.materials.properties) material[property.key]=structuredClone(property.default);
  model.model.geometry.tolerance=q(1e-7);
  model.model.geometry.features=[
    feature('plate','Plate','rectangle',{position:[q(0),q(0)],size:[q(1),q(1)]}),
    feature('guide','Guide line','lineSegment',{start:[q(0.15),q(0.25)],end:[q(0.85),q(0.25)]}),
    feature('marker','Marker circle','circleCurve',{center:[q(0.5),q(0.65)],radius:q(0.1)})
  ];
  model.model.selections=[{id:'plateDomain',name:'Plate domain',entity:'domain',addresses:[{membership:{plate:'inside'}}]}];
  model.model.materials=[material];
  model.model.physics.domainSelectionIds=['plateDomain'];
  model.model.physics.formulation=formulations[0];
  if(physics!=='thermal') model.model.physics.frequency={expression:'100',unit:'Hz'};
  model.model.mesh.elementFamily='triangle';
  model.model.mesh.minSize=q(0.1);
  model.model.mesh.maxSize=q(0.2);
  model.model.mesh.gmsh.algorithm3D=1;
  model.model.mesh.gmsh.elementOrder=1;
  model.model.mesh.gmsh.optimize=false;
  model.model.mesh.gmsh.optimizeNetgen=false;
  model.model.mesh.gmsh.optimizeThreshold=0.3;
  model.model.mesh.gmsh.smoothing=0;
  model.model.mesh.gmsh.threads=1;
  return model;
}

function run(file,args,options={}) {
  const result=spawnSync(file,args,{cwd:workspace,env,encoding:'utf8',timeout:120000,windowsHide:true,...options});
  assert.equal(result.error,undefined,result.error?.message);
  assert.equal(result.status,0,`${file} ${args.join(' ')}\n${result.stderr}\n${result.stdout}`);
  return result.stdout;
}

function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'fullmeta-2d-curves-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}

function retainCase(profile, modelText, validationText, compiled, mshPath, result) {
  const root = process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR;
  if (!root) return;
  const caseDir = path.join(root, profile);
  fs.mkdirSync(caseDir, {recursive:true});
  const entries = [
    ['model.json', Buffer.from(modelText)],
    ['validation.json', Buffer.from(validationText)],
    ['geometry.geo', fs.readFileSync(compiled.geoPath)],
    ['geometry-map.json', fs.readFileSync(compiled.mapPath)],
    ['mesh.msh', fs.readFileSync(mshPath)]
  ];
  const artifacts = {};
  for (const [name, bytes] of entries) {
    fs.writeFileSync(path.join(caseDir, name), bytes);
    artifacts[name] = {sha256:crypto.createHash('sha256').update(bytes).digest('hex'), bytes:bytes.length};
  }
  const manifest = {
    caseId:`G0-02-${profile.toUpperCase()}-CONSTRUCTION-CURVES-MESH-01`,
    specification:'applications/fem/specification/DATA_MODEL.md#construction-geometry-acceptance',
    expected:{domainFeatureIds:['plate'],constructionFeatures:[['guide','lineSegment'],['marker','circleCurve']],triangleCount:'positive',materialPhysicalTag:1},
    observed:{domainFeatureIds:['plate'],constructionFeatures:result.constructionFeatures,triangleCount:result.triangles,materialPhysicalTags:[...result.materialPhysicalTags]},
    artifacts
  };
  fs.writeFileSync(path.join(caseDir,'manifest.json'),`${JSON.stringify(manifest,null,2)}\n`);
}

for (const profile of profiles2d) test(`${profile}: standalone line and circle remain construction curves beside the material rectangle`, async t=>{
  const {createModelDocument}=await import(pathToFileURL(path.join(app,'js/project-factory.js')).href);
  const dir=fixture(t), model=baseModel(profile,scenarioByProfile.get(profile),createModelDocument), input=path.join(dir,'model.json');
  const source=JSON.stringify(model);
  fs.writeFileSync(input,source);
  const validationText=run(executable,['--validate','-'],{input:source});
  const validation=JSON.parse(validationText);
  assert.equal(validation.valid,true,JSON.stringify(validation));
  const compiled=JSON.parse(run(executable,['compile',input,'--output-dir',dir,'--overwrite']));
  const geo=fs.readFileSync(compiled.geoPath,'utf8');
  const map=JSON.parse(fs.readFileSync(compiled.mapPath,'utf8'));
  const constructions=map.constructionFeatures;
  assert.deepEqual(map.domainFeatureIds,['plate']);
  assert.deepEqual(map.geometryFeatures.map(row=>row.id),['plate']);
  assert.deepEqual(constructions.map(row=>row.id),['guide','marker']);
  assert.deepEqual(constructions.map(row=>row.type),['lineSegment','circleCurve']);
  assert.equal(constructions[0].gmshCurves.length,1);
  assert.equal(constructions[1].gmshCurves.length,4);
  assert.match(geo,/Line\(fullmetaLower1Curve\)/);
  assert.match(geo,/Circle\(fullmetaLower2Curve0\)/);

  const msh=path.join(dir,'output.msh');
  run(gmsh,[compiled.geoPath,'-2','-format','msh2','-save_all','-o',msh,'-v','2']);
  const lines=fs.readFileSync(msh,'utf8').split(/\r?\n/);
  let i=lines.indexOf('$Elements'); assert.ok(i>=0,'Gmsh output has elements');
  let count=Number(lines[++i]), triangles=0; const materialPhysicalTags=new Set();
  for(let n=0;n<count;n++){
    const row=lines[++i].trim().split(/\s+/).map(Number);
    if(row[1]===2){triangles++;materialPhysicalTags.add(row[3]);assert.equal(row[3],1,'domain triangles retain the rectangle material physical group');}
  }
  assert.ok(triangles>0,'the rectangle domain produces top-dimensional triangles');
  retainCase(profile,source,validationText,compiled,msh,{constructionFeatures:constructions.map(row=>[row.id,row.type]),triangles,materialPhysicalTags});
});

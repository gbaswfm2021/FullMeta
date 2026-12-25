// G0-02 case: Model 2 says a missing membership key is Outside.
// Run after building FEM: node --test applications/fem/fem-rust/tests/selection_optional_membership_2d.test.cjs
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const crypto=require('node:crypto');
const os=require('node:os');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {spawnSync}=require('node:child_process');

const crate=path.resolve(__dirname,'..');
const app=path.resolve(crate,'..');
const workspace=path.resolve(app,'../..');
const executable=process.env.FULLMETA_FEM_EXE||path.join(app,'.runtime/x86_64-pc-windows-gnu/release/fullmeta-fem.exe');
const gmsh=path.join(crate,'vendor/gmsh-4.15.2/gmsh-4.15.2-Windows64/gmsh.exe');
const env={...process.env,FULLMETA_ROOT:workspace,FULLMETA_MODEL_SCHEMA_FILE:path.join(app,'fem.schema.json')};
for(const key of ['FULLMETA_CORE_DLL','FULLMETA_MODEL_DLL','FULLMETA_CONTRACTS_DLL']) delete env[key];
if(process.env.FULLMETA_FEM_EXE) for(const [key,file] of [['FULLMETA_CORE_DLL','fullmeta_core.dll'],['FULLMETA_MODEL_DLL','fullmeta_model.dll'],['FULLMETA_CONTRACTS_DLL','fullmeta_operation_contracts.dll']]){
  const candidate=path.join(path.dirname(executable),file);
  if(fs.existsSync(candidate)) env[key]=candidate;
}
const registry=JSON.parse(fs.readFileSync(path.join(crate,'src/scenarios/registry.json'),'utf8'));
const scenarioPackage=registry.packages.find(item=>item.id==='acoustic-2d');
const metadata=JSON.parse(fs.readFileSync(path.join(crate,'src/scenarios',scenarioPackage.file),'utf8')).schemaDocument['x-fem-scenario'];
const q=value=>({expression:String(value),unit:'m'});
const rectangle=(id,position,size)=>({id,name:id,type:'rectangle',position:position.map(q),size:size.map(q)});

function call(file,args,options={}){
  const result=spawnSync(file,args,{cwd:workspace,env,encoding:'utf8',timeout:120000,windowsHide:true,...options});
  assert.ifError(result.error);
  assert.equal(result.status,0,`${file} ${args.join(' ')}\n${result.stderr}\n${result.stdout}`);
  return result.stdout;
}

function createInput(explicitOutside,createModelDocument){
  const profile='acoustic-2d';
  const value=createModelDocument({modelId:'SelectionOutsideOmission2D',profileId:profile,folder:'projects/acceptance'},
    {applicationId:'fem',schemaPath:'applications/fem/fem.schema.json',
      profiles:{[profile]:{...metadata.profile,elementFamily:'triangle',formulation:metadata.profile.formulations[0],starterDefaults:metadata.starterDefaults}}});
  const sourceMaterial={id:'material',name:'Material',selectionId:'part'};
  for(const property of metadata.materials.properties) sourceMaterial[property.key]=structuredClone(property.default);
  value.model.geometry.tolerance=q(1e-7);
  value.model.geometry.features=[rectangle('first',[0,0],[1,1]),rectangle('second',[2,0],[1,1])];
  const membership=explicitOutside?{first:'inside',second:'outside'}:{first:'inside'};
  value.model.selections=[{id:'part',name:'Selected first rectangle',entity:'domain',addresses:[{membership}]}];
  value.model.materials=[sourceMaterial];
  value.model.physics.domainSelectionIds=['part'];
  value.model.physics.formulation=metadata.profile.formulations[0];
  value.model.physics.frequency={expression:'100',unit:'Hz'};
  value.model.mesh.elementFamily='triangle';
  value.model.mesh.minSize=q(0.3);
  value.model.mesh.maxSize=q(0.7);
  value.model.mesh.gmsh={algorithm3D:1,elementOrder:1,optimize:false,optimizeNetgen:false,optimizeThreshold:0.3,smoothing:0,threads:1};
  return value;
}

function triangles(file){
  const lines=fs.readFileSync(file,'utf8').split(/\r?\n/),nodes=new Map(),result=[];
  let i=lines.indexOf('$Nodes'); assert.ok(i>=0,'mesh has nodes');
  let count=Number(lines[++i]);
  for(let n=0;n<count;n++){const row=lines[++i].trim().split(/\s+/).map(Number);nodes.set(row[0],row.slice(1,4));}
  i=lines.indexOf('$Elements'); assert.ok(i>=0,'mesh has elements'); count=Number(lines[++i]);
  for(let n=0;n<count;n++){
    const row=lines[++i].trim().split(/\s+/).map(Number);
    if(row[1]!==2) continue;
    const ids=row.slice(3+row[2]);
    result.push({type:2,tag:row[3],center:[0,1,2].map(axis=>ids.reduce((sum,id)=>sum+nodes.get(id)[axis],0)/ids.length)});
  }
  return result;
}

function runCase(name,value,t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'fullmeta-selection-2d-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const input=path.join(directory,'model.json'),source=JSON.stringify(value);
  fs.writeFileSync(input,source);
  const validation=JSON.parse(call(executable,['--validate','-'],{input:source}));
  assert.equal(validation.valid,true,JSON.stringify(validation));
  const compiled=JSON.parse(call(executable,['compile',input,'--output-dir',directory,'--overwrite']));
  const map=JSON.parse(fs.readFileSync(compiled.mapPath,'utf8'));
  const msh=path.join(directory,'output.msh');
  call(gmsh,[compiled.geoPath,'-2','-format','msh2','-save_all','-o',msh,'-v','2']);
  const all=triangles(msh);
  const selected=all.filter(row=>row.tag===1),unselected=all.filter(row=>row.center[0]>=1.5);
  assert.ok(selected.length>0,'the selected domain produces material triangles');
  assert.ok(selected.every(row=>row.center[0]<1.5),'the material group is confined to the first rectangle');
  assert.ok(unselected.length>0&&unselected.every(row=>row.tag!==1),'the second rectangle is outside the material selection');
  const canonical=all.map(row=>[row.tag,...row.center.map(x=>Number(x.toFixed(12)))])
    .sort((a,b)=>a[1]-b[1]||a[2]-b[2]||a[3]-b[3]);
  const result={name,directory,value,validation,compiled,map,msh,all,canonical};
  const artifactRoot=process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR;
  if(artifactRoot){
    const target=path.join(artifactRoot,name);fs.mkdirSync(target,{recursive:true});
    const artifacts={
      'model.json':Buffer.from(`${JSON.stringify(value,null,2)}\n`),
      'validation.json':Buffer.from(`${JSON.stringify(validation,null,2)}\n`),
      'compile.json':Buffer.from(`${JSON.stringify({geometryHash:compiled.geometryHash,domainFeatureIds:map.domainFeatureIds,
        geometryFeatures:map.geometryFeatures,physicalGroups:map.physicalGroups},null,2)}\n`),
      'geometry.geo':fs.readFileSync(compiled.geoPath),
      'geometry-map.json':fs.readFileSync(compiled.mapPath),
      'mesh.msh':fs.readFileSync(msh),
    };
    result.artifacts={};
    for(const [filename,bytes] of Object.entries(artifacts)){
      fs.writeFileSync(path.join(target,filename),bytes);
      result.artifacts[filename]={bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
    }
  }
  return result;
}

test('2D selection treats an omitted membership key like explicit outside',async t=>{
  const {createModelDocument}=await import(pathToFileURL(path.join(app,'js/project-factory.js')).href);
  const omitted=runCase('omitted-membership',createInput(false,createModelDocument),t);
  const explicit=runCase('explicit-outside',createInput(true,createModelDocument),t);
  assert.equal(fs.readFileSync(omitted.compiled.geoPath,'utf8'),fs.readFileSync(explicit.compiled.geoPath,'utf8'),
    'both membership shapes compile to the same geometry input');
  assert.deepEqual(omitted.map.domainSelections[0].addresses[0].membership,{first:'inside'},'map preserves omitted key');
  assert.deepEqual(explicit.map.domainSelections[0].addresses[0].membership,{first:'inside',second:'outside'},'map preserves explicit Outside');
  assert.deepEqual(omitted.map.physicalGroups,explicit.map.physicalGroups,'both address forms assign the same material group');
  assert.deepEqual(omitted.canonical,explicit.canonical,'both address forms select the same triangles');
  const artifactRoot=process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR;
  if(artifactRoot){
    const manifest={caseId:'G0-02-MODEL2-SELECTION-2D-OMITTED-KEY-VS-EXPLICIT-OUTSIDE-01',
      specification:'applications/fem/docs/fullmeta-model-2.md#selections-and-mesh',
      expected:{omittedMembershipKeyMeans:'outside',selectedFeatureIds:['first'],
        omittedAndExplicitOutsideCompileAndMeshEquivalently:true},
      observed:{omitted:{valid:omitted.validation.valid,triangles:omitted.all.length,selectedMaterialTriangles:omitted.all.filter(row=>row.tag===1).length,artifacts:omitted.artifacts},
        explicit:{valid:explicit.validation.valid,triangles:explicit.all.length,selectedMaterialTriangles:explicit.all.filter(row=>row.tag===1).length,artifacts:explicit.artifacts},
        compiledGeometryEqual:true,rawMembershipDistinctionPreserved:true,physicalGroupsEqual:true,selectedTrianglesEqual:true}};
    fs.writeFileSync(path.join(artifactRoot,'manifest.json'),`${JSON.stringify(manifest,null,2)}\n`);
  }
});

test('2D selection rejects an unknown geometry membership ID at its exact address pointer',async t=>{
  const {createModelDocument}=await import(pathToFileURL(path.join(app,'js/project-factory.js')).href);
  const value=createInput(false,createModelDocument);
  value.model.selections[0].addresses[0].membership={missingFeature:'inside'};
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'fullmeta-selection-reference-2d-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const input=path.join(directory,'model.json');
  fs.writeFileSync(input,`${JSON.stringify(value,null,2)}\n`);
  const result=spawnSync(executable,['compile',input,'--output-dir',directory,'--overwrite'],
    {cwd:workspace,env,encoding:'utf8',timeout:120000,windowsHide:true});
  assert.ifError(result.error);
  const diagnostic=`${result.stderr}\n${result.stdout}`;
  const expected='selection part.addresses[0].membership references unknown geometry feature "missingFeature".';
  assert.notEqual(result.status,0,'invalid geometry membership reference must fail native compilation');
  assert.ok(diagnostic.includes(expected),`expected exact reference diagnostic:\n${diagnostic}`);
  const artifactRoot=process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR;
  if(artifactRoot){
    fs.mkdirSync(artifactRoot,{recursive:true});
    fs.writeFileSync(path.join(artifactRoot,'model.json'),`${JSON.stringify(value,null,2)}\n`);
    fs.writeFileSync(path.join(artifactRoot,'compile-failure.json'),`${JSON.stringify({
      exitStatus:result.status,signal:result.signal,stdout:result.stdout,stderr:result.stderr,
      expectedDiagnostic:expected,observedDiagnostic:diagnostic.trim()
    },null,2)}\n`);
  }
});

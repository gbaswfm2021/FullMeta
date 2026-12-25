// G0-02 case: 3D edge selections retain their line entity and mesh edges.
// Run after building FEM: node --test applications/fem/fem-rust/tests/selection_edge_entity_3d.test.cjs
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
const scenarioPackage=registry.packages.find(item=>item.id==='acoustic-3d');
const metadata=JSON.parse(fs.readFileSync(path.join(crate,'src/scenarios',scenarioPackage.file),'utf8')).schemaDocument['x-fem-scenario'];
const q=value=>({expression:String(value),unit:'m'});

function run(file,args,options={}){
  const result=spawnSync(file,args,{cwd:workspace,env,encoding:'utf8',timeout:120000,windowsHide:true,...options});
  assert.ifError(result.error);
  assert.equal(result.status,0,`${file} ${args.join(' ')}\n${result.stderr}\n${result.stdout}`);
  return result.stdout;
}

function readMesh(file){
  const lines=fs.readFileSync(file,'utf8').split(/\r?\n/),nodes=new Map(),physicalNames=new Map(),linesInGroup=[];
  let i=lines.indexOf('$PhysicalNames');
  if(i>=0){let count=Number(lines[++i]);for(let n=0;n<count;n++){const row=lines[++i].trim().match(/^(\d+)\s+(\d+)\s+"(.*)"$/);if(row)physicalNames.set(`${Number(row[1])}:${Number(row[2])}`,row[3]);}}
  i=lines.indexOf('$Nodes');assert.ok(i>=0,'mesh contains nodes');let count=Number(lines[++i]);
  for(let n=0;n<count;n++){const row=lines[++i].trim().split(/\s+/).map(Number);nodes.set(row[0],row.slice(1,4));}
  i=lines.indexOf('$Elements');assert.ok(i>=0,'mesh contains elements');count=Number(lines[++i]);
  for(let n=0;n<count;n++){const row=lines[++i].trim().split(/\s+/).map(Number);if(row[1]!==1||row[3]!==1)continue;const ids=row.slice(3+row[2]);linesInGroup.push(ids.map(id=>nodes.get(id)));}
  return {physicalNames,linesInGroup};
}

function edgeKey(segment){
  const a=segment[0],b=segment[1],varying=[];
  for(let axis=0;axis<3;axis++)if(Math.abs(a[axis]-b[axis])>1e-8)varying.push(axis);
  if(varying.length!==1)return null;
  const axis=varying[0],fixed=[];
  for(let other=0;other<3;other++)if(other!==axis){
    const value=(a[other]+b[other])/2;
    if(Math.abs(value)<1e-8)fixed.push(`${other}=0`);
    else if(Math.abs(value-1)<1e-8)fixed.push(`${other}=1`);
    else return null;
  }
  return `${axis}|${fixed.sort().join(',')}`;
}

test('3D edge selection maps to all twelve box edges',async t=>{
  const {createModelDocument}=await import(pathToFileURL(path.join(app,'js/project-factory.js')).href);
  const profile='acoustic-3d';
  const model=createModelDocument({modelId:'EdgeSelection3D',profileId:profile,folder:'projects/acceptance'},
    {applicationId:'fem',schemaPath:'applications/fem/fem.schema.json',
      profiles:{[profile]:{...metadata.profile,elementFamily:'tetrahedron',formulation:metadata.profile.formulations[0],starterDefaults:metadata.starterDefaults}}});
  const material={id:'material',name:'Material',selectionId:'domain'};
  for(const property of metadata.materials.properties)material[property.key]=structuredClone(property.default);
  model.model.geometry.tolerance=q(1e-7);
  model.model.geometry.features=[{id:'box',name:'Box',type:'box',position:[q(0),q(0),q(0)],size:[q(1),q(1),q(1)]}];
  model.model.selections=[
    {id:'domain',name:'Box domain',entity:'domain',addresses:[{membership:{box:'inside'}}]},
    {id:'boxEdges',name:'Box edges',entity:'edge',addresses:[{membership:{box:'boundary'}}]},
  ];
  model.model.materials=[material];
  model.model.physics.domainSelectionIds=['domain'];
  model.model.physics.formulation=metadata.profile.formulations[0];
  model.model.physics.frequency={expression:'100',unit:'Hz'};
  model.model.mesh.elementFamily='tetrahedron';
  model.model.mesh.minSize=q(0.3);model.model.mesh.maxSize=q(0.7);
  model.model.mesh.gmsh={algorithm3D:1,elementOrder:1,optimize:false,optimizeNetgen:false,optimizeThreshold:0.3,smoothing:0,threads:1};

  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'fullmeta-edge-selection-3d-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const input=path.join(directory,'model.json');
  fs.writeFileSync(input,`${JSON.stringify(model,null,2)}\n`);
  const validation=JSON.parse(run(executable,['--validate','-'],{input:JSON.stringify(model)}));
  assert.equal(validation.valid,true,JSON.stringify(validation));
  const compiled=JSON.parse(run(executable,['compile',input,'--output-dir',directory,'--overwrite']));
  const map=JSON.parse(fs.readFileSync(compiled.mapPath,'utf8'));
  assert.equal(map.edgeSelections.length,1);
  assert.equal(map.edgeSelections[0].id,'boxEdges');
  assert.equal(map.edgeSelections[0].entity,'edge');
  assert.equal(map.edgeSelections[0].addresses[0],'*');
  const meshPath=path.join(directory,'output.msh');
  run(gmsh,[compiled.geoPath,'-3','-format','msh2','-save_all','-o',meshPath,'-v','2']);
  const parsed=readMesh(meshPath);
  const edgeKeys=[...new Set(parsed.linesInGroup.map(edgeKey).filter(Boolean))].sort();
  assert.equal(parsed.physicalNames.get('1:1'),'Box edges');
  assert.equal(edgeKeys.length,12,'the edge group contains the twelve distinct box edges');

  const artifactRoot=process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR;
  if(artifactRoot){
    fs.mkdirSync(artifactRoot,{recursive:true});
    const files={
      'model.json':Buffer.from(`${JSON.stringify(model,null,2)}\n`),
      'validation.json':Buffer.from(`${JSON.stringify(validation,null,2)}\n`),
      'compile.json':Buffer.from(`${JSON.stringify({geometryHash:compiled.geometryHash,domainFeatureIds:map.domainFeatureIds,edgeSelections:map.edgeSelections},null,2)}\n`),
      'geometry.geo':fs.readFileSync(compiled.geoPath),
      'geometry-map.json':fs.readFileSync(compiled.mapPath),
      'mesh.msh':fs.readFileSync(meshPath),
      'edge-observation.json':Buffer.from(`${JSON.stringify({entity:'edge',physicalName:parsed.physicalNames.get('1:1'),meshLineSegments:parsed.linesInGroup.length,distinctBoxEdges:edgeKeys},null,2)}\n`),
    };
    const hashes={};
    for(const [filename,bytes] of Object.entries(files)){
      fs.writeFileSync(path.join(artifactRoot,filename),bytes);
      hashes[filename]={bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
    }
    fs.writeFileSync(path.join(artifactRoot,'artifacts.json'),`${JSON.stringify(hashes,null,2)}\n`);
  }
});

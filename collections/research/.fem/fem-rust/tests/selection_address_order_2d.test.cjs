// G0-02 case: preserve authored selection-address order while compiling union semantics.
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
const forwardRows=[
  {membership:{first:'inside',second:'outside'}},
  {membership:{first:'outside',second:'inside'}},
];
const reverseRows=[...forwardRows].reverse();

function call(file,args,options={}){
  const result=spawnSync(file,args,{cwd:workspace,env,encoding:'utf8',timeout:120000,windowsHide:true,...options});
  assert.ifError(result.error);
  assert.equal(result.status,0,`${file} ${args.join(' ')}\n${result.stderr}\n${result.stdout}`);
  return result.stdout;
}

function makeModel(rows,createModelDocument){
  const profile='acoustic-2d';
  const value=createModelDocument({modelId:'SelectionAddressOrder2D',profileId:profile,folder:'projects/acceptance'},
    {applicationId:'fem',schemaPath:'applications/fem/fem.schema.json',
      profiles:{[profile]:{...metadata.profile,elementFamily:'triangle',formulation:metadata.profile.formulations[0],starterDefaults:metadata.starterDefaults}}});
  const material={id:'material',name:'Material',selectionId:'part'};
  for(const property of metadata.materials.properties) material[property.key]=structuredClone(property.default);
  value.model.geometry.tolerance=q(1e-7);
  value.model.geometry.features=[rectangle('first',[0,0],[1,1]),rectangle('second',[2,0],[1,1])];
  value.model.selections=[{id:'part',name:'Two-rectangle union',entity:'domain',addresses:structuredClone(rows)}];
  value.model.materials=[material];
  value.model.physics.domainSelectionIds=['part'];
  value.model.physics.formulation=metadata.profile.formulations[0];
  value.model.physics.frequency={expression:'100',unit:'Hz'};
  value.model.mesh.elementFamily='triangle';
  value.model.mesh.minSize=q(0.3);
  value.model.mesh.maxSize=q(0.7);
  value.model.mesh.gmsh={algorithm3D:1,elementOrder:1,optimize:false,optimizeNetgen:false,optimizeThreshold:0.3,smoothing:0,threads:1};
  return value;
}

function parseTriangles(file){
  const lines=fs.readFileSync(file,'utf8').split(/\r?\n/),nodes=new Map(),result=[];
  let i=lines.indexOf('$Nodes');assert.ok(i>=0,'mesh has nodes');let count=Number(lines[++i]);
  for(let n=0;n<count;n++){const row=lines[++i].trim().split(/\s+/).map(Number);nodes.set(row[0],row.slice(1,4));}
  i=lines.indexOf('$Elements');assert.ok(i>=0,'mesh has elements');count=Number(lines[++i]);
  for(let n=0;n<count;n++){
    const row=lines[++i].trim().split(/\s+/).map(Number);if(row[1]!==2)continue;
    const ids=row.slice(3+row[2]);
    result.push({tag:row[3],center:[0,1,2].map(axis=>ids.reduce((sum,id)=>sum+nodes.get(id)[axis],0)/ids.length)});
  }
  return result;
}

function runCase(name,rows,t,createModelDocument){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'fullmeta-selection-order-2d-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const value=makeModel(rows,createModelDocument),source=JSON.stringify(value),input=path.join(directory,'model.json');
  fs.writeFileSync(input,source);
  const validation=JSON.parse(call(executable,['--validate','-'],{input:source}));
  assert.equal(validation.valid,true,JSON.stringify(validation));
  const compileText=call(executable,['compile',input,'--output-dir',directory,'--overwrite']);
  const compiled=JSON.parse(compileText),map=JSON.parse(fs.readFileSync(compiled.mapPath,'utf8'));
  const meshPath=path.join(directory,'output.msh');
  call(gmsh,[compiled.geoPath,'-2','-format','msh2','-save_all','-o',meshPath,'-v','2']);
  const all=parseTriangles(meshPath),selected=all.filter(row=>row.tag===1);
  assert.ok(selected.length>0,'the union selection has material triangles');
  assert.ok(selected.some(row=>row.center[0]<1.5),'the union includes the first rectangle');
  assert.ok(selected.some(row=>row.center[0]>1.5),'the union includes the second rectangle');
  const canonical=selected.map(row=>[row.tag,...row.center.map(x=>Number(x.toFixed(12)))])
    .sort((a,b)=>a[1]-b[1]||a[2]-b[2]||a[3]-b[3]);
  const result={name,directory,value,validation,compileText,compiled,map,meshPath,all,selected,canonical};
  const artifactRoot=process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR;
  if(artifactRoot){
    const target=path.join(artifactRoot,name);fs.mkdirSync(target,{recursive:true});
    const files={
      'model.json':Buffer.from(`${JSON.stringify(value,null,2)}\n`),
      'validation.json':Buffer.from(`${JSON.stringify(validation,null,2)}\n`),
      'compile.json':Buffer.from(`${JSON.stringify({geometryHash:compiled.geometryHash,domainFeatureIds:map.domainFeatureIds,
        geometryFeatures:map.geometryFeatures,physicalGroups:map.physicalGroups},null,2)}\n`),
      'geometry.geo':fs.readFileSync(compiled.geoPath),
      'geometry-map.json':fs.readFileSync(compiled.mapPath),
      'mesh.msh':fs.readFileSync(meshPath),
    };
    result.artifacts={};
    for(const [filename,bytes] of Object.entries(files)){
      fs.writeFileSync(path.join(target,filename),bytes);
      result.artifacts[filename]={bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
    }
  }
  return result;
}

test('2D address-row reversal preserves authored order and union selection',async t=>{
  const {createModelDocument}=await import(pathToFileURL(path.join(app,'js/project-factory.js')).href);
  const forward=runCase('forward-order',forwardRows,t,createModelDocument);
  const reversed=runCase('reversed-order',reverseRows,t,createModelDocument);
  const memberships=map=>map.domainSelections[0].addresses.map(address=>address.membership);
  assert.deepEqual(memberships(forward.map),forwardRows.map(address=>address.membership),'map retains forward address order');
  assert.deepEqual(memberships(reversed.map),reverseRows.map(address=>address.membership),'map retains reversed address order');
  assert.deepEqual(forward.map.physicalGroups,reversed.map.physicalGroups,'both ordered unions select the same material group');
  assert.deepEqual(forward.canonical,reversed.canonical,'reversing address order leaves the selected triangle set unchanged');
  const artifactRoot=process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR;
  if(artifactRoot){
    const manifest={caseId:'G0-02-MODEL2-SELECTION-2D-ADDRESS-ROW-ORDER-01',
      specification:'applications/fem/docs/fullmeta-model-2.md#selections-and-mesh',
      expected:{addressesAreOrdered:true,selectionMeaning:'union of address rows',
        reversedRowsPreserveAuthoredOrderAndSelectSameTriangles:true},
      observed:{forward:{valid:forward.validation.valid,addressMemberships:memberships(forward.map),
        selectedTriangles:forward.selected.length,artifacts:forward.artifacts},
        reversed:{valid:reversed.validation.valid,addressMemberships:memberships(reversed.map),
          selectedTriangles:reversed.selected.length,artifacts:reversed.artifacts},
        authoredOrderPreserved:true,physicalGroupsEqual:true,selectedTriangleSetEqual:true,
        generatedGeometryTextEqual:fs.readFileSync(forward.compiled.geoPath).equals(fs.readFileSync(reversed.compiled.geoPath)),
        meshFilesByteIdentical:fs.readFileSync(forward.meshPath).equals(fs.readFileSync(reversed.meshPath))}};
    fs.writeFileSync(path.join(artifactRoot,'manifest.json'),`${JSON.stringify(manifest,null,2)}\n`);
  }
});

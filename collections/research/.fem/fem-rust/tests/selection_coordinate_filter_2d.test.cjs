// G0-02 case: coordinateExpression keeps selected boundaries on its zero set.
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

function call(file,args,options={}){
  const result=spawnSync(file,args,{cwd:workspace,env,encoding:'utf8',timeout:120000,windowsHide:true,...options});
  assert.ifError(result.error);
  assert.equal(result.status,0,`${file} ${args.join(' ')}\n${result.stderr}\n${result.stdout}`);
  return result.stdout;
}

function makeModel(createModelDocument){
  const profile='acoustic-2d';
  const value=createModelDocument({modelId:'CoordinateFilterBoundary2D',profileId:profile,folder:'projects/acceptance'},
    {applicationId:'fem',schemaPath:'applications/fem/fem.schema.json',
      profiles:{[profile]:{...metadata.profile,elementFamily:'triangle',formulation:metadata.profile.formulations[0],starterDefaults:metadata.starterDefaults}}});
  const material={id:'material',name:'Material',selectionId:'domain'};
  for(const property of metadata.materials.properties) material[property.key]=structuredClone(property.default);
  value.model.geometry.tolerance=q(1e-7);
  value.model.geometry.features=[{id:'plate',name:'Plate',type:'rectangle',position:[q(0),q(0)],size:[q(1),q(1)]}];
  value.model.selections=[
    {id:'domain',name:'Plate domain',entity:'domain',addresses:[{membership:{plate:'inside'}}]},
    {id:'left',name:'Left boundary x=0',entity:'boundary',coordinateExpression:'x',addresses:[{membership:{plate:'boundary'}}]},
    {id:'right',name:'Right boundary x=1',entity:'boundary',coordinateExpression:'x-1',addresses:[{membership:{plate:'boundary'}}]},
    {id:'interior',name:'Interior zero plane x=0.5',entity:'boundary',coordinateExpression:'x-0.5',addresses:[{membership:{plate:'boundary'}}]},
  ];
  value.model.materials=[material];
  value.model.physics.domainSelectionIds=['domain'];
  value.model.physics.formulation=metadata.profile.formulations[0];
  value.model.physics.frequency={expression:'100',unit:'Hz'};
  value.model.mesh.elementFamily='triangle';
  value.model.mesh.minSize=q(0.25);
  value.model.mesh.maxSize=q(0.5);
  value.model.mesh.gmsh={algorithm3D:1,elementOrder:1,optimize:false,optimizeNetgen:false,optimizeThreshold:0.3,smoothing:0,threads:1};
  return value;
}

function readMesh(file){
  const lines=fs.readFileSync(file,'utf8').split(/\r?\n/),nodes=new Map(),names=new Map(),elements=[];
  let i=lines.indexOf('$PhysicalNames');
  if(i>=0){let count=Number(lines[++i]);for(let n=0;n<count;n++){const row=lines[++i].trim().match(/^(\d+)\s+(\d+)\s+"(.*)"$/);if(row)names.set(`${Number(row[1])}:${Number(row[2])}`,{dimension:Number(row[1]),name:row[3]});}}
  i=lines.indexOf('$Nodes');assert.ok(i>=0,'mesh has nodes');let count=Number(lines[++i]);
  for(let n=0;n<count;n++){const row=lines[++i].trim().split(/\s+/).map(Number);nodes.set(row[0],row.slice(1,4));}
  i=lines.indexOf('$Elements');assert.ok(i>=0,'mesh has elements');count=Number(lines[++i]);
  for(let n=0;n<count;n++){
    const row=lines[++i].trim().split(/\s+/).map(Number);if(row[1]!==1)continue;
    const ids=row.slice(3+row[2]);
    elements.push({tag:row[3],center:[0,1,2].map(axis=>ids.reduce((sum,id)=>sum+nodes.get(id)[axis],0)/ids.length)});
  }
  return {names,elements};
}

function retain(artifactRoot,name,value,validation,compiled,meshPath,parsed,recovery){
  if(!artifactRoot)return undefined;
  const target=path.join(artifactRoot,name);fs.mkdirSync(target,{recursive:true});
  const files={
    'model.json':Buffer.from(`${JSON.stringify(value,null,2)}\n`),
    'validation.json':Buffer.from(`${JSON.stringify(validation,null,2)}\n`),
    'compile.json':Buffer.from(`${JSON.stringify({geometryHash:compiled.geometryHash,domainFeatureIds:compiled.map.domainFeatureIds,
      geometryFeatures:compiled.map.geometryFeatures,physicalGroups:compiled.map.physicalGroups,
      boundarySelections:compiled.map.boundarySelections},null,2)}\n`),
    'geometry.geo':fs.readFileSync(compiled.geoPath),
    'geometry-map.json':fs.readFileSync(compiled.mapPath),
    'mesh.msh':fs.readFileSync(meshPath),
    'malformed-model.json':Buffer.from(`${JSON.stringify(recovery.malformed,null,2)}\n`),
    'malformed-validation.json':Buffer.from(`${JSON.stringify(recovery.invalidValidation,null,2)}\n`),
    'repaired-model.json':Buffer.from(`${JSON.stringify(recovery.repaired,null,2)}\n`),
    'repaired-validation.json':Buffer.from(`${JSON.stringify(recovery.repairedValidation,null,2)}\n`),
  };
  const hashes={};
  for(const [filename,bytes] of Object.entries(files)){
    fs.writeFileSync(path.join(target,filename),bytes);
    hashes[filename]={bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
  }
  fs.writeFileSync(path.join(target,'mesh-observation.json'),`${JSON.stringify({physicalCurveNames:[...parsed.names.values()].filter(item=>item.dimension===1),
    lineElements:parsed.elements.map(row=>({tag:row.tag,name:parsed.names.get(`1:${row.tag}`)?.name??null,center:row.center}))},null,2)}\n`);
  const obsBytes=fs.readFileSync(path.join(target,'mesh-observation.json'));
  hashes['mesh-observation.json']={bytes:obsBytes.length,sha256:crypto.createHash('sha256').update(obsBytes).digest('hex')};
  return hashes;
}

test('2D boundary coordinate filters select exact zero planes',async t=>{
  const {createModelDocument}=await import(pathToFileURL(path.join(app,'js/project-factory.js')).href);
  const malformed=makeModel(createModelDocument);
  malformed.model.selections[1].coordinateExpression='';
  const invalidRun=spawnSync(executable,['--validate','-'],{cwd:workspace,env,encoding:'utf8',input:JSON.stringify(malformed),timeout:120000,windowsHide:true});
  assert.ifError(invalidRun.error);
  let invalidValidation;
  assert.doesNotThrow(()=>{invalidValidation=JSON.parse(invalidRun.stdout);},invalidRun.stderr||invalidRun.stdout);
  assert.equal(invalidValidation.valid,false,'empty coordinateExpression violates the nonempty-field contract');
  assert.ok(JSON.stringify(invalidValidation).includes('coordinateExpression'),'invalid result identifies the coordinateExpression field');
  const repaired=structuredClone(malformed);
  repaired.model.selections[1].coordinateExpression='x';
  const source=JSON.stringify(repaired),value=repaired;
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'fullmeta-coordinate-filter-2d-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const input=path.join(directory,'model.json');fs.writeFileSync(input,source);
  const validation=JSON.parse(call(executable,['--validate','-'],{input:source}));
  assert.equal(validation.valid,true,JSON.stringify(validation));
  const recovery={malformed,invalidValidation,repaired,repairedValidation:validation};
  const compiled=JSON.parse(call(executable,['compile',input,'--output-dir',directory,'--overwrite']));
  compiled.map=JSON.parse(fs.readFileSync(compiled.mapPath,'utf8'));
  const meshPath=path.join(directory,'output.msh');
  call(gmsh,[compiled.geoPath,'-2','-format','msh2','-save_all','-o',meshPath,'-v','2']);
  const parsed=readMesh(meshPath),byName=new Map();
  for(const [key,group] of parsed.names) if(group.dimension===1) byName.set(group.name,parsed.elements.filter(row=>`1:${row.tag}`===key));
  const artifactRoot=process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR;
  const artifactHashes=retain(artifactRoot,'case',value,validation,compiled,meshPath,parsed,recovery);
  const left=byName.get('Left boundary x=0')||[],right=byName.get('Right boundary x=1')||[],interior=byName.get('Interior zero plane x=0.5')||[];
  assert.ok(left.length>0,'zero set x=0 selects the left outer boundary');
  assert.ok(left.every(row=>Math.abs(row.center[0])<=1e-7),'selected left boundary line elements have x=0');
  assert.ok(right.length>0,'zero set x-1=0 selects the right outer boundary');
  assert.ok(right.every(row=>Math.abs(row.center[0]-1)<=1e-7),'selected right boundary line elements have x=1');
  assert.equal(interior.length,0,'the interior zero plane x=0.5 intersects no complete rectangle boundary entity');
  if(artifactRoot){
    const manifest={caseId:'G0-02-MODEL2-SELECTION-2D-COORDINATE-FILTER-ZERO-SET-01',
      specification:'applications/fem/docs/fullmeta-model-2.md#selections-and-mesh',
      expected:{expressionRule:'keep boundary entities where coordinateExpression is zero',
        malformedRepair:'empty coordinateExpression is rejected; replacing it with x restores validity',
        'x':'left edge at x=0','x-1':'right edge at x=1','x-0.5':'no selected rectangle boundary entity'},
      observed:{valid:validation.valid,physicalCurveNames:[...parsed.names.values()].filter(item=>item.dimension===1),
        leftLineElements:left.length,rightLineElements:right.length,interiorLineElements:interior.length,
        leftCentersOnX0:left.every(row=>Math.abs(row.center[0])<=1e-7),
        rightCentersOnX1:right.every(row=>Math.abs(row.center[0]-1)<=1e-7),
        emptyExpressionRejected:!invalidValidation.valid,repairValid:validation.valid,artifacts:artifactHashes}};
    fs.writeFileSync(path.join(artifactRoot,'manifest.json'),`${JSON.stringify(manifest,null,2)}\n`);
  }
});

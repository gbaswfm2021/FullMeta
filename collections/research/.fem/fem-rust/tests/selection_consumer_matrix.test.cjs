// G0-02 grouped shared-reference case: Domain Sources and boundary conditions
// consume only selections of the correct entity kind in each model dimension.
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
const env={...process.env,FULLMETA_ROOT:workspace,FULLMETA_MODEL_SCHEMA_FILE:path.join(app,'fem.schema.json')};
const schema=JSON.parse(fs.readFileSync(path.join(app,'fem.schema.json'),'utf8'));
for(const key of ['FULLMETA_CORE_DLL','FULLMETA_MODEL_DLL','FULLMETA_CONTRACTS_DLL']) delete env[key];
if(process.env.FULLMETA_FEM_EXE) for(const [key,file] of [['FULLMETA_CORE_DLL','fullmeta_core.dll'],['FULLMETA_MODEL_DLL','fullmeta_model.dll'],['FULLMETA_CONTRACTS_DLL','fullmeta_operation_contracts.dll']]){
  const candidate=path.join(path.dirname(executable),file);
  if(fs.existsSync(candidate)) env[key]=candidate;
}
const registry=JSON.parse(fs.readFileSync(path.join(crate,'src/scenarios/registry.json'),'utf8'));
const profiles=new Map();
for(const id of ['acoustic-2d','acoustic-3d']){
  const registration=registry.packages.find(item=>item.id===id);
  profiles.set(id,JSON.parse(fs.readFileSync(path.join(crate,'src/scenarios',registration.file),'utf8')));
}
const q=(expression,unit='m')=>({expression:String(expression),unit});

function callValidate(document){
  const result=spawnSync(executable,['--validate','-'],{cwd:workspace,env,encoding:'utf8',input:JSON.stringify(document),timeout:120000,windowsHide:true});
  assert.ifError(result.error);
  assert.ok(result.status===0||result.status===1,`native --validate exited unexpectedly with ${result.status}: ${result.stderr}\n${result.stdout}`);
  return JSON.parse(result.stdout);
}

function createCarrier(profileId,entityKinds,mode,targetEntity){
  const scenario=profiles.get(profileId).schemaDocument['x-fem-scenario'];
  const physicsContract=profiles.get(profileId).schemaDocument['x-fem-physics'];
  const dimension=scenario.profile.dimension;
  const {createModelDocument}=createCarrier.factory;
  const model=createModelDocument({modelId:`SelectionConsumers_${dimension}_${mode}_${targetEntity}`,profileId,folder:'projects/acceptance'},
    {applicationId:'fem',schemaPath:'applications/fem/fem.schema.json',profiles:{[profileId]:{
      ...scenario.profile,elementFamily:dimension===2?'triangle':'tetrahedron',
      formulation:scenario.profile.formulations[0],starterDefaults:scenario.starterDefaults}}});
  const geometryId=dimension===2?'plate':'solid';
  const feature=dimension===2
    ?{id:geometryId,name:'Plate',type:'rectangle',position:[q(0),q(0)],size:[q(1),q(1)]}
    :{id:geometryId,name:'Solid',type:'box',position:[q(0),q(0),q(0)],size:[q(1),q(1),q(1)]};
  model.model.geometry.tolerance=q(1e-7);
  model.model.geometry.features=[feature];
  const selectionIds={domain:'domain',boundary:'boundary',point:'point',edge:'edge'};
  model.model.selections=entityKinds.map(entity=>({
    id:selectionIds[entity],name:`${entity} selection`,entity,
    addresses:[{membership:{[geometryId]:entity==='domain'?'inside':'boundary'}}],
  }));
  const material={id:'material',name:'Material',selectionId:'domain'};
  for(const property of scenario.materials.properties)material[property.key]=structuredClone(property.default);
  model.model.materials=[material];
  model.model.physics.domainSelectionIds=['domain'];
  model.model.physics.formulation=scenario.profile.formulations[0];
  if(model.model.physics.frequency===undefined)model.model.physics.frequency=structuredClone(scenario.starterDefaults.physics.frequency);
  model.model.mesh.elementFamily=dimension===2?'triangle':'tetrahedron';
  model.model.mesh.minSize=q(0.3);model.model.mesh.maxSize=q(0.7);
  if(mode==='domainSource'){
    const formulation=scenario.profile.formulations[0];
    const defaults=physicsContract.boundaryDefaultsByFormulation[formulation].domainSource;
    model.model.physics.domainSource={id:'domainSource',name:'Probe source',type:'domainSource',enabled:true,
      selectionId:selectionIds[targetEntity],...structuredClone(defaults)};
  } else if(mode==='boundaryCondition'){
    const formulation=scenario.profile.formulations[0];
    const defaults=physicsContract.boundaryDefaultsByFormulation[formulation].dirichlet;
    model.model.physics.dirichlet={id:'dirichlet',name:'Probe boundary',type:'dirichlet',enabled:true,
      selectionId:selectionIds[targetEntity],...structuredClone(defaults)};
  }
  return model;
}

async function main(){
  const {createModelDocument}=await import(pathToFileURL(path.join(app,'js/project-factory.js')).href);
  createCarrier.factory={createModelDocument};
}

function expectedOutcome(mode,targetEntity,dimension,targetIndex){
  if(mode==='domainSource')return targetEntity==='domain'?{valid:true}:{valid:false,diagnostic:'An enabled Domain Source must reference an existing domain selection.',path:'$.model.physics.domainSource.selectionId'};
  return targetEntity==='boundary'?{valid:true}:{valid:false,diagnostic:'An enabled boundary condition must reference an existing selection. The selection must have boundary entity.',path:'$.model.physics.dirichlet.selectionId'};
}

test('Domain Source and boundary-condition references enforce selection entity kind in 2D and 3D',async t=>{
  await main();
  const matrix=[];
  for(const [profileId,entities] of [['acoustic-2d',['domain','boundary','point']],['acoustic-3d',['domain','boundary','edge','point']]]){
    const dimension=profiles.get(profileId).schemaDocument['x-fem-scenario'].profile.dimension;
    for(const mode of ['domainSource','boundaryCondition'])for(const entity of entities){
      const model=createCarrier(profileId,entities,mode,entity);
      const validation=callValidate(model);
      const expected=expectedOutcome(mode,entity,dimension,entities.indexOf(entity));
      assert.equal(validation.valid,expected.valid,`${profileId} ${mode} ${entity}: ${JSON.stringify(validation.errors)}`);
      if(!expected.valid){
        const exact=`${expected.path}: ${expected.diagnostic}`;
        assert.ok(validation.errors.includes(exact),`${profileId} ${mode} ${entity}: expected exact diagnostic ${exact}; got ${JSON.stringify(validation.errors)}`);
      }
      matrix.push({profileId,dimension,mode,entity,expected,validation,model});
    }
  }
  assert.equal(matrix.length,14);

  const artifactRoot=process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR;
  if(artifactRoot){
    fs.mkdirSync(artifactRoot,{recursive:true});
    const hashes={};
    for(const row of matrix){
      const filename=`${row.profileId}-${row.mode}-${row.entity}.json`;
      const bytes=Buffer.from(`${JSON.stringify({caseId:'G0-02-MODEL2-SELECTION-CONSUMER-MATRIX-01',profileId:row.profileId,
        dimension:row.dimension,mode:row.mode,entity:row.entity,expected:row.expected,validation:row.validation,model:row.model},null,2)}\n`);
      fs.writeFileSync(path.join(artifactRoot,filename),bytes);
      hashes[filename]={bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
    }
    fs.writeFileSync(path.join(artifactRoot,'matrix.json'),`${JSON.stringify(matrix.map(({profileId,dimension,mode,entity,expected,validation})=>({profileId,dimension,mode,entity,expected,validation})),null,2)}\n`);
    const matrixBytes=fs.readFileSync(path.join(artifactRoot,'matrix.json'));
    hashes['matrix.json']={bytes:matrixBytes.length,sha256:crypto.createHash('sha256').update(matrixBytes).digest('hex')};
    fs.writeFileSync(path.join(artifactRoot,'artifacts.json'),`${JSON.stringify(hashes,null,2)}\n`);
  }
});

test('Physics domain-list predicates identify and repair unknown and non-domain references',async t=>{
  await main();
  const [{compileDeclarativeValidation},{validateJsonSchema,validateModelRules}]=await Promise.all([
    import(pathToFileURL(path.join(workspace,'platform/ui/widgets/validation-program/widget.js')).href),
    import(pathToFileURL(path.join(workspace,'platform/model-rust/js/api.js')).href),
  ]);
  const model=createCarrier('acoustic-3d',['domain','boundary','edge','point'],'domainSource','domain');
  const obligations=new Map(schema['x-fullmeta-rules'].declarative.obligations.map(row=>[row.id,row]));
  const cases=[
    {ruleId:'physics_domains_exist',invalidIds:['missingDomain'],badPath:'$.model.physics.domainSelectionIds',
      message:'Physics domain references must identify existing selections.'},
    {ruleId:'physics_domains_eligible',invalidIds:['boundary'],badPath:'$.model.selections[1].entity',
      message:'A Physics domain reference must identify a domain selection.'},
  ];
  const observations=[];
  for(const item of cases){
    const obligation=obligations.get(item.ruleId);
    assert.ok(obligation,`${item.ruleId} is an authored FEM obligation`);
    const generated=compileDeclarativeValidation([obligation],{programKey:'x-fullmeta-rules'});
    assert.equal(generated.length,1,`${item.ruleId} compiles to one isolated rule`);
    const isolatedSchema={...schema,'x-fullmeta-rules':{
      version:schema['x-fullmeta-rules'].version,maximumErrors:schema['x-fullmeta-rules'].maximumErrors,rules:generated,
    }};
    const repaired=structuredClone(model);
    repaired.model.physics.domainSelectionIds=['domain'];
    const invalid=structuredClone(repaired);
    invalid.model.physics.domainSelectionIds=item.invalidIds;
    assert.deepEqual(validateJsonSchema(invalid,schema),[],`${item.ruleId} fixture is structurally valid`);
    const expected=[`${item.badPath}: ${item.message}`];
    const invalidErrors=validateModelRules(invalid,{},isolatedSchema);
    assert.deepEqual(invalidErrors,expected,`${item.ruleId} reports only its isolated exact diagnostic`);
    assert.deepEqual(validateJsonSchema(repaired,schema),[],`${item.ruleId} repair remains structurally valid`);
    const repairedErrors=validateModelRules(repaired,{},isolatedSchema);
    assert.deepEqual(repairedErrors,[],`${item.ruleId} diagnostic clears after repair`);
    observations.push({ruleId:item.ruleId,badPath:item.badPath,invalid,repaired,expected,invalidErrors,repairedErrors});
  }
  const artifactRoot=process.env.FULLMETA_ACCEPTANCE_ARTIFACT_DIR;
  if(artifactRoot){
    const target=path.join(artifactRoot,'domain-list-predicate-repair');
    fs.mkdirSync(target,{recursive:true});
    const files={
      'cases.json':Buffer.from(`${JSON.stringify(observations,null,2)}\n`),
      'summary.json':Buffer.from(`${JSON.stringify({caseId:'G0-02-PHYSICS-DOMAIN-LIST-RULE-REPAIR-01',
        rules:observations.map(row=>({ruleId:row.ruleId,badPath:row.badPath,diagnostic:row.expected[0],repairedErrors:row.repairedErrors}))},null,2)}\n`),
    };
    const hashes={};
    for(const [filename,bytes] of Object.entries(files)){
      fs.writeFileSync(path.join(target,filename),bytes);
      hashes[filename]={bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
    }
    fs.writeFileSync(path.join(target,'artifacts.json'),`${JSON.stringify(hashes,null,2)}\n`);
  }
});

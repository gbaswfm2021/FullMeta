// Synthetic executable smoke test. The direct solver check uses a receipt to
// bypass preflight. Optional coordinator probes separately exercise native
// preflight, geometry, meshing, execution and results using temporary packages;
// they do not verify installed packaging or the deployed host.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createModelDocument } from '../../js/project-factory.js';
import { globalPlotTreeItem } from '../../js/result-tree.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundle = path.join(root, 'target', 'fem-local-bundle', 'x86_64-pc-windows-gnu', 'release');
const binary = process.env.TRANSIENT_RELEASE ? path.join(bundle, 'fullmeta-fem.exe') : path.join(root, 'target', 'debug', 'fullmeta-fem.exe');
assert(fs.existsSync(binary), `Build the selected FEM executable first: ${binary}`);
for (const name of ['fullmeta_core.dll', 'fullmeta_model.dll', 'fullmeta_operation_contracts.dll']) {
  assert(fs.existsSync(path.join(bundle, name)), `Build the FEM-local runtime bundle first: ${name}`);
}
// Use the FEM target directory: sandbox TEMP can have a very long Windows
// package prefix, exceeding the host's working-directory limit for Gmsh.
const temp = fs.mkdtempSync(path.join(process.env.TRANSIENT_LONG_PATH_PROBE?os.tmpdir():path.join(root,'target'), 'transient-executable-'));
try {
  const runtime = path.join(temp, '.runtime','x86_64-pc-windows-gnu','release');
  fs.mkdirSync(runtime,{recursive:true});
  fs.copyFileSync(binary, path.join(runtime, 'fullmeta-fem.exe'));
  for (const name of ['fullmeta_core.dll', 'fullmeta_model.dll', 'fullmeta_operation_contracts.dll']) {
    fs.copyFileSync(path.join(bundle, name), path.join(runtime, name));
  }
  const scenarios = path.join(temp, 'fem-rust', 'src', 'scenarios');
  fs.cpSync(path.join(root, 'src', 'scenarios'), scenarios, { recursive: true });
  fs.copyFileSync(path.join(root, '..', 'fem.schema.json'), path.join(temp, 'fem.schema.json'));
  const pkg = JSON.parse(fs.readFileSync(path.join(scenarios, 'thermal2d.json')));
  assert(pkg.schemaDocument['x-fem-scenario'].supportedStudyTypes.includes('transient'));
  assert.equal(pkg.transientForms.T.status, 'supported');
  assert.equal(pkg.schemaDocument['x-fem-capabilities'].study.preparationByStudyTypeByProfile['thermal-2d'].transient.kind, 'transientPlan');
  assert.equal(pkg.capabilities.study.preparationByStudyTypeByProfile['thermal-2d'].transient.programId, 'solverThermal2d');
  const parameters = [{id:'length',name:'length',symbol:'L',expression:'1',unit:'m'}, {id:'timeScale',name:'timeScale',symbol:'tau',expression:'1',unit:'s'}];
  const model = {scenario:{profileId:'thermal-2d'},model:{parameters,mesh:{periodicPairIds:[]},
    materials:[{id:'material',selectionId:'domain',volumetricHeatCapacity:{expression:'2*(1+x/L)*(1+t/tau)',unit:'W*s/(m^3*K)'}}],
    physics:{id:'physics',formulation:'T',source:{id:'source',type:'domainSource',selectionId:'domain',values:[{expression:'1+x/L',unit:'W/m^3'}]}},
    study:[{id:'study',type:'transient',physicsId:'physics',time:{startTime:{expression:'0',unit:'s'},endTime:{expression:'1',unit:'s'},maxStep:{expression:'0.5',unit:'s'},maxSteps:2,outputTimes:[{expression:'0',unit:'s'},{expression:'1',unit:'s'}]}}]}};
  // serde_json serializes map keys in sorted order when computing the receipt.
  const sorted = value => Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k => [k, sorted(value[k])])) : value;
  const modelText = JSON.stringify(sorted(model));
  fs.writeFileSync(path.join(temp, 'model.json'), modelText);
  fs.writeFileSync(path.join(temp, 'map.json'), JSON.stringify({physicalGroups:[{selectionId:'domain',physicalTag:7}],boundarySelections:[],domainCellSelections:{domain:[0]}}));
  fs.writeFileSync(path.join(temp, 'mesh.txt'), 'FULLMETA_MESH/2\nV,0,0,0,0\nV,1,1,0,0\nV,2,0,1,0\nQ,0,0,1,2,7\n');
  const request = {schema:'fullmeta-transient-case/1',studyType:'transient',solver:'thermal-2d',studyId:'study',caseIndex:2,
    modelFile:'model.json',meshFile:'mesh.txt',modelMapFile:'map.json',outputDirectory:'output',
    solverSettings:{fieldFormulation:'T',constitutiveQuadrature:'standard',elementOrder:1,solverThreads:1,solverBackend:'faer',solverOrdering:'amd',residualTolerance:1e-9},
    case:{time:{startSeconds:0,endSeconds:1,maxStepSeconds:0.5,maxSteps:2,outputTimesSeconds:[0,1]},globalParameters:{L:1,tau:1},globalParameterDimensions:{L:[1,0,0,0,0],tau:[0,0,1,0,0]},parameterOverrides:parameters}};
  fs.writeFileSync(path.join(temp, 'request.json'), JSON.stringify(request));
  const env = {...process.env,FULLMETA_MODEL_SCHEMA_FILE:path.join(temp,'fem.schema.json'),FULLMETA_PREFLIGHT_MODEL_SHA256:createHash('sha256').update(modelText).digest('hex')};
  delete env.FULLMETA_CORE_DLL;
  delete env.FULLMETA_MODEL_DLL;
  delete env.FULLMETA_CONTRACTS_DLL;
  if (process.env.TRANSIENT_PREFLIGHT_PROBE || process.env.TRANSIENT_COORDINATOR_PROBE || process.env.TRANSIENT_SWEEP_PROBE || process.env.TRANSIENT_ALL_COORDINATORS || process.env.TRANSIENT_NONZERO_COORDINATORS || process.env.TRANSIENT_EDGE_ORDER2 || process.env.TRANSIENT_BOUNDARY_PROBE || process.env.TRANSIENT_TIME_SOURCE_PROBE || process.env.TRANSIENT_VARIABLE_MATERIAL_COORDINATORS || process.env.TRANSIENT_OVERLAPPING_SOURCES || process.env.TRANSIENT_PERIODIC_PROBE || process.env.TRANSIENT_MIXED_STUDY_PROBE || process.env.TRANSIENT_HISTORY_PROBE) {
    fs.mkdirSync(path.join(temp, 'projects'));
    const metadata = pkg.schemaDocument['x-fem-scenario'];
    const generated = createModelDocument({modelId:'TransientFixture',profileId:'thermal-2d',folder:'projects/fixture'},
      {applicationId:'fem',schemaPath:'applications/fem/fem.schema.json',profiles:{'thermal-2d':{...metadata.profile,elementFamily:'triangle',formulation:'T',starterDefaults:metadata.starterDefaults}}});
    generated.model.study[0].type = 'transient';
    generated.model.study[0].time = model.model.study[0].time;
    generated.model.geometry.features.push({id:'plate',name:'Plate',type:'rectangle',position:[{expression:'0',unit:'m'},{expression:'0',unit:'m'}],size:[{expression:'1',unit:'m'},{expression:'1',unit:'m'}]});
    generated.model.parameters = parameters;
    generated.model.selections.push({id:'domain',name:'Domain',entity:'domain',addresses:[{membership:{plate:'inside'}}]});
    generated.model.materials.push({id:'material',name:'Material',selectionId:'domain',thermalConductivity:{expression:'1',unit:'W/(m*K)'},volumetricHeatCapacity:{expression:'2*(1+x/L)*(1+t/tau)',unit:'W*s/(m^3*K)'}});
    generated.model.physics.domainSelectionIds = ['domain'];
    generated.model.physics.source={id:'source',name:'Source',type:'domainSource',selectionId:'domain',values:[{expression:'1+x/L',unit:'W/m^3'}]};
    const preflight = spawnSync(path.join(runtime,'fullmeta-fem.exe'), ['--preflight','-','--runtime','fullmeta-fem.exe'],
      {env:{...env,FULLMETA_ROOT:temp,FULLMETA_PREFLIGHT_MODEL_SHA256:''},input:JSON.stringify(generated),encoding:'utf8'});
    assert.equal(preflight.status, 0, `${preflight.stdout}\n${preflight.stderr}`);
    assert.equal(JSON.parse(preflight.stdout).valid, true);
    console.log('Synthetic preflight probe:',preflight.status,preflight.stdout,preflight.stderr);
    if(process.env.TRANSIENT_COORDINATOR_PROBE || process.env.TRANSIENT_SWEEP_PROBE || process.env.TRANSIENT_TIME_SOURCE_PROBE){
      generated.model.mesh.maxSize={expression:'0.5',unit:'m'};
      generated.model.mesh.minSize={expression:'0.2',unit:'m'};
      if(process.env.TRANSIENT_TIME_SOURCE_PROBE)generated.model.physics.source.values[0].expression='(1+x/L)*(1+t/tau)';
      if(process.env.TRANSIENT_SWEEP_PROBE){
        generated.model.geometry.features[0].size[0].expression='L';
        const axis=(parameter,unit)=>({parameter,values:{type:'linear',count:2,start:{expression:'1',unit},end:{expression:'2',unit}}});
        generated.model.study[0].parameterSweep={id:'sweep',name:'Sweep',type:'parameterSweep',parameters:[axis('L','m'),axis('tau','s')]};
      }
      const project=path.join(temp,'projects','fixture');fs.mkdirSync(project);
      fs.writeFileSync(path.join(project,'fem_model.json'),JSON.stringify(generated));
      const gmsh=path.join(root,'vendor','gmsh-4.15.2','gmsh-4.15.2-Windows64','gmsh.exe');
      const run=spawnSync(path.join(runtime,'fullmeta-fem.exe'),['--server'],{
        env:{...env,FULLMETA_ROOT:temp,FULLMETA_PREFLIGHT_MODEL_SHA256:'',FULLMETA_MODEL_FOLDER:'projects/fixture',FULLMETA_STUDY_ID:'study',FULLMETA_GMSH_PATH:gmsh},
        input:JSON.stringify(generated),encoding:'utf8',timeout:120000});
      assert.equal(run.status,0,`${run.error??''}\n${run.stdout}\n${run.stderr}`);
      const events=run.stdout.split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
      const complete=events.find(event=>event.type==='complete'&&event.state==='success');
      assert(complete,run.stdout);
      if(process.env.FULLMETA_FEM_DETAILED_STAGE_TIMINGS!=='1')
        assert.equal(events.filter(event=>event.event==='stage-start'&&event.stage==='factorization').length,0,
          'fine-grained factorization progress must stay disabled during ordinary Studies');
      const count=process.env.TRANSIENT_SWEEP_PROBE?4:1;
      assert.deepEqual(events.filter(event=>event.event==='time-sample').map(event=>event.timeSeconds),Array.from({length:count},()=>[0,1]).flat());
      const runDir=path.join(temp,...complete.runDirectory.split('/'));
      const record=JSON.parse(fs.readFileSync(path.join(runDir,'run.json')));
      assert.equal(record.state,'completed');assert.equal(record.study.id,'study');assert.equal(record.artifacts.fieldFileCount,2*count);
      const history=fs.readFileSync(path.join(runDir,record.artifacts.csv),'utf8').trim().split(/\r?\n/);
      assert.equal(history[0],'case_index,sample_index,t');assert.equal(history.length,1+2*count);
      for(let index=0;index<count;index++){
        assert.deepEqual(history[1+2*index].split(',').map(Number),[index,0,0]);
        assert.deepEqual(history[2+2*index].split(',').map(Number),[index,1,1]);
      }
      for(let index=0;index<count;index++){
        const final=JSON.parse(fs.readFileSync(path.join(runDir,'output',`case-${String(index).padStart(6,'0')}-time-000001.json`)));
        const expected=process.env.TRANSIENT_TIME_SOURCE_PROBE?0.5:index%2===0?7/24:11/30;
        for(const value of final.fields.T.real)assert(Math.abs(value-expected)<1e-8,`${index}: ${value}`);
      }
      if(count===4){
        const cases=record.geometry.cases;
        assert.equal(cases[0].geometryHash,cases[1].geometryHash);
        assert.notEqual(cases[1].geometryHash,cases[2].geometryHash);
        assert.equal(cases[2].geometryHash,cases[3].geometryHash);
        assert.equal(cases[1].reused,true);assert.equal(cases[3].reused,true);
        const meshes=Array.from({length:count},(_,index)=>JSON.parse(fs.readFileSync(
          path.join(runDir,'output',`case-${String(index).padStart(6,'0')}-time-000001.json`))));
        const connectivity=mesh=>mesh.triangles.map(cell=>cell.nodes).map(nodes=>nodes.join(',')).join(';');
        assert.deepEqual(meshes[0].nodes,meshes[1].nodes,'cases sharing geometry must reuse the same mesh coordinates');
        assert.equal(connectivity(meshes[0]),connectivity(meshes[1]),'cases sharing geometry must retain identical mesh connectivity');
        assert.deepEqual(meshes[2].nodes,meshes[3].nodes,'cases sharing geometry must reuse the same mesh coordinates');
        assert.equal(connectivity(meshes[2]),connectivity(meshes[3]),'cases sharing geometry must retain identical mesh connectivity');
        assert.notDeepEqual(meshes[0].nodes,meshes[2].nodes,'a geometry-changing sweep must publish a newly generated mesh');
        assert.notEqual(connectivity(meshes[0]),connectivity(meshes[2]),'geometry-changing sweep must invalidate the old DOF graph');
      }
      console.log('Synthetic transient coordinator run completed with the expected solution.');
    }
    generated.model.materials[0].volumetricHeatCapacity.expression='unknownSymbol';
    const invalid = spawnSync(path.join(runtime,'fullmeta-fem.exe'), ['--preflight','-','--runtime','fullmeta-fem.exe'],
      {env:{...env,FULLMETA_ROOT:temp,FULLMETA_PREFLIGHT_MODEL_SHA256:''},input:JSON.stringify(generated),encoding:'utf8'});
    assert.equal(invalid.status, 1, `${invalid.stdout}\n${invalid.stderr}`);
    assert(JSON.parse(invalid.stdout).errors.some(error => error.includes('volumetricHeatCapacity') && error.includes('unknownSymbol')));
    delete generated.model.materials[0].volumetricHeatCapacity;
    const missing = spawnSync(path.join(runtime,'fullmeta-fem.exe'), ['--preflight','-','--runtime','fullmeta-fem.exe'],
      {env:{...env,FULLMETA_ROOT:temp,FULLMETA_PREFLIGHT_MODEL_SHA256:''},input:JSON.stringify(generated),encoding:'utf8'});
    assert.equal(missing.status, 1, `${missing.stdout}\n${missing.stderr}`);
    assert(JSON.parse(missing.stdout).errors.some(error => error.includes('required for a transient Study')));
  }
  if(process.env.TRANSIENT_ALL_COORDINATORS || process.env.TRANSIENT_NONZERO_COORDINATORS || process.env.TRANSIENT_EDGE_ORDER2 || process.env.TRANSIENT_BOUNDARY_PROBE || process.env.TRANSIENT_VARIABLE_MATERIAL_COORDINATORS || process.env.TRANSIENT_OVERLAPPING_SOURCES || process.env.TRANSIENT_PERIODIC_PROBE || process.env.TRANSIENT_MIXED_STUDY_PROBE || process.env.TRANSIENT_HISTORY_PROBE){
    const variable=Boolean(process.env.TRANSIENT_VARIABLE_MATERIAL_COORDINATORS);
    const overlapping=Boolean(process.env.TRANSIENT_OVERLAPPING_SOURCES);
    const periodic=Boolean(process.env.TRANSIENT_PERIODIC_PROBE);
    const mixed=Boolean(process.env.TRANSIENT_MIXED_STUDY_PROBE);
    const history=Boolean(process.env.TRANSIENT_HISTORY_PROBE);
    const historyOnly=history&&Boolean(process.env.TRANSIENT_HISTORY_ONLY);
    const nonzero=Boolean(process.env.TRANSIENT_NONZERO_COORDINATORS||process.env.TRANSIENT_EDGE_ORDER2||process.env.TRANSIENT_BOUNDARY_PROBE||variable||overlapping||periodic||mixed||history);
    const scenariosToRun=history?[process.env.TRANSIENT_HISTORY_PROBE==='1'?'acoustic2d':process.env.TRANSIENT_HISTORY_PROBE]:mixed?[process.env.TRANSIENT_MIXED_STUDY_PROBE==='1'?'acoustic2d':process.env.TRANSIENT_MIXED_STUDY_PROBE]:periodic?[process.env.TRANSIENT_PERIODIC_PROBE==='1'?'thermal2d':process.env.TRANSIENT_PERIODIC_PROBE]:process.env.TRANSIENT_BOUNDARY_PROBE?
      process.env.TRANSIENT_BOUNDARY_PROBE==='all'?['acoustic2d','acoustic3d','elastic2d','elastic3d','em2d','em3d','thermal2d','thermal3d']:[process.env.TRANSIENT_BOUNDARY_PROBE==='1'?'thermal2d':process.env.TRANSIENT_BOUNDARY_PROBE]:
      process.env.TRANSIENT_EDGE_ORDER2?['em3d']:variable&&process.env.TRANSIENT_VARIABLE_MATERIAL_COORDINATORS!=='1'?[process.env.TRANSIENT_VARIABLE_MATERIAL_COORDINATORS]:
      ['acoustic2d','acoustic3d','elastic2d','elastic3d','em2d','em3d','thermal2d','thermal3d'];
    for(const filename of scenariosToRun){
      const contractPath=path.join(scenarios,`${filename}.json`),scenario=JSON.parse(fs.readFileSync(contractPath));
      const metadata=scenario.schemaDocument['x-fem-scenario'],profile=metadata.profile,profileId=scenario.id;
      if(periodic)assert.equal(metadata.editorOptions.periodicPairs,true,`${profileId} does not advertise periodic conditions`);
      const programId=Object.keys(scenario.schemaContributions['x-fullmeta-runtime'].externalPrograms)[0];
      assert(metadata.supportedStudyTypes.includes('transient'),`${profileId} does not advertise transient`);
      assert.equal(scenario.transientForms[Object.keys(scenario.transientForms)[0]].status,'supported',`${profileId} form is not enabled`);
      assert.equal(scenario.capabilities.study.preparationByStudyTypeByProfile[profileId].transient.programId,programId,`${profileId} lacks a registered transient runtime`);
      assert.equal(scenario.schemaDocument['x-fem-capabilities'].study.preparationByStudyTypeByProfile[profileId].transient.kind,'transientPlan',`${profileId} lacks generic transient preparation`);
      const dimensions=profile.dimension;
      for(const formulation of Object.keys(scenario.transientForms)){
        const primaryField=scenario.transientForms[formulation].fields[0];
        assert(primaryField?.id&&Number.isInteger(primaryField.components)&&primaryField.components>0,
          `${profileId}/${formulation}: missing primary field declaration`);
        const sourceComponentIndex=featureType=>{
          const route=scenario.transientForms[formulation].domainSources.find(item=>item.featureType===featureType);
          assert(route,`${profileId}/${formulation}: missing ${featureType} declaration`);
          return route.input.sourceComponentIndices?.[0]??0;
        };
        const setSourceExpression=(source,featureType,expression)=>{
          const index=sourceComponentIndex(featureType);
          assert(source?.values?.[index],`${profileId}/${formulation}: ${featureType} component ${index} is absent`);
          source.values[index].expression=expression;
        };
        const id=`fixture_${filename}_${formulation}`;
        const doc=createModelDocument({modelId:id,profileId,folder:`projects/${id}`},
          {applicationId:'fem',schemaPath:'applications/fem/fem.schema.json',profiles:{[profileId]:{...profile,elementFamily:dimensions===2?'triangle':'tetrahedron',formulation,starterDefaults:metadata.starterDefaults}}});
        const harmonic={id:'harmonic',name:'Harmonic study',type:'frequencyDomain',physicsId:'physics',
          discretization:{fieldFormulation:formulation,elementOrder:1}};
        doc.model.physics.formulation=formulation;
        const q=value=>({expression:String(value),unit:'m'});
        doc.model.geometry.features.push({id:'domainShape',name:'Domain',type:dimensions===2?'rectangle':'box',position:Array.from({length:dimensions},()=>q(0)),size:Array.from({length:dimensions},()=>q(1))});
        doc.model.selections.push({id:'domain',name:'Domain',entity:'domain',addresses:[{membership:{domainShape:'inside'}}]});
        const material={id:'material',name:'Material',selectionId:'domain'};
        for(const property of metadata.materials.properties)if(property.default!==undefined)material[property.key]=structuredClone(property.default);
        if(profileId.startsWith('thermal-'))material.volumetricHeatCapacity={expression:'2',unit:'W*s/(m^3*K)'};
        if(nonzero){
          if(material.density)material.density={expression:'1',unit:'kg/m^3'};
          if(material.soundSpeed)material.soundSpeed={expression:'1',unit:'m/s'};
          if(material.youngModulus)material.youngModulus={expression:'1',unit:'Pa'};
          const defaults=scenario.schemaDocument['x-fem-physics'].boundaryDefaultsByFormulation[formulation].domainSource.values;
          const primarySourceIndex=sourceComponentIndex('domainSource');
          doc.model.physics.source={id:'source',name:'Source',type:'domainSource',selectionId:'domain',
            values:defaults.map((value,index)=>({...value,expression:index===primarySourceIndex?'1':'0'}))};
          if(overlapping)doc.model.physics.source2={id:'source2',name:'Second source',type:'domainSource',selectionId:'domain',
            values:defaults.map((value,index)=>({...value,expression:index===primarySourceIndex?'2':'0'}))};
        }
        doc.model.materials.push(material);doc.model.physics.domainSelectionIds=['domain'];
        const dt=periodic&&profileId.startsWith('em-')?1e-12:nonzero?1e-6:1e-9;
        if(history)doc.model.variables=[{id:'clock',name:'Clock',symbol:'clock',expression:'t',unit:'s'}];
        if(periodic){
          const axis=dimensions===2?'x':'z';
          doc.model.parameters.push({id:'length',name:'length',symbol:'L',expression:'1',unit:'m'});
          for(const [id,coordinateExpression] of [['lo',axis],['hi',`${axis}-L`]])
            doc.model.selections.push({id,name:id,entity:'boundary',coordinateExpression,addresses:[{membership:{domainShape:'boundary'}}]});
          doc.model.mesh.periodicPairs=[{id:'pair',name:'Pair',lowerSelectionId:'lo',upperSelectionId:'hi',
            translation:Array.from({length:3},(_,index)=>q(index===(dimensions===2?0:2)?1:0))}];
          doc.model.mesh.periodicPairIds=['pair'];
          doc.model.physics.periodic={id:'periodic',name:'Periodic',type:'periodicCondition',periodicPairId:'pair'};
          // A periodic field probe must use a load that is periodic across the
          // translated faces. A coordinate ramp such as x/L is not periodic.
          setSourceExpression(doc.model.physics.source,'domainSource','1');
        }
        if(variable){
          doc.model.parameters.push({id:'length',name:'length',symbol:'L',expression:'1',unit:'m'},
            {id:'timeScale',name:'timeScale',symbol:'tau',expression:String(dt),unit:'s'});
          if(profileId.startsWith('acoustic-')||profileId.startsWith('elastic-'))material.density.expression='(1+x/L)*(1+t/tau)';
          if(profileId.startsWith('em-')){material.relativePermittivity='(1+x/L)*(1+t/tau)';material.relativePermeability='(1+x/L)*(1+t/tau)';}
          if(profileId.startsWith('thermal-'))material.volumetricHeatCapacity.expression='2*(1+x/L)*(1+t/tau)';
          setSourceExpression(doc.model.physics.source,'domainSource',profileId.startsWith('acoustic-')?'1/(1+x/L)':'1+x/L');
        }
        if(process.env.TRANSIENT_BOUNDARY_PROBE){
          doc.model.parameters.push({id:'timeScale',name:'timeScale',symbol:'tau',expression:String(dt),unit:'s'});
          doc.model.selections.push({id:'boundary',name:'Boundary',entity:'boundary',addresses:[{membership:{domainShape:'boundary'}}]});
          const boundaryUnit=scenario.schemaDocument['x-fem-physics'].boundaryDefaultsByFormulation[formulation].dirichlet.value.unit;
          doc.model.physics.wall={id:'wall',name:'Wall',type:'dirichlet',selectionId:'boundary',value:{expression:'t/tau',unit:boundaryUnit}};
          setSourceExpression(doc.model.physics.source,'domainSource',String((profileId.startsWith('thermal-')?2:1)/dt));
          if(profileId.startsWith('elastic-')){
            doc.model.physics.wall.value.expression='0';
            doc.model.physics.wall.fieldValues=Array.from({length:primaryField.components},(_,index)=>({expression:index===0?'t/tau':'0',unit:'m'}));
            setSourceExpression(doc.model.physics.source,'domainSource','0');
          }
          if(profileId.startsWith('em-')){
            const coefficient=profileId==='em-2d'&&formulation==='Hz'?0.00000125663706212:8.8541878128e-12;
            setSourceExpression(doc.model.physics.source,'domainSource',String(-coefficient/dt));
            if(primaryField.components>1){
              doc.model.physics.wall.value.expression='0';
              doc.model.physics.wall.fieldValues=Array.from({length:primaryField.components},(_,index)=>({expression:index===0?'t/tau':'0',unit:'V/m'}));
            }
          }
        }
        doc.model.study=[{id:'study',name:'Transient study',type:'transient',physicsId:'physics',
          discretization:{fieldFormulation:formulation,elementOrder:process.env.TRANSIENT_EDGE_ORDER2?2:1},time:{startTime:{expression:'0',unit:'s'},endTime:{expression:String(dt),unit:'s'},maxStep:{expression:String(dt),unit:'s'},maxSteps:1,outputTimes:[{expression:String(dt),unit:'s'}]}}];
        if(historyOnly)doc.model.study[0].output={fieldFiles:false,csvFilename:'custom-history.csv'};
        if(history){const plot=globalPlotTreeItem({model:doc,destinationPath:'',makeId:name=>name,makeName:(_,name)=>name});assert(plot);doc.model.results.push(plot);}
        if(mixed){
          if(profileId.startsWith('thermal-')){
            harmonic.type='stationary';harmonic.name='Stationary study';
            doc.model.parameters.push({id:'timeScale',name:'timeScale',symbol:'tau',expression:String(dt),unit:'s'});
            doc.model.selections.push({id:'boundary',name:'Boundary',entity:'boundary',addresses:[{membership:{domainShape:'boundary'}}]});
            doc.model.physics.wall={id:'wall',name:'Wall',type:'dirichlet',selectionId:'boundary',value:{expression:'0',unit:'K'}};
          }else doc.model.physics.frequency={expression:'1',unit:profileId.startsWith('em-')?'GHz':'Hz'};
          doc.model.study.unshift(harmonic);
        }
        if(process.env.TRANSIENT_BOUNDARY_PROBE&&profileId.startsWith('elastic-'))
          doc.model.study[0].initialFields={velocity:Array.from({length:dimensions},(_,index)=>({expression:index===0?String(1/dt):'0',unit:'m/s'}))};
        doc.model.mesh.maxSize=q(0.5);doc.model.mesh.minSize=q(0.2);
        const project=path.join(temp,'projects',id);fs.mkdirSync(project);fs.writeFileSync(path.join(project,'fem_model.json'),JSON.stringify(doc));
        if(mixed){
          const invoke=studyId=>spawnSync(path.join(runtime,'fullmeta-fem.exe'),['--server'],{env:{...env,FULLMETA_ROOT:temp,FULLMETA_PREFLIGHT_MODEL_SHA256:'',
            FULLMETA_MODEL_FOLDER:`projects/${id}`,FULLMETA_STUDY_ID:studyId,FULLMETA_GMSH_PATH:path.join(root,'vendor','gmsh-4.15.2','gmsh-4.15.2-Windows64','gmsh.exe')},
            input:JSON.stringify(doc),encoding:'utf8',timeout:120000});
          if(profileId.startsWith('thermal-')){
            material.thermalConductivity.expression='1+t/tau';
            const materialRejected=invoke('harmonic');
            assert.match(materialRejected.stdout+'\n'+materialRejected.stderr,/uses time t, which requires a transient Study/,`${profileId}: stationary time-dependent material must be rejected`);
            material.thermalConductivity.expression='1';
            setSourceExpression(doc.model.physics.source,'domainSource','1+t/tau');
            const sourceRejected=invoke('harmonic');
            assert.match(sourceRejected.stdout+'\n'+sourceRejected.stderr,/requires a transient Study/,`${profileId}: stationary time-dependent source must be rejected`);
            setSourceExpression(doc.model.physics.source,'domainSource','1');
            const stationaryRun=invoke('harmonic');
            assert.equal(stationaryRun.status,0,`${profileId} stationary: ${stationaryRun.error??''}\n${stationaryRun.stdout}\n${stationaryRun.stderr}`);
            assert(stationaryRun.stdout.split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line)).some(event=>event.type==='complete'&&event.state==='success'),`${profileId}: ${stationaryRun.stdout}`);
            material.thermalConductivity.expression='1+t/tau';
            setSourceExpression(doc.model.physics.source,'domainSource','1+t/tau');
          }else{
          setSourceExpression(doc.model.physics.source,'domainSource','freq/freq');
          if(profileId.startsWith('em-'))material.relativePermittivity='freq/freq';else material.density.expression='freq/freq';
          const harmonicRun=invoke('harmonic');
          assert.equal(harmonicRun.status,0,`${profileId}/${formulation} harmonic: ${harmonicRun.error??''}\n${harmonicRun.stdout}\n${harmonicRun.stderr}`);
          assert(harmonicRun.stdout.split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line)).some(event=>event.type==='complete'&&event.state==='success'),`${profileId}/${formulation}: ${harmonicRun.stdout}\n${harmonicRun.stderr}`);
          setSourceExpression(doc.model.physics.source,'domainSource','1');
          const materialRejected=invoke('study');
          assert.match(materialRejected.stdout+'\n'+materialRejected.stderr,/requires a declared causal time-domain material model/,`${profileId}: frequency-dependent transient material must be rejected`);
          if(profileId.startsWith('em-'))material.relativePermittivity='1';else material.density.expression='1';
          setSourceExpression(doc.model.physics.source,'domainSource','freq/freq');
          const sourceRejected=invoke('study');
          assert.match(sourceRejected.stdout+'\n'+sourceRejected.stderr,/not a real time-domain transient input/,`${profileId}: frequency-dependent transient source must be rejected`);
          setSourceExpression(doc.model.physics.source,'domainSource','1');
          }
        }
        const run=spawnSync(path.join(runtime,'fullmeta-fem.exe'),['--server'],{env:{...env,FULLMETA_ROOT:temp,FULLMETA_PREFLIGHT_MODEL_SHA256:'',
          FULLMETA_MODEL_FOLDER:`projects/${id}`,FULLMETA_STUDY_ID:'study',FULLMETA_GMSH_PATH:path.join(root,'vendor','gmsh-4.15.2','gmsh-4.15.2-Windows64','gmsh.exe')},
          input:JSON.stringify(doc),encoding:'utf8',timeout:120000});
        assert.equal(run.status,0,`${profileId}/${formulation}: ${run.error??''}\n${run.stdout}\n${run.stderr}`);
        const events=run.stdout.split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
        const done=events.find(event=>event.type==='complete'&&event.state==='success');assert(done,`${profileId}/${formulation}: ${run.stdout}`);
        const runDir=path.join(temp,...done.runDirectory.split('/'));
        const output=historyOnly?null:JSON.parse(fs.readFileSync(path.join(runDir,'output','case-000000-time-000000.json')));
        if(output){assert.equal(output.studyId,'study');assert.equal(output.timeSeconds,dt);}
        if(history){
          if(output)assert.equal(output.globalVariables.clock.re,dt);
          const record=JSON.parse(fs.readFileSync(path.join(runDir,'run.json')));
          const csv=fs.readFileSync(path.join(runDir,record.artifacts.csv),'utf8').trim().split(/\r?\n/);
          assert.equal(csv[0],'case_index,sample_index,t,clock_re,clock_im');
          assert.deepEqual(csv[1].split(',').map(Number),[0,0,dt,dt,0]);
          if(historyOnly){assert.equal(record.artifacts.fieldFileCount,0);assert.equal(record.artifacts.csv,'output/custom-history.csv');
            assert.deepEqual(fs.readdirSync(path.join(runDir,'output')),['custom-history.csv']);}
          const resolve=spawnSync(path.join(runtime,'fullmeta-fem.exe'),['--resolve-result'],{env:{...env,FULLMETA_ROOT:temp,
            FULLMETA_DOCUMENT:path.join(project,'fem_model.json'),FULLMETA_STORAGE_RUNS_DIRECTORY:'fem_runs'},
            input:JSON.stringify({model:doc,actionId:'globalPlot',folder:`projects/${id}`,file:'fem_model.json'}),encoding:'utf8',timeout:120000});
          assert.equal(resolve.status,0,`${profileId}: ${resolve.stdout}\n${resolve.stderr}`);
          const result=JSON.parse(resolve.stdout),dataset=result.datasets[0];
          assert.notEqual(dataset.missing,true,JSON.stringify(dataset));
          assert.equal(dataset.tabularMetadata.defaultXColumn,'t');assert.equal(dataset.tabularMetadata.coordinates[0].timeSeconds,dt);
        }
        if(historyOnly){console.log(`Transient history-only coordinator completed: ${profileId}/${formulation}`);continue;}
        const primaryComponent=Math.min(sourceComponentIndex('domainSource'),primaryField.components-1);
        const driven=scenario.transientForms[formulation].stateOutputs.find(output=>
          output.field===primaryField.id&&output.component===primaryComponent)?.symbol;
        assert(driven,`${profileId}/${formulation}: no output represents primary source component ${primaryComponent}`);
        let expected=0;
        if(nonzero){
          if(profileId.startsWith('acoustic-'))expected=process.env.TRANSIENT_BOUNDARY_PROBE?1:dt*(variable?2:1);
          else if(profileId.startsWith('elastic-'))expected=process.env.TRANSIENT_BOUNDARY_PROBE?1:dt*dt/(variable?2:1);
          else if(profileId.startsWith('em-')){
            const coefficient=profileId==='em-2d'&&formulation==='Hz'?0.00000125663706212:8.8541878128e-12;
            expected=process.env.TRANSIENT_BOUNDARY_PROBE?1:-dt/((variable?2:1)*coefficient);
          }
          else expected=process.env.TRANSIENT_BOUNDARY_PROBE?1:dt/(variable?4:2);
          if(overlapping)expected*=3;
        }
        if(periodic){
          const axis=dimensions===2?0:2,other=[0,1,2].filter(i=>i!==axis),nodes=output.nodes;
          const lower=nodes.map((point,index)=>({point,index})).filter(({point})=>Math.abs(point[axis])<1e-8);
          const upper=nodes.map((point,index)=>({point,index})).filter(({point})=>Math.abs(point[axis]-1)<1e-8);
          assert(lower.length&&lower.length===upper.length,`${profileId}/${formulation}: periodic node counts`);
          const field=output.fields[driven].real,scale=Math.max(...field.map(Math.abs),1e-30);
          assert(scale>1e-20,`${profileId}/${formulation}: expected nonzero response`);
          for(const node of lower){
            const matches=upper.filter(candidate=>other.every(index=>Math.abs(candidate.point[index]-node.point[index])<1e-7));
            assert.equal(matches.length,1,`${profileId}/${formulation}: periodic node matching`);
            // Edge-element periodicity identifies tangential moments, not the
            // recovered cell-averaged nodal values emitted for visualization.
            // Those moments are checked directly in transient_periodic.rs.
            if(profileId!=='em-3d')assert(Math.abs(field[node.index]-field[matches[0].index])<1e-6*scale,`${profileId}/${formulation}: periodic field mismatch`);
          }
        }
        for(const {symbol} of scenario.transientForms[formulation].stateOutputs){
          if(periodic)continue;
          const values=output.fields[symbol];assert(values,`${profileId}/${formulation} missing ${symbol}`);
          if(mixed&&profileId.startsWith('thermal-')){
            assert(values.real.every(Number.isFinite),`${profileId}: non-finite result`);
            assert(values.real.some(value=>value>0),`${profileId}: expected a positive response`);
            continue;
          }
          for(const part of ['real','imag'])for(const value of values[part]){
            const target=part==='real'&&symbol===driven?expected:0;
            const tolerance=nonzero?1e-7*Math.max(Math.abs(expected),1e-20):1e-12;
            assert(Math.abs(value-target)<tolerance,`${profileId}/${formulation}/${symbol}: ${value}, expected ${target}`);
          }
        }
        console.log(`Transient coordinator completed: ${profileId}/${formulation}`);
      }
    }
  }
  const result = spawnSync(path.join(runtime, 'fullmeta-fem.exe'), ['--scenario-runtime','scalarSimplexP1','thermal-2d','--solve',path.join(temp,'request.json')], {env,encoding:'utf8'});
  assert.equal(result.status, 0, `${result.error ?? ''}\n${result.stdout}\n${result.stderr}`);
  const events = result.stdout.split(/\r?\n/).filter(line => line.startsWith('FULLMETA_TRANSIENT_SAMPLE '));
  assert.equal(events.length, 2, result.stdout);
  const sample = JSON.parse(fs.readFileSync(path.join(temp, 'output', 'case-000002-time-000001.json')));
  for (const value of sample.fields.T.real) assert(Math.abs(value - 7/24) < 1e-9);
  for (const file of ['acoustic2d.json', 'acoustic3d.json', 'elastic2d.json', 'elastic3d.json', 'em2d.json', 'em3d.json', 'thermal2d.json', 'thermal3d.json']) {
    const packageFile = path.join(scenarios, file);
    const scenario = JSON.parse(fs.readFileSync(packageFile));
    const profile = scenario.id;
    const metadata = scenario.schemaDocument['x-fem-scenario'];
    const capabilities = scenario.schemaDocument['x-fem-capabilities'].study;
    (capabilities.preparationByStudyTypeByProfile ??= {})[profile] = {transient:{kind:'transientPlan'}};
    fs.writeFileSync(packageFile, JSON.stringify(scenario));
    const dimension = metadata.profile.dimension;
    fs.writeFileSync(path.join(temp, 'mesh.txt'), dimension === 2
      ? 'FULLMETA_MESH/2\nV,0,0,0,0\nV,1,1,0,0\nV,2,0,1,0\nQ,0,0,1,2,7\n'
      : 'FULLMETA_MESH/1\nV,0,0,0,0\nV,1,1,0,0\nV,2,0,1,0\nV,3,0,0,1\nT,0,0,1,2,3,7\nFULLMETA_MESH_DATA_END\n');
    const material = {id:'material', selectionId:'domain'};
    if (profile.startsWith('thermal-')) material.volumetricHeatCapacity = {expression:'2',unit:'W*s/(m^3*K)'};
    for (const form of Object.keys(scenario.transientForms)) {
      for (const order of metadata.execution.kind === 'orientedTetrahedronNedelec' ? [1, 2] : [1]) {
        const caseModel = {scenario:{profileId:profile},model:{parameters:[],mesh:{periodicPairIds:[]},materials:[material],
          physics:{id:'physics',formulation:form},study:[{id:'study',type:'transient',physicsId:'physics',time:{startTime:{expression:'0',unit:'s'},endTime:{expression:'1e-9',unit:'s'},maxStep:{expression:'1e-9',unit:'s'},maxSteps:1,outputTimes:[{expression:'1e-9',unit:'s'}]}}]}};
        const caseText = JSON.stringify(sorted(caseModel));
        fs.writeFileSync(path.join(temp, 'model.json'), caseText);
        const caseRequest = {...request, solver:profile, caseIndex:0, outputDirectory:`output-${profile}-${form}-${order}`,
          solverSettings:{...request.solverSettings,fieldFormulation:form,elementOrder:order,residualTolerance:1e-6},
          case:{time:{startSeconds:0,endSeconds:1e-9,maxStepSeconds:1e-9,maxSteps:1,outputTimesSeconds:[1e-9]},globalParameters:{},globalParameterDimensions:{},parameterOverrides:[]}};
        fs.writeFileSync(path.join(temp, 'request.json'), JSON.stringify(caseRequest));
        env.FULLMETA_PREFLIGHT_MODEL_SHA256 = createHash('sha256').update(caseText).digest('hex');
        const run = spawnSync(path.join(runtime, 'fullmeta-fem.exe'), ['--scenario-runtime',metadata.execution.kind,profile,'--solve',path.join(temp,'request.json')], {env,encoding:'utf8'});
        assert.equal(run.status, 0, `${profile}/${form}/${order}: ${run.error ?? ''}\n${run.stdout}\n${run.stderr}`);
        const published = run.stdout.split(/\r?\n/).filter(line => line.startsWith('FULLMETA_TRANSIENT_SAMPLE '));
        assert.equal(published.length, 1, `${profile}/${form}/${order}: ${run.stdout}`);
        const output = JSON.parse(fs.readFileSync(path.join(temp,caseRequest.outputDirectory,'case-000000-time-000000.json')));
        assert.equal(output.schema, 'fullmeta-transient-field/1');
      }
    }
  }
  console.log('Transient executable produced the thermal source solution and zero-state samples for all scenario formulations.');
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}

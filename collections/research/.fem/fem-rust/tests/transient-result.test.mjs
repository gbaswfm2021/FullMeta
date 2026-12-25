import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {normalizeFieldArtifact,createApplicationResultAdapters,resultQuantityDescriptors} from '../../js/result-adapters.js';
import {composeScenarioContracts} from '../../js/scenario-discovery.js';
import {createResultPresentation} from '../../ui/result-presentation.js';
import {requestTransientResultSelection} from '../../ui/transient-result-selection.js';
import {fieldParameterSymbols} from '../../ui/field-surfaces.js';
import {validateModelRules} from '@fullmeta/core/model-rust/js/api.js';

const scenario=JSON.parse(await readFile(new URL('../src/scenarios/acoustic2d.json',import.meta.url),'utf8'));
const elasticPackage=JSON.parse(await readFile(new URL('../src/scenarios/elastic2d.json',import.meta.url),'utf8'));
const elasticSchema=composeScenarioContracts(JSON.parse(await readFile(new URL('../../fem.schema.json',import.meta.url),'utf8')),
  [{registry:{id:'elastic-2d',file:'elastic2d.json'},contract:elasticPackage}]).schema;
const model={scenario:{profileId:'acoustic-2d',dimension:2,physics:'acoustics'},model:{parameters:[{id:'freq0',symbol:'freq0',expression:'5',unit:'Hz'}],pointwiseVariables:[],
  physics:{id:'physics',type:'acoustics',formulation:'pressure',frequency:{expression:'1',unit:'Hz'}},
  study:[{id:'study',type:'transient',physicsId:'physics'}]}};
const modelSchema={$defs:{femProfiles:{'acoustic-2d':{'x-fem-scenario':scenario.schemaDocument['x-fem-scenario']}}}};
const action={type:'field',quantity:{component:'p',part:'real'}};
const field=(unit,values)=>({unit,real:values,imag:[0,0,0]});
const artifact={schema:'fullmeta-transient-field/1',studyId:'study',caseIndex:1,sampleIndex:2,timeSeconds:0.25,dimension:2,
  nodes:[[0,0,0],[1,0,0],[0,1,0]],triangles:[{nodes:[0,1,2],materialTag:7}],
  materialFieldsByCell:{rho:{real:[[1,2,3]],imag:[[0,0,0]]}},
  fields:{p:field('Pa',[1,2,3]),vx:field('m/s',[0,0,0]),vy:field('m/s',[0,0,0]),vz:field('m/s',[0,0,0])}};
const resolved={studyId:'study',caseIndex:1,sampleIndex:2,timeSeconds:0.25};

test('normalizes time snapshots with Study and sample identity',()=>{
  const state=normalizeFieldArtifact(artifact,{model,modelSchema,action,resolved});
  assert.equal(state.transient,true);assert.equal(state.timeSeconds,0.25);
  assert.deepEqual(state.fields.p.real,[1,2,3]);assert.equal(state.cellMaterialTags[0],7);
  const material=normalizeFieldArtifact(artifact,{model,modelSchema,action:{type:'field',quantity:{component:'rho',part:'real'}},resolved});
  assert.deepEqual(material.cellFields.rho.real,[[1,2,3]]);
  const adapter=createApplicationResultAdapters({modelSchema}).forModel(model);
  assert.equal(adapter.pointLabel(state),'0.25 s');
  assert.throws(()=>normalizeFieldArtifact(artifact,{model,modelSchema,action,resolved:{...resolved,sampleIndex:3}}),/sampleIndex/);
  assert.throws(()=>normalizeFieldArtifact(artifact,{model,modelSchema,action,resolved:{...resolved,timeSeconds:1}}),/time differs/);
  const fast={...artifact,timeSeconds:1e-12};
  assert.throws(()=>normalizeFieldArtifact(fast,{model,modelSchema,action,resolved:{...resolved,timeSeconds:2e-12}}),/time differs/);
});

test('propagation-mode contracts expose and normalize every declared field in the result picker',()=>{
  const modeModel={scenario:{profileId:'elastic-2d',dimension:2,physics:'elasticity'},model:{parameters:[],pointwiseVariables:[],
    physics:{id:'physics',type:'elasticity',formulation:'planeStrain',frequency:{expression:'2',unit:'MHz'}},
    study:[{id:'mode',type:'propagationMode',physicsId:'physics'}]}};
  const expected=elasticPackage.propagationModes.formulations.planeStrain.resultFields;
  const descriptors=resultQuantityDescriptors(modeModel,elasticSchema);
  for(const field of expected)assert.ok(descriptors.some(value=>value.symbol===field.symbol),`result picker includes ${field.symbol}`);
  const zeroKzModel=structuredClone(modeModel);
  zeroKzModel.model.study=[{id:'harmonic',type:'frequencyDomain',physicsId:'physics'}];
  assert.ok(!resultQuantityDescriptors(zeroKzModel,elasticSchema).some(value=>value.symbol==='uz'),
    'a propagation-only field is not offered without a propagation-mode Study');
  assert.ok(!elasticSchema.$defs.femProfiles['elastic-2d']['x-fem-scenario'].fields.formulations.planeStrain.fieldVariables
    .some(value=>value.symbol==='uz'),'Study-only fields do not leak into the base formulation variables');
  const modelWithResult=structuredClone(modeModel);
  modelWithResult.model.results=[{id:'fieldPlot',type:'field',quantity:{component:'uz',part:'magnitude',type:'fieldComponent'}}];
  assert.ok(!validateModelRules(modelWithResult,{},elasticSchema).some(error=>String(error).includes('Field result component must be available')),
    'generic semantic validation accepts fields declared by the selected Study contract');
  const artifact={schema:'fullmeta-propagation-mode/1',studyId:'mode',caseIndex:0,modeIndex:0,frequencyHz:2e6,
    longitudinalWavenumber:{realRadPerMetre:123,imaginaryRadPerMetre:0,unit:'rad/m'},relativeResidual:1e-10,
    dimension:2,nodes:[[0,0,0],[1,0,0],[0,1,0]],triangles:[{nodes:[0,1,2],materialTag:7}],
    fields:Object.fromEntries(['ux','uy','uz'].map(symbol=>[symbol,{unit:'m',real:[1,2,3],imag:[0,0,0]}])),
    cellFields:Object.fromEntries(expected.filter(field=>field.role==='derived').map(field=>[field.symbol,{unit:field.unit,real:[[1,2,3]],imag:[[0,0,0]]}])),
    resultFields:expected};
  const action={type:'field',quantity:{component:'uz',part:'magnitude'}};
  const state=normalizeFieldArtifact(artifact,{model:modeModel,modelSchema:elasticSchema,action,resolved:{studyId:'mode',caseIndex:0,modeIndex:0}});
  assert.deepEqual(state.fields.uz.real,[1,2,3]);
  assert.deepEqual(state.cellFields.sigma_xz.real,[[1,2,3]]);
  assert.deepEqual(state.cellFields.sigma_yz.real,[[1,2,3]]);
  for(const field of expected)assert.ok(state.quantities.some(value=>value.symbol===field.symbol),`available result includes ${field.symbol}`);
});

test('continues to normalize harmonic fields and rejects mismatched study types',()=>{
  const harmonic=structuredClone(model);harmonic.model.study[0].type='frequencyDomain';
  const raw=structuredClone(artifact);raw.schema='fullmeta-acoustic-field/1';raw.frequencyHz=3000;
  const state=normalizeFieldArtifact(raw,{model:harmonic,modelSchema,action,resolved:{studyId:'study'}});
  assert.equal(state.frequencyHz,3000);assert.equal(state.transient,undefined);
  assert.throws(()=>normalizeFieldArtifact(artifact,{model:harmonic,modelSchema,action,resolved}),/Study type/);
});

test('plane-strain harmonic results expose the declared longitudinal displacement and stresses',()=>{
  const study={id:'harmonic',type:'frequencyDomain',physicsId:'physics',useLongitudinalWavenumber:true,
    longitudinalWavenumber:{real:{expression:'0',unit:'rad/m'},imaginary:{expression:'0',unit:'rad/m'}}};
  const model={scenario:{profileId:'elastic-2d',dimension:2,physics:'elasticity'},model:{parameters:[],pointwiseVariables:[],
    physics:{id:'physics',type:'elasticity',formulation:'planeStrain',frequency:{expression:'2',unit:'MHz'}},study:[study]}};
  const options={model,modelSchema:elasticSchema,resolved:{studyId:'harmonic'}};
  const artifact={schema:'fullmeta-elastic-field/1',dimension:2,frequencyHz:2e6,nodes:[[0,0,0],[1,0,0],[0,1,0]],triangles:[[0,1,2]],
    fields:{ux:field('m',[0,0,0]),uy:field('m',[0,0,0]),uz:field('m',[1,2,3]),sigma_xz:field('Pa',[4,5,6]),sigma_yz:field('Pa',[7,8,9])}};
  const longitudinal=['uz','sigma_xz','sigma_yz'];
  for(const component of longitudinal){
    const action={type:'field',quantity:{component,part:'real'}};
    const state=normalizeFieldArtifact(artifact,{...options,action});
    assert.deepEqual(state.fields[component].real,artifact.fields[component].real);
    assert.ok(state.quantities.some(quantity=>quantity.symbol===component));
  }
  study.useLongitudinalWavenumber=false;
  for(const component of longitudinal)assert.ok(!resultQuantityDescriptors(model,elasticSchema).some(field=>field.symbol===component));
  delete study.useLongitudinalWavenumber;
  assert.ok(resultQuantityDescriptors(model,elasticSchema).some(field=>field.symbol==='uz'));
  delete study.longitudinalWavenumber;
  assert.ok(!resultQuantityDescriptors(model,elasticSchema).some(field=>field.symbol==='uz'));
});

test('normalizes direct-s eigenmodes without treating complex frequency as a sweep sample',()=>{
  const eigenModel=structuredClone(model);eigenModel.model.study[0].type='eigenfrequency';
  const raw=structuredClone(artifact);raw.schema='fullmeta-eigenfrequency-mode/1';delete raw.sampleIndex;delete raw.timeSeconds;
  raw.modeIndex=2;raw.temporalEigenvalue={realPerSecond:-1,imaginaryPerSecond:4};
  raw.complexFrequencyHz={realHz:4/(2*Math.PI),imaginaryHz:1/(2*Math.PI)};raw.relativeResidual=1e-10;
  const state=normalizeFieldArtifact(raw,{model:eigenModel,modelSchema,action,resolved:{studyId:'study',caseIndex:1,modeIndex:2}});
  assert.equal(state.eigenfrequency,true);assert.equal(state.modeIndex,2);assert.equal(state.frequencyHz,undefined);
  assert.deepEqual(state.temporalEigenvalue,raw.temporalEigenvalue);
  const adapter=createApplicationResultAdapters({modelSchema}).forModel(eigenModel);
  assert.match(adapter.pointLabel(state),/Mode 3.*-1.*4i/);
  assert.throws(()=>normalizeFieldArtifact(raw,{model:eigenModel,modelSchema,action,resolved:{studyId:'study',modeIndex:0}}),/mode differs/);
  assert.throws(()=>normalizeFieldArtifact({...raw,relativeResidual:undefined},{model:eigenModel,modelSchema,action,resolved:{studyId:'study'}}),/relativeResidual/);
});

test('evaluates transient pointwise fields at the snapshot time',()=>{
  const withVariable=structuredClone(model);
  withVariable.model.pointwiseVariables=[{symbol:'p_time',name:'Time pressure',unit:'Pa',expression:'p*t/tau'}];
  const pointAction={type:'field',quantity:{component:'p_time',part:'real'}};
  const evaluation={definitions:[{symbol:'p_time',expression:'p*t/tau'}],parameters:{tau:0.5}};
  const state=normalizeFieldArtifact(artifact,{model:withVariable,modelSchema,action:pointAction,
    resolved:{...resolved,fieldEvaluation:evaluation}});
  assert.deepEqual(state.fields.p_time.real,[0.5,1,1.5]);
  assert.throws(()=>normalizeFieldArtifact(artifact,{model:withVariable,modelSchema,action:pointAction,
    resolved:{...resolved,fieldEvaluation:{...evaluation,definitions:[{symbol:'p_time',expression:'p*freq'}]}}}),/frequency symbols/);
  assert.throws(()=>normalizeFieldArtifact(artifact,{model:withVariable,modelSchema,action:pointAction,
    resolved:{...resolved,fieldEvaluation:{...evaluation,parameters:{t:1,tau:0.5}}}}),/conflicts with transient time/);
});

test('FEM result presentation preserves and validates time selection',()=>{
  const presentation=createResultPresentation({modelSchema});
  const selection=presentation.selectionForAction({stored:{studyId:'study',caseIndex:1,sampleIndex:2,timeSeconds:0.25}});
  assert.deepEqual(selection,{studyId:'study',caseIndex:1,sampleIndex:2,timeSeconds:0.25});
  assert.throws(()=>presentation.selectionForAction({stored:{sampleIndex:-1}}),/sample index/);
  assert.deepEqual(presentation.selectionAfterFilterChange(selection),{studyId:'study'});
  assert.equal(presentation.fieldPlotSummary({action:{name:'Field'},state:{data:{transient:true,timeSeconds:0.25}}}),'Field · 0.25 s');
  const fieldAction={id:'field'};
  requestTransientResultSelection(model,fieldAction.id,{caseIndex:2,sampleIndex:undefined,timeSeconds:undefined});
  assert.deepEqual(presentation.selectionForAction({model,action:fieldAction,stored:selection}),{studyId:'study',caseIndex:2});
  assert.deepEqual(presentation.selectionForAction({model,action:fieldAction,stored:selection}),selection);
  assert.equal(fieldParameterSymbols(model,{caseParameters:{freq0:5000}}).freq0.value,5000);
});

test('FEM result presentation preserves eigenmode selection',()=>{
  const presentation=createResultPresentation({modelSchema});
  const selection=presentation.selectionForAction({stored:{studyId:'study',caseIndex:1,modeIndex:4}});
  assert.deepEqual(selection,{studyId:'study',caseIndex:1,modeIndex:4});
  assert.throws(()=>presentation.selectionForAction({stored:{modeIndex:-1}}),/mode index/);
  assert.deepEqual(presentation.selectionAfterFilterChange(selection),{studyId:'study'});
});

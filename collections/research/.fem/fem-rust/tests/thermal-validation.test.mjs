import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { composeScenarioContracts } from '../../js/scenario-discovery.js';
import { validateModelRules } from '@fullmeta/core/model-rust/js/api.js';
import { validateDeclaredRules, validateModelRules as validateFemModelRules } from '../../js/runtime/model-api.js';
import { addPhysicsCondition, guardPhysicsRoot } from '../../js/physics-tree.js';
import { syncThermalValidation } from '../prebuilt-tools/sync-thermal-validation.mjs';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
import {withRuntimeRules} from '@fullmeta/core/validation/declarative-rules.js';
const base=withRuntimeRules(read('../../fem.schema.json'));
const two = read('../src/scenarios/thermal2d.json');
const three = read('../src/scenarios/thermal3d.json');
const registry = read('../src/scenarios/registry.json');

function model(profile, dimension) {
  return { scenario: { profileId: profile, dimension, physics: 'thermal' }, model: {
    parameters: [], variables: [], pointwiseVariables: [],
    materials: [{ id:'material', name:'Material', thermalConductivity:{expression:'1',unit:'W/(m*K)'} }],
    physics: { id:'physics', name:'Physics', type:'thermal', formulation:'T', domainSelectionIds:['domain'],
      wall:{ id:'wall', name:'Wall', type:'dirichlet', selectionId:'boundary', value:{expression:'300',unit:'K'} } },
    study:[{id:'study',name:'Study',type:'stationary',physicsId:'physics'}], selections:[]
  } };
}

test('both thermal profiles require an active Physics domain at Study preparation', () => {
  const entries = [two, three].map(contract => ({registry: registry.packages.find(row => row.id === contract.id), contract}));
  const {schema, scenarioDocuments} = composeScenarioContracts(base, entries);
  for (const [profile, dimension] of [['thermal-2d', 2], ['thermal-3d', 3]]) {
    const candidate = {model: model(profile, dimension)};
    const errors = () => validateDeclaredRules(candidate, schema, 'x-fullmeta-preparationValidation', scenarioDocuments)
      .filter(error => error.includes('active Physics domain selection'));
    assert.deepEqual(errors(), []);
    const domains = candidate.model.model.physics.domainSelectionIds;
    candidate.model.model.physics.domainSelectionIds = [];
    assert.deepEqual(errors(), ['$.model.model.physics.domainSelectionIds: Study preparation requires at least one active Physics domain selection.']);
    candidate.model.model.physics.domainSelectionIds = domains;
    assert.deepEqual(errors(), []);
  }
});

test('thermal material scope accepts time and position only when a transient Study exists',()=>{
  for(const contract of [two,three]) {
    const entry={registry:registry.packages.find(row=>row.id===contract.id),contract};
    const {schema}=composeScenarioContracts(base,[entry]);
    const native=structuredClone(schema);
    native['x-fullmeta-rules'].rules=[...base['x-fullmeta-rules'].rules,...contract.schemaContributions['x-fullmeta-rules'].rules];
    for(const active of [schema,native]){
      const doc=model(contract.id,contract.id.endsWith('2d')?2:3);
      const value=doc.model.materials[0].thermalConductivity;
      const errors=()=>validateModelRules(doc,{},active).map(String).filter(x=>x.includes('thermalConductivity')||x.includes('Transient material conductivity'));
      value.expression='1+t/t';
      assert.ok(errors().some(x=>x.includes('unknown symbol')&&x.includes('t')),contract.id);
      doc.model.study.push({id:'time',name:'Time',type:'transient',physicsId:'physics'});
      assert.deepEqual(errors(),[],`${contract.id} time scope`);
      value.expression='1+x/x';assert.deepEqual(errors(),[],`${contract.id} spatial scope`);
      value.expression='missing_symbol';assert.ok(errors().some(x=>x.includes('unknown symbol')),contract.id);
    }
  }
});

test('transient capacity expressions use the scenario quantity and runtime symbol contract',()=>{
  for(const contract of [two,three]) {
    const entry={registry:registry.packages.find(row=>row.id===contract.id),contract};
    const {schema}=composeScenarioContracts(base,[entry]);
    const native=structuredClone(schema);
    native['x-fullmeta-rules'].rules=[...base['x-fullmeta-rules'].rules,...contract.schemaContributions['x-fullmeta-rules'].rules];
    for(const active of [schema,native]) {
      const doc=model(contract.id,contract.id.endsWith('2d')?2:3);
      doc.model.study[0].type='transient';
      const value=doc.model.materials[0].volumetricHeatCapacity={expression:'2*(1+x/x+t/t)',unit:'W*s/(m^3*K)'};
      const errors=()=>validateFemModelRules(doc,{},active).map(String).filter(x=>x.includes('volumetricHeatCapacity'));
      assert.deepEqual(errors(),[],contract.id);
      value.expression='unknownSymbol';
      assert.ok(errors().some(x=>x.includes('unknown symbol')&&x.includes('unknownSymbol')),contract.id);
      value.expression='-1';
      assert.ok(errors().length>0,`${contract.id} negative capacity`);
      delete doc.model.materials[0].volumetricHeatCapacity;
      assert.ok(errors().some(x=>x.includes('required for a transient Study')),`${contract.id} missing capacity`);
      doc.model.study[0].type='stationary';
      assert.deepEqual(errors(),[],`${contract.id} stationary does not require capacity`);
    }
  }
});

test('thermal boundary expressions receive spatial and time scope only for transient studies',()=>{
  for(const contract of [two,three]){
    const entry={registry:registry.packages.find(row=>row.id===contract.id),contract};
    const {schema}=composeScenarioContracts(base,[entry]);
    const native=structuredClone(schema);native['x-fullmeta-rules'].rules=[...base['x-fullmeta-rules'].rules,...contract.schemaContributions['x-fullmeta-rules'].rules];
    for(const active of [schema,native]){
      const doc=model(contract.id,contract.id.endsWith('2d')?2:3);
      doc.model.physics.wall.value.expression='t/t+x/x';
      const errors=()=>validateFemModelRules(doc,{},active).map(String).filter(error=>error.includes('Boundary value must match'));
      assert.ok(errors().some(error=>error.includes('unknown symbol')),contract.id);
      doc.model.study[0].type='transient';
      assert.deepEqual(errors(),[],contract.id);
      doc.model.physics.wall.value.expression='unknownSymbol';
      assert.ok(errors().some(error=>error.includes('unknownSymbol')),contract.id);
    }
  }
});

test('thermal Study validation accepts only explicitly declared kinds',()=>{
  const entry={registry:registry.packages.find(row=>row.id==='thermal-2d'),contract:structuredClone(two)};
  entry.contract.schemaDocument['x-fem-scenario'].supportedStudyTypes=['stationary'];
  entry.contract.capabilities.study.preparationByStudyTypeByProfile['thermal-2d']={};
  const doc=model('thermal-2d',2);doc.model.study[0].type='transient';
  const legacy=composeScenarioContracts(base,[entry]).schema;
  assert.ok(validateModelRules(doc,{},legacy).some(error=>String(error).includes('Study type is not supported')));
  entry.contract.schemaDocument['x-fem-scenario'].supportedStudyTypes=['stationary','transient'];
  const programId=Object.keys(entry.contract.schemaContributions['x-fullmeta-runtime'].externalPrograms)[0];
  entry.contract.capabilities.study.preparationByStudyTypeByProfile={'thermal-2d':{transient:{kind:'transientPlan',programId}}};
  const {schema}=composeScenarioContracts(base,[entry]);
  const native=structuredClone(schema);native['x-fullmeta-rules'].rules=[...base['x-fullmeta-rules'].rules,...entry.contract.schemaContributions['x-fullmeta-rules'].rules];
  for(const active of [schema,native]) {
    assert.ok(!validateModelRules(doc,{},active).some(error=>String(error).includes('Study type is not supported')));
    doc.model.study[0].type='frequencyDomain';
    assert.ok(validateModelRules(doc,{},active).some(error=>String(error).includes('Study type is not supported')));
    doc.model.study[0].type='transient';
  }
});

test('thermal sweep restriction applies only to stationary studies',()=>{
  for(const contract of [two,three]){
    const entry={registry:registry.packages.find(row=>row.id===contract.id),contract};
    const {schema}=composeScenarioContracts(base,[entry]);
    const native=structuredClone(schema);native['x-fullmeta-rules'].rules=[...base['x-fullmeta-rules'].rules,...contract.schemaContributions['x-fullmeta-rules'].rules];
    for(const active of [schema,native]){
      const doc=model(contract.id,contract.id.endsWith('2d')?2:3);
      doc.model.study[0].parameterSweep={id:'sweep',name:'Sweep',type:'parameterSweep',parameters:[]};
      const errors=()=>validateFemModelRules(doc,{},active).map(String).filter(error=>error.includes('stationary thermal Study cannot declare a parameter sweep'));
      assert.equal(errors().length,1,contract.id);
      doc.model.study[0].type='transient';
      assert.deepEqual(errors(),[],contract.id);
    }
  }
});

test('thermal validation is independent of the other dimension and registration order', () => {
  for (const packages of [[two], [three], [two,three], [three,two]]) {
    const entries = packages.map(contract => ({contract, registry:registry.packages.find(row => row.id === contract.id)}));
    const {schema} = composeScenarioContracts(structuredClone(base), entries);
    // Native scenario composition appends precompiled rules rather than
    // regenerating them. Exercise that exact merge policy as well.
    const native = structuredClone(schema);
    const rules = structuredClone(base['x-fullmeta-rules'].rules);
    const seen = new Set(rules.map(row => JSON.stringify(row)));
    for (const pkg of packages) for (const row of pkg.schemaContributions?.['x-fullmeta-rules']?.rules || []) {
      const key = JSON.stringify(row);
      if (!seen.has(key)) rules.push(structuredClone(row));
      seen.add(key);
    }
    native['x-fullmeta-rules'].rules = rules;
    for (const active of [schema, native]) for (const scenario of packages) {
      const id = scenario.id, dimension = id.endsWith('2d') ? 2 : 3;
      const doc = model(id, dimension);
      const messages = () => validateModelRules(doc, {}, active).map(String).join('\n');
      doc.model.study[0].type = 'frequencyDomain';
      assert.match(messages(), /Study type is not supported by the selected scenario/, id);
      doc.model.study[0].type = 'stationary';
      doc.model.physics.wall.value.expression = 'missing_symbol';
      assert.match(messages(), /Boundary value must match the formulation unit and expression scope/, id);
      doc.model.physics.wall.value.expression = '300';
      doc.model.materials[0].thermalConductivity.expression = '-1';
      assert.match(messages(), /Material thermalConductivity must be a valid quantity/, id);
      doc.model.materials[0].thermalConductivity.expression = '1';
      assert.doesNotMatch(messages(), /Material thermalConductivity must be a valid quantity/, id);
      if (dimension === 3) {
        doc.model.physics.wall.type = 'neumann';
        doc.model.physics.wall.value = {expression:'0',unit:'W/m^2'};
        doc.model.physics.wall.fieldValues = [
          {expression:'1',unit:'W/m^2'}, {expression:'2',unit:'W/m^2'},
          {expression:'missing_symbol',unit:'W/m^2'}];
        assert.match(messages(), /Thermal3D Neumann heat-flux component/, id);
        doc.model.physics.wall.fieldValues[2].expression = '3';
        assert.doesNotMatch(messages(), /Thermal3D Neumann heat-flux component/, id);
        doc.model.physics.periodic = {id:'periodic',type:'periodicCondition',periodicPairId:'pair',
          phaseVector:[{expression:'1',unit:'rad/m'},{expression:'0',unit:'rad/m'},{expression:'0',unit:'rad/m'}]};
        assert.match(messages(), /Thermal periodic phase must be zero/, id);
        doc.model.physics.periodic.phaseVector[0].expression = '0';
        assert.doesNotMatch(messages(), /Thermal periodic phase must be zero/, id);
      }
    }
  }
});

test('thermal 3D creates a periodic condition from an enabled mesh pair', () => {
  const profile = three.schemaDocument['x-fem-physics'];
  const doc = {scenario:{profileId:'thermal-3d'},model:{physics:{id:'physics',formulation:'T'},selections:[{id:'lo',entity:'boundary'},{id:'hi',entity:'boundary'}],
    mesh:{periodicPairIds:['pair'],periodicPairs:[{id:'pair',name:'Pair',lowerSelectionId:'lo',upperSelectionId:'hi'}]}}};
  const target = {itemPath:['model','physics']}; target.femPhysicsGuard = guardPhysicsRoot(doc,target);
  const result = addPhysicsCondition({model:doc,target,profile,makeId:()=> 'periodic',
    spec:{conditionType:'periodicCondition',itemName:'periodic condition'}}).document;
  assert.equal(result.model.physics.periodic.periodicPairId,'pair');
  assert.equal(three.preparedScalar.periodic.mode,'matchedNodes');
  assert.equal(three.schemaDocument['x-fem-scenario'].editorOptions.periodicPairs,true);
});

test('shared thermal rules and their compiled artifacts remain identical', () => {
  assert.doesNotThrow(() => syncThermalValidation());
  const a = two.schemaContributions['x-fullmeta-rules'];
  const b = three.schemaContributions['x-fullmeta-rules'];
  for (const id of ['thermal_study_type','thermal_no_sweep','study_first_order_only',
    'global_definition_expressions','pointwise_definition_expressions','boundary_quantity_thermal_value']) {
    const i = a.declarative.obligations.findIndex(row => row.id === id);
    const j = b.declarative.obligations.findIndex(row => row.id === id);
    assert.ok(i >= 0 && j >= 0, id);
    assert.deepEqual(a.declarative.obligations[i], b.declarative.obligations[j], id);
    // Locate the compiled rule by content; the two packages need not use
    // the same ordering for unrelated obligations.
    assert.ok(a.rules.some(row => JSON.stringify(row) === JSON.stringify(b.rules[j])), id);
  }
});

test('thermal executable rules match the authored declarations', () => {
  for (const contract of [two, three]) {
    const entry = registry.packages.find(row => row.id === contract.id);
    const {schema} = composeScenarioContracts(structuredClone(base), [{registry:entry, contract}]);
    const generated = new Set(schema['x-fullmeta-rules'].rules.map(value => JSON.stringify(value)));
    for (const rule of contract.schemaContributions['x-fullmeta-rules'].rules) {
      assert.ok(generated.has(JSON.stringify(rule)), `${contract.id} contains a stale compiled rule`);
    }
  }
});

test('wave packages retain native wave rules after thermal ownership cleanup', () => {
  for (const row of registry.packages.filter(row => /^(acoustic|em)-/.test(row.id))) {
    const contract = read(`../src/scenarios/${row.file}`);
    const {schema} = composeScenarioContracts(structuredClone(base), [{registry:row, contract}]);
    const rules = structuredClone(base['x-fullmeta-rules'].rules);
    const seen = new Set(rules.map(value => JSON.stringify(value)));
    for (const value of contract.schemaContributions['x-fullmeta-rules'].rules) {
      const key = JSON.stringify(value);
      if (!seen.has(key)) rules.push(structuredClone(value));
      seen.add(key);
    }
    schema['x-fullmeta-rules'].rules = rules;
    const doc = model(row.id, row.id.endsWith('2d') ? 2 : 3);
    doc.scenario.physics = row.id.startsWith('em-') ? 'electromagnetic' : 'acoustic';
    doc.model.physics.type = doc.scenario.physics;
    doc.model.physics.frequency = {expression:'100',unit:'Hz'};
    assert.doesNotThrow(() => validateModelRules(doc, {}, schema), row.id);
  }
});

test('thermal 3D Neumann tree defaults expose three zero flux components', () => {
  const profile = three.schemaDocument['x-fem-physics'];
  const doc = {scenario:{profileId:'thermal-3d'}, model:{physics:{id:'physics',formulation:'T'},
    selections:[{id:'wall',entity:'boundary'}],mesh:{}}};
  const target = {itemPath:['model','physics']};
  target.femPhysicsGuard = guardPhysicsRoot(doc,target);
  const result = addPhysicsCondition({model:doc,target,profile,makeId:()=> 'flux',
    spec:{conditionType:'neumann',itemName:'Neumann condition'}}).document;
  assert.deepEqual(result.model.physics.flux.fieldValues,
    Array.from({length:3},()=>({expression:'0',unit:'W/m^2'})));
  assert.deepEqual(profile.boundaryFieldLayouts.neumann.componentLabels,['qx','qy','qz']);
});

import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {createApplicationPackage} from '../../package.js';
import {composeScenarioContracts} from '../../js/scenario-discovery.js';
import {projectSettingsSchema} from '../../js/settings-schema.js';
import {schemaAtPath, validateDeclaredRules as validateAppDeclaredRules, validateModelReport, validateModelRules as validateAppModelRules} from '../../js/runtime/model-api.js';
import {validateModelRules, validateDeclaredRules, validateJsonSchema} from '@fullmeta/core/model-rust/js/api.js';
import {syncBoundaryCountValidation} from '../prebuilt-tools/sync-boundary-count-validation.mjs';
import {syncFormulationOrderValidation} from '../prebuilt-tools/sync-formulation-order-validation.mjs';
import {isDeepStrictEqual} from 'node:util';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
import {withRuntimeRules} from '@fullmeta/core/validation/declarative-rules.js';
const base=withRuntimeRules(read('../../fem.schema.json'));
const registry = read('../src/scenarios/registry.json');
const packages = registry.packages.map(registry => ({registry, contract:read(`../src/scenarios/${registry.file}`)}));
const acoustic = packages.filter(row => row.registry.id.startsWith('acoustic-'));
const quantity = (expression,unit) => ({expression:String(expression),unit});
test('scenario study capabilities preserve a default while declaring multiple study kinds',()=>{
  const entry=structuredClone(acoustic[0]);
  const metadata=entry.contract.schemaDocument['x-fem-scenario'];
  metadata.supportedStudyTypes=[metadata.studyType,'transient'];
  const programId=Object.keys(entry.contract.schemaContributions['x-fullmeta-runtime'].externalPrograms)[0];
  entry.contract.capabilities.study.preparationByStudyTypeByProfile={
    [entry.registry.id]:{transient:{kind:'transientPlan',programId}},
  };
  assert.doesNotThrow(()=>composeScenarioContracts(base,[entry]));
  delete entry.contract.capabilities.study.preparationByStudyTypeByProfile;
  assert.throws(()=>composeScenarioContracts(base,[entry]),/preparation for each additional/);
  metadata.supportedStudyTypes=[metadata.studyType,metadata.studyType];
  assert.throws(()=>composeScenarioContracts(base,[entry]),/supportedStudyTypes/);
});
test('semantic Study validation follows the scenario supported kinds',()=>{
  const entry=structuredClone(acoustic[0]),id=entry.registry.id;
  const metadata=entry.contract.schemaDocument['x-fem-scenario'];
  metadata.supportedStudyTypes=[metadata.studyType];
  entry.contract.capabilities.study.preparationByStudyTypeByProfile={[id]:{}};
  const legacy=composeScenarioContracts(base,[entry]).schema;
  const doc=fixture(id);doc.model.study[0].type='transient';
  assert.ok(validateModelRules(doc,{},legacy).some(error=>String(error).includes('Study type is not supported')));
  metadata.supportedStudyTypes=[metadata.studyType,'transient'];
  const programId=Object.keys(entry.contract.schemaContributions['x-fullmeta-runtime'].externalPrograms)[0];
  entry.contract.capabilities.study.preparationByStudyTypeByProfile={[id]:{transient:{kind:'transientPlan',programId}}};
  const {schema}=composeScenarioContracts(base,[entry]);
  for(const active of [schema,nativeProgram(schema,[entry],'x-fullmeta-rules')]) {
    assert.ok(!validateModelRules(doc,{},active).some(error=>String(error).includes('Study type is not supported')));
    doc.model.study[0].type='stationary';
    assert.ok(validateModelRules(doc,{},active).some(error=>String(error).includes('Study type is not supported')));
    doc.model.study[0].type='transient';
  }
});
test('elastic Study element orders follow the declared formulation', () => {
  const {schema} = composeScenarioContracts(base, packages);
  const native = nativeProgram(schema, packages, 'x-fullmeta-rules');
  const diagnostic = '$.model.study[0].discretization.elementOrder: Study element order must be supported by its Physics formulation.';
  const profiles = packages.filter(({registry}) => registry.id.startsWith('elastic-'));
  for (const {registry: {id}, contract} of profiles) {
    const {dimension, formulations} = contract.schemaDocument['x-fem-scenario'].profile;
    for (const formulation of formulations) {
      const doc = {
        scenario: {profileId: id, physics: 'elasticity', dimension},
        model: {
          parameters: [], variables: [], pointwiseVariables: [], selections: [], materials: [], results: [],
          physics: {id: 'physics', type: 'elasticity', formulation, frequency: quantity(100, 'Hz')},
          study: [{id: 'study', type: 'frequencyDomain', physicsId: 'physics'}],
        },
      };
      const [study] = doc.model.study;
      for (const [validate, program] of [[validateAppModelRules, schema], [validateModelRules, native]]) {
        const orderErrors = () => validate(doc, {}, program).filter(error => String(error).includes('.elementOrder:'));
        assert.deepEqual(orderErrors(), [], `${id}/${formulation} implicit order`);
        study.discretization = {fieldFormulation: formulation, elementOrder: 1};
        assert.deepEqual(orderErrors(), [], `${id}/${formulation} explicit order one`);
        study.discretization.elementOrder = 2;
        assert.deepEqual(orderErrors(), contract.capabilities.mesh.fieldFormulations[formulation].elementOrders.includes(2)?[]:[diagnostic], `${id}/${formulation} declared order two support`);
        delete study.discretization;
      }
    }
  }
});
test('construction coordinates must match the model dimension at each field', () => {
  const {schema} = composeScenarioContracts(base, acoustic);
  const native = nativeProgram(schema, acoustic, 'x-fullmeta-rules');
  for (const entry of acoustic) {
    const doc = fixture(entry.registry.id);
    const dimension = doc.scenario.dimension;
    const vector = (length, component) => Array.from({length}, () => quantity(component, 'm'));
    const line = {id: 'line', name: 'Line', type: 'lineSegment', start: vector(dimension, 0), end: vector(dimension, 1)};
    const circle = {id: 'circle', name: 'Circle', type: 'circleCurve', center: vector(dimension, 0), radius: quantity(1, 'm')};
    doc.model.geometry = {features: [line, circle]};
    const cases = [[line, 'start', 'Line start', 0], [line, 'end', 'Line end', 0], [circle, 'center', 'Circle center', 1]];
    for (const [validate, program] of [[validateAppModelRules, schema], [validateModelRules, native]]) {
      const geometryErrors = () => validate(doc, {}, program).filter(error => String(error).includes('$.model.geometry.features'));
      assert.deepEqual(geometryErrors(), [], `${dimension}D construction coordinates`);
      for (const [feature, field, label, index] of cases) {
        const correct = feature[field];
        feature[field] = vector(dimension === 2 ? 3 : 2, 0);
        assert.deepEqual(geometryErrors(), [
          `$.model.geometry.features[${index}].${field}: ${label} must contain exactly ${dimension} coordinates in a ${dimension}D model.`,
        ]);
        feature[field] = correct;
        assert.deepEqual(geometryErrors(), []);
      }
    }
  }
});
test('a disk missing its normal reports the required Settings field once', async () => {
  const application = await createApplicationPackage({schemaUrl: new URL('../../fem.schema.json', import.meta.url)});
  const model = application.createModelDocument({modelId: 'DiskNormalValidation', profileId: 'acoustic-3d', folder: 'projects/diskNormalValidation'});
  const vector = (...values) => values.map(value => quantity(value, 'm'));
  const disk = {id: 'disk', name: 'Disk', type: 'diskSurface', center: vector(0, 0, 0), normal: [0, 0, 1], radius: quantity(0.5, 'm')};
  model.model.geometry.features.push(
    {id: 'body', name: 'Body', type: 'box', position: vector(0, 0, 0), size: vector(1, 1, 1)},
    disk,
    {id: 'circle', name: 'Circle', type: 'circleCurve', center: vector(0, 0, 0), radius: quantity(0.5, 'm')},
  );
  const valid = {valid: true, errors: [], structureErrors: []};
  assert.deepEqual(validateModelReport(model), valid);

  const original = structuredClone(model);
  delete disk.normal;
  const errors = ['$.model.geometry.features[1].normal: is required.'];
  assert.deepEqual(validateModelReport(model), {valid: false, errors, structureErrors: errors});
  const settingsSchema = schemaAtPath(model, ['model', 'geometry', 'features', 1]);
  assert.equal(settingsSchema.required.filter(field => field === 'normal').length, 1);
  assert.deepEqual(settingsSchema.properties.normal, {default:[0,0,1],type: 'array', items: {type: 'number'}, minItems: 3, maxItems: 3});

  disk.normal = [0, 0, 1];
  assert.deepEqual(model, original);
  assert.deepEqual(validateModelReport(model), valid);
});
test('metadata validation points to the formulation in a mismatched field catalog', () => {
  const {schema, scenarioDocuments} = composeScenarioContracts(base, packages);
  const documents = structuredClone(scenarioDocuments);
  const fieldRecipe = base.properties.model.properties.results.items.oneOf.find(row => row.properties?.type?.const === 'field');
  const part = fieldRecipe.properties.quantity.properties.part;
  const input = {documents, capabilities: schema['x-fem-capabilities'], fieldPlotPartDeclarations: [part]};
  const index = documents.findIndex(document => document['x-fem-scenario'].profile.id === 'elastic-3d');
  const fields = documents[index]['x-fem-scenario'].fields.formulations;
  const validate = () => validateAppDeclaredRules(input, schema, 'x-fullmeta-metadataValidation', scenarioDocuments);
  assert.deepEqual(validate(), []);
  fields.differentKey = structuredClone(fields.displacement);
  assert.deepEqual(validate(), [
    `$.documents[${index}].x-fem-scenario.fields.formulations.differentKey.formulation: Each field catalog key must match its formulation.`,
  ]);
  delete fields.differentKey;
  assert.deepEqual(validate(), []);
});
test('boundary vector editor exposes scenario defaults to the optional-field reset',()=>{
  const defaults=[quantity(0,'m/s'),quantity(0,'m/s')];
  const model={scenario:{profileId:'example'},model:{physics:{formulation:'field',wall:{type:'neumann'}}}};
  const schema={$defs:{femProfiles:{example:{'x-fem-physics':{
    boundaryFieldLayouts:{neumann:{componentLabels:['x','y']}},
    boundaryDefaultsByFormulation:{field:{neumann:{fieldValues:defaults}}},
  }}}}};
  const getSchema=path=>path.length===3?{properties:{fieldValues:{type:'array'}}}:{type:'array'};
  const root=projectSettingsSchema({model,path:['model','physics','wall'],schema,getSchema});
  const field=projectSettingsSchema({model,path:['model','physics','wall','fieldValues'],schema,getSchema});
  assert.deepEqual(field.default,defaults);
  assert.deepEqual(field,root.properties.fieldValues);
  assert.notEqual(field.default,defaults);
});
function fixture(id) {
  return {scenario:{profileId:id,dimension:id.endsWith('2d')?2:3,physics:'acoustics'},model:{
    parameters:[],variables:[],pointwiseVariables:[],results:[],selections:[],
    materials:[{id:'m',name:'Material',selectionId:'domain',density:quantity(1,'kg/m^3'),soundSpeed:quantity(343,'m/s')}],
    physics:{id:'p',name:'Physics',type:'acoustics',formulation:'pressure',domainSelectionIds:['domain'],frequency:quantity(100,'Hz'),
      wall:{id:'wall',name:'Wall',type:'neumann',selectionId:'wall',value:quantity(0,'m/s')}},
    study:[{id:'study',name:'Study',type:'frequencyDomain',physicsId:'p'}]}};
}
function nativeProgram(schema, entries, section) {
  const result=structuredClone(schema), rules=structuredClone(base[section].rules), seen=new Set(rules.map(JSON.stringify));
  for (const entry of entries) for (const row of entry.contract.schemaContributions?.[section]?.rules || []) {
    const key=JSON.stringify(row); if (!seen.has(key)) rules.push(structuredClone(row)); seen.add(key);
  }
  result[section].rules=rules; return result;
}

test('transient and mixed elastic scalar boundaries emit only their own quantity diagnostic', () => {
  const {schema} = composeScenarioContracts(base, packages);
  const native = nativeProgram(schema, packages, 'x-fullmeta-rules');
  const elastics = packages.filter(({registry}) => registry.id.startsWith('elastic-'));
  for (const {registry: {id}, contract} of elastics) {
    const metadata = contract.schemaDocument['x-fem-scenario'].profile;
    const [formulation] = metadata.formulations;
    const defaults = contract.schemaDocument['x-fem-physics'].boundaryDefaultsByFormulation[formulation];
    const doc = fixture(id);
    doc.scenario.physics = metadata.physics;
    doc.model.materials = [];
    Object.assign(doc.model.physics, {type: metadata.modelPhysicsType, formulation});
    doc.model.study[0].type = 'transient';
    for (const scope of ['Transient', 'Mixed-study']) {
      if (scope === 'Mixed-study') doc.model.study.push({id: 'harmonic', type: 'frequencyDomain', physicsId: 'p'});
      for (const [type, field] of [['dirichlet', 'value'], ['impedance', 'impedance']]) {
        const wall = Object.assign({id: 'wall', type, selectionId: 'wall'}, structuredClone(defaults[type]));
        doc.model.physics.wall = wall;
        const original = wall[field].expression;
        for (const [validate, program] of [[validateAppModelRules, schema], [validateModelRules, native]]) {
          const errors = () => validate(doc, {}, program).map(String).filter(message => message.startsWith(`$.model.physics.wall.${field}:`));
          assert.deepEqual(errors(), []);
          wall[field].expression = '1/0';
          assert.deepEqual(errors(), [
            `$.model.physics.wall.${field}: ${id}: ${scope} Boundary ${field} must match the formulation unit and expression scope.: division by zero.`,
          ]);
          wall[field].expression = original;
          assert.deepEqual(errors(), []);
        }
      }
    }
  }
});

test('periodic address comparison waits for both endpoint selections', () => {
  const {schema} = composeScenarioContracts(base, acoustic);
  const native = nativeProgram(schema, acoustic, 'x-fullmeta-rules');
  const model = read('./fixtures/acoustic2d-study-model.json');
  const remote = structuredClone(model.model.geometry.features[0]);
  Object.assign(remote, {id: 'remote', name: 'Remote region', position: [quantity(3, 'm'), quantity(0, 'm')]});
  model.model.geometry.features.push(remote);
  const lower = {id: 'lower', name: 'Left', entity: 'boundary', coordinateExpression: 'x', addresses: [
    {membership: {domainShape: 'boundary'}},
  ]};
  const upper = {id: 'upper', name: 'Right', entity: 'boundary', coordinateExpression: 'x-1', addresses: [
    {membership: {domainShape: 'boundary', remote: 'outside'}},
  ]};
  model.model.selections.push(lower, upper);
  const pair = {id: 'pair', name: 'X periodic pair', lowerSelectionId: lower.id, upperSelectionId: upper.id,
    translation: [quantity(1, 'm'), quantity(0, 'm'), quantity(0, 'm')]};
  model.model.mesh.periodicPairs.push(pair);
  const path = '$.model.mesh.periodicPairs[0]';

  for (const [validate, configured] of [[validateAppModelRules, schema], [validateModelRules, native]]) {
    const errors = () => validate(model, {}, configured);
    assert.deepEqual(errors(), []);
    for (const endpoint of [lower, upper]) {
      const key = `${endpoint.id}SelectionId`;
      pair[key] = `missing_${endpoint.id}`;
      assert.deepEqual(errors(), [`${path}.${key}: The ${endpoint.id} periodic selection must exist.`]);
      pair[key] = endpoint.id;
      assert.deepEqual(errors(), []);
    }
    upper.addresses[0].membership.remote = 'inside';
    assert.deepEqual(errors(), [`${path}: Periodic endpoint selections must have equal canonical address sets.`]);
    upper.addresses[0].membership.remote = 'outside';
    assert.deepEqual(errors(), []);
  }
});

test('an undeclared sweep axis reports its parameter reference before checking units', () => {
  const { schema } = composeScenarioContracts(base, packages);
  const baseline = read('./fixtures/acoustic2d-study-model.json');
  baseline.model.parameters.push({ id: 'sweepFrequency', name: 'Sweep frequency', symbol: 'sweepFrequency',
    expression: '100', unit: 'Hz' });
  baseline.model.physics.frequency.expression = 'sweepFrequency';
  const axisPath = '$.model.study[0].parameterSweep.parameters[0]';
  const valuesByMode = [
    { values: { type: 'linear', start: quantity(100, 'Hz'), end: quantity(0.2, 'kHz'), count: 2 },
      quantityPath: '.start', description: 'Sweep start', selectQuantity: values => values.start },
    { values: { type: 'values', values: [quantity(100, 'Hz'), quantity(0.2, 'kHz')] },
      quantityPath: '.values[0]', description: 'Sweep sample', selectQuantity: values => values.values[0] },
  ];

  for (const program of [schema, nativeProgram(schema, packages, 'x-fullmeta-rules')]) {
    for (const { values, quantityPath, description, selectQuantity } of valuesByMode) {
      const model = structuredClone(baseline);
      const axis = { parameter: 'sweepFrequency', values: structuredClone(values) };
      model.model.study[0].parameterSweep = { id: 'sweep', name: 'Parameter sweep', type: 'parameterSweep', parameters: [axis] };
      assert.deepEqual(validateJsonSchema(model, program), [], values.type);
      assert.deepEqual(validateModelRules(model, {}, program), [], values.type);

      axis.parameter = 'undeclaredFrequency';
      assert.deepEqual(validateModelRules(model, {}, program), [
        `${axisPath}.parameter: Each swept parameter must identify a model parameter.`,
      ], values.type);

      axis.parameter = 'sweepFrequency';
      const sample = selectQuantity(axis.values);
      sample.unit = 's';
      assert.deepEqual(validateModelRules(model, {}, program), [
        `${axisPath}.values${quantityPath}: ${description} must be a valid parameter-scope quantity.: unit must be compatible with Hz.`,
      ], values.type);
      sample.unit = 'Hz';
      assert.deepEqual(validateModelRules(model, {}, program), [], values.type);
    }
  }
});

test('wave material expressions use the transient time scope only when a transient Study exists',()=>{
  for(const entry of packages.filter(row=>/^(acoustic|em)-[23]d$/.test(row.registry.id))) {
    const {schema}=composeScenarioContracts(base,[entry]);
    for(const active of [schema,nativeProgram(schema,[entry],'x-fullmeta-rules')]) {
      const doc=fixture(entry.registry.id);
      const electromagnetic=entry.registry.id.startsWith('em-');
      if(electromagnetic) {
        doc.scenario.physics='electromagnetics';
        doc.model.materials[0]={id:'m',name:'Material',selectionId:'domain',
          relativePermittivity:'1+t/t',relativePermeability:'1',conductivity:quantity(0,'S/m')};
      } else doc.model.materials[0].density=quantity('1+t/t','kg/m^3');
      const label=electromagnetic?'relativePermittivity':'density';
      const errors=()=>validateModelRules(doc,{},active).map(String).filter(x=>x.includes(label));
      assert.ok(errors().some(x=>x.includes('unknown symbol')&&x.includes('t')),entry.registry.id);
      doc.model.study.push({id:'time',name:'Time',type:'transient',physicsId:'p'});
      assert.deepEqual(errors(),[],`${entry.registry.id} transient scope`);
      if(electromagnetic) doc.model.materials[0].relativePermittivity='freq/freq';
      else doc.model.materials[0].density.expression='freq/freq';
      assert.deepEqual(errors(),[],`${entry.registry.id} preserves shared harmonic material scope`);
      if(electromagnetic) doc.model.materials[0].relativePermittivity='unknown_material_symbol';
      else doc.model.materials[0].density.expression='unknown_material_symbol';
      assert.ok(errors().some(x=>x.includes('unknown symbol')),`${entry.registry.id} rejects unknown names`);
    }
  }
});

test('declared acoustic vector counts validate in browser and native rule programs',()=>{
  for (const entry of acoustic) {
    const {schema}=composeScenarioContracts(base,[entry]);
    for (const program of [schema,nativeProgram(schema,[entry],'x-fullmeta-rules')]) {
      const doc=fixture(entry.registry.id), wall=doc.model.physics.wall;
      const expected=entry.contract.boundaryInputs.pressure.neumann.prescribed.vector.components;
      const errors=()=>validateModelRules(doc,{},program).map(String).filter(x=>x.includes('Boundary vector must contain exactly'));
      assert.deepEqual(errors(),[],'legacy scalar');
      for (const n of [0,1,expected-1,expected+1]) {
        wall.fieldValues=Array.from({length:n},()=>quantity(0,'m/s'));
        assert.ok(errors().some(x=>x.includes(`exactly ${expected} components`)&&x.includes('fieldValues')),`${entry.registry.id} length ${n}`);
      }
      wall.fieldValues=Array.from({length:expected},()=>quantity(0,'m/s')); assert.deepEqual(errors(),[]);
      for (const invalid of ['wrong',null,42,{bad:true}]) {
        wall.fieldValues=invalid;
        const diagnostics=validateModelRules(doc,{},program).map(String);
        assert.ok(diagnostics.some(x=>x.includes('fieldValues')&&x.includes('Boundary vector must be an array.')),`${entry.registry.id} malformed type ${JSON.stringify(invalid)}`);
      }
      wall.fieldValues='wrong';
      wall.enabled=false; assert.deepEqual(errors(),[],'disabled');
      wall.enabled=true; wall.fieldValues=[quantity(0,'m/s')]; assert.ok(errors().length,'re-enabled');
    }
  }
  assert.doesNotThrow(()=>syncBoundaryCountValidation());
});

test('Elastic2D plane-strain boundary counts follow the linked finite-kz Study contract',()=>{
  const entry=packages.find(row=>row.registry.id==='elastic-2d');
  const {schema}=composeScenarioContracts(base,[entry]);
  for(const program of [schema,nativeProgram(schema,[entry],'x-fullmeta-rules')]){
    const doc={scenario:{profileId:'elastic-2d',dimension:2,physics:'elasticity'},model:{
      parameters:[],variables:[],pointwiseVariables:[],materials:[],results:[],selections:[],
      physics:{id:'physics',type:'elasticity',formulation:'planeStrain',
        clamp:{id:'clamp',type:'dirichlet',selectionId:'left',value:quantity(0,'m'),
          fieldValues:[quantity(0,'m'),quantity(0,'m')]}},
      study:[{id:'base',type:'frequencyDomain',physicsId:'physics',useLongitudinalWavenumber:false}],
    }};
    const errors=()=>validateModelRules(doc,{},program).map(String).filter(value=>value.includes('Boundary vector must contain exactly')||value.includes('Boundary vector must contain 2 to 3'));
    assert.deepEqual(errors(),[],'ordinary plane strain accepts two components');
    doc.model.physics.clamp.fieldValues.push(quantity(0,'m'));
    assert.ok(errors().some(value=>value.includes('exactly 2 components')),'ordinary plane strain rejects a third component');
    doc.model.physics.clamp.fieldValues.pop();
    doc.model.study[0].useLongitudinalWavenumber=true;
    assert.deepEqual(errors(),[],'finite-kz legacy two-component vector is zero-extended by its contract');
    doc.model.physics.clamp.fieldValues.push(quantity(0,'m'));
    assert.deepEqual(errors(),[],'finite-kz accepts an explicit third component');
    for(const count of [1,4]){
      doc.model.physics.clamp.fieldValues=Array.from({length:count},()=>quantity(0,'m'));
      assert.ok(errors().some(value=>value.includes('2 to 3 components')),`finite-kz rejects ${count} components`);
    }
    doc.model.physics.clamp.fieldValues=Array.from({length:3},()=>quantity(0,'m'));
    doc.model.study[0].useLongitudinalWavenumber=false;
    doc.model.study.push({id:'unrelated',type:'frequencyDomain',physicsId:'otherPhysics',useLongitudinalWavenumber:true});
    assert.ok(errors().some(value=>value.includes('exactly 2 components')),'an unrelated Physics study cannot enable the longitudinal layout');
  }
  assert.doesNotThrow(()=>syncBoundaryCountValidation());
});

test('acoustic-only native metadata retains pressure without requiring Hz',()=>{
  for (const entry of acoustic) {
    const {schema,scenarioDocuments}=composeScenarioContracts(base,[entry]);
    const native=nativeProgram(schema,[entry],'x-fullmeta-metadataValidation');
    const input={documents:scenarioDocuments,capabilities:schema['x-fem-capabilities'],fieldPlotPartDeclarations:[]};
    const errors=validateDeclaredRules(input,native,'x-fullmeta-metadataValidation').map(String);
    assert.ok(!errors.some(x=>x.includes('Hz formulation')),errors.join('\n'));
    const pressure=input.capabilities.mesh.fieldFormulations.pressure.elementOrders;
    pressure.splice(0,pressure.length,2);
    assert.ok(validateDeclaredRules(input,native,'x-fullmeta-metadataValidation').some(x=>String(x).includes('pressure formulation must declare element orders 1')));
  }
});

test('material semantic-only callers retain existing diagnostics and schema guards',()=>{
  for (const entry of acoustic) {
    const {schema}=composeScenarioContracts(base,[entry]), doc=fixture(entry.registry.id);
    const fragment=schema.$defs.femProfiles[entry.registry.id].then.properties.model.properties.materials.items;
    for (const key of ['density','soundSpeed']) {
      const bad=structuredClone(doc.model.materials[0]); delete bad[key];
      assert.ok(validateJsonSchema(bad,fragment).length);
      doc.model.materials[0]=bad;
      assert.ok(validateModelRules(doc,{},schema).some(x=>String(x).includes('is required by the selected material profile')));
      doc.model.materials[0]=fixture(entry.registry.id).model.materials[0];
    }
    for (const key of ['relativePermittivity','relativePermeability','conductivity','thermalConductivity']) {
      doc.model.materials[0][key]='1';
      assert.ok(validateJsonSchema(doc.model.materials[0],fragment).length);
      assert.ok(validateModelRules(doc,{},schema).some(x=>String(x).includes('not supported by the selected profile')));
      delete doc.model.materials[0][key];
    }
  }
});

test('electromagnetic packages retain electric polarization checks',()=>{
  for (const entry of packages.filter(row=>row.registry.id.startsWith('em-'))) {
    const rules=entry.contract.schemaContributions['x-fullmeta-rules'];
    assert.ok(rules.declarative.obligations.some(row=>row.id==='incident_polarization_count_electric'));
    assert.ok(rules.rules.some(row=>JSON.stringify(row).includes('Incident polarization must have three components for the active primary field.')));
  }
  for (const entry of acoustic) {
    const rules=entry.contract.schemaContributions['x-fullmeta-rules'];
    assert.ok(!rules.declarative.obligations.some(row=>row.id==='incident_polarization_count_electric'));
    assert.ok(!rules.rules.some(row=>JSON.stringify(row).includes('Incident polarization must have three components for the active primary field.')));
  }
});

test('scenario compiled programs match browser-generated rules',()=>{
  for (const entry of packages) {
    const {schema}=composeScenarioContracts(base,[entry]);
    for (const section of ['x-fullmeta-rules','x-fullmeta-metadataValidation','x-fullmeta-preparationValidation']) {
      const program=entry.contract.schemaContributions?.[section]; if (!program) continue;
      assert.equal(program.rules.length,program.declarative.obligations.length,`${entry.registry.id}: ${section} rule count`);
      for (const rule of program.rules) {
        assert.ok(schema[section].rules.some(row=>isDeepStrictEqual(row,rule)),`${entry.registry.id}: stale ${section} rule`);
      }
    }
  }
});

test('all scenarios check declared primary and legacy boundary-vector counts',()=>{
  for (const entry of packages) {
    const {schema}=composeScenarioContracts(base,[entry]);
    const profile=entry.contract.schemaDocument['x-fem-scenario'].profile;
    for (const formulation of profile.formulations) {
      const direct = entry.contract.boundaryInputs?.[formulation];
      const route = entry.contract.harmonicLongitudinalWavenumber?.formulations?.[formulation];
      const inputFormulation = route?.boundaryInputFormulation ?? route?.operatorFormulation;
      const boundaries = direct ?? entry.contract.boundaryInputs?.[inputFormulation] ?? {};
      const defaults = entry.contract.schemaDocument['x-fem-physics']?.boundaryDefaultsByFormulation?.[formulation];
      for (const [type,input] of Object.entries(boundaries)) {
        if (!direct && !Object.hasOwn(defaults ?? {}, type)) continue;
        const vector=input?.prescribed?.vector; if (!vector) continue;
        const branch=schema.$defs.femProfiles[entry.registry.id].then.properties.model.properties.physics.additionalProperties.oneOf
          .find(row=>row.properties?.type?.const===type);
        const q=unit=>quantity(0,unit), doc={scenario:{profileId:entry.registry.id,dimension:profile.dimension,physics:profile.physics},model:{
          parameters:[],variables:[],pointwiseVariables:[],materials:[],study:[],results:[],selections:[],
          physics:{id:'p',type:profile.modelPhysicsType,formulation,frequency:quantity(100,'Hz'),
            wall:{id:'wall',type,selectionId:'b',value:q(input.prescribed.scalar.unit),fieldValues:[q(vector.unit)]}}}};
        const allowedCounts=[...new Set([...(vector.legacyComponentCounts||[]),vector.components])].sort((a,b)=>a-b);
        const invalidCount=[1,2,3,4].find(count=>!allowedCounts.includes(count));
        for (const program of [schema,nativeProgram(schema,[entry],'x-fullmeta-rules')]) {
          const errors=()=>{try {return validateModelRules(doc,{},program).map(String).filter(x=>x.includes('Boundary vector must contain'));}
            catch(error) {throw Error(`${entry.registry.id}/${formulation}/${type}: ${error.message}`);}};
          assert.ok(errors().length,`${entry.registry.id}/${formulation}/${type} invalid count`);
          for(const count of allowedCounts) {
            doc.model.physics.wall.fieldValues=Array.from({length:count},()=>q(vector.unit));
            assert.deepEqual(errors(),[],`${entry.registry.id}/${formulation}/${type} valid count ${count}`);
          }
          doc.model.physics.wall.fieldValues=[q(vector.unit)];
          doc.model.physics.wall.enabled=false; assert.deepEqual(errors(),[]);
          delete doc.model.physics.wall.enabled;
          doc.model.physics.wall.fieldValues=Array.from({length:invalidCount},()=>q(vector.unit));
          assert.ok(errors().length,`${entry.registry.id}/${formulation}/${type} rejected count ${invalidCount}`);
          for(const invalid of ['wrong',null]) {
            doc.model.physics.wall.fieldValues=invalid;
            assert.ok(validateModelRules(doc,{},program).some(x=>String(x).includes('Boundary vector must be an array.')),
              `${entry.registry.id}/${formulation}/${type} malformed type`);
          }
          doc.model.physics.wall.fieldValues=[q(vector.unit)];
        }
        for(const invalid of [[q(vector.unit)],[],'wrong',null]) {
          const condition={id:'wall',name:'Wall',type,selectionId:'b'};
          const scalar=input.prescribed?.scalar;
          const productFactorPaths=new Set((input.sources||[]).map(source=>source.product?.factorPath).filter(Boolean));
          if(input.prescribed?.source==='incident') {
            condition.incidentField=quantity(1,'1');
            condition.polarization=[q(scalar?.unit||'1')];
          } else if(scalar&&!productFactorPaths.has(scalar.path)) condition[scalar.path.slice(1)]=q(scalar.unit);
          for(const coefficient of input.coefficients||[]) condition[coefficient.path.slice(1)]=quantity(1,coefficient.unit);
          for(const source of input.sources||[]) {
            const product=source.product||{};
            if(product.factorPath) condition[product.factorPath.slice(1)]=quantity(1,'1');
            if(product.componentsPath) condition[product.componentsPath.slice(1)]=Array.from({length:product.components||1},()=>q(source.unit));
          }
          condition[vector.path.slice(1)]=invalid;
          assert.deepEqual(validateJsonSchema(condition,{$defs:schema.$defs,...branch}),[],`${entry.registry.id}/${formulation}/${type} remains structurally editable`);
        }
      }
    }
  }
});

test('generated checks follow changed declarations and reject stale packages',t=>{
  const root=mkdtempSync(join(tmpdir(),'fullmeta-declared-validation-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const dir=join(root,'src','scenarios'); mkdirSync(dir,{recursive:true});
  const entry=acoustic[0],pkg=structuredClone(entry.contract),file=join(dir,entry.registry.file);
  writeFileSync(join(dir,'registry.json'),JSON.stringify({format:'fullmeta-fem-scenario-registry/1',packages:[entry.registry]}));
  pkg.boundaryInputs.pressure.neumann.prescribed.vector.components=3;
  const physics=pkg.schemaDocument['x-fem-physics'];
  physics.boundaryFieldLayouts.neumann.shape=[3]; physics.boundaryFieldLayouts.neumann.componentLabels=['a','b','c'];
  physics.boundaryDefaultsByFormulation.pressure.neumann.fieldValues.push(quantity(0,'m/s'));
  pkg.capabilities.mesh.fieldFormulations.pressure.elementOrders=[1,2];
  writeFileSync(file,JSON.stringify(pkg));
  assert.throws(()=>syncBoundaryCountValidation({scenarioRoot:root}),/stale/);
  assert.throws(()=>syncFormulationOrderValidation({scenarioRoot:root}),/stale/);
  syncBoundaryCountValidation({scenarioRoot:root,check:false});
  syncFormulationOrderValidation({scenarioRoot:root,check:false});
  assert.doesNotThrow(()=>syncBoundaryCountValidation({scenarioRoot:root}));
  assert.doesNotThrow(()=>syncFormulationOrderValidation({scenarioRoot:root}));
  const updated=JSON.parse(readFileSync(file));
  assert.ok(updated.schemaContributions['x-fullmeta-rules'].declarative.obligations.some(x=>x.id.startsWith('boundary_vector_count_')&&x.constraint.minimum===3));
  assert.ok(updated.schemaContributions['x-fullmeta-metadataValidation'].declarative.obligations.some(x=>x.id==='formulation_order_pressure'&&x.constraint.other.literal.length===2));
});

test('full registry validates acoustic vector counts in either registration order',()=>{
  for (const entries of [packages,[...packages].reverse()]) {
    const {schema}=composeScenarioContracts(base,entries);
    for (const program of [schema,nativeProgram(schema,entries,'x-fullmeta-rules')]) {
      for (const entry of acoustic) {
        const doc=fixture(entry.registry.id), expected=entry.contract.boundaryInputs.pressure.neumann.prescribed.vector.components;
        doc.model.physics.wall.fieldValues=[quantity(0,'m/s')];
        assert.ok(validateModelRules(doc,{},program).some(x=>String(x).includes(`exactly ${expected} components`)),entry.registry.id);
      }
    }
  }
});

test('the declared boundary-input alias validates vectors on persisted full polarization', () => {
  const entry = packages.find(row => row.registry.id === 'em-2d');
  const {schema} = composeScenarioContracts(base, [entry]);
  const doc = {
    scenario: {profileId: 'em-2d', dimension: 2, physics: 'electromagnetics'},
    model: {
      parameters: [], variables: [], pointwiseVariables: [], materials: [], selections: [], results: [],
      study: [{id: 'study', type: 'transient', physicsId: 'physics'}],
      physics: {id: 'physics', type: 'electromagnetics', formulation: 'Full', wall: {
        id: 'wall', type: 'dirichlet', selectionId: 'boundary', value: quantity(0, 'V/m'),
        fieldValues: Array.from({length: 3}, () => quantity(0, 'V/m')),
      }},
    },
  };
  const wall = doc.model.physics.wall;
  const valid = wall.fieldValues;
  for (const program of [schema, nativeProgram(schema, [entry], 'x-fullmeta-rules')]) {
    const errors = () => validateModelRules(doc, {}, program).map(String)
      .filter(message => message.startsWith('$.model.physics.wall.fieldValues: Boundary vector'));
    assert.deepEqual(errors(), []);
    wall.fieldValues = valid.slice(0, 1);
    assert.deepEqual(errors(), ['$.model.physics.wall.fieldValues: Boundary vector must contain exactly 3 components.']);
    wall.fieldValues = 'invalid';
    assert.deepEqual(errors(), ['$.model.physics.wall.fieldValues: Boundary vector must be an array.']);
    wall.enabled = false;
    assert.deepEqual(errors(), []);
    delete wall.enabled;
    wall.fieldValues = valid;
    assert.deepEqual(errors(), []);
  }
});

test('declared legacy array fallback is checked without rejecting scalar input',()=>{
  const entry=packages.find(row=>row.registry.id==='em-3d'),{schema}=composeScenarioContracts(base,[entry]);
  for (const type of ['dirichlet','neumann']) for (const program of [schema,nativeProgram(schema,[entry],'x-fullmeta-rules')]) {
    const doc={scenario:{profileId:'em-3d',dimension:3,physics:'electromagnetics'},model:{
      parameters:[],variables:[],pointwiseVariables:[],materials:[],study:[],results:[],selections:[],
      physics:{id:'p',type:'electromagnetics',formulation:'electric',frequency:quantity(100,'Hz'),
        wall:{id:'wall',type,selectionId:'b',value:quantity(0,type==='dirichlet'?'V/m':'V/m^2')}}}};
    const wall=doc.model.physics.wall,errors=()=>validateModelRules(doc,{},program).map(String).filter(x=>x.includes('Boundary vector must contain exactly'));
    assert.deepEqual(errors(),[],'scalar value');
    const unit=type==='dirichlet'?'V/m':'A/m';
    wall.value=[quantity(0,unit)];
    assert.ok(errors().some(x=>x.includes('exactly 3 components')&&x.includes('.value')));
    wall.value=Array.from({length:3},()=>quantity(0,unit));
    assert.deepEqual(errors(),[],'valid fallback');
    wall.value=[quantity(0,unit)]; wall.fieldValues=Array.from({length:3},()=>quantity(0,unit));
    assert.deepEqual(errors(),[],'primary vector takes precedence');
    delete wall.fieldValues;
    wall.value=[quantity(0,unit)]; wall.enabled=false;
    assert.deepEqual(errors(),[],'disabled fallback');
  }
});

test('scenarios without semantic vector validation retain strict structural counts',()=>{
  const entry=structuredClone(acoustic[0]);
  entry.contract.validationGeneration.boundaryVectorCounts=false;
  const {schema}=composeScenarioContracts(base,[entry]);
  const branch=schema.$defs.femProfiles[entry.registry.id].then.properties.model.properties.physics.additionalProperties.oneOf
    .find(row=>row.properties?.type?.const==='neumann');
  const condition={id:'wall',name:'Wall',type:'neumann',selectionId:'b',value:quantity(0,'m/s'),fieldValues:[quantity(0,'m/s')]};
  assert.ok(validateJsonSchema(condition,{$defs:schema.$defs,...branch}).length,'short vector');
  condition.fieldValues='wrong'; assert.ok(validateJsonSchema(condition,{$defs:schema.$defs,...branch}).length,'non-array');
});

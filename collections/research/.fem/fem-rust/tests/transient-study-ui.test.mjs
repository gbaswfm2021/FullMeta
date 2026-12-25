import test from 'node:test';
import { collectionInsertions } from '@fullmeta/module/tree/tree-inference.js';
import { runtimeSchema } from '@fullmeta/module/annotations/schema-runtime.js';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {studyTreeItem,sweepTreeItem} from '../../js/study-tree.js';
import {projectTransientInitialFields,projectSettingsSchema} from '../../js/settings-schema.js';
import {projectSchemaObjectFields} from '@fullmeta/module/runtime/schema-form-projection.js';
import {draftWithFieldChange} from '@fullmeta/module/runtime/field-commands.js';
import React,{renderWidgetMarkup} from '@fullmeta/module/shared/react/react-runtime.js';
import {SchemaObject} from '@fullmeta/module/model-editor/widget.js';
import {composeScenarioContracts} from '../../js/scenario-discovery.js';
import {validateModelRules} from '../../js/runtime/model-api.js';
import {studyEditorOptions} from '../../js/study-editor-options.js';

test('initial-field editor projection follows each scenario form without mutating the schema',async()=>{
  for(const name of ['acoustic2d','acoustic3d','elastic2d','elastic3d','em2d','em3d','thermal2d','thermal3d']){
    const pkg=JSON.parse(await readFile(new URL(`../src/scenarios/${name}.json`,import.meta.url),'utf8'));
    const meta=pkg.schemaDocument['x-fem-scenario'];
    for(const [form,contract] of Object.entries(pkg.transientForms)){
      const base={type:'object',additionalProperties:{type:'array'}};
      const projected=projectTransientInitialFields(base,meta,form);
      assert.deepEqual(Object.keys(projected.properties),contract.fields.map(field=>field.id));
      assert.equal(base.properties,undefined);
      const parent=projectSchemaObjectFields({value:{},schemaNode:{properties:{initialFields:projected}}});
      assert.equal(parent.length,1);
      assert.deepEqual(parent[0].value,{});
      const controls=projectSchemaObjectFields({value:parent[0].value,schemaNode:projected,path:['initialFields']});
      assert.equal(controls.length,contract.fields.length);
      const markup=renderWidgetMarkup(React.createElement(SchemaObject,{value:{},schemaNode:{properties:{initialFields:projected}},context:{resolveSchema:value=>value}}));
      for(const field of contract.fields)assert.ok(markup.includes(field.id),`${pkg.id}/${form}/${field.id} was not rendered`);
      for(const field of contract.fields){
        const row=projected.properties[field.id];
        assert.equal(row.minItems,field.components);assert.equal(row.maxItems,field.components);
        assert.deepEqual(row.default,Array.from({length:field.components},()=>({expression:'0',unit:field.unit})));
        assert.equal(row.items.properties.unit.const,field.unit);
      }
      const field=contract.fields[0];
      const model={scenario:{profileId:pkg.id},model:{physics:{id:'physics',formulation:form},study:[{id:'time',type:'transient',physicsId:'physics'}]}};
      const catalog={study:{solverSettingsByProfile:{[pkg.id]:{defaults:{fieldFormulation:form,elementOrder:1}}},discretizationChoicesByProfile:{[pkg.id]:[{value:form,label:form}]}},
        mesh:{fieldFormulations:{[form]:{elementOrders:[1]}},elementOrdersByProfile:{[pkg.id]:[1]}}};
      const studySchema={properties:{initialFields:base,discretization:{properties:{fieldFormulation:{},elementOrder:{}}},type:{}}};
      const options={model,schema:{'x-fem-capabilities':catalog},scenario:meta,getSchema:()=>studySchema};
      const fieldPath=['model','study',0,'initialFields',field.id];
      assert.deepEqual(projectSettingsSchema({...options,path:fieldPath}).default,projected.properties[field.id].default);
      assert.equal(projectSettingsSchema({...options,path:[...fieldPath,0,'unit']}).const,field.unit);
      const initial={};
      const edited=draftWithFieldChange(initial,{path:['initialFields',field.id,0,'expression'],value:'3',valueType:'string'},
        {defaultAtPath:path=>path.length===1?projected.default:path.length===2?projected.properties[path[1]].default:undefined});
      assert.equal(edited.initialFields[field.id][0].expression,'3');
      assert.equal(edited.initialFields[field.id][0].unit,field.unit);
      assert.equal(edited.initialFields[field.id].length,field.components);
      assert.deepEqual(initial,{});
    }
  }
});

test('transient Study and its sweep use the common task data shape',()=>{
  const model={model:{physics:{id:'physics'},parameters:[{symbol:'duration',expression:'1',unit:'s'}],study:[]}};
  const study=studyTreeItem({model,destinationPath:'',variant:{label:'Transient study',type:'transient'},makeId:()=> 'study',makeName:()=> 'Transient study'});
  assert.equal(study.type,'transient');assert.equal(study.time.maxSteps,1000);
  assert.deepEqual(study.time.outputTimes,[{expression:'0',unit:'s'},{expression:'1',unit:'s'}]);
  model.model.study.push(study);
  const sweep=sweepTreeItem({model,target:{itemPath:['model','study',0]},makeId:()=> 'sweep'});
  assert.equal(sweep.parameters[0].parameter,'duration');
});

test('scenario-declared Study properties appear only for their declared Study types',async()=>{
  const base=runtimeSchema(JSON.parse(await readFile(new URL('../../fem.schema.json',import.meta.url),'utf8')));
  const registry=JSON.parse(await readFile(new URL('../src/scenarios/registry.json',import.meta.url),'utf8'));
  const packages=await Promise.all(registry.packages.map(async entry=>({registry:entry,
    contract:JSON.parse(await readFile(new URL(`../src/scenarios/${entry.file}`,import.meta.url),'utf8'))})));
  const schema=composeScenarioContracts(base,packages).schema;
  const root=base.properties.model.properties.study.items;
  const property=root.properties.meanTemperature;
  assert.deepEqual(property['x-fem-scenario-study-property'].contractPath,['studyFingerprint','studyProperties']);
  const project=(contract,type)=>{
    const scenario=contract.schemaDocument['x-fem-scenario'];
    const profileId=scenario.profile.id,formulation=scenario.profile.formulations[0];
    const study={id:'study',type,physicsId:'physics',discretization:{fieldFormulation:formulation,elementOrder:1}};
    const model={scenario:{profileId},model:{physics:{id:'physics',formulation},study:[study]}};
    return projectSettingsSchema({model,path:['model','study',0],schema,scenario,scenarioPackage:contract,
      getSchema:()=>structuredClone(root)}).properties.meanTemperature['x-fullmeta-ui-behavior'].payload.presentation.hidden;
  };
  for(const name of ['thermal2d','thermal3d']){
    const contract=JSON.parse(await readFile(new URL(`../src/scenarios/${name}.json`,import.meta.url),'utf8'));
    const declaration=contract.schemaDocument['x-fem-scenario'].studyFingerprint.studyProperties.meanTemperature;
    assert.deepEqual(declaration.studyTypes,['stationary']);
    assert.notEqual(project(contract,'stationary'),true,`${contract.id} stationary reference should be visible`);
    assert.equal(project(contract,'transient'),true,`${contract.id} transient study must hide the stationary reference`);
  }
  const elastic=JSON.parse(await readFile(new URL('../src/scenarios/elastic3d.json',import.meta.url),'utf8'));
  assert.equal(project(elastic,'transient'),true,'an undeclared profile property must remain hidden');
});

test('prescribed-kz Study toggle and input follow the scenario contract and selected formulation',async()=>{
  const contract=JSON.parse(await readFile(new URL('../src/scenarios/em2d.json',import.meta.url),'utf8'));
  const scenario=contract.schemaDocument['x-fem-scenario'];
  const catalog=contract.capabilities;
  const choices=catalog.study.discretizationChoicesByProfile['em-2d'];
  assert.deepEqual(scenario.profile.formulations,['Ez','Hz','Full']);
  assert.deepEqual(choices.map(choice=>choice.value),['Ez','Hz','Full']);
  assert.equal(choices.find(choice=>choice.value==='Full').label,'Full polarization');
  const root={properties:{type:{},discretization:{properties:{fieldFormulation:{},elementOrder:{}}},
    longitudinalWavenumber:{'x-fullmeta-ui-behavior':{format:'fullmeta-ui-behavior/1',context:'projectEditing',target:{kind:'field'},payload:{presentation:{hidden:true}}}},
    useLongitudinalWavenumber:{'x-fullmeta-ui-behavior':{format:'fullmeta-ui-behavior/1',context:'projectEditing',target:{kind:'field'},payload:{presentation:{hidden:true}}}}}};
  const project=(type,formulation,extra={})=>{
    const study={id:'study',type,physicsId:'physics',discretization:{fieldFormulation:formulation,elementOrder:1},...extra};
    const model={scenario:{profileId:'em-2d'},model:{physics:{id:'physics',formulation},study:[study]}};
    return projectSettingsSchema({model,path:['model','study',0],schema:{'x-fem-capabilities':catalog},
      getSchema:()=>structuredClone(root),scenario,scenarioPackage:contract});
  };
  for(const type of ['frequencyDomain','transient','eigenfrequency']){
    const full=project(type,'Full');
    assert.notEqual(full.properties.useLongitudinalWavenumber['x-fullmeta-ui-behavior'].payload.presentation.hidden,true,
      `${type} should expose the contract-declared Full-polarization kz toggle`);
    assert.equal(full.properties.useLongitudinalWavenumber.default,false,
      `${type} defaults to the zero-kz regime`);
    assert.deepEqual(full.properties.longitudinalWavenumber['x-fullmeta-ui-behavior'].payload.presentation.hiddenWhenSiblingPropertyEquals,
      {property:'useLongitudinalWavenumber',value:false},`${type} should reveal the kz quantity only when selected`);
    for(const formulation of ['Ez','Hz']){
      const scalar=project(type,formulation);
      assert.equal(scalar.properties.useLongitudinalWavenumber['x-fullmeta-ui-behavior'].payload.presentation.hidden,true,
        `${type}/${formulation} must not offer prescribed kz`);
      assert.equal(scalar.properties.longitudinalWavenumber['x-fullmeta-ui-behavior'].payload.presentation.hidden,true,
        `${type}/${formulation} must not offer a kz value`);
    }
  }
  const legacy=project('frequencyDomain','Full',{longitudinalWavenumber:{real:{expression:'0','unit':'rad/m'},imaginary:{expression:'0','unit':'rad/m'}}});
  assert.equal(legacy.properties.useLongitudinalWavenumber.default,true,
    'saved tasks with a kz value retain the prescribed-wavenumber route');
});

test('elastic Study validation follows the scenario supported kinds',async()=>{
  const base=runtimeSchema(JSON.parse(await readFile(new URL('../../fem.schema.json',import.meta.url),'utf8')));
  const registry=JSON.parse(await readFile(new URL('../src/scenarios/registry.json',import.meta.url),'utf8'));
  const contract=JSON.parse(await readFile(new URL('../src/scenarios/elastic2d.json',import.meta.url),'utf8'));
  const entry={registry:registry.packages.find(value=>value.id==='elastic-2d'),contract};
  const doc={scenario:{profileId:'elastic-2d',dimension:2,physics:'elasticity'},model:{parameters:[],materials:[],variables:[],pointwiseVariables:[],selections:[],physics:{id:'physics',type:'elasticity',formulation:'planeStrain',frequency:{expression:'1',unit:'Hz'}},
    study:[{id:'study',name:'Transient study',type:'transient',physicsId:'physics'}]}};
  const disabled=structuredClone(contract),disabledMeta=disabled.schemaDocument['x-fem-scenario'];
  disabledMeta.supportedStudyTypes=disabledMeta.supportedStudyTypes.filter(type=>!['transient','eigenfrequency','propagationMode'].includes(type));
  delete disabled.capabilities.study.preparationByStudyTypeByProfile;
  delete disabled.schemaDocument['x-fem-capabilities'].study.preparationByStudyTypeByProfile;
  const legacy=composeScenarioContracts(base,[{registry:entry.registry,contract:disabled}]).schema;
  assert.ok(validateModelRules(doc,{},legacy).some(error=>String(error).includes('Study type is not supported')));
  const {schema}=composeScenarioContracts(base,[entry]);
  const native=structuredClone(schema);native['x-fullmeta-rules'].rules=[...base['x-fullmeta-rules'].rules,...contract.schemaContributions['x-fullmeta-rules'].rules];
  for(const active of [schema,native])assert.ok(!validateModelRules(doc,{},active).some(error=>String(error).includes('Study type is not supported')));
});

test('transient Study menu is gated by declared scenario capability',async()=>{
  const schema=runtimeSchema(JSON.parse(await readFile(new URL('../../fem.schema.json',import.meta.url),'utf8')));
  assert.ok(schema.properties.model.properties.study.items.properties.type.enum.includes('transient'));
  const entry=collectionInsertions(schema['x-fullmeta-ui-tree']).find(value=>value.action==='add-transient-study');
  assert.deepEqual(entry.when.visibleWhen,{equals:true,path:['femSupportsTransient'],source:'capabilities'});
  for(const name of ['acoustic2d','acoustic3d','elastic2d','elastic3d','em2d','em3d','thermal2d','thermal3d']){
    const scenario=JSON.parse(await readFile(new URL(`../src/scenarios/${name}.json`,import.meta.url),'utf8'));
    const profile=scenario.id;
    assert.ok(scenario.schemaDocument['x-fem-scenario'].supportedStudyTypes.includes('transient'),`${profile} does not expose transient`);
    assert.equal(scenario.schemaDocument['x-fem-capabilities'].study.preparationByStudyTypeByProfile[profile].transient.kind,'transientPlan');
    assert.equal(scenario.capabilities.study.preparationByStudyTypeByProfile[profile].transient.programId,
      Object.keys(scenario.schemaContributions['x-fullmeta-runtime'].externalPrograms)[0]);
  }
});

test('eigenfrequency Study and modal parameter sweeps are declared for all eight scenarios',async()=>{
  const schema=runtimeSchema(JSON.parse(await readFile(new URL('../../fem.schema.json',import.meta.url),'utf8')));
  const registry=JSON.parse(await readFile(new URL('../src/scenarios/registry.json',import.meta.url),'utf8'));
  assert.ok(schema.properties.model.properties.study.items.properties.type.enum.includes('eigenfrequency'));
  assert.ok(schema.properties.model.properties.study.items.properties.eigenfrequency.required.includes('shift'));
  assert.ok(collectionInsertions(schema['x-fullmeta-ui-tree']).some(value=>value.action==='add-eigenfrequency-study'));
  for(const name of ['acoustic2d','acoustic3d','elastic2d','elastic3d','em2d','em3d','thermal2d','thermal3d']){
    const contract=JSON.parse(await readFile(new URL(`../src/scenarios/${name}.json`,import.meta.url),'utf8'));
    const profile=contract.id,meta=contract.schemaDocument['x-fem-scenario'];
    assert.ok(meta.supportedStudyTypes.includes('eigenfrequency'),`${profile} does not expose eigenfrequency`);
    assert.equal(contract.capabilities.study.preparationByStudyTypeByProfile[profile].eigenfrequency.programId,
      contract.capabilities.study.preparationByStudyTypeByProfile[profile].transient.programId);
    assert.equal(contract.schemaDocument['x-fem-capabilities'].study.preparationByStudyTypeByProfile[profile].eigenfrequency.kind,'eigenfrequencyPlan');
    assert.doesNotThrow(()=>composeScenarioContracts(schema,[{registry:registry.packages.find(row=>row.id===profile),contract}]));
  }
  const model={model:{physics:{id:'physics'},parameters:[{symbol:'gain',expression:'1',unit:'1'}],study:[]}};
  const study=studyTreeItem({model,destinationPath:'',variant:{label:'Eigenfrequency study',type:'eigenfrequency'},makeId:()=> 'study',makeName:()=> 'Eigenfrequency study'});
  assert.equal(study.type,'eigenfrequency');assert.equal(study.eigenfrequency.modeCount,6);assert.equal(study.eigenfrequency.shift.imaginary.unit,'Hz');
  model.model.study.push(study);
  const sweep=sweepTreeItem({model,target:{itemPath:['model','study',0]},makeId:()=> 'sweep'});
  assert.equal(sweep.parameters[0].parameter,'gain');
});

test('Propagation Mode Study appears in the Study menu for opted-in 2D contracts',async()=>{
  const schema=runtimeSchema(JSON.parse(await readFile(new URL('../../fem.schema.json',import.meta.url),'utf8')));
  assert.ok(schema.properties.model.properties.study.items.properties.type.enum.includes('propagationMode'));
  const insertions=collectionInsertions(schema['x-fullmeta-ui-tree']).filter(value=>value.action==='add-propagation-mode-study');
  assert.equal(insertions.length,1,'Propagation Mode Study has one scenario-gated tree insertion');
  const insertion=insertions[0];
  assert.deepEqual(insertion.when.visibleWhen,{equals:true,path:['femSupportsPropagationMode'],source:'capabilities'});
  const menu=schema['x-fullmeta-ui-tree'].actionMenus.find(value=>value.when?.scope==='collection'
    &&JSON.stringify(value.when.path)===JSON.stringify(['model','study']));
  const menuEntries=menu?.entries.filter(value=>value.action==='add-propagation-mode-study')||[];
  assert.equal(menuEntries.length,1,'The Study collection has one Propagation Mode action');
  const menuEntry=menuEntries[0];
  assert.ok(menuEntry,'The Study collection menu must expose the Propagation Mode insertion');
  assert.deepEqual(menuEntry.visibleWhen,{equals:true,path:['femSupportsPropagationMode'],source:'capabilities'});
  for(const name of ['acoustic2d','em2d','elastic2d']){
    const contract=JSON.parse(await readFile(new URL(`../src/scenarios/${name}.json`,import.meta.url),'utf8'));
    const meta=contract.schemaDocument['x-fem-scenario'];
    assert.ok(meta.supportedStudyTypes.includes('propagationMode'),`${contract.id} does not opt in`);
    assert.equal(contract.capabilities.study.preparationByStudyTypeByProfile[contract.id].propagationMode.programId,
      contract.capabilities.study.preparationByStudyTypeByProfile[contract.id].transient.programId);
  }
});

test('scenario-declared transient editor controls are additive and capability gated',async()=>{
  const base=runtimeSchema(JSON.parse(await readFile(new URL('../../fem.schema.json',import.meta.url),'utf8')));
  const registry=JSON.parse(await readFile(new URL('../src/scenarios/registry.json',import.meta.url),'utf8'));
  for(const name of ['thermal2d','thermal3d','elastic2d','elastic3d']){
    const contract=JSON.parse(await readFile(new URL(`../src/scenarios/${name}.json`,import.meta.url),'utf8'));
    const meta=contract.schemaDocument['x-fem-scenario'],legacy=structuredClone(meta.editorOptions);
    const model={model:{study:[{type:meta.studyType}]}};
    assert.deepEqual(studyEditorOptions(meta,model),legacy);
    model.model.study.push({type:'transient'});
    const unadvertised=structuredClone(meta);unadvertised.supportedStudyTypes=[meta.studyType];
    assert.deepEqual(studyEditorOptions(unadvertised,model),legacy,'unadvertised Study cannot activate transient options');
    const options=studyEditorOptions(meta,model);
    for(const key of ['globalVariables','pointwiseVariables','integrationOperators','parameterSweep'])assert.equal(options[key],true,`${name}/${key}`);
    assert.deepEqual(meta.editorOptions,legacy);
    const bad=structuredClone(contract);bad.schemaDocument['x-fem-scenario'].editorOptionsByStudyType.transient.unknown=true;
    assert.throws(()=>composeScenarioContracts(base,[{registry:registry.packages.find(row=>row.id===contract.id),contract:bad}]),/editorOptionsByStudyType/);
  }
});

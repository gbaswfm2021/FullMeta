// View-only projections of the declared profile/solver catalogs. They never
// fill optional members in a model or change its structural validation schema.
import {resolveDeclaredSettings} from '@fullmeta/module/model-editor/widget.js';
import {materialPropertyDescriptors} from './material-properties.js';
import {projectRigidContactSettings,changeRigidContactSettings} from './rigid-contact-settings.js';
const at=(value,path)=>path.reduce((node,key)=>node?.[key],value);

/** Project the declared presentation sequence after schema resolution sorts maps. */
export function orderSettingsProperties(schemaNode){
  const order=schemaNode?.['x-fullmeta-ui-behavior']?.payload?.presentation?.propertyOrder;
  if(order===undefined)return schemaNode;
  if(!Array.isArray(order)||order.some(key=>typeof key!=='string'||!key)||new Set(order).size!==order.length)
    throw new Error('Settings propertyOrder must contain distinct nonempty property names.');
  const properties=schemaNode.properties;
  if(!properties||typeof properties!=='object'||Array.isArray(properties)||order.some(key=>!Object.hasOwn(properties,key)))
    throw new Error('Settings propertyOrder must name declared object properties.');
  const keys=[...order,...Object.keys(properties).filter(key=>!order.includes(key))];
  return {...schemaNode,properties:Object.fromEntries(keys.map(key=>[key,properties[key]]))};
}

function presentation(field){
  return field['x-fullmeta-ui-behavior']||={format:'fullmeta-ui-behavior/1',context:'projectEditing',target:{kind:'field'},payload:{}};
}
function showDefault(field,value){
  if(value===undefined)return;
  field.default=structuredClone(value);
  const ui=presentation(field);
  (ui.payload.presentation||={}).showDefault=true;
}

function projectScenarioStudyProperties(properties,scenario,study){
  for(const [key,field]of Object.entries(properties||{})){
    const binding=field?.['x-fem-scenario-study-property'];
    if(!binding||!Array.isArray(binding.contractPath))continue;
    const declarations=at(scenario,binding.contractPath);
    const declaration=declarations&&typeof declarations==='object'&&!Array.isArray(declarations)?declarations[key]:undefined;
    const declaredStudyTypes=declaration?.studyTypes;
    if(declaredStudyTypes!==undefined&&(!Array.isArray(declaredStudyTypes)||declaredStudyTypes.some(type=>typeof type!=='string')))
      throw new Error(`Scenario study-property metadata for ${key} must declare studyTypes as strings.`);
    const visible=Boolean(declaration)&&(!Array.isArray(declaredStudyTypes)||declaredStudyTypes.includes(study?.type));
    const ui=presentation(field);
    ui.payload.presentation||={};
    ui.payload.presentation.hidden=!visible;
  }
}

function declaresLongitudinalWavenumber(scenarioPackage,studyType,formulation){
  const declarations=studyType==='frequencyDomain'
    ?scenarioPackage?.harmonicLongitudinalWavenumber?.formulations
    :scenarioPackage?.studyLongitudinalWavenumber?.studies?.[studyType]?.formulations;
  return Array.isArray(declarations)
    ?declarations.includes(formulation)
    :Boolean(declarations&&typeof declarations==='object'&&!Array.isArray(declarations)&&Object.hasOwn(declarations,formulation));
}

function solverDisplayValues(model,item,capabilities,context){
  // GMRES solves assembled systems. Shift-invert eigenstudies require a reusable factor.
  const runtimes=capabilities.study.solverRuntimesByProfile?.[model.scenario.profileId];
  if(!runtimes?.gmres || item.type!=='stationary'){
    const {study}=capabilities;
    const options=study.solverOptions;
    capabilities={...capabilities,study:{...study,solverOptions:{...options,backend:options.backend.filter(id=>id!=='gmres')}}};
  }
  const source=(scope,path)=>({kind:'path',scope,path});
  // The shared resolver owns precedence and conditional option evaluation;
  // these paths only adapt FEM's declared catalog and Study envelope to it.
  return resolveDeclaredSettings({document:model,item:{...item,displayContext:context},capabilities,
    declaration:{profile:{idPath:['scenario','profileId'],settingsPath:['study','solverSettingsByProfile']},itemCollectionPath:['model','study'],itemIdentityKey:'id',
      choiceFields:Object.keys(context).map(key=>({key,choices:{kind:'singleton',of:source('item',['displayContext',key])},candidates:[source('item',['displayContext',key])]})),
      optionGroup:{resolution:source('capabilities',['study','solverResolution']),options:source('capabilities',['study','solverOptions']),rules:source('capabilities',['study','solverOptionRules']),
        sources:{explicit:source('item',['solver']),defaults:source('profileSettings',['defaults']),shared:source('capabilities',['study','solverDefaults'])}},
      outputGroups:[{key:'values',fields:capabilities.study.solverResolution.fields.map(field=>field.key)}]},
    schemaAtPath:()=>null,resolveSchema:value=>value});
}

function studyContext(model,study,catalog){
  const profile=catalog.study.solverSettingsByProfile[model.scenario.profileId];
  const physics=model.model.physics?.id===study.physicsId?model.model.physics:null;
  return {profile,formulation:study.discretization?.fieldFormulation??physics?.formulation??profile.defaults.fieldFormulation,
    order:study.discretization?.elementOrder??profile.defaults.elementOrder};
}

/** Called by the host for both a visible field edit and its WebMCP command. */
export function changeStudySettings({draft,path,model,selectedPath,schema}){
  if(selectedPath?.length===3&&selectedPath[0]==='model'&&selectedPath[1]==='study'
      &&changeRigidContactSettings({draft,path}))return {};
  if(selectedPath?.length!==3||selectedPath[0]!=='model'||selectedPath[1]!=='study'||path?.length!==2||!['solver','discretization'].includes(path[0]))return {};
  const catalog=schema['x-fem-capabilities'],{profile,formulation,order}=studyContext(model,draft,catalog);
  if(path[0]==='discretization'){
    draft.discretization={fieldFormulation:formulation,elementOrder:profile.defaults.elementOrder,...draft.discretization};
  }else{
    const resolved=solverDisplayValues(model,draft,catalog,{fieldFormulation:formulation,elementOrder:order});
    const key=path[1];
    if(key&&!resolved.options[key]?.includes(draft.solver[key]))throw new Error(`The selected ${key} is not supported by the current solver settings.`);
    // Only this deliberate edit makes the displayed solver defaults explicit.
    // A backend change also replaces incompatible dependent option values.
    draft.solver={...draft.solver,...resolved.values};
  }
  return {};
}

export function studySettingsChoiceRecords({source,model,settingsDraft,schema}){
  if(!['studySolverChoices','studyDiscretizationChoices'].includes(source?.path?.[0]))return null;
  const study=settingsDraft;
  if(!study?.physicsId)return [];
  const catalog=schema['x-fem-capabilities'],{profile,formulation,order}=studyContext(model,study,catalog);
  if(source.path[0]==='studySolverChoices'){
    const options=solverDisplayValues(model,study,catalog,{fieldFormulation:formulation,elementOrder:order}).options;
    return (options[source.path[1]]||[]).map(value=>({value,label:String(value)}));
  }
  const choices=catalog.study.discretizationChoicesByProfile[model.scenario.profileId];
  return source.path[1]==='fieldFormulation'
    ?choices.filter(choice=>!profile.fieldFormulationsFromPhysics||choice.value===model.model.physics?.formulation).map(choice=>({value:choice.value,label:choice.label}))
    :(catalog.mesh.fieldFormulations?.[formulation]?.elementOrders||[]).filter(order=>catalog.mesh.elementOrdersByProfile[model.scenario.profileId]?.includes(order)).map(value=>({value,label:String(value)}));
}

function bindChoices(field,source,key){
  const ui=presentation(field);ui.payload.widget||={type:'valueControl',settings:{}};
  ui.payload.widget.settings.choiceSource={scope:'engine',path:[source,key]};
}

/** Project transient state fields for the current scenario without changing the model. */
export function projectTransientInitialFields(schemaNode,scenario,formulation){
  const declarations=scenario?.transientInitialFieldsByFormulation?.[formulation];
  if(!Array.isArray(declarations))return schemaNode;
  const result=structuredClone(schemaNode);
  result.properties={};
  showDefault(result,{});
  for(const field of declarations){
    if(typeof field.id!=='string'||!field.id||!Number.isInteger(field.components)||field.components<1||field.components>3||typeof field.unit!=='string'||!field.unit)
      throw new Error('Transient initial field metadata is invalid.');
    if(Object.hasOwn(result.properties,field.id))throw new Error('Transient initial field metadata contains duplicate names.');
    const quantity={type:'object',additionalProperties:false,properties:{expression:{type:'string',minLength:1,maxLength:512},unit:{const:field.unit}},required:['expression','unit']};
    const row={type:'array',title:field.id,minItems:field.components,maxItems:field.components,items:quantity};
    showDefault(row,Array.from({length:field.components},()=>({expression:'0',unit:field.unit})));
    result.properties[field.id]=row;
  }
  return result;
}

export function projectSettingsSchema({model,path,schema,getSchema,scenario,scenarioPackage}){
  const profileId=model?.scenario?.profileId,catalog=schema['x-fem-capabilities'];
  if(path?.[0]!=='model')return getSchema(path);
  if(path[1]==='physics'&&path.length===2){
    const root=structuredClone(getSchema(path)),field=root?.properties?.formulation;
    const choices=catalog.study.discretizationChoicesByProfile?.[profileId];
    if(field&&Array.isArray(choices)){
      field.enum=choices.map(choice=>choice.value);
      field.title||='Field formulation';
      presentation(field).payload.widget={type:'valueControl',settings:{choiceLabels:Object.fromEntries(choices.map(choice=>[choice.value,choice.label]))}};
      showDefault(field,model.model?.physics?.formulation);
    }
    return root;
  }
  if(path[1]==='physics'&&typeof path[2]==='string'){
    const rootPath=path.slice(0,3),condition=at(model,rootPath);
    const physics=schema.$defs?.femProfiles?.[profileId]?.['x-fem-physics'];
    if(physics?.featureHandlingByType?.[condition?.type]==='domainSource'){
      const root=structuredClone(getSchema(rootPath));
      const values=root?.properties?.values;
      const formulation=model?.model?.physics?.formulation;
      const defaults=physics.boundaryDefaultsByFormulation?.[formulation]?.[condition.type]?.values;
      if(values?.items?.properties?.unit && Array.isArray(defaults)){
        const units=[...new Set(defaults.map(item=>item?.unit).filter(unit=>typeof unit==='string'&&unit))];
        if(units.length)values.items.properties.unit.enum=units;
      }
      const layout=physics.domainSourceLayoutsByType?.[condition.type]||physics.domainSourceLayout;
      const labels=layout?.labelsByFormulation?.[formulation]||layout?.componentLabels;
      if(values&&Array.isArray(labels)&&Array.isArray(defaults)&&labels.length===defaults.length){
        const ui=presentation(values);
        ui.payload.widget||={type:'quantityVector',settings:{}};
        ui.payload.widget.settings||={};
        ui.payload.widget.settings.componentLabels=[...labels];
      }
      return path.length===3?root:getSchema(path);
    }
    const layout=physics?.boundaryFieldLayouts?.[condition?.type];
    if(layout){
      const root=structuredClone(getSchema(rootPath)),fields=root?.properties;
      if(fields?.fieldValues){
        const ui=presentation(fields.fieldValues);
        ui.payload.widget||={type:'quantityVector',settings:{}};
        ui.payload.widget.settings||={};
        ui.payload.widget.settings.componentLabels=[...layout.componentLabels];
        (ui.payload.presentation||={}).optionalToggleLabel='Specify field components';
        const defaults=physics.boundaryDefaultsByFormulation?.[model.model.physics.formulation]?.[condition.type]?.fieldValues;
        if(defaults)fields.fieldValues.default=structuredClone(defaults);
      }
      if(layout.zeroScalarOnly&&fields?.value)fields.value.title='scalar value (zero only)';
      if(path.length===3)return root;
      if(path.length===4&&path[3]==='fieldValues')return fields.fieldValues;
      return getSchema(path);
    }
  }
  if(path[1]==='materials'&&Number.isInteger(path[2])){
    const root=structuredClone(getSchema(path.slice(0,3)));
    for(const field of materialPropertyDescriptors(scenario,root)){
      root.properties[field.key]||=structuredClone(field.schema);
      root.properties[field.key].default=structuredClone(field.default);
    }
    return path.length===3?root:at(root,path.slice(3).flatMap(key=>['properties',key]))||getSchema(path);
  }
  if(path[1]==='results'&&Number.isInteger(path[2])){
    const rootPath=path.slice(0,3),result=at(model,rootPath);
    if(result?.type==='plot.sweep'&&Array.isArray(result.datasets)){
      const root=structuredClone(getSchema(rootPath));
      if(root.properties.variant)showDefault(root.properties.variant,'standard');
      const dataset=result.datasets[0];
      const sourceUnit=dataset=>dataset?.source?.type==='study'
        ?(dataset.xColumn==='t'&&model.model.study?.some(study=>study.id===dataset.source?.studyId&&study.type==='transient')?'s':model.model.parameters?.find(item=>item.symbol===dataset.xColumn)?.unit??'1')
        :dataset?.source?.columnUnits?.[dataset?.xColumn]??'1';
      const axisUnit=dataset?.xUnit??sourceUnit(dataset);
      for(const key of ['xMin','xMax']){
        const bound=root.properties.axes?.properties?.[key];
        if(bound?.default)bound.default.unit=axisUnit;
      }
      // Resolve each existing dataset's source with the public Model API.
      // These view-only positional schemas supply row-specific defaults and
      // variants; they do not make the underlying homogeneous rows fixed.
      const datasetItemSchema=index=>{
        const dataset=result.datasets[index];
        if(!dataset)return getSchema([...rootPath,'datasets',index]);
        const itemPath=[...rootPath,'datasets',index],item=structuredClone(getSchema(itemPath));
        if(dataset.source&&item.properties?.source){
          item.properties.source=structuredClone(getSchema([...itemPath,'source']));
          const ui=presentation(item.properties.source);
          ui.payload.widget={type:'femCsvSourceUnits',settings:{sourceMode:true,studies:(model.model.study||[])
            .filter(study=>['frequencyDomain','transient'].includes(study.type))
            .map(study=>({id:study.id,name:study.name||study.id}))}};
        }
        if(item.properties?.xUnit)showDefault(item.properties.xUnit,sourceUnit(dataset));
        return item;
      };
      const seriesItemSchema=index=>{
        const series=result.series?.[index];
        if(!series)return getSchema([...rootPath,'series',index]);
        const item=structuredClone(getSchema([...rootPath,'series',index]));
        const variable=model.model.variables?.find(entry=>entry.symbol===series.column||entry.symbol+'_re'===series.column||entry.symbol+'_im'===series.column);
        const unit=dataset?.source?.type==='study'?variable?.unit:dataset?.source?.columnUnits?.[series.column];
        if(item.properties?.unit)showDefault(item.properties.unit,unit??'1');
        return item;
      };
      root.properties.datasets.prefixItems=result.datasets.map((_,index)=>datasetItemSchema(index));
      root.properties.datasets['x-fullmeta-projected-item-schemas']=true;
      root.properties.series.prefixItems=(result.series||[]).map((_,index)=>seriesItemSchema(index));
      root.properties.series['x-fullmeta-projected-item-schemas']=true;
      if(path.length===3)return root;
      if(path[3]==='datasets'&&path.length===4)return root.properties.datasets;
      if(path[3]==='datasets'&&Number.isInteger(path[4])){
        const item=datasetItemSchema(path[4]);
        return path.length===5?item:at(item,path.slice(5).flatMap(key=>['properties',key]))||getSchema(path);
      }
      if(path[3]==='series'&&Number.isInteger(path[4])){
        const item=seriesItemSchema(path[4]);
        return path.length===5?item:at(item,path.slice(5).flatMap(key=>['properties',key]))||getSchema(path);
      }
      return at(root,path.slice(3).flatMap(key=>['properties',key]))||getSchema(path);
    }
  }
  if(path[1]==='study'&&Number.isInteger(path[2])){
    const rootPath=path.slice(0,3),study=at(model,rootPath),profile=catalog.study.solverSettingsByProfile[profileId];
    const choices=catalog.study.discretizationChoicesByProfile?.[profileId];
    if(!study||!profile||!choices)return getSchema(path);
    const root=structuredClone(getSchema(rootPath)),properties=root.properties;
    if(!properties?.discretization?.properties)return getSchema(path);
    projectScenarioStudyProperties(properties,scenario,study);
    if(properties.sensitivity){
      const enabled=study.type==='stationary'&&!!scenario?.studyFingerprint?.studyProperties?.sensitivity;
      const ui=presentation(properties.sensitivity);
      (ui.payload.presentation||={}).hidden=!enabled&&study.sensitivity===undefined;
      const options=model.model.variables?.map(row=>row.symbol).filter(Boolean)||[];
      if(enabled&&options.length)properties.sensitivity.properties.objective.enum=options;
    }
    const physics=model.model.physics?.id===study.physicsId?model.model.physics:null;
    const formulation=study.discretization?.fieldFormulation??physics?.formulation??profile.defaults.fieldFormulation;
    projectRigidContactSettings({properties,schema,scenarioPackage,profileId,study,formulation});
    const longitudinal=declaresLongitudinalWavenumber(scenarioPackage,study.type,formulation);
    const useLongitudinalField=properties.useLongitudinalWavenumber;
    if(useLongitudinalField){
      const ui=presentation(useLongitudinalField);
      ui.payload.presentation||={};
      if(longitudinal){
        delete ui.payload.presentation.hidden;
        const legacyEnabled=Object.hasOwn(study,'longitudinalWavenumber');
        showDefault(useLongitudinalField,study.useLongitudinalWavenumber??legacyEnabled);
      }else ui.payload.presentation.hidden=true;
    }
    const longitudinalField=properties.longitudinalWavenumber;
    if(longitudinalField){
      const ui=presentation(longitudinalField);
      ui.payload.presentation||={};
      if(longitudinal){
        delete ui.payload.presentation.hidden;
        ui.payload.presentation.hiddenWhenSiblingPropertyEquals={property:'useLongitudinalWavenumber',value:false};
      }else ui.payload.presentation.hidden=true;
    }
    if(study.type==='transient'&&properties.initialFields)
      properties.initialFields=projectTransientInitialFields(properties.initialFields,scenario,formulation);
    const order=study.discretization?.elementOrder??profile.defaults.elementOrder;
    const eligible=profile.fieldFormulationsFromPhysics?choices.filter(choice=>choice.value===physics?.formulation):choices;
    const discretization=properties.discretization,fields=discretization.properties;
    fields.fieldFormulation.enum=eligible.map(choice=>choice.value);
    presentation(fields.fieldFormulation).payload.widget={type:'valueControl',settings:{choiceLabels:Object.fromEntries(eligible.map(choice=>[choice.value,choice.label]))}};
    fields.elementOrder.enum=(catalog.mesh.fieldFormulations?.[formulation]?.elementOrders||[]).filter(order=>catalog.mesh.elementOrdersByProfile[profileId]?.includes(order));
    for(const [key,field]of Object.entries(fields))bindChoices(field,'studyDiscretizationChoices',key);
    discretization.default={fieldFormulation:physics?.formulation??profile.defaults.fieldFormulation,elementOrder:profile.defaults.elementOrder};
    const studyType=scenario?.studyType;
    const supported=scenario?.supportedStudyTypes;
    if(Array.isArray(supported)&&supported.length)properties.type.enum=[...supported];
    else if(['stationary','frequencyDomain'].includes(studyType))properties.type.enum=[studyType];
    const solver=properties.solver?.properties;
    if(solver){
      const resolved=solverDisplayValues(model,study,catalog,{fieldFormulation:formulation,elementOrder:order});
      showDefault(properties.solver,resolved.values);
      for(const [key,field]of Object.entries(solver)){
        field.enum=structuredClone(resolved.options[key]);showDefault(field,resolved.values[key]);bindChoices(field,'studySolverChoices',key);
      }
    }
    if(path[3]==='initialFields'){
      let projected=properties.initialFields;
      for(const key of path.slice(4)){
        projected=Number.isInteger(key)?projected?.prefixItems?.[key]??projected?.items:projected?.properties?.[key];
        if(!projected)return getSchema(path);
      }
      return projected;
    }
    return path.length===3?root:at(root,path.slice(3).flatMap(key=>['properties',key]))||getSchema(path);
  }
  if(path[1]==='mesh'&&(path.length===2||['elementFamily','gmsh'].includes(path[2]))){
    const root=structuredClone(getSchema(['model','mesh']));
    const family=catalog.mesh.familyByDimension[model.scenario.dimension];
    if(family&&root.properties?.elementFamily)root.properties.elementFamily.enum=[family];
    const order=root.properties?.gmsh?.properties?.elementOrder;
    if(order)order.enum=[1];
    return path.length===2?root:at(root,path.slice(2).flatMap(key=>['properties',key]))||getSchema(path);
  }
  return getSchema(path);
}

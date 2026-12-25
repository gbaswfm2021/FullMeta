import { evaluatePointwiseFields, getCoreUnit, inspectExpression } from './runtime/core-api.js';

const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const fail=(path,message)=>{throw new Error(`${path}: ${message}`);};
const finite=(value,path)=>{if(typeof value!=='number'||!Number.isFinite(value))fail(path,'expected a finite number.');return value;};

function studyFieldAvailable(field,study) {
  return Array.isArray(field.studyTypes) && field.studyTypes.includes(study?.type)
    && (!field.requiresPrescribedLongitudinalWavenumber
      || (study.useLongitudinalWavenumber ?? Object.hasOwn(study,'longitudinalWavenumber')));
}

export function resultQuantityDescriptors(model,modelSchema) {
  const scenario=modelSchema?.$defs?.femProfiles?.[model?.scenario?.profileId]?.['x-fem-scenario'];
  const catalog=scenario?.fields?.formulations?.[model?.model?.physics?.formulation];
  if(!catalog)throw new Error('The active FEM formulation has no result field catalog.');
  const dimension=model.scenario.dimension, sources=scenario.fields.plotSources||[];
  const studies=Array.isArray(model?.model?.study)?model.model.study:[];
  const studyTypes=new Set(studies.map(study=>study?.type));
  const bySymbol=new Map();
  for(const key of ['fieldVariables','derivedFieldVariables'])for(const field of catalog[key]||[]){
      if(bySymbol.has(field.symbol))continue;
      if(Array.isArray(field.studyTypes)&&!field.studyTypes.some(type=>studyTypes.has(type)))continue;
      if(field.zeroInDimensions?.includes(dimension)
        &&!(Array.isArray(field.studyTypes)&&field.studyTypes.some(type=>studyTypes.has(type))))continue;
      bySymbol.set(field.symbol,{...structuredClone(field),source:'field',role:key==='fieldVariables'?'primary':'derived'});
  }
  for(const field of catalog.studyResultFields||[]){
    if(bySymbol.has(field.symbol))continue;
    if(!studies.some(study=>studyFieldAvailable(field,study)))continue;
    bySymbol.set(field.symbol,{...structuredClone(field),source:'field',role:field.role==='primary'?'primary':'derived'});
  }
  const fields=[...bySymbol.values()];
  if(sources.includes('pointwise'))fields.push(...(model.model.pointwiseVariables||[]).map(field=>({...structuredClone(field),source:'pointwise'})));
  if(sources.includes('material'))fields.push(...(scenario.materials?.properties||[]).filter(field=>field.plottable===true).map(field=>({...structuredClone(field),source:'material'})));
  return fields;
}

export function checkedFieldArtifactUrl(value) {
  if(typeof value!=='string'||!value.startsWith('/api/kernel/artifact?'))throw new Error('Field data must use the checked artifact route.');
  const url=new URL(value,'http://fullmeta.invalid');
  const path=url.searchParams.get('path');
  if(url.pathname!=='/api/kernel/artifact'||url.hash||url.searchParams.getAll('path').length!==1||[...url.searchParams.keys()].some(key=>key!=='path')||!path||/[\\:\0]/.test(path)||path.split('/').some(part=>!part||part==='.'||part==='..'))
    throw new Error('Field artifact URL has an invalid workspace path.');
  return url.pathname+url.search;
}

function unitScale(actual,expected,path) {
  let source,target;
  try{source=getCoreUnit(actual);target=getCoreUnit(expected);}catch(error){fail(path,error.message);}
  if(source.dimension.some((value,index)=>Math.abs(value-target.dimension[index])>1e-10))fail(path,`unit ${actual} is incompatible with ${expected}.`);
  return source.scale/target.scale;
}

function samples(field,count,unit,path,width) {
  if(!object(field)||!Array.isArray(field.real)||field.real.length!==count)fail(path,`expected ${count} real samples.`);
  const scale=unitScale(field.unit,unit,path), imaginary=Object.hasOwn(field,'imag')?field.imag:field.imaginary;
  if(imaginary!==undefined&&(!Array.isArray(imaginary)||imaginary.length!==count))fail(path,`expected ${count} imaginary samples.`);
  const read=(values,label)=>field.real.map((_,index)=>{
    if(width!==undefined){
      const row=values===undefined?Array(width).fill(0):values[index];
      if(!Array.isArray(row)||row.length!==width)fail(`${path}.${label}[${index}]`,`expected ${width} local-node samples.`);
      return row.map((value,local)=>finite(finite(value,`${path}.${label}[${index}][${local}]`)*scale,path));
    }
    return finite(finite(values===undefined?0:values[index],`${path}.${label}[${index}]`)*scale,path);
  });
  return {...structuredClone(field),unit,real:read(field.real,'real'),imag:read(imaginary,'imag')};
}

/** Normalize native data for display, without changing the artifact or project. */
export function normalizeFieldArtifact(raw,{model,modelSchema,action,resolved={},artifactPath='field artifact'}={}) {
  if(!object(raw))fail(artifactPath,'expected a field object.');
  const hasTets=Array.isArray(raw.tetrahedra)&&raw.tetrahedra.length>0;
  const hasTriangles=Array.isArray(raw.triangles)&&raw.triangles.length>0;
  const inferredDimension=hasTets===hasTriangles?null:hasTets?3:2;
  const dimension=Object.hasOwn(raw,'dimension')?raw.dimension:inferredDimension;
  if(![2,3].includes(dimension)||dimension!==model?.scenario?.dimension||dimension===2&&hasTets||dimension===3&&!hasTets)
    fail(artifactPath,'field topology and model dimension disagree or are ambiguous.');
  if(!Array.isArray(raw.nodes)||raw.nodes.length<dimension+1)fail(artifactPath,'field has no usable mesh nodes.');
  // Native triangular fields also use the mesher's [x,y,0] representation.
  // Validate the full frame before projecting it to the two display axes.
  const coordinateWidth=raw.coordinateOrder?.length??raw.nodes[0]?.length;
  if(coordinateWidth!==dimension&&!(dimension===2&&coordinateWidth===3))fail(artifactPath,'invalid coordinate width.');
  const frameAxes=['x','y','z'].slice(0,coordinateWidth),axes=frameAxes.slice(0,dimension);
  const order=raw.coordinateOrder??frameAxes,origin=raw.origin??Array(coordinateWidth).fill(0);
  if(!Array.isArray(order)||order.length!==coordinateWidth||new Set(order).size!==coordinateWidth||frameAxes.some(axis=>!order.includes(axis)))fail(artifactPath,'invalid coordinate order.');
  if(!Array.isArray(origin)||origin.length!==coordinateWidth)fail(artifactPath,'invalid coordinate origin.');
  origin.forEach((value,index)=>finite(value,`${artifactPath}.origin[${index}]`));
  const nodes=raw.nodes.map((node,index)=>{
    if(!Array.isArray(node)||node.length!==coordinateWidth)fail(`${artifactPath}.nodes[${index}]`,`expected ${coordinateWidth} coordinates.`);
    node.forEach((value,slot)=>finite(value,`${artifactPath}.nodes[${index}][${slot}]`));
    if(dimension===2&&coordinateWidth===3&&node[order.indexOf('z')]+origin[order.indexOf('z')]!==0)fail(`${artifactPath}.nodes[${index}]`,'two-dimensional field nodes must lie at z=0.');
    return axes.map(axis=>{const slot=order.indexOf(axis);return finite(finite(node[slot],`${artifactPath}.nodes[${index}]`)+origin[slot],artifactPath);});
  });
  const topology=dimension===3?raw.tetrahedra:raw.triangles,width=dimension+1;
  if(!Array.isArray(topology)||!topology.length)fail(artifactPath,'field contains no cells.');
  const cells=topology.map((cell,index)=>{
    const indices=Array.isArray(cell)?cell:cell?.nodes;
    if(!Array.isArray(indices)||indices.length!==width||new Set(indices).size!==width||indices.some(node=>!Number.isInteger(node)||node<0||node>=nodes.length))fail(`${artifactPath}.cells[${index}]`,'invalid node references.');
    return [...indices];
  });
  const cellMaterialTags=topology.map((cell,index)=>{
    if(!object(cell)||cell.materialTag===undefined)return null;
    if(!Number.isSafeInteger(cell.materialTag))fail(`${artifactPath}.cells[${index}].materialTag`,'expected an integer material tag.');
    return cell.materialTag;
  });
  if(raw.studyId!==undefined&&resolved.studyId!==undefined&&raw.studyId!==resolved.studyId)fail(artifactPath,'field belongs to another Study.');
  if(raw.runId!==undefined&&resolved.runId!==undefined&&raw.runId!==resolved.runId)fail(artifactPath,'field belongs to another run.');
  if(resolved.modelFreshness!==undefined&&resolved.modelFreshness!=='current')fail(artifactPath,'field belongs to a stale model snapshot.');
  const studies=Array.isArray(model?.model?.study)?model.model.study:[];
  const selectedStudy=resolved.studyId!==undefined
    ?studies.find(study=>study?.id===resolved.studyId)
    :studies.length===1?studies[0]:undefined;
  const transient=raw.schema==='fullmeta-transient-field/1';
  const eigenfrequency=raw.schema==='fullmeta-eigenfrequency-mode/1';
  const propagationMode=raw.schema==='fullmeta-propagation-mode/1';
  if(transient&&selectedStudy&&selectedStudy.type!=='transient')fail(artifactPath,'time field belongs to a different Study type.');
  if(eigenfrequency&&selectedStudy&&selectedStudy.type!=='eigenfrequency')fail(artifactPath,'eigenmode belongs to a different Study type.');
  if(propagationMode&&selectedStudy&&selectedStudy.type!=='propagationMode')fail(artifactPath,'propagation mode belongs to a different Study type.');
  if(!transient&&selectedStudy?.type==='transient')fail(artifactPath,'transient Study requires a time field artifact.');
  if(!eigenfrequency&&selectedStudy?.type==='eigenfrequency')fail(artifactPath,'eigenfrequency Study requires a mode artifact.');
  if(!propagationMode&&selectedStudy?.type==='propagationMode')fail(artifactPath,'propagation-mode Study requires a mode artifact.');
  let timeSeconds;
  if(transient){
    timeSeconds=finite(raw.timeSeconds,`${artifactPath}.timeSeconds`);
    for(const key of ['caseIndex','sampleIndex']){
      if(!Number.isSafeInteger(raw[key])||raw[key]<0)fail(artifactPath,`invalid ${key}.`);
      if(resolved[key]!==undefined&&raw[key]!==resolved[key])fail(artifactPath,`field ${key} differs from the selected sample.`);
    }
    if(resolved.timeSeconds!==undefined){
      const selected=finite(resolved.timeSeconds,`${artifactPath}.selectedTimeSeconds`);
      if(Math.abs(timeSeconds-selected)>32*Number.EPSILON*Math.max(Number.MIN_VALUE,Math.abs(timeSeconds),Math.abs(selected)))
        fail(artifactPath,'field time differs from the selected sample.');
    }
  }
  let modeIndex,temporalEigenvalue,complexFrequencyHz;
  if(eigenfrequency){
    modeIndex=raw.modeIndex;
    if(!Number.isSafeInteger(modeIndex)||modeIndex<0)fail(artifactPath,'invalid modeIndex.');
    for(const key of ['caseIndex'])if(!Number.isSafeInteger(raw[key])||raw[key]<0)fail(artifactPath,`invalid ${key}.`);
    for(const key of ['realPerSecond','imaginaryPerSecond'])finite(raw.temporalEigenvalue?.[key],`${artifactPath}.temporalEigenvalue.${key}`);
    for(const key of ['realHz','imaginaryHz'])finite(raw.complexFrequencyHz?.[key],`${artifactPath}.complexFrequencyHz.${key}`);
    if(finite(raw.relativeResidual,`${artifactPath}.relativeResidual`)<0)fail(artifactPath,'relativeResidual must be nonnegative.');
    temporalEigenvalue=structuredClone(raw.temporalEigenvalue);complexFrequencyHz=structuredClone(raw.complexFrequencyHz);
    if(resolved.modeIndex!==undefined&&modeIndex!==resolved.modeIndex)fail(artifactPath,'mode differs from the selected eigenmode.');
    if(resolved.caseIndex!==undefined&&raw.caseIndex!==resolved.caseIndex)fail(artifactPath,'case differs from the selected parameter case.');
  }
  let longitudinalWavenumber;
  if(propagationMode){
    modeIndex=raw.modeIndex;
    if(!Number.isSafeInteger(modeIndex)||modeIndex<0)fail(artifactPath,'invalid modeIndex.');
    for(const key of ['caseIndex'])if(!Number.isSafeInteger(raw[key])||raw[key]<0)fail(artifactPath,`invalid ${key}.`);
    for(const key of ['realRadPerMetre','imaginaryRadPerMetre'])finite(raw.longitudinalWavenumber?.[key],`${artifactPath}.longitudinalWavenumber.${key}`);
    if(raw.longitudinalWavenumber?.unit!=='rad/m')fail(artifactPath,'longitudinalWavenumber must use rad/m.');
    if(finite(raw.relativeResidual,`${artifactPath}.relativeResidual`)<0)fail(artifactPath,'relativeResidual must be nonnegative.');
    finite(raw.frequencyHz,`${artifactPath}.frequencyHz`);
    if(raw.frequencyHz<=0)fail(artifactPath,'propagation-mode frequency must be positive.');
    longitudinalWavenumber=structuredClone(raw.longitudinalWavenumber);
    if(resolved.modeIndex!==undefined&&modeIndex!==resolved.modeIndex)fail(artifactPath,'mode differs from the selected propagation mode.');
    if(resolved.caseIndex!==undefined&&raw.caseIndex!==resolved.caseIndex)fail(artifactPath,'case differs from the selected parameter case.');
  }
  const stationary=resolved.stationary===true||selectedStudy?.type==='stationary';
  const frequencyHz=eigenfrequency?undefined:raw.frequencyHz??(raw.frequencyGHz===undefined?undefined:raw.frequencyGHz*1e9);
  if(!transient&&!eigenfrequency&&!stationary&&model?.model?.physics?.frequency&&!(finite(frequencyHz,`${artifactPath}.frequencyHz`)>0))fail(artifactPath,'declared Physics frequency must be positive.');
  if(!transient&&!eigenfrequency&&!propagationMode&&!stationary&&resolved.frequencyGHz!==undefined&&Math.abs(frequencyHz-resolved.frequencyGHz*1e9)>Math.max(1,Math.abs(frequencyHz))*1e-10)fail(artifactPath,'field frequency differs from the selected case.');
  const quantities=resultQuantityDescriptors(model,modelSchema),fields={},cellFields={};
  const catalog=modelSchema.$defs.femProfiles[model.scenario.profileId]['x-fem-scenario'].fields.formulations[model.model.physics.formulation];
  const solverFields=['fieldVariables','derivedFieldVariables','zeroFieldVariables'].flatMap(key=>catalog[key]||[]);
  for(const field of catalog.studyResultFields||[]){
    const available=selectedStudy?studyFieldAvailable(field,selectedStudy):studies.some(study=>studyFieldAvailable(field,study));
    if(available&&!solverFields.some(existing=>existing.symbol===field.symbol))solverFields.push(field);
  }
  if(raw.resultFields!==undefined){
    if(!propagationMode||!Array.isArray(raw.resultFields))fail(`${artifactPath}.resultFields`,'expected a propagation-mode field declaration array.');
    const seen=new Set();
    for(const descriptor of raw.resultFields){
      if(!object(descriptor)||typeof descriptor.symbol!=='string'||!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(descriptor.symbol)
        ||typeof descriptor.unit!=='string'||!descriptor.unit||!['primary','derived'].includes(descriptor.role)||seen.has(descriptor.symbol))
        fail(`${artifactPath}.resultFields`,'contains an invalid or duplicate field declaration.');
      seen.add(descriptor.symbol);
      const existing=quantities.find(quantity=>quantity.symbol===descriptor.symbol)||solverFields.find(field=>field.symbol===descriptor.symbol);
      if(existing)unitScale(descriptor.unit,existing.unit,`${artifactPath}.resultFields.${descriptor.symbol}`);
      const fieldDescriptor={...structuredClone(descriptor),source:'field'};
      if(!solverFields.some(field=>field.symbol===descriptor.symbol))solverFields.push(fieldDescriptor);
      if(!quantities.some(quantity=>quantity.symbol===descriptor.symbol))quantities.push(fieldDescriptor);
      if(!raw.fields?.[descriptor.symbol]&&!raw.cellFields?.[descriptor.symbol])
        fail(`${artifactPath}.resultFields.${descriptor.symbol}`,'declared propagation-mode field has no samples.');
    }
  }
  for(const descriptor of solverFields){
    if(raw.fields?.[descriptor.symbol])fields[descriptor.symbol]=samples(raw.fields[descriptor.symbol],nodes.length,descriptor.unit,`${artifactPath}.fields.${descriptor.symbol}`);
    else if(raw.cellFields?.[descriptor.symbol])cellFields[descriptor.symbol]=samples(raw.cellFields[descriptor.symbol],cells.length,descriptor.unit,`${artifactPath}.cellFields.${descriptor.symbol}`,width);
    else if((catalog.zeroFieldVariables||[]).some(field=>field.symbol===descriptor.symbol)||descriptor.zeroInDimensions?.includes(dimension))
      fields[descriptor.symbol]={unit:descriptor.unit,real:Array(nodes.length).fill(0),imag:Array(nodes.length).fill(0)};
  }
  for(const descriptor of quantities){
    const symbol=descriptor.symbol;
    // Native material samples are SI values keyed by the schema's material
    // symbols; unlike nodal fields they may omit the redundant unit member.
    // An explicitly supplied unit must still pass dimensional validation.
    if(descriptor.source==='material'&&raw.materialFieldsByCell?.[symbol])cellFields[symbol]=samples({unit:descriptor.unit,...raw.materialFieldsByCell[symbol]},cells.length,descriptor.unit,`${artifactPath}.materialFieldsByCell.${symbol}`,width);
  }
  const requested=quantities.find(quantity=>quantity.symbol===action?.quantity?.component);
  if(!requested)fail(artifactPath,'requested component is unavailable for this formulation.');
  if(requested.source==='pointwise'||quantities.some(quantity=>quantity.source==='pointwise')&&resolved.fieldEvaluation){
    const evaluation=resolved.fieldEvaluation;
    if(!Array.isArray(evaluation?.definitions)||!object(evaluation.parameters))fail(artifactPath,'saved pointwise definitions and parameter values are missing.');
    let parameters=evaluation.parameters;
    if(transient){
      if(Object.hasOwn(parameters,'t'))fail(artifactPath,'saved parameter t conflicts with transient time.');
      for(const definition of evaluation.definitions){
        let symbols;
        try{symbols=inspectExpression(definition.expression).symbols;}catch(error){fail(artifactPath,error.message);}
        if(symbols.some(symbol=>['freq','frequency','omega'].includes(symbol)))fail(artifactPath,'frequency symbols cannot be used in a transient pointwise expression.');
      }
      parameters={...parameters,t:timeSeconds};
    }
    const result=evaluatePointwiseFields({definitions:evaluation.definitions,parameters,frequencyHz:frequencyHz??0,nodes,fields,cells,materialFieldsByCell:cellFields});
    for(const descriptor of quantities.filter(quantity=>quantity.source==='pointwise')){
      if(result.fields[descriptor.symbol])fields[descriptor.symbol]=samples({...result.fields[descriptor.symbol],unit:descriptor.unit},nodes.length,descriptor.unit,`${artifactPath}.pointwise.${descriptor.symbol}`);
      if(result.cellFields[descriptor.symbol])cellFields[descriptor.symbol]=samples({...result.cellFields[descriptor.symbol],unit:descriptor.unit},cells.length,descriptor.unit,`${artifactPath}.pointwiseCells.${descriptor.symbol}`,width);
    }
  }
  if(!fields[requested.symbol]&&!cellFields[requested.symbol])fail(artifactPath,`requested component ${requested.symbol} has no samples.`);
  if(!['real','imaginary','magnitude'].includes(action.quantity.part))fail(artifactPath,'unsupported complex field part.');
  const availableQuantities=quantities.filter(quantity=>fields[quantity.symbol]||cellFields[quantity.symbol]);
  const solver = [resolved.solver, raw.solver].find(value => typeof value === 'string' && value.trim());
  const relativeResidual = [raw.relativeResidual, resolved.relativeResidual].find(value => Number.isFinite(value) && value >= 0);
  const solverRecord=object(raw.solver)?raw.solver:{};
  const solverBackend=solver||[solverRecord.backend,resolved.solverBackend].find(value=>typeof value==='string'&&value.trim());
  const solverMetadata={};
  for(const key of ['ordering','threads','constitutiveQuadrature']){
    const value=solverRecord[key];
    if(typeof value==='string'&&value.trim())solverMetadata[key]=value.trim();
    else if(key==='threads'&&Number.isSafeInteger(value)&&value>0)solverMetadata[key]=value;
  }
  const unknowns=solverRecord.unknowns??raw.unknowns;
  if(unknowns!==undefined&&(!Number.isSafeInteger(unknowns)||unknowns<0))fail(`${artifactPath}.solver.unknowns`,'expected a nonnegative integer.');
  const residual=solverRecord.residual??raw.linearSolveResidual;
  if(residual!==undefined&&(!Number.isFinite(residual)||residual<0))fail(`${artifactPath}.solver.residual`,'expected a nonnegative finite number.');
  const discretizationSource=raw.discretization??resolved.discretization??selectedStudy?.discretization;
  let discretization;
  if(object(discretizationSource)){
    discretization={};
    if(typeof discretizationSource.fieldFormulation==='string')discretization.fieldFormulation=discretizationSource.fieldFormulation;
    if(Number.isSafeInteger(discretizationSource.elementOrder)&&discretizationSource.elementOrder>0)discretization.elementOrder=discretizationSource.elementOrder;
    if(!Object.keys(discretization).length)discretization=undefined;
  }
  return {dimension,nodes,cells,cellMaterialTags,fields,cellFields,quantities:availableQuantities,quantity:structuredClone(action.quantity),unit:requested.unit,
    stationary,...(transient?{transient:true,timeSeconds,caseIndex:raw.caseIndex,sampleIndex:raw.sampleIndex}:eigenfrequency?{eigenfrequency:true,caseIndex:raw.caseIndex,modeIndex,temporalEigenvalue,complexFrequencyHz}:propagationMode?{propagationMode:true,caseIndex:raw.caseIndex,modeIndex,frequencyHz,longitudinalWavenumber}:!stationary?{frequencyHz,frequencyGHz:frequencyHz/1e9}:{}),runId:resolved.runId,studyId:resolved.studyId,artifactPath,
    ...(solverBackend ? {solver: solverBackend.trim()} : {}),...(Object.keys(solverMetadata).length?{solverMetadata}:{}),
    ...(discretization?{discretization}:{}),...(unknowns===undefined?{}:{unknowns}),...(residual===undefined?{}:{linearSolveResidual:residual}),
    ...(relativeResidual === undefined ? {} : {relativeResidual})};
}

export function createApplicationResultAdapters({resolveArtifact,modelSchema}) {
  return {forModel(model){
    const quantities=resultQuantityDescriptors(model,modelSchema);
    return {quantities,isFieldAction:action=>action?.type==='field',pointLabel(state,{formatFrequency}={}){
      return state?.transient?`${state.timeSeconds} s`:state?.eigenfrequency?`Mode ${state.modeIndex+1} · s = ${state.temporalEigenvalue.realPerSecond} + ${state.temporalEigenvalue.imaginaryPerSecond}i 1/s`:state?.propagationMode?`Mode ${state.modeIndex+1} · k_z = ${state.longitudinalWavenumber.realRadPerMetre} + ${state.longitudinalWavenumber.imaginaryRadPerMetre}i rad/m at ${state.frequencyHz} Hz`:state?.stationary?'Stationary':typeof formatFrequency==='function'?formatFrequency(state?.frequencyGHz):`${state?.frequencyGHz} GHz`;
    },normalizeField:(raw,options)=>normalizeFieldArtifact(raw,{...options,model,modelSchema}),async loadField(resolved,action){
      if(typeof resolveArtifact!=='function')throw new Error('Checked artifact access is unavailable.');
      const url=checkedFieldArtifactUrl(resolved.url);const raw=await resolveArtifact(url);
      return normalizeFieldArtifact(raw,{model,modelSchema,action,resolved,artifactPath:resolved.path||url});
    }};
  }};
}

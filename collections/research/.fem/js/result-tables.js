import { getCoreUnit } from './runtime/core-api.js';
import { createTableData, resolveTableSelection } from '@fullmeta/module/shared/tables/data.js';
import { parseNumericCsv } from "@fullmeta/core/data/numeric-csv.js";
import {engineeringFrequencyUnit,frequencyDisplayScale} from './result-fields.js';

export { parseNumericCsv } from "@fullmeta/core/data/numeric-csv.js";

const fail=(path,message)=>{throw new Error(`${path}: ${message}`);};
const owns=(value,key)=>Object.hasOwn(value||{},key);
const finite=(value,path)=>{if(typeof value!=='number'||!Number.isFinite(value))fail(path,'expected a finite numeric sample.');return value;};
// Older GHz CSV results use eight decimals, allowing up to 5 Hz rounding.
const coordinateTolerance=(key,value)=>key==='t'?Math.max(1e-18,Math.abs(value)*1e-10):Math.max(1,Math.abs(value))*1e-10+(key==='frequency_GHz'?5:0);

export function resultUnit(value){
  // Plot display scales only. Stored transient coordinates remain in SI seconds.
  const timeScales = {fs:1e-15,ps:1e-12,ns:1e-9,us:1e-6,min:60,h:3600};
  if (Object.hasOwn(timeScales,value)) return {...getCoreUnit('s'),scale:timeScales[value]};
  const scale=frequencyDisplayScale(value);
  if(scale!==undefined)return {...getCoreUnit('Hz'),scale};
  return getCoreUnit(value);
}
function unit(value,path){try{return resultUnit(value);}catch(error){fail(path,error.message);}}
function compatible(left,right,path){if(left.dimension.some((value,index)=>Math.abs(value-right.dimension[index])>1e-10))fail(path,'source and display units are incompatible.');}

export function studyResultColumnUnits(model, dataset, resultPlans) {
  if (dataset.source?.type !== 'study') return {};
  const study = model?.model?.study?.find(entry => entry.id === dataset.source.studyId);
  if (!['frequencyDomain', 'stationary'].includes(study?.type)) return {};
  const formulation = study.discretization?.fieldFormulation ?? model.model.physics?.formulation;
  return Object.fromEntries((resultPlans?.[formulation]?.csv || [])
    .filter(column => typeof column.unit === 'string')
    .map(column => [column.header, column.unit]));
}

export function studyResultSeriesChoices(model, recipe, scenario, resultPlans) {
  const variables = model?.model?.variables || [];
  const symbols = new Set(variables.map(variable => variable.symbol));
  const columnUnits = (recipe?.datasets || []).map(dataset => studyResultColumnUnits(model, dataset, resultPlans));
  const measures = (scenario?.sweepResultQuantities || []).flatMap(symbol => {
    const unit = columnUnits[0]?.[symbol];
    return unit && !symbols.has(symbol) && columnUnits.every(units => units[symbol] === unit)
      ? [{symbol, unit, description: 'Solver output'}] : [];
  });
  return [...variables, ...measures];
}

/** Keep rows in SI and attach display scales shared by the plot and table. */
export function prepareResultDataset(text,dataset,action,model,{solverColumnUnits={}}={}) {
  const path=dataset.path||dataset.url||dataset.id||'result dataset';
  const parsed=parseNumericCsv(text,path),rows=parsed.rows.map(row=>({...row}));
  const series=Array.isArray(action.series)?action.series:[];
  const file=dataset.source?.type==='file',sourceUnits=dataset.source?.columnUnits||{};
  for(const key of Object.keys(sourceUnits))if(!parsed.headers.includes(key))fail(path,`source unit column ${key} is not a literal CSV header.`);
  const declaredSeriesUnit=key=>series.find(item=>item.column===key)?.unit;
  const sourceUnit=key=>{
    if(owns(sourceUnits,key))return sourceUnits[key];
    if(key==='frequency_Hz')return 'Hz';
    if(key==='frequency_GHz')return 'GHz';
    if(file)return (key===dataset.xColumn?dataset.xUnit:undefined)||declaredSeriesUnit(key)||'1';
    const coordinateUnit=dataset.tabularMetadata?.columns?.find(column=>column.key===key)?.unit;
    const storedUnits=dataset.storedVariableUnits;
    const globalKey=key.endsWith('_re')||key.endsWith('_im')?key.slice(0,-3):key;
    return coordinateUnit??(owns(solverColumnUnits,key)?solverColumnUnits[key]:undefined)
      ??(owns(storedUnits,key)?storedUnits[key]:undefined)??(owns(storedUnits,globalKey)?storedUnits[globalKey]:undefined)??'1';
  };
  const coordinateColumns = new Set(dataset.tabularMetadata?.columns?.map(column => column.key));
  const columns=parsed.headers.map(key=>{
    const actual=sourceUnit(key),actualUnit=unit(actual,`${path}.${key}`);
    const display=key===dataset.xColumn?dataset.xUnit||actual:declaredSeriesUnit(key)||actual;
    const displayUnit=unit(display,`${path}.${key}`);compatible(actualUnit,displayUnit,`${path}.${key}`);
    const rawUnit = file || key === 'frequency_Hz' || key === 'frequency_GHz'
      || (owns(solverColumnUnits, key) && !coordinateColumns.has(key));
    const inputScale = rawUnit ? actualUnit.scale : 1;
    for(const row of rows)row[key]=finite(row[key]*inputScale,`${path}.${key}`);
    return {key,label:key,unit:display,displayScale:displayUnit.scale,role:key===dataset.xColumn||dataset.parameterColumns?.includes(key)?'parameter':'value'};
  });
  const metadata=dataset.tabularMetadata;
  if(metadata?.coordinates){
    if(metadata.coordinates.length!==rows.length)fail(path,'CSV row count differs from the checked Study case count.');
    rows.forEach((row,index)=>{
      const expected=metadata.coordinates[index].frequencyHz;
      if(expected!==undefined)for(const key of ['frequency_Hz','frequency_GHz'])if(owns(row,key)){
        const frequency=finite(expected,path);
        if(Math.abs(row[key]-frequency)>coordinateTolerance(key,frequency))fail(path,`CSV frequency differs from saved case ${index}.`);
        // Preserve the checked case's full precision for plots and filters.
        row[key]=frequency;
      }
    });
    for(const descriptor of metadata.columns||[]){
      const actual=unit(descriptor.unit,`${path}.${descriptor.key}`),display=descriptor.key===dataset.xColumn?dataset.xUnit||descriptor.unit:descriptor.unit;
      const displayUnit=unit(display,`${path}.${descriptor.key}`);compatible(actual,displayUnit,`${path}.${descriptor.key}`);
      rows.forEach((row,index)=>{
        const value=finite(metadata.coordinates[index].values?.[descriptor.key],`${path}: saved case ${index}`);
        if(owns(row,descriptor.key)&&Math.abs(row[descriptor.key]-value)>coordinateTolerance(descriptor.key,value))fail(path,`CSV parameter ${descriptor.key} differs from saved case ${index}.`);
        row[descriptor.key]=value;
      });
      const column={...structuredClone(descriptor),unit:display,displayScale:displayUnit.scale,role:'parameter'};
      const existing=columns.findIndex(value=>value.key===column.key);if(existing<0)columns.push(column);else columns[existing]=column;
    }
  }
  // Choose one display unit for a frequency axis, preserving explicit choices.
  if(!dataset.xUnit){
    const x=columns.find(column=>column.key===dataset.xColumn);
    if(x){
      const dimension=unit(x.unit,path).dimension,frequencyDimension=unit('Hz',path).dimension;
      if(dimension.every((value,index)=>value===frequencyDimension[index])){
        const magnitude=rows.reduce((largest,row)=>Math.max(largest,Math.abs(row[x.key]||0)),0);
        const display=engineeringFrequencyUnit(magnitude);
        x.unit=display.unit;x.displayScale=display.scale;
      }
    }
  }
  if(action.variant==='complex'){
    for(const item of series){
      const base=item.column.replace(/_(re|im)$/,'');
      const re=columns.find(c=>c.key===base+'_re'),im=columns.find(c=>c.key===base+'_im');
      if(!re||!im)fail(path,'Complex plot needs both '+base+'_re and '+base+'_im. Choose a complex variable or use the standard plot.');
      compatible(unit(re.unit,path),unit(im.unit,path),path);
      if(!columns.some(c=>c.key===base)){
        columns.push({...re,key:base,label:base,role:'value'});
        for(const row of rows)row[base]=row[re.key];
      }
    }
  }
  for(const item of series){
    let column=columns.find(column=>column.key===item.column);
    if(!column&&!file&&owns(dataset.storedVariableExpressions,item.column)&&parsed.headers.includes(item.column+'_re')){
      const source=columns.find(column=>column.key===item.column+'_re');
      column={...source,key:item.column,label:item.column,role:'value'};columns.push(column);
      for(const row of rows)row[item.column]=row[item.column+'_re'];
    }
    if(!column)fail(path,`declared series column ${item.column} is missing.`);
    if(item.unit){compatible(unit(column.unit,path),unit(item.unit,path),`${path}.${item.column}`);if(column.key!==dataset.xColumn){column.unit=item.unit;column.displayScale=unit(item.unit,path).scale;}}
  }
  if(!columns.some(column=>column.key===dataset.xColumn))fail(path,`declared X column ${dataset.xColumn} is missing; no checked mapping is available.`);
  for(const key of action.tableColumns||[])if(!columns.some(column=>column.key===key))fail(path,`declared table column ${key} is missing.`);
  const table=createTableData({id:dataset.id,name:dataset.name,rows,columns,defaultXColumn:dataset.xColumn});
  const selection=resolveTableSelection(table,{xColumn:dataset.xColumn,filters:dataset.filters||{}},{mode:'slice',unavailable:'error'});
  if(selection.error)fail(path,selection.error);
  const selected=rows.filter(row=>Object.entries(selection.filters).every(([key,value])=>row[key]===value));
  if(!selected.length)fail(path,'no rows match the selected parameters.');
  const study=(model?.model?.study||[]).find(study=>study.id===dataset.source?.studyId);
  const axis=study?.parameterSweep?.parameters?.find(axis=>axis.parameter===dataset.xColumn);
  if(axis?.values?.type==='linear'&&selected.some((row,index)=>index>0&&row[dataset.xColumn]<selected[index-1][dataset.xColumn]))fail(path,'ordered sweep coordinates are not monotonic.');
  const label=item=>item.name||(file?item.column:item.column.endsWith('_re')?`Re(${item.column.slice(0,-3)})`:item.column.endsWith('_im')?`Im(${item.column.slice(0,-3)})`:owns(dataset.storedVariableExpressions,item.column)?`Re(${item.column})`:item.column);
  return {dataset:structuredClone(dataset),name:dataset.name||dataset.id,style:dataset.style||'solid',series:series.map(item=>({...item,label:label(item)})),table,
    view:{...table,...selection,xColumn:dataset.xColumn,rows:selected},runId:dataset.runId,modelFreshness:dataset.modelFreshness};
}

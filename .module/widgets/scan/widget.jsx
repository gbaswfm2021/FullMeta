import React, { createViewWidget, renderWidgetMarkup } from '../../ui.js';
import {RowMoveControls,collectionCommand,collectionFieldChange} from '../../shared/react/collection-controls.js';
import {rowReorderingAllowed} from '../../shared/row-collection/row-order.js';
import {choiceIdentityToken,sameChoiceIdentity,choiceAvailability} from '../../shared/repeatable-choice/choice-identity.js';
import {scanChoiceLabel,scanChoiceRecords,scanChoiceProviderResult,scanChoiceValue,scanModeForValue,scanModes} from './schema.js';
export {scanModeValue,initialScanValues,applyScanChange,applyScanAction} from './actions.js';
export {scanDesignLabel,renderScanDesignEditor} from './design-editor.js';
export {scanFieldSchema,scanRowConfiguration,scanModes,scanModesForSchema,scanChoiceRecords,scanChoiceProviderResult,scanChoiceValue,scanChoiceLabel,scanFallbackQuantity} from './schema.js';
export {validateScanAnnotation} from './fullmeta-ui-scan-1.schema.js';
const fieldLabel=(schema,fallback='')=>schema?.title||fallback;

/** @param {Record<string, any>} props */
function rowView({value:entry,path,index,rows,schema,context,ui,standalone=false,choiceRecords}) {
  const records=Array.isArray(choiceRecords)?choiceRecords:scanChoiceRecords(context,ui),choiceKey=ui.rowChoiceProperty,valuesKey=ui.rowValuesProperty;
  const choiceSchema=context.resolveSchema(context.schemaProperty(schema,entry,choiceKey))||{},values=entry?.[valuesKey]||{};
  const record=records.find(candidate=>sameChoiceIdentity(scanChoiceValue(candidate,ui),entry?.[choiceKey]));
  const label=record?scanChoiceLabel(context,record,ui):String(entry?.[choiceKey]??fieldLabel(choiceSchema,'Choice'));
  const unit=record?.[ui.sourceUnitProperty||'unit']||values.start?.unit||values.values?.[0]?.unit||'1';
  const available=records.filter(choiceAvailability(rows,row=>row?.[choiceKey],record=>scanChoiceValue(record,ui)).forRow(entry));
  const valuesPath=[...path,valuesKey],modes=scanModes(context,valuesPath,ui),selected=scanModeForValue(modes,values)||modes[0];
  return {label,unit,choiceSchema,choiceKey,values,valuesPath,modes,selected,available,record,ownerPath:standalone?path:path.slice(0,-1)};
}

/** @param {Record<string, any>} props */
export function ScanRowCells(props) {
  const {value:entry,path,index,context,ui,onCommand,standalone=false,schema}=props;
  const row=rowView(props),{label,unit,choiceSchema,choiceKey,values,valuesPath,modes,selected,available,record,ownerPath}=row,labels=ui.labels||{};
  const locked=schema.readOnly===true||ui.readOnly===true,widget=standalone?'scan':'scanTable';
  const act=(action,args,event)=>collectionCommand(onCommand,widget,ownerPath,action,{row:index,...args},event);
  const input=(valuePath,value,aria,type='string',extra={})=><input {...extra} data-setting-path={JSON.stringify(valuePath)} data-setting-type={type} value={value??''} aria-label={aria} disabled={locked} onChange={event=>collectionFieldChange(onCommand,valuePath,event.target.value,type,event)}/>;
  const unitEditor=(quantityPath,quantity,quantitySchema,aria)=>{
    const unitSchema=context.resolveSchema(context.schemaProperty(quantitySchema,quantity,'unit'))||{},units=Array.isArray(unitSchema.enum)?unitSchema.enum:[],selected=quantity?.unit||unit;
    if(!units.length)return <span className="scan-explicit-unit">{selected}</span>;
    return <select className="scan-unit-select" data-setting-path={JSON.stringify([...quantityPath,'unit'])} data-setting-type="string" aria-label={aria} value={selected} disabled={locked} onChange={event=>collectionFieldChange(onCommand,[...quantityPath,'unit'],event.target.value,'string',event)}>{units.includes(selected)?null:<option value={selected}>{selected}</option>}{units.map(value=><option key={value} value={value}>{value}</option>)}</select>;
  };
  let editor=null;
  if(selected?.array){
    const {key,schema:arraySchema}=selected.array,quantities=Array.isArray(values[key])?values[key]:[],item=context.resolveSchema(arraySchema.items)||{},valueLabel=fieldLabel(item,fieldLabel(arraySchema,'Value'));
    editor=<><div className="settings-empty scan-explicit-note">{selected.description}</div><div className="scan-explicit-values">{quantities.map((quantity,valueIndex)=>{
      const valuePath=[...valuesPath,key,valueIndex],aria=context.formatChoiceLabel?.(labels.valueAriaLabelTemplate,{parameter:label,value:valueLabel,index:valueIndex+1,unit:quantity?.unit||unit})||`${label} ${valueLabel} ${valueIndex+1} in ${quantity?.unit||unit}`;
      const remove=context.formatChoiceLabel?.(labels.valueRemoveAriaLabelTemplate,{parameter:label,value:valueLabel,index:valueIndex+1})||`${labels.removeValue||'Remove'} ${label} ${valueLabel} ${valueIndex+1}`;
      return <div className="scan-explicit-value" key={quantity?.id||valueIndex}><label><span>{valueLabel} {valueIndex+1}</span>{input([...valuePath,'expression'],quantity?.expression,aria)}</label>{unitEditor(valuePath,quantity,item,`${label} ${valueLabel} ${valueIndex+1} unit`)}<div className="row-actions">{rowReorderingAllowed(arraySchema)?<RowMoveControls index={valueIndex} length={quantities.length} label={`${label} ${valueLabel} ${valueIndex+1}`} attributes={{'data-row-move-scope':'draft','data-row-move-path':JSON.stringify([...valuesPath,key]),'data-row-move-index':valueIndex}} onMove={(direction,event)=>act('move-value',{value:valueIndex,direction,path:[...valuesPath,key]},event)}/>:null}<button className="button" type="button" data-schema-widget-action="remove-value" data-schema-widget-path={JSON.stringify(ownerPath)} data-schema-widget-row={index} data-schema-widget-value={valueIndex} aria-label={remove} disabled={locked||quantities.length<=Number(arraySchema.minItems??0)} onClick={event=>act('remove-value',{value:valueIndex},event)}>{labels.removeValue||'Remove'}</button></div></div>;
    })}</div><button className="button" type="button" data-schema-widget-action="add-value" data-schema-widget-path={JSON.stringify(ownerPath)} data-schema-widget-row={index} disabled={locked||Number.isInteger(arraySchema.maxItems)&&quantities.length>=arraySchema.maxItems} onClick={event=>act('add-value',{},event)}>{context.formatChoiceLabel?.(labels.addValuesTemplate,{value:valueLabel})||labels.addValues||'Add value'}</button></>;
  }else if(selected?.quantities?.length>=2&&selected.count){
    const [start,end]=selected.quantities,count=selected.count;
    editor=<div className="scan-range">{[start,end].map(({key,schema:field})=>{const text=fieldLabel(field,key),quantity=values[key],endpointUnit=quantity?.unit||unit;return <React.Fragment key={key}><label><span>{text}</span>{input([...valuesPath,key,'expression'],quantity?.expression,`${label} ${text} in ${endpointUnit}`)}</label>{unitEditor([...valuesPath,key],quantity,field,`${label} ${text} unit`)}</React.Fragment>;})}<label><span>{fieldLabel(count.schema,count.key)}</span>{input([...valuesPath,count.key],values[count.key]??2,`${label} ${fieldLabel(count.schema,count.key)}`,'number',{type:'number',min:count.schema.minimum??'',max:count.schema.maximum??'',step:1})}</label></div>;
  }
  const choiceAria=context.formatChoiceLabel?.(labels.parameterAriaLabelTemplate,{parameter:label})||`${fieldLabel(choiceSchema,'Choice')}: ${label}`;
  const savedChoice=entry?.[choiceKey];
  const savedToken=savedChoice===undefined?'':choiceIdentityToken(savedChoice);
  const chooseRecord=(event)=>{const selectedRecord=available.find(candidate=>choiceIdentityToken(scanChoiceValue(candidate,ui))===event.target.value);if(selectedRecord)act('choice',{identityToken:event.target.value,value:scanChoiceValue(selectedRecord,ui)},event);};
  return <><td><select className="scan-choice" data-schema-widget-change="choice" data-schema-widget-path={JSON.stringify(ownerPath)} data-schema-widget-row={index} aria-label={choiceAria} value={savedToken} disabled={locked} onChange={chooseRecord}><option value="">{choiceSchema['x-fullmeta-ui']?.emptyChoiceLabel||''}</option>{record?null:savedChoice===undefined?null:<option value={savedToken} disabled>{`Unavailable (${String(savedChoice)})`}</option>}{available.map((record,index)=><option key={index} value={choiceIdentityToken(scanChoiceValue(record,ui))}>{context.formatChoiceLabel?.(choiceSchema['x-fullmeta-ui']?.choiceLabelTemplate,record)||scanChoiceLabel(context,record,ui)}</option>)}</select></td><td><div className="scan-values"><label className="scan-mode"><span>{selected?.typeLabel||'Mode'}</span><select data-schema-widget-change="mode" data-schema-widget-path={JSON.stringify(ownerPath)} data-schema-widget-row={index} aria-label={`${label} ${selected?.typeLabel||'Mode'}`} value={values[selected?.typeKey]??selected?.type??''} disabled={locked} onChange={event=>act('mode',{value:event.target.value},event)}>{modes.map(mode=><option key={mode.type} value={mode.type}>{mode.label}</option>)}</select></label>{editor}</div></td></>;
}
/** @param {Record<string, any>} props */
export function Scan(props){const {label,value,path=[],schema,context,ui}=props,choiceState=scanChoiceProviderResult(context,ui),choices=choiceState.records,choice=context.resolveSchema(context.schemaProperty(schema,value,ui.rowChoiceProperty))||{},values=context.resolveSchema(context.schemaAtPath([...path,ui.rowValuesProperty],{resolveVariant:false}))||{};return <><tr className="settings-group"><th colSpan={2}>{label}</th></tr><tr><td colSpan={2}><div className="scan-table-wrap"><table className="scan-table"><thead><tr><th>{fieldLabel(choice,'Choice')}</th><th>{fieldLabel(values,'Values')}</th><th/></tr></thead><tbody><tr><ScanRowCells {...props} choiceRecords={choices} path={path} index={0} rows={[value]} standalone/><td/></tr></tbody></table></div>{choiceState.error?<div className="settings-error" role="alert">{choiceState.error}</div>:!choices.length?<div className="settings-empty">No scan choices are available.</div>:null}</td></tr></>;}
export const Widget = createViewWidget(Scan);
export const renderScanRow=props=>({label:rowView(props).label,cells:renderWidgetMarkup(<ScanRowCells {...props}/>)});
export const renderScan=props=>renderWidgetMarkup(<Scan {...props}/>);
export const mountWidget = Widget.mount;

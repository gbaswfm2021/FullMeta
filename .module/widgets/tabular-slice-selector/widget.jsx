import React, { createViewWidget, renderWidgetMarkup } from '../../ui.js';
import {collectionCommand} from '../../shared/react/collection-controls.js';
import {columnLabel,formatTableValue,resolveTableSelection} from '../../shared/tables/data.js';
import {tableFor,resolveOwnerSelection} from './runtime.js';
export {tabularSliceSelectorDesignLabel,renderTabularSliceSelectorDesignEditor} from './design-editor.js';
export {applyTabularSliceSelectorChange} from './runtime.js';
export {validateTabularSliceSelectorAnnotation} from './fullmeta-ui-tabularSliceSelector-1.schema.js';

/** @param {Record<string, any>} props */
export function TabularSliceSelector({label,value,path=[],schema={},context={},ui={},onCommand}) {
  const owner=path.slice(0,-1).reduce((node,key)=>node?.[key],context.rootValue),table=tableFor({ui,path,schema,value,context,owner});
  const heading=<tr className="settings-group"><th colSpan={2}>{label}</th></tr>;
  if(!owner||!table)return <>{heading}<tr><td colSpan={2} className="settings-empty">{ui.emptyMessage||'No table data is available for this selection.'}</td></tr></>;
  if(table.error)return <>{heading}<tr><td colSpan={2} className="settings-empty" role="alert">{table.error}</td></tr></>;
  const columns=(table.columns||[]).filter(column=>column.role==='parameter'),fixed=ui.selectionMode==='fixed';
  const {selection}=resolveOwnerSelection(owner,ui,path,table);
  /** @type {Record<string, any>} Native table-selection response is validated by its shared adapter. */
  const resolved=resolveTableSelection(table,selection,{mode:fixed?'fixed':'slice'});
  const varying=fixed?'':resolved.xColumn,locked=schema.readOnly===true||ui.readOnly===true;
  const act=(action,args,event)=>collectionCommand(onCommand,'tabularSliceSelector',path,action,args,event);
  const attrs={'data-schema-widget-path':JSON.stringify(path),disabled:locked},varyingLabel=ui.labels?.varyingColumn||'Varying column';
  return <>{heading}{!fixed&&columns.length?<tr><td>{varyingLabel}</td><td><select data-schema-widget-change="varying-column" {...attrs} aria-label={varyingLabel} value={varying} onChange={event=>act('varying-column',{value:event.target.value},event)}>{columns.map(column=><option key={column.key} value={column.key}>{columnLabel(column)}</option>)}</select><div className="settings-empty">{ui.labels?.allValues||'All sampled values'}</div></td></tr>:null}{columns.filter(column=>fixed||column.key!==varying).map(column=>{
    const values=Array.isArray(column.values)?column.values:[],selected=Object.hasOwn(resolved.filters||{},column.key)?resolved.filters[column.key]:values[0];
    return <tr key={column.key}><td>{columnLabel(column)}</td><td><select data-schema-widget-change="fixed-value" {...attrs} data-schema-widget-key={column.key} aria-label={`${columnLabel(column)}: ${ui.labels?.fixedValue||'Fixed value'}`} value={String(selected??'')} onChange={event=>act('fixed-value',{key:column.key,value:event.target.value},event)}>{values.map((entry,index)=><option key={index} value={String(entry)}>{formatTableValue(column,entry)}</option>)}</select></td></tr>;
  })}{!columns.length?<tr><td colSpan={2} className="settings-empty">{ui.noChoicesMessage||'This table has no selectable columns.'}</td></tr>:null}{resolved.adjustments?.some(entry=>entry.type!=='added-filter')?<tr><td colSpan={2} className="settings-empty">{ui.selectionAdjustedMessage||'The selection was adjusted to the available columns and values.'}</td></tr>:null}{resolved.error?<tr><td colSpan={2} className="settings-empty" role="alert">{resolved.error}</td></tr>:null}{ui.helpText?<tr><td colSpan={2} className="settings-empty">{ui.helpText}</td></tr>:null}</>;
}
export const Widget = createViewWidget(TabularSliceSelector);
export const renderTabularSliceSelector=props=>renderWidgetMarkup(<TabularSliceSelector {...props}/>);
export const mountWidget = Widget.mount;

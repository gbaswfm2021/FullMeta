import React, { createViewWidget, renderWidgetMarkup } from '../../ui.js';
import {CollectionRowMove,CollectionButton,collectionControls,CollectionAdd,CollectionGroup,collectionCommand} from '../../shared/react/collection-controls.js';
import {choiceIdentityToken,sameChoiceIdentity,choiceAvailability} from '../../shared/repeatable-choice/choice-identity.js';
import {ScanRowCells,scanChoiceProviderResult,scanChoiceValue,scanChoiceLabel,scanRowConfiguration} from '../scan/widget.js';
export {applyScanTableChange,applyScanTableAction} from './actions.js';
export {scanTableDesignLabel,renderScanTableDesignEditor} from './design-editor.js';
export {validateScanTableAnnotation} from './fullmeta-ui-scanTable-1.schema.js';
const fieldLabel=(schema,fallback)=>schema?.title||fallback;
/** @param {Record<string, any>} props */
export function ScanTable({label,value,path=[],schema={},context={},ui={},onCommand}) {
  const entries=Array.isArray(value)?value:[],configuration=scanRowConfiguration(context,schema,entries,0,ui),rowUi=configuration.ui;
  const rowViews=entries.map((entry,index)=>{const row=scanRowConfiguration(context,schema,entries,index,ui),choiceState=scanChoiceProviderResult(context,row.ui),record=choiceState.records.find(candidate=>sameChoiceIdentity(scanChoiceValue(candidate,row.ui),entry?.[row.ui.rowChoiceProperty]));return {entry,index,row,choiceState,record};});
  const choiceState=rowViews[0]?.choiceState||scanChoiceProviderResult(context,rowUi),records=choiceState.records,choice=context.resolveSchema(context.schemaProperty(configuration.schema,entries[0],rowUi.rowChoiceProperty))||{},values=context.resolveSchema(context.schemaAtPath([...path,0,rowUi.rowValuesProperty],{resolveVariant:false}))||{};
  const available=records.some(choiceAvailability(entries,row=>row?.[rowUi.rowChoiceProperty],record=>scanChoiceValue(record,rowUi)).unused);
  const act=(action,args,event)=>collectionCommand(onCommand,'scanTable',path,action,args,event);
  const providerErrors=[...new Set([choiceState.error,...rowViews.map(item=>item.choiceState.error)].filter(Boolean))];
  const controls=collectionControls(schema,ui,entries,available);
  const {locked}=controls;
  return <CollectionGroup label={label}><tr><td colSpan={2}><div className="settings-empty scan-explicit-note">{schema.description||''}</div>{providerErrors.map(error=><div className="settings-error" role="alert" key={error}>{error}</div>)}<div className="scan-table-wrap"><table className="scan-table"><thead><tr><th>{fieldLabel(choice,'Choice')}</th><th>{fieldLabel(values,'Values')}</th><th/></tr></thead><tbody>{rowViews.map(({entry,index,row,choiceState:rowChoiceState,record})=>{
    const rowLabel=record?scanChoiceLabel(context,record,row.ui):String(entry?.[row.ui.rowChoiceProperty]??'Choice'),labels=row.ui.labels||{};
    const rowIdentityToken=choiceIdentityToken(entry?.[row.ui.rowChoiceProperty]);
    return <tr key={entry?.id||index}><ScanRowCells value={entry} choiceRecords={rowChoiceState.records} path={[...path,index]} index={index} rows={entries} schema={locked?{...row.schema,readOnly:true}:row.schema} context={context} ui={row.ui} onCommand={onCommand}/><td><div className="row-actions"><CollectionRowMove schema={schema} ui={ui} index={index} length={entries.length} label={rowLabel} path={path} act={act} attributes={{'data-row-move-scope':'draft','data-row-move-path':JSON.stringify(path),'data-row-move-index':index}} args={{rowIdentityToken,path}}/><CollectionButton action="remove-row" path={path} act={act} args={{row:index,rowIdentityToken}} aria-label={context.formatChoiceLabel?.(labels.parameterRemoveAriaLabelTemplate,{parameter:rowLabel})||`${labels.removeParameter||labels.removeRow||'Remove'} ${rowLabel}`} disabled={!controls.canRemove} title={controls.removeReason}>{labels.removeParameter||labels.removeRow||'Remove'}</CollectionButton></div></td></tr>;
  })}</tbody></table></div><CollectionAdd action="add-row" controls={controls} path={path} act={act}>{ui.labels?.addParameter||ui.labels?.addRow||'Add scan'}</CollectionAdd></td></tr></CollectionGroup>;
}
export const Widget = createViewWidget(ScanTable);
export const renderScanTable=props=>renderWidgetMarkup(<ScanTable {...props}/>);
export const mountWidget = Widget.mount;

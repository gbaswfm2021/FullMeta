import React, { createViewWidget, renderWidgetMarkup } from '../../ui.js';
import {ChoiceRowActions,CollectionError,collectionControls,CollectionAdd,CollectionGroup,CollectionMessage,collectionCommand} from '../../shared/react/collection-controls.js';
import {choiceIdentityToken,sameChoiceIdentity,choiceAvailability,readChoices,choiceKeys,objectChoiceRows} from '../../shared/repeatable-choice/choice-identity.js';
export {repeatableChoiceTableDesignLabel,renderRepeatableChoiceTableDesignEditor} from './design-editor.js';
export {validateRepeatableChoiceTableAnnotation} from './fullmeta-ui-repeatableChoiceTable-1.schema.js';

/** @param {Record<string, any>} props */
export function RepeatableChoiceTable({label,value,path=[],schema={},context={},ui={},onCommand}) {
  const entries=Array.isArray(value)?value:[];
  const {records,error}=readChoices(context,ui.choiceSource,{path,schema,value});
  if(error)return <CollectionError label={label} error={error}/>;
  const {valueProperty:property,uniqueBy}=choiceKeys(ui);
  const objectRows=objectChoiceRows(schema,context,entries);
  const selectedValue=entry=>objectRows?entry?.[uniqueBy]:entry;
  const act=(action,args,event)=>collectionCommand(onCommand,'repeatableChoiceTable',path,action,args,event);
  const choices=choiceAvailability(entries,selectedValue,record=>record?.[property]);
  const hasChoice=records.some(choices.unused);
  const controls=collectionControls(schema,ui,entries,hasChoice);
  const {locked}=controls;
  return <CollectionGroup label={label}><tr><td colSpan={2}><div className="schema-choice-widget" aria-label={ui.ariaLabel||label} data-schema-widget-path={JSON.stringify(path)} tabIndex={-1}><table className="schema-choice-table"><thead><tr><th>{ui.labels?.choiceColumn||'Choice'}</th><th>{ui.labels?.actionsColumn||'Actions'}</th></tr></thead><tbody>{entries.map((entry,index)=>{
    const available=records.filter(choices.forRow(entry));
    const rowLabel=context.formatChoiceLabel?.(ui.rowLabelTemplate,{index:index+1})||`${label} ${index+1}`;
    const saved=selectedValue(entry),missing=!records.some(record=>sameChoiceIdentity(record?.[property],saved));
    const selectedToken=choiceIdentityToken(saved);
    return <tr key={entry?.id||index}><td><select data-schema-widget-change="choice" data-schema-widget-path={JSON.stringify(path)} data-schema-widget-row={index} aria-label={rowLabel} aria-description={missing?'The saved choice is unavailable; select an available replacement.':undefined} value={selectedToken} disabled={locked} onChange={event=>act('choice',{row:index,value:records.find(record=>choiceIdentityToken(record?.[property])===event.target.value)?.[property],identityToken:event.target.value},event)}>{missing?<option value={selectedToken} disabled>{`Unavailable (${String(saved??'')})`}</option>:null}{available.map((record,choice)=><option key={choice} value={choiceIdentityToken(record?.[property])} title={context.formatChoiceLabel?.(ui.choiceDescriptionTemplate,record)||''}>{context.formatChoiceLabel?.(ui.choiceLabelTemplate,record)||String(record?.[property]??'')}</option>)}</select></td><td><ChoiceRowActions schema={schema} ui={ui} context={context} index={index} length={entries.length} label={rowLabel} path={path} act={act} reason={controls.removeReason} disabled={!controls.canRemove}/></td></tr>;
  })}{!entries.length||!records.length?<CollectionMessage>{!records.length?ui.noChoicesMessage||ui.emptyMessage||'No choices are available.':ui.emptyMessage||'No rows have been added.'}</CollectionMessage>:null}</tbody></table><CollectionAdd controls={controls} path={path} act={act}>{ui.addLabel||'Add'}</CollectionAdd>{ui.helpText?<div className="settings-empty">{ui.helpText}</div>:null}</div></td></tr></CollectionGroup>;
}
export const Widget = createViewWidget(RepeatableChoiceTable);
export const renderRepeatableChoiceTable=props=>renderWidgetMarkup(<RepeatableChoiceTable {...props}/>);
export const mountWidget = Widget.mount;

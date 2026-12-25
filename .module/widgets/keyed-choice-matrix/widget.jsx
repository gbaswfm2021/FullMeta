import {readChoices} from '../../shared/repeatable-choice/choice-identity.js';
import React, { createViewWidget, renderWidgetMarkup } from '../../ui.js';
import {ChoiceRowActions,CollectionError,collectionControls,CollectionAdd,CollectionGroup,CollectionMessage,collectionCommand} from '../../shared/react/collection-controls.js';
export {keyedChoiceMatrixDesignLabel,renderKeyedChoiceMatrixDesignEditor} from './design-editor.js';
export {keyedChoiceValues,applyKeyedChoiceMatrixChange,applyKeyedChoiceMatrixAction} from './runtime.js';
export {validateKeyedChoiceMatrixAnnotation} from './fullmeta-ui-keyedChoiceMatrix-1.schema.js';

/** @param {Record<string, any>} props */
export function KeyedChoiceMatrix({label,value,path=[],schema={},context={},ui={},onCommand}) {
  const entries=Array.isArray(value)?value:[];
  const {records,error}=readChoices(context,ui.choiceSource,{path,schema,value});
  if(error)return <CollectionError label={label} error={error}/>;
  const keyProperty=ui.choiceKeyProperty||'id',mapProperty=ui.valueMapProperty||'values';
  const item=context.resolveSchema(context.schemaItem(schema,value,0))||{},map=context.resolveSchema(context.schemaProperty(item,entries[0],mapProperty))||{},choiceSchema=context.resolveSchema(map.additionalProperties)||{};
  const declared=choiceSchema.enum||[],configured=ui.choiceSetProperty?ui.choiceSetsByValue?.[context.rootValue?.[ui.choiceSetProperty]]:null;
  const choices=(configured||declared).filter(choice=>declared.includes(choice)),labels={...choiceSchema['x-fullmeta-ui']?.choiceLabels,...ui.choiceLabels};
  const byKey=new Map(records.map(record=>[String(record?.[keyProperty]),record]));
  const act=(action,args,event)=>collectionCommand(onCommand,'keyedChoiceMatrix',path,action,args,event);
  const help=ui.helpText||ui.choiceHelp;
  const controls=collectionControls(schema,ui,entries,records.length);
  const {locked}=controls;
  return <CollectionGroup label={label}>{help?<CollectionMessage>{help}</CollectionMessage>:null}{entries.map((entry,index)=>{
    const values=entry?.[mapProperty]||{},keys=[...new Set([...records.map(record=>String(record?.[keyProperty])),...Object.keys(values)])];
    const rowLabel=context.formatChoiceLabel?.(ui.rowLabelTemplate,{index:index+1})||`${label} ${index+1}`;
    return <React.Fragment key={entry?.id||index}><tr className="settings-group"><th colSpan={2}>{rowLabel} <ChoiceRowActions schema={schema} ui={ui} context={context} index={index} length={entries.length} label={rowLabel} path={path} act={act} hiddenRemove={entries.length<=controls.minimum} disabled={locked}/></th></tr>{keys.length?keys.map(key=>{
      const record=byKey.get(key),caption=record?context.formatChoiceLabel?.(ui.choiceLabelTemplate,record)||key:context.formatChoiceLabel?.(ui.missingChoiceLabelTemplate,{key})||`${ui.missingChoiceLabel||'Missing choice'} ${key}`;
      const current=values[key]??ui.omittedValue??'',aria=context.formatChoiceLabel?.(ui.choiceAriaLabelTemplate,{row:index+1,label:caption})||`${label} ${index+1}: ${caption}`;
      return <tr key={key}><td>{caption}</td><td><select data-schema-widget-change="keyed-choice" data-schema-widget-path={JSON.stringify(path)} data-schema-widget-row={index} data-schema-widget-key={key} aria-label={aria} value={String(current)} disabled={locked} onChange={event=>act('keyed-choice',{row:index,key,value:event.target.value},event)}>{choices.map((choice,choiceIndex)=><option key={choiceIndex} value={String(choice)}>{labels[String(choice)]??String(choice)}</option>)}</select></td></tr>;
    }):<CollectionMessage>{ui.noChoicesMessage||'No choices are available for this row.'}</CollectionMessage>}{ui.summaryLabelTemplate?<tr><td>{context.formatChoiceLabel?.(ui.summaryLabelTemplate,{index:index+1})||String(index+1)}</td><td className="settings-empty"><code>{records.map(record=>ui.summaryCodes?.[values[record?.[keyProperty]]??ui.omittedValue]??'').join('')}</code>{ui.summaryHelp?` · ${ui.summaryHelp}`:''}</td></tr>:null}</React.Fragment>;
  })}{!records.length?<CollectionMessage>{ui.noChoicesMessage||'No choices are available.'}</CollectionMessage>:null}<tr><td colSpan={2}><CollectionAdd action="add" controls={controls} path={path} act={act}>{ui.addLabel||'Add'}</CollectionAdd></td></tr></CollectionGroup>;
}
export const Widget = createViewWidget(KeyedChoiceMatrix);
export const renderKeyedChoiceMatrix=props=>renderWidgetMarkup(<KeyedChoiceMatrix {...props}/>);
export const mountWidget = Widget.mount;

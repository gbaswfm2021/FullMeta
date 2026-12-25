import React from './react-runtime.js';
import {collectionPolicy,rowReorderingAllowed} from '../row-collection/row-order.js';

/** @param {Record<string, any>} props */
export function RowMoveControls({index,length,label='row',attributes={},onMove}) {
  if(!Number.isInteger(index)||!Number.isInteger(length)||index<0||index>=length)return null;
  const data=Object.fromEntries(Object.entries(attributes).filter(([key])=>/^data-[a-z][a-z0-9-]*$/.test(key)&&key!=='data-row-move'));
  return <span className="row-move-controls" role="group" aria-label={`Order ${label}`} tabIndex={-1}>{['up','down'].map(direction=><button key={direction} className="button row-move" type="button" data-row-move={direction} {...data} title={`Move ${label} ${direction}`} aria-label={`Move ${label} ${direction}`} disabled={direction==='up'?index===0:index===length-1} onClick={event=>onMove?.(direction,event)}>{direction==='up'?'↑':'↓'}</button>)}</span>;
}

export function collectionCommand(onCommand,widget,path,action,args,event) {
  if(!onCommand)return;
  event?.stopPropagation();
  const kind=event?.currentTarget?.dataset?.schemaWidgetChange ? 'change' : 'action';
  return onCommand({type:'widget.action',widget,path,action,args:{kind,...(kind==='change'?{change:action}:{}),...args}},event);
}
export function collectionFieldChange(onCommand,path,value,valueType,event) {
  if(!onCommand)return;
  event?.stopPropagation();
  return onCommand({type:'field.change',path,value,rawValue:event?.target?.value??value,valueType},event);
}

/** @param {Record<string, any>} props */
export function CollectionRowMove({index,length,label,path,act,attributes={},args={},schema,ui}) {
  if(!rowReorderingAllowed(schema,ui))return null;
  return <RowMoveControls index={index} length={length} label={label}
    attributes={{'data-schema-widget-action':'move','data-schema-widget-path':JSON.stringify(path),
      'data-schema-widget-row':index,'data-schema-widget-row-identity-token':args.rowIdentityToken,...attributes}}
    onMove={(direction,event)=>act('move',{row:index,direction,...args},event)}/>;
}

/** @param {Record<string, any>} props */
export function CollectionButton({action,path,act,args={},...props}) {
  return <button className="button" type="button" data-schema-widget-action={action}
    data-schema-widget-path={JSON.stringify(path)} data-schema-widget-row={args.row}
    data-schema-widget-row-identity-token={args.rowIdentityToken}
    {...props} onClick={event=>act(action,args,event)}/>;
}

/** @param {Record<string, any>} props */
export function CollectionError({label,error}) {
  return <><tr className="settings-group"><th colSpan={2}>{label}</th></tr>
    <tr><td colSpan={2}><div role="alert">Could not load choices: {error}</div></td></tr></>;
}

/** @param {Record<string, any>} props */
export function ChoiceRowActions({context,hiddenRemove=false,reason,disabled,...move}) {
  const {ui,index,path,act}=move;
  const label=ui.removeLabel||'Remove';
  return <span className="row-actions">
    <CollectionRowMove {...move}/>
    {!hiddenRemove && <CollectionButton action="remove" path={path} act={act} args={{row:index}}
      aria-label={context.formatChoiceLabel?.(ui.removeAriaLabelTemplate,{index:index+1})||label+' '+(index+1)}
      aria-description={reason} title={reason} disabled={disabled}>{label}</CollectionButton>}
  </span>;
}

// Keep the row payload, identity and choice provider with the widget.
export function collectionControls(schema, ui, entries, available) {
  const policy = collectionPolicy(schema, ui, entries.length);
  const {locked, minimum, maximum, canAdd, canRemove} = policy;
  const readOnly = 'This table is read-only.';
  const addReason = locked ? readOnly : !canAdd
    ? ui.maximumRowsMessage || 'At most ' + maximum + (maximum === 1 ? ' row is' : ' rows are') + ' allowed.'
    : !available ? ui.noAvailableChoicesMessage || ui.noUniqueChoiceMessage || 'No unused choices are available.' : undefined;
  const removeReason = locked ? readOnly : !canRemove
    ? ui.minimumRowsMessage || 'At least ' + minimum + (minimum === 1 ? ' row' : ' rows') + ' must remain.' : undefined;
  return {...policy, addReason, removeReason};
}

/** @param {Record<string, any>} props */
export function CollectionAdd({controls, path, act, action='add', children}) {
  const reason = controls.addReason;
  return <CollectionButton action={action} path={path} act={act} disabled={!!reason}
    aria-description={reason} title={reason}>{children}</CollectionButton>;
}

/** @param {Record<string, any>} props */
export function CollectionGroup({label, children}) {
  return <><tr className="settings-group"><th colSpan={2}>{label}</th></tr>{children}</>;
}

/** @param {Record<string, any>} props */
export function CollectionMessage({children}) {
  return <tr><td colSpan={2} className="settings-empty">{children}</td></tr>;
}

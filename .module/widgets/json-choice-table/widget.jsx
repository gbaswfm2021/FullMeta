import React, { createViewWidget, useMemo, useReducer, useState, useLayoutEffect, useRef, mountReactComponent } from '../../ui.js';
import {createJsonChoiceDraft,jsonChoiceTypes} from './model.js';
export {createJsonChoiceDraft,jsonChoiceTypes} from './model.js';

/** @param {Record<string, any>} props */
export function JsonChoiceTable({value,state,label='Allowed values',onChange,onCommand,path=[],editLabels=false,choiceLabels,draft:provided,wrap=true}) {
  const fallback=useMemo(()=>createJsonChoiceDraft({value,state,editLabels,choiceLabels}),[value,state,editLabels,choiceLabels]),draft=provided||fallback;
  const [,refresh]=useReducer(value=>value+1,0),[showTypes,setShowTypes]=useState(!draft.simple()),focus=useRef(null),root=useRef(null);
  const view=draft.view(),typesVisible=showTypes||!draft.simple();
  useLayoutEffect(()=>{if(focus.current!==null){const input=root.current?.querySelector(`[data-choice-value-index="${focus.current}"]`);if(input instanceof HTMLElement)input.focus();focus.current=null;}});
  let error='';try{draft.read();}catch(failure){error=`${draft.unchanged()?'Existing declaration is preserved. ':''}${failure.message}`;}
  const change=(command,event,focusIndex=null)=>{
    event?.stopPropagation();if(!draft.dispatch(command))return;
    if(focusIndex!==null)focus.current=focusIndex;refresh();
    const snapshot=draft.snapshot();onChange?.(snapshot);onCommand?.({type:'widget.action',widget:'jsonChoiceTable',path,action:'draft',args:{kind:'action',command,state:snapshot}},event);
  };
  const Tag=wrap?'section':'div';
  return <Tag ref={root} className={wrap?`json-choice-table${editLabels?' json-choice-table--labels':''}`:'json-choice-content'} role={wrap?'group':undefined} aria-label={wrap?label:undefined} onInput={event=>event.stopPropagation()}>
    <div className="json-choice-heading"><strong>{label}</strong><span>{view.present?`${view.rows.length} ${view.rows.length===1?'value':'values'}`:'Not declared here'}</span></div>
    <label className="json-choice-presence"><input type="checkbox" checked={view.present} aria-label={`Declare ${label.toLowerCase()} here`} onChange={event=>change({type:'presence',present:event.target.checked},event)}/> Declare allowed values here</label>
    <div className="json-choice-scroll" hidden={!view.present||!view.rows.length}><table aria-label={`${label} table`}><thead><tr><th scope="col" hidden={!typesVisible}>Type</th><th scope="col">Value</th>{editLabels?<th scope="col">Display label</th>:null}<th scope="col">Actions</th></tr></thead><tbody>{view.rows.map((row,index)=>{
      const attrs={'aria-label':`Allowed value ${index+1}`,'data-choice-value-index':index,value:row.text};
      const input=row.type==='boolean'?<select {...attrs} onChange={event=>change({type:'text',row:index,text:event.target.value},event)}><option value="true">true</option><option value="false">false</option></select>
        :row.type==='null'?<input {...attrs} type="text" readOnly/>
          :row.type==='number'?<input {...attrs} type="text" inputMode="decimal" placeholder="JSON number" onChange={event=>change({type:'text',row:index,text:event.target.value},event)}/>
            :<textarea {...attrs} rows={row.type==='string'?Math.min(4,Math.max(1,row.text.split('\n').length)):3} spellCheck={false} onChange={event=>change({type:'text',row:index,text:event.target.value},event)}/>;
      return <tr key={view.rowKeys[index]}><td hidden={!typesVisible}><select aria-label={`Allowed value ${index+1} type`} value={row.type} onChange={event=>change({type:'type',row:index,value:event.target.value},event,index)}>{jsonChoiceTypes.map(([type,name])=><option key={type} value={type}>{name}</option>)}</select></td><td>{input}</td>{editLabels?<td><input type="text" value={row.label} placeholder="Same as value" aria-label={`Display label for allowed value ${index+1}`} onChange={event=>change({type:'label',row:index,label:event.target.value},event)}/></td>:null}<td className="json-choice-row-actions"><button type="button" disabled={index===0} aria-label={`Move allowed value ${index+1} up`} onClick={event=>change({type:'move',row:index,direction:'up'},event,index-1)}>↑</button><button type="button" disabled={index===view.rows.length-1} aria-label={`Move allowed value ${index+1} down`} onClick={event=>change({type:'move',row:index,direction:'down'},event,index+1)}>↓</button><button type="button" aria-label={`Remove allowed value ${index+1}`} onClick={event=>change({type:'remove',row:index},event,Math.min(index,view.rows.length-2))}>Remove</button></td></tr>;
    })}</tbody></table></div>
    <p className="json-choice-note" hidden={view.present&&view.rows.length>0}>{view.present?'The local enum has no rows. Add a value or turn off the restriction.':'No local enum. Add values to declare a restriction here.'}</p>
    <div className="json-choice-controls"><button type="button" onClick={event=>change({type:'add'},event,view.rows.length)}>Add value</button><button type="button" hidden={!view.present||!view.rows.length||!draft.simple()} onClick={()=>setShowTypes(!typesVisible)}>{typesVisible?'Hide value types':'Edit value types'}</button></div><p className="json-choice-error" role="status">{error}</p>
  </Tag>;
}
export const Widget = createViewWidget(JsonChoiceTable);
export const mountWidget = Widget.mount;

/** Existing document hosts retain a synchronous control object and JSON-only snapshots. */
/** @param {Record<string, any>} options */
export function createJsonChoiceTable(options={}) {
  const root=document.createElement('section');root.className=`json-choice-table${options.editLabels?' json-choice-table--labels':''}`;root.setAttribute('role','group');root.setAttribute('aria-label',options.label||'Allowed values');
  const draft=createJsonChoiceDraft(options),mount=mountReactComponent(root,JsonChoiceTable,{...options,draft,wrap:false,onChange(snapshot){options.onChange?.(snapshot);root.dispatchEvent(new Event('input',{bubbles:true}));}});
  return {element:root,snapshot:draft.snapshot,read:draft.read,dispose:mount.dispose,get value(){return draft.value;},get choiceLabelsValue(){return draft.choiceLabelsValue;}};
}

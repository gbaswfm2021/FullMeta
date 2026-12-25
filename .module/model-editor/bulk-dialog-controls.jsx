import React from '../shared/react/react-runtime.js';
import { structuredValueDraft, readStructuredValueDraft } from '../shared/structured-value-editor.js';

/** Raw strings remain data until the tool's pure candidate builder validates them. */
export const cleanBulkData = value => JSON.parse(JSON.stringify(value));
export const bulkState = draft => readStructuredValueDraft(draft);
export const updateBulkState = (onDraftChange, value) => onDraftChange(structuredValueDraft(cleanBulkData(value)));
export const sameBulkValue = (left, right) => JSON.stringify(left) === JSON.stringify(right);
export const bulkPointer = path => path.length ? `#/${path.map(part => String(part).replace(/~/g, '~0').replace(/\//g, '~1')).join('/')}` : '#';
// Controls only report values. The owning editor validates its draft before applying it.
/** @param {Record<string, any>} props */
export function DialogField({label,kind='text',value='',choices=[],disabled=false,onChange,
  className,placeholder,keepExisting=false}) {
  const props={'aria-label':label,disabled,value,onChange:event=>onChange(event.target.value)};
  if(kind==='toggle')return <label className={className}><input type="checkbox" aria-label={label}
    checked={value===true} disabled={disabled} onChange={event=>onChange(event.target.checked)}/>{label}</label>;
  let input;
  if(kind==='select'){
    const entries=choices.map(choice=>Array.isArray(choice)?choice:[choice.value??choice,choice.label??choice]);
    if(keepExisting && value && !entries.some(([key])=>key===value))entries.push([value,value+' (existing)']);
    input=<select {...props}>{entries.map(([key,text])=><option key={key} value={key}>{text}</option>)}</select>;
  }else input=kind==='multiline'?<textarea {...props} placeholder={placeholder} rows={4}/>:
    <input {...props} type="text" placeholder={placeholder}/>;
  return <label className={className}>{label}{input}</label>;
}

/** @param {Record<string, any>} props */
export function BulkText({multiline=false,placeholder='',...props}) {
  return <DialogField {...props} className="schema-bulk-field" kind={multiline?'multiline':'text'} placeholder={placeholder}/>;
}
/** @param {Record<string, any>} props */
export function BulkSelect(props) {
  return <DialogField {...props} className="schema-bulk-field" kind="select" keepExisting/>;
}
/** @param {Record<string, any>} props */
export function BulkToggle(props) {
  return <DialogField {...props} className="schema-bulk-field" kind="toggle"/>;
}
/** @param {Record<string, any>} props */
export function BulkButton({ children, onClick, disabled = false, ...rest }) { return <button {...rest} type="button" disabled={disabled} onClick={onClick}>{children}</button>; }

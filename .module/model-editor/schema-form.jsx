import {SettingRow} from '../shared/react/setting-row.js';
/** Recursive live schema forms. Old string exports serialize these same components. */
import React, {renderWidgetMarkup} from '../shared/react/react-runtime.js';
import {Widget as Quantity} from '../widgets/quantity/widget.js';
import {Widget as DynamicPropertySet} from '../widgets/dynamic-property-set/widget.js';
import {Widget as QuantityVector} from '../widgets/quantity-vector/widget.js';
import {Widget as ScanTable} from '../widgets/scan-table/widget.js';
import {Widget as Scan} from '../widgets/scan/widget.js';
import {Widget as RepeatableChoiceTable} from '../widgets/repeatable-choice-table/widget.js';
import {Widget as ReferenceSelector} from '../widgets/reference-selector/widget.js';
import {Widget as RelatedFields} from '../widgets/related-fields/widget.js';
import {Widget as TabularSliceSelector} from '../widgets/tabular-slice-selector/widget.js';
import {Widget as KeyedChoiceMatrix} from '../widgets/keyed-choice-matrix/widget.js';
import {Widget as ValueControl} from '../widgets/value-control/widget.js';
import {humanize} from '../shared/html.js';
import {schemaWidget,schemaWidgetOptions} from '../shared/schema-widget.js';
import {legacyFieldUiView} from '../annotations/annotation-language.js';
import {projectSchemaObjectFields} from '../runtime/schema-form-projection.js';
const builtInWidgets=Object.freeze(Object.assign(Object.create(null),{quantity:Quantity,dynamicPropertySet:DynamicPropertySet,quantityVector:QuantityVector,scanTable:ScanTable,scan:Scan,repeatableChoiceTable:RepeatableChoiceTable,referenceSelector:ReferenceSelector,relatedFields:RelatedFields,tabularSliceSelector:TabularSliceSelector,keyedChoiceMatrix:KeyedChoiceMatrix,valueControl:ValueControl}));
export const editorWidgetNames=()=>[...Object.keys(builtInWidgets),'group'];
export {SettingRow};
/** @param {Record<string, any>} props */
export function SchemaField({label:suppliedLabel,labelOverride,value,path=[],schemaNode,context={},onCommand=context.onCommand}){
  const resolved=context.resolveSchema?.(schemaNode)??schemaNode;if(resolved===false)return null;
  const baseSchema=legacyFieldUiView(resolved||{}),schema=context.generatedIdentity?.(path)?{...baseSchema,readOnly:true}:baseSchema,ui=schema['x-fullmeta-ui']||{},widget=schemaWidget(schema),widgetUi=schemaWidgetOptions(schema);
  if(widgetUi.hidden===true)return null;
  const label=labelOverride||schema.title||suppliedLabel||humanize(path.at(-1));
  const recursive={renderField:props=><SchemaField {...props} onCommand={props.onCommand||onCommand}/>,renderObject:props=><SchemaObject {...props} onCommand={props.onCommand||onCommand}/>};
  const Component=builtInWidgets[widget]||context.widgetComponents?.[widget];
  const fieldView={label,...(value!==undefined?{value}:{}),present:value!==undefined,path,schema,ui:widgetUi,...(context.readDraft?.(path)!==undefined?{rawValue:context.readDraft(path)}:{})};
  const widgetContext=widget==='relatedFields'?{...context,rootValue:context.relatedFieldsValue??context.rootValue,schemaAtPath:context.documentSchemaAtPath??context.schemaAtPath}:context;
  if(Component)return <Component view={fieldView} label={label} value={value} path={path} schema={schema} context={widgetContext} ui={widgetUi} {...recursive} onCommand={onCommand}/>;
  if(widget&&widget!=='group')throw new Error(`Widget ${widget} needs a declared fullmeta-react-widget/1 presentation for the live editor.`);
  if(path.at(-1)==='type'&&(Object.hasOwn(schema,'const')||schema.enum?.length===1))return null;
  if(schema.readOnly===true||ui.readOnly===true)return <SettingRow label={label+(path.at(-1)==='id'?' (automatic)':'')} description={schema.description}><span className="settings-generated-id">{value!==null&&typeof value==='object'?JSON.stringify(value,null,2):value}</span></SettingRow>;
  const reference=schema['x-fullmeta-modelReference'];
  if(reference&&(typeof value==='string'||Array.isArray(value)))return <ReferenceSelector label={label} value={value} path={path} schema={schema} context={context} ui={widgetUi} referenceOptionsUi={ui} onCommand={onCommand}/>;
  if(value&&typeof value==='object'&&!Array.isArray(value))return projectSchemaObjectFields({value,path,schemaNode:schema,context}).length?<><tr className="settings-group"><th colSpan={2}>{label}</th></tr><SchemaObject value={value} path={path} schemaNode={schema} context={context} onCommand={onCommand}/></>:<SettingRow label={label} description={schema.description}><span className="settings-empty">Empty object</span></SettingRow>;
  if(Array.isArray(value)&&value.some(entry=>entry!==null&&typeof entry==='object'))return <><tr className="settings-group"><th colSpan={2}>{label}</th></tr>{value.map((entry,index)=><SchemaField key={index} label={`${label} [${index+1}]`} value={entry} path={[...path,index]} schemaNode={context.schemaItem?.(schema,value,index)||schema.items} context={context} onCommand={onCommand}/>)}</>;
  return <ValueControl label={label} value={value} path={path} schema={schema} context={context} ui={ui} onCommand={onCommand}/>;
}
/** @param {Record<string, any>} props */
export function SchemaObject({value,path=[],schemaNode,context={},skip=[],onCommand=context.onCommand}){
  const fields=projectSchemaObjectFields({value,path,schemaNode,context,skip});
  return <>{fields.map(field=><React.Fragment key={field.key}>{field.toggle?<SettingRow label={field.propertySchema.title||humanize(field.key)} description={field.propertySchema.description}><label><input type="checkbox" data-optional-field-path={JSON.stringify(field.path)} checked={field.present} aria-label={field.ui.optionalToggleLabel} onChange={event=>onCommand?.({type:'field.optional',path:field.path,present:event.target.checked},event)}/> {field.ui.optionalToggleLabel}</label></SettingRow>:null}{field.showField?<SchemaField label={field.key} value={field.value} path={field.path} schemaNode={field.propertyNode} context={context} onCommand={onCommand}/>:null}</React.Fragment>)}</>;
}
const kinds=['object','array','string','number','boolean','null'],schemaTypes=['object','array','string','number','integer','boolean','null'];
/** @param {Record<string, any>} props */
function KindSelect({schema=false,...props}){return <select data-schema-structure-kind={!schema?'':undefined} aria-label="Initial value type" {...props}>{(schema?schemaTypes:kinds).map(kind=><option key={kind} value={kind}>{humanize(kind)}</option>)}</select>;}
/** @param {Record<string, any>} props */
export function SchemaDeclarationAuthoring({declarationAuthoring,definitionChoices=[]}){
  const field=declarationAuthoring==='schema',noun=field?'schema property':'definition';
  return <tr><td colSpan={2}><details className="schema-declaration-authoring"><summary>Add {noun}</summary><div><p className="settings-empty">Enter the design choices once. The editor builds common schema structure automatically.</p>
    <label>Name <input type="text" data-schema-declaration-name="" aria-label={`New ${noun} name`} placeholder={field?'Property name':'Definition name'}/></label>{' '}
    <label>Type <select data-schema-declaration-type="" aria-label={`New ${noun} type`}><option value="">Choose type</option>{schemaTypes.map(type=><option key={type} value={type}>{humanize(type)}</option>)}</select></label>{' '}
    <label>Reuse definition <select data-schema-declaration-reference-choice="" aria-label="Reuse an existing definition"><option value="">No reference</option>{definitionChoices.map(choice=><option key={choice.reference} value={choice.reference}>{choice.name}</option>)}</select></label>{' '}
    {field?<label><input type="checkbox" data-schema-declaration-required="" aria-label="Required property"/> Required</label>:null}
    <details><summary>Choices and numeric range (optional)</summary><div><label>Choices <textarea rows={3} data-schema-declaration-choices="" aria-label={`${noun} choices`} placeholder="One choice per line"/></label>{['minimum','maximum','min-length','max-length','min-items','max-items'].map(key=><label key={key}>{humanize(key)} <input type="number" step={key.includes('-')?1:'any'} min={key.includes('-')?0:undefined} {...{['data-schema-declaration-'+key]:''}} aria-label={`${noun} ${key.replaceAll('-',' ')}`}/></label>)}<p className="settings-empty">Use numeric bounds for numbers, length bounds for strings, and item bounds for arrays. Leave unused limits blank.</p></div></details>
    <details><summary>Label and description overrides (optional)</summary><div><label>Label <input type="text" data-schema-declaration-title="" aria-label={`${noun} label override`} placeholder="Defaults from name"/></label><label>Description <input type="text" data-schema-declaration-description="" aria-label={`${noun} description`}/></label></div></details>
    <details><summary>Custom reference (optional)</summary><div><label>$ref <input type="text" data-schema-declaration-reference="" aria-label={`${noun} custom reference`} placeholder="For external or nested references"/></label></div></details>
    {field?<p className="settings-empty">Scalar properties receive the standard editable value control automatically.</p>:null}<button type="button" className="button" data-schema-structure-action="add-schema-declaration" data-schema-declaration-kind={declarationAuthoring} data-schema-structure-path="[]">Add {noun}</button>
  </div></details></td></tr>;
}
/** @param {Record<string, any>} props */
export function SchemaStructure({value,label='Value',required=[],omitKeys=[],declarationAuthoring='',definitionChoices=[],includeKeys=null,includeAddPropertyRow=true,includeDeclarationAuthoring=true,generatedPaths=[],context={},onCommand=context.onCommand}){
  const generatedAt=path=>generatedPaths.some(candidate=>candidate.length<=path.length&&candidate.every((part,index)=>part===path[index]));
  const generatedBelow=path=>generatedPaths.some(candidate=>candidate.length>=path.length&&path.every((part,index)=>part===candidate[index]));
  const input=(entry,path,name)=>{
    if(generatedAt(path))return <span className="settings-generated-id" title="Generated by guided schema authoring">{entry!==null&&typeof entry==='object'?JSON.stringify(entry,null,2):entry}</span>;
    const attrs={'data-setting-path':JSON.stringify(path),'aria-label':name};
    const emit=(value,valueType,event)=>onCommand?.({type:'field.change',path,value,rawValue:event.target.type==='checkbox'?event.target.checked:event.target.value,valueType},event);
    if(Array.isArray(entry))return <span className="settings-empty">Array · {entry.length} item{entry.length===1?'':'s'}</span>;
    if(entry&&typeof entry==='object')return <span className="settings-empty">Object · {Object.keys(entry).length} propert{Object.keys(entry).length===1?'y':'ies'}</span>;
    if(typeof entry==='boolean')return <input type="checkbox" data-setting-type="boolean" {...attrs} checked={entry} onChange={event=>emit(event.target.checked,'boolean',event)}/>;
    if(typeof entry==='number')return <input type="text" inputMode="decimal" data-setting-type="number" {...attrs} value={context.readDraft?.(path)??entry} onChange={event=>emit(event.target.value,'number',event)}/>;
    if(typeof entry==='string'){
      if(declarationAuthoring==='schema'&&name==='type'&&(entry===''||schemaTypes.includes(entry)))return <select data-setting-type="string" {...attrs} value={entry} onChange={event=>emit(event.target.value,'string',event)}>{['',...schemaTypes].map(type=><option key={type} value={type}>{type||'Choose a JSON Schema type'}</option>)}</select>;
      if(name!=='description'&&/[\r\n]/.test(entry))return <textarea rows={4} data-setting-type="string" {...attrs} value={entry} onChange={event=>emit(event.target.value,'string',event)}/>;
      return <input type="text" data-setting-type="string" {...attrs} value={name==='description'?entry.replace(/\s*\r?\n\s*/g,' '):entry} onChange={event=>emit(event.target.value,'string',event)}/>;
    }
    return <textarea rows={3} data-setting-type="json-value" {...attrs} value={JSON.stringify(entry,null,2)} onChange={event=>emit(event.target.value,'json-value',event)}/>;
  };
  const action=(verb,path,text)=><button type="button" className="button" data-schema-structure-action={verb} data-schema-structure-path={JSON.stringify(path)}>{text}</button>;
  const lockedText=<span className="settings-empty">Array positions are locked because generated fields depend on their indices.</span>;
  if(Array.isArray(value)){
    const objectRows=value.length>0&&value.every(entry=>entry!==null&&typeof entry==='object'&&!Array.isArray(entry)),columns=objectRows?[...new Set(value.flatMap(entry=>Object.keys(entry)))]:[],locked=generatedBelow([]);
    const controls=(entry,index)=><>{entry!==null&&typeof entry==='object'&&!generatedAt([index])?action('open',[index],columns.length<=6&&objectRows?'Open row':'Open'):null}{!locked&&entry!==null&&typeof entry==='object'?action('duplicate',[index],'Duplicate'):null}{locked?lockedText:action('remove',[index],'Remove')}</>;
    const add=locked?<tr><td colSpan={2} className="settings-empty">{lockedText}</td></tr>:<tr><td>Add array item</td><td><KindSelect/>{' '}{action('add-item',[],'Add item')}</td></tr>;
    if(objectRows&&columns.length>0&&columns.length<=6)return <><tr><td colSpan={2}><div className="schema-structure-table-wrap"><table className="schema-structure-table" aria-label={`${label} rows`}><thead><tr><th scope="col">Row</th>{columns.map(key=><th key={key} scope="col">{humanize(key)}</th>)}<th scope="col">Actions</th></tr></thead><tbody>{value.map((entry,index)=><tr key={index}><th scope="row">Item {index+1}</th>{columns.map(key=>!Object.hasOwn(entry,key)?<td key={key} className="settings-empty">—</td>:<td key={key}>{input(entry[key],[index,key],key)}{entry[key]!==null&&typeof entry[key]==='object'&&!generatedAt([index,key])?action('open',[index,key],'Open'):null}</td>)}<td className="schema-structure-row-actions">{controls(entry,index)}</td></tr>)}</tbody></table></div></td></tr>{add}</>;
    return <>{value.map((entry,index)=><tr key={index}><td>Item {index+1}</td><td>{input(entry,[index],`Item ${index+1}`)}{controls(entry,index)}</td></tr>)}{add}</>;
  }
  if(value&&typeof value==='object')return <>{Object.entries(value).filter(([key])=>!omitKeys.includes(key)&&(!includeKeys||includeKeys.includes(key))).map(([key,entry])=>{const path=[key],protectedKey=required.includes(key),locked=generatedAt(path)||generatedBelow(path);return <tr key={key}><td>{protectedKey||locked?key:<input type="text" data-schema-structure-name="" defaultValue={key} aria-label={`Property name ${key}`}/>}</td><td>{input(entry,path,key)}{entry!==null&&typeof entry==='object'&&!generatedAt(path)?action('open',path,'Open'):null}{entry!==null&&typeof entry==='object'&&!locked?action('duplicate',path,'Duplicate'):null}{!protectedKey&&!locked?<>{action('rename',path,'Rename')}{action('remove',path,'Remove')}</>:null}{locked&&!generatedAt(path)?<span className="settings-empty">Contains generated fields; change its owning choice with guided authoring.</span>:null}</td></tr>;})}{includeAddPropertyRow?<tr><td>Add property</td><td><input type="text" data-schema-structure-key="" aria-label="New property name" placeholder="Property name"/>{' '}<KindSelect/>{' '}{action('add-property',[],'Add property')}</td></tr>:null}{includeDeclarationAuthoring&&['schema','definitions'].includes(declarationAuthoring)?<SchemaDeclarationAuthoring declarationAuthoring={declarationAuthoring} definitionChoices={definitionChoices}/>:null}</>;
  return <SettingRow label={label}>{input(value,[],label)}</SettingRow>;
}
export const renderSchemaField=props=>{const schema=props.context?.resolveSchema?.(props.schemaNode)||props.schemaNode||{},widget=schemaWidget(schema);if(widget&&!builtInWidgets[widget]&&typeof props.context?.widgetRenderers?.[widget]==='function')return props.context.widgetRenderers[widget]({...props,schema,ui:schemaWidgetOptions(schema)});return renderWidgetMarkup(<SchemaField {...props}/>);};
export const renderSchemaObject=props=>renderWidgetMarkup(<SchemaObject {...props}/>);
export const renderSchemaStructure=props=>renderWidgetMarkup(<SchemaStructure {...props}/>);

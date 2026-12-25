import React from '@fullmeta/module/ui.js';
import {WorkspaceFileButton} from '@fullmeta/module/shared/file-picker/file-picker.js';
import { StructuredValueEditor, structuredValueDraft, readStructuredValueDraft } from '@fullmeta/module/shared/structured-value-editor.js';
import { SchemaAuthoringPathPicker, schemaAuthoringPathEntries } from '@fullmeta/module/shared/schema-authoring-path-picker.js';
import { nestedStructureTargets } from './schema-nested-structure.js';
import { createCandidateDialog } from '@fullmeta/module/model-editor/candidate-dialog.js';
import { schemaWithAuthoringBatch, schemaAuthoringRowsFromText, pathFromText, pointer, types, keywords, modeFor, kindOf, normalizeRow, beneath } from './schema-bulk-schema-authoring.model.js';
import { bulkState, updateBulkState, cleanBulkData, BulkText, BulkSelect, BulkButton } from '@fullmeta/module/model-editor/bulk-dialog-controls.js';
export { schemaWithAuthoringBatch, schemaAuthoringRowsFromText } from './schema-bulk-schema-authoring.model.js';
const targetsFor = source => { const targets = nestedStructureTargets(source); if (!targets.some(target => !target.path.length)) targets.unshift({ path: [], title: 'Schema root', kind: kindOf(source) }); return targets; };
/** @param {any} source @param {any} initialPath */
export function bulkSchemaAuthoringDialogDraft(source, initialPath = []) {
  const initial = Array.isArray(initialPath) ? initialPath.map(String) : typeof initialPath === 'string' ? pathFromText(initialPath) : Array.isArray(initialPath?.path) ? initialPath.path.map(String) : [];
  const selected = targetsFor(source).filter(entry => beneath(initial, entry.path.map(String))).sort((left, right) => right.path.length - left.path.length)[0], target = pointer(selected?.path || []);
  return { target, mode: 'structure', rows: [], structure: { operation: 'add', path: target, relation: selected?.kind==='array'?'items':'properties', key: '', type: 'object', title: '', required: 'false', itemType:'object', settingsOnly:false },
    constraint: { path: target, keyword: 'minimum', operation: 'set', valueDraft: structuredValueDraft(0) },
    batch: { text: '', format: 'json', mode: 'append', batchPending: false }, message: '', picker: null };
}
export function stageSchemaAuthoringRows(source, state, rows) {
  schemaWithAuthoringBatch(source, rows, { targetPath: state.target });
  return { ...state, rows: rows.map((row, index) => normalizeRow(row, index + 1)), message: '' };
}
export function bulkSchemaAuthoringDialogCandidate(source, state) {
  if (state.batch.batchPending) throw new Error('Load or Clear edited batch text before Preview.');
  if (!state.rows.length) throw new Error('Stage at least one structure or constraint row.');
  return schemaWithAuthoringBatch(source, state.rows, { targetPath: state.target });
}
const defaultConstraintValue = keyword => {
  if (['if','then','else','not','dependentRequired'].includes(keyword)) return {};
  if (['oneOf','allOf','anyOf'].includes(keyword)) return [{}];
  return ['uniqueItems', 'readOnly', 'writeOnly', 'deprecated'].includes(keyword) ? false : ['required', 'enum'].includes(keyword) ? [] : ['title', 'description', '$ref', 'pattern', 'format'].includes(keyword) ? '' : keyword === 'additionalProperties' ? true : 0;
};
/** @param {Record<string, any>} props */
export function BulkSchemaAuthoringEditor({ source, draft, onDraftChange, onOpenStructure, onOpenConstraints }) {
  const latest = React.useRef(null);
  if (!source) { latest.current = null; return null; }
  const state = bulkState(draft); latest.current = { source, state, onDraftChange };
  const change = next => updateBulkState(onDraftChange, next), setStructure = patch => change({ ...state, structure: { ...state.structure, ...patch }, message: '' }), setConstraint = patch => change({ ...state, constraint: { ...state.constraint, ...patch }, message: '' });
  const attempt = action => { try { change(action()); } catch (error) { change({ ...state, message: error.message }); } };
  const stageStructure = () => attempt(() => {
    const form = state.structure, path = pathFromText(form.path);
    if (form.operation === 'add' && ['properties','$defs'].includes(form.relation) && !form.key) throw new Error('Enter a property or definition key.');
    /** @type {{type:string,title?:string,properties?:object,items?:object}} */
    const value = { type:form.type, ...(form.title ? {title:form.title} : {}) };
    if(form.type==='object') value.properties={};
    if(form.type==='array' && form.itemType)
      value.items=form.itemType==='object'?{type:'object',properties:{}}:{type:form.itemType};
    if(source['x-fullmeta-ui-tree']?.infer && form.relation==='properties'
       && ['object','array'].includes(form.type) && form.settingsOnly) value['x-fullmeta-tree']='settings';
    const row = form.operation === 'add' ? { op:'add', path:pointer([...path,form.relation,...(['properties','$defs'].includes(form.relation)?[form.key]:[])]),
      value, ...(form.relation==='properties'?{required:form.required==='true'}:{}) }
      : form.operation === 'type' ? { op: 'set', path: pointer([...path, 'type']), value: form.type } : { op: 'required', path: pointer(path), value: form.required === 'true' };
    return stageSchemaAuthoringRows(source, state, [...state.rows, row]);
  });
  const stageConstraint = () => attempt(() => {
    const form = state.constraint, row = { op: form.operation, path: pointer([...pathFromText(form.path), form.keyword]), ...(form.operation === 'set' ? { value: readStructuredValueDraft(form.valueDraft) } : {}) };
    return stageSchemaAuthoringRows(source, state, [...state.rows, row]);
  });
  const load = next => { const rows = schemaAuthoringRowsFromText(next.batch.text, { format: next.batch.format }); const result = stageSchemaAuthoringRows(source, next, next.batch.mode === 'replace' ? rows : [...next.rows, ...rows]); return { ...result, batch: { ...result.batch, batchPending: false } }; };
  const loadBatch = () => attempt(() => load(state));
  const readFile = async file => {
    if (!file) return;
    const openedSource = source, openedTarget = state.target;
    try { const text = (await file.text()).replace(/^\uFEFF/, ''), current = latest.current;
      if (!current || current.source !== openedSource || current.state.target !== openedTarget) throw new Error('Import target changed while reading. Select the file again.');
      const next = { ...current.state, batch: { ...current.state.batch, text, format: /\.tsv$/i.test(file.name) ? 'tsv' : 'json', batchPending: true } };
      try { updateBulkState(current.onDraftChange, load(next)); } catch (error) { updateBulkState(current.onDraftChange, { ...next, message: `Batch rejected; staged rows were preserved. ${error.message}` }); }
    } catch (error) { const current = latest.current; if (current?.source === openedSource) updateBulkState(current.onDraftChange, { ...current.state, message: error.message }); }
  };
  const targetChange = target => { if ((state.rows.length || state.batch.batchPending) && !globalThis.confirm('Discard staged rows and batch text before changing declarations?')) return; change({ ...bulkSchemaAuthoringDialogDraft(source, pathFromText(target)), target }); };
  const detailed = callback => { if ((state.rows.length || state.batch.batchPending) && !globalThis.confirm('Discard this staged batch and open the separate detailed tool?')) return; callback?.(pathFromText(state.target)); };
  const structure = state.structure, constraint = state.constraint, structural = state.rows.filter(row => modeFor(row) === 'structure').length;
  let pickerView = null;
  if (state.picker) {
    let document = source; try { document = schemaWithAuthoringBatch(source, state.rows, { targetPath: state.target }).document; } catch { /* A rejected staged draft does not hide existing paths. */ }
    const query = state.picker.query.toLowerCase(), visible = schemaAuthoringPathEntries(document).filter(entry => !query || [entry.title, entry.schemaPointer, entry.dataPointer || '', entry.referencePath || ''].join(' ').toLowerCase().includes(query));
    const selected = visible.find(entry => `${entry.schemaPointer}\n${entry.dataPointer ?? '(unbound)'}` === state.picker.selectedKey) || visible[0] || null;
    pickerView = { title: 'Schema authoring paths', query: state.picker.query, representation: 'schemaPointer', visible, selected, status: state.picker.status || `${visible.length} available paths.` };
  }
  const pickerCommand = async command => {
    if (command.type === 'path.close') change({ ...state, picker: null });
    else if (command.type === 'path.query') change({ ...state, picker: { ...state.picker, query: command.value, selectedKey: '', status: '' } });
    else if (command.type === 'path.select') change({ ...state, picker: { ...state.picker, selectedKey: command.key, status: '' } });
    else if (command.type === 'path.use' && pickerView.selected) change({ ...state, [state.picker.field]: { ...state[state.picker.field], path: pickerView.selected.schemaPointer }, picker: null });
    else if (command.type === 'path.copy' && pickerView.selected?.[command.key] !== null) { try { await navigator.clipboard.writeText(pickerView.selected[command.key]); const current = latest.current; if (current?.source === source && current.state.picker) updateBulkState(current.onDraftChange, { ...current.state, picker: { ...current.state.picker, status: `Copied ${command.label.toLowerCase()}.` } }); } catch { change({ ...state, picker: { ...state.picker, status: 'Select and copy the path from its field.' } }); } }
  };
  return <section><p>Stage fields, definitions and constraints together. Preview checks all staged rows before you apply the draft.</p><div className="schema-bulk-toolbar"><BulkSelect label="Schema batch target" value={state.target} choices={targetsFor(source).map(entry => [pointer(entry.path), `${pointer(entry.path)} · ${entry.kind} · ${entry.title}`])} onChange={targetChange} /><BulkSelect label="Schema authoring mode" value={state.mode} choices={[[ 'structure', 'Structure' ], ['constraints', 'Constraints']]} onChange={mode => change({ ...state, mode })} /></div><p role="status">Target {state.target} · {state.rows.length} staged rows ({structural} structure, {state.rows.length - structural} constraints){state.batch.batchPending && ' · Load or clear edited batch text before previewing.'}</p>
    {state.mode === 'structure' ? <section className="schema-batch-mode"><h3>Structure</h3><div className="schema-batch-form"><BulkSelect label="Structure operation" value={structure.operation} choices={[[ 'add', 'Add schema' ], ['type', 'Set type'], ['required', 'Set required status']]} onChange={operation => setStructure({ operation })} /><BulkText label="Structure parent or declaration JSON Pointer" value={structure.path} onChange={path => setStructure({ path })} /><BulkButton onClick={() => change({ ...state, picker: { field: 'structure', query: '', selectedKey: '', status: '' } })}>Pick structure path…</BulkButton><BulkSelect label="Schema parent relation" value={structure.relation} choices={[[ 'properties', 'Object property' ], ['$defs','Reusable definition'], ['items', 'Array items'], ['additionalProperties', 'Map values']]} disabled={structure.operation !== 'add'} onChange={relation => setStructure({ relation })} /><BulkText label="New schema field key" value={structure.key} disabled={structure.operation !== 'add' || !['properties','$defs'].includes(structure.relation)} onChange={key => setStructure({ key })} /><BulkSelect label="New schema type" value={structure.type} choices={types} disabled={structure.operation === 'required'} onChange={type => setStructure({ type, settingsOnly:false })} />
    {structure.operation==='add' && structure.type==='array' && <BulkSelect label="Array item type" value={structure.itemType||''}
      choices={[[ '', 'Define later' ],...types.map(type=>[type,type])]} onChange={itemType=>setStructure({itemType,settingsOnly:false})}/>}
    {structure.operation==='add' && source['x-fullmeta-ui-tree']?.infer && structure.relation==='properties'
      && (structure.type==='object' || structure.type==='array' && (!structure.itemType || structure.itemType==='object'))
      && <label><input type="checkbox" checked={!!structure.settingsOnly} onChange={event=>setStructure({settingsOnly:event.target.checked})}/>Show in settings only</label>}
    <BulkText label="New schema title" value={structure.title} disabled={structure.operation !== 'add'} onChange={title => setStructure({ title })} /><BulkSelect label="Schema field required status" value={structure.required} choices={[[ 'false', 'Optional' ], ['true', 'Required']]} disabled={structure.operation === 'type' || structure.operation === 'add' && structure.relation !== 'properties'} onChange={required => setStructure({ required })} /></div><BulkButton onClick={stageStructure}>Stage structure row</BulkButton></section> : <section className="schema-batch-mode"><h3>Constraints</h3><BulkText label="Constraint declaration JSON Pointer" value={constraint.path} onChange={path => setConstraint({ path })} /><BulkButton onClick={() => change({ ...state, picker: { field: 'constraint', query: '', selectedKey: '', status: '' } })}>Pick constraint path…</BulkButton><BulkSelect label="Schema constraint keyword" value={constraint.keyword} choices={[...keywords].filter(key => key !== 'type')} onChange={keyword => setConstraint({ keyword, valueDraft: structuredValueDraft(defaultConstraintValue(keyword)) })} /><BulkSelect label="Constraint operation" value={constraint.operation} choices={[[ 'set', 'Set' ], ['remove', 'Remove keyword']]} onChange={operation => setConstraint({ operation })} />{constraint.operation === 'set' ? <StructuredValueEditor draft={constraint.valueDraft} label="Constraint value" onDraftChange={valueDraft => setConstraint({ valueDraft })} /> : null}<BulkButton onClick={stageConstraint}>Stage constraint row</BulkButton></section>}
    {pickerView ? <section className="schema-authoring-path-dialog" aria-label="Schema authoring paths"><SchemaAuthoringPathPicker view={pickerView} onCommand={pickerCommand} /></section> : null}
    <div className="schema-batch-queue"><table className="schema-structure-table schema-bulk-table"><thead><tr>{['Row', 'Schema path', 'Operation', 'Native value', 'Actions'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{state.rows.map((row, index) => modeFor(row) === state.mode ? <tr key={index}><td>{index + 1}</td><td><code>{row.path}</code></td><td>{row.op}</td><td><code>{row.op === 'remove' ? '(remove)' : JSON.stringify(row.value)}</code></td><td><BulkButton onClick={() => change({ ...state, rows: state.rows.filter((_, at) => at !== index), message: '' })}>Remove staged row</BulkButton></td></tr> : null)}</tbody></table></div>
    <details className="schema-validation-batch-worksheet"><summary>Import combined structure and constraint rows</summary><p>Use op, an absolute schema JSON Pointer, value and optional required. To share definitions across fields, select the root target (#). Enter parent rows first.</p><BulkText multiline label="Schema authoring batch text" value={state.batch.text} onChange={text => change({ ...state, batch: { ...state.batch, text, batchPending: Boolean(text.trim()) }, message: '' })} /><BulkSelect label="Schema batch text format" value={state.batch.format} choices={[[ 'json', 'JSON' ], ['tsv', 'TSV']]} onChange={format => change({ ...state, batch: { ...state.batch, format, batchPending: Boolean(state.batch.text.trim()) } })} /><BulkSelect label="Schema batch load operation" value={state.batch.mode} choices={[[ 'append', 'Append rows' ], ['replace', 'Replace staged batch']]} onChange={mode => change({ ...state, batch: { ...state.batch, mode, batchPending: Boolean(state.batch.text.trim()) } })} /><WorkspaceFileButton label="Import schema authoring batch file" onFile={readFile}/><BulkButton onClick={loadBatch}>Load batch rows</BulkButton><BulkButton onClick={() => { if (state.batch.batchPending && !globalThis.confirm('Replace unloaded batch text with staged rows?')) return; change({ ...state, batch: { ...state.batch, format: 'json', text: JSON.stringify(state.rows, null, 2), batchPending: false } }); }}>Show staged rows</BulkButton><BulkButton onClick={() => change({ ...state, batch: { ...state.batch, text: '', batchPending: false } })}>Clear batch text</BulkButton></details>
    {onOpenStructure ? <BulkButton onClick={() => detailed(onOpenStructure)}>Detailed nested structure…</BulkButton> : null}{onOpenConstraints ? <BulkButton onClick={() => detailed(onOpenConstraints)}>Detailed field constraints…</BulkButton> : null}<BulkButton onClick={() => change({ ...state, rows: [], batch: { ...state.batch, text: '', batchPending: false }, message: '' })}>Clear staged batch</BulkButton>{state.message ? <p role="status">{state.message}</p> : null}
  </section>;
}
/** @param {Record<string, any>} options */
export function createBulkSchemaAuthoringDialog({ getDocument, validateCandidate, applyCandidate, onOpenStructure, onOpenConstraints }) {
  let api;
  const advanced = callback => path => { api.close(); callback(path); };
  const Editor = props => <BulkSchemaAuthoringEditor {...props} onOpenStructure={onOpenStructure ? advanced(onOpenStructure) : null} onOpenConstraints={onOpenConstraints ? advanced(onOpenConstraints) : null} />;
  api = createCandidateDialog({ title: 'Fields and constraints', toolId: 'bulkSchemaAuthoring', className: 'schema-bulk-schema-dialog', getDocument, validateCandidate,
    applyCandidate: (candidate, message, options) => { validateCandidate(candidate, options); applyCandidate(candidate, message, options); },
    initialDraft: bulkSchemaAuthoringDialogDraft, buildCandidate: bulkSchemaAuthoringDialogCandidate, Editor,
    message: 'Applied schema authoring rows. Candidate validation passed. Save the schema to keep the changes.' });
  return api;
}

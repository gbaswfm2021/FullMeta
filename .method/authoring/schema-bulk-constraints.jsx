import React from '@fullmeta/module/ui.js';
import { schemaObjectTables } from './schema-bulk-authoring.js';
import { createCandidateDialog } from '@fullmeta/module/model-editor/candidate-dialog.js';
import { fieldConstraintDraft, schemaWithBulkFieldConstraints, kindLabel, boundOptions, extras, crossTemplateSpecs, templateValue, templateChanges } from './schema-bulk-constraints.model.js';
import { bulkState, updateBulkState, cleanBulkData, sameBulkValue as same, bulkPointer, BulkText, BulkSelect, BulkToggle, BulkButton } from '@fullmeta/module/model-editor/bulk-dialog-controls.js';
export { fieldConstraintDraft, schemaWithBulkFieldConstraints } from './schema-bulk-constraints.model.js';
const at = (source, path) => path.reduce((value, key) => value?.[key], source);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const kinds = ['string', 'number', 'integer', 'array', 'object', 'boolean', 'null'];
const shape = values => JSON.stringify([values.kind, values.kind === 'array' ? values.itemKind : '']);
const crossRows = (rows, key, group) => rows.filter(row => row.key === key && shape(row.values) === group);
const crossGroups = (rows, key) => [...new Set(rows.filter(row => row.key === key).map(row => shape(row.values)))];
export function constraintCrossSelection(rows, key, group = crossGroups(rows, key)[0] || '["",""]') {
  const eligible = crossRows(rows, key, group), [kind, itemKind] = JSON.parse(group);
  return { key, group, selected: eligible.map(row => row.target), templates: Object.fromEntries(crossTemplateSpecs(kind, itemKind).map(spec => {
    const rawKey = spec.kind === 'lower' || spec.kind === 'upper' ? `${spec.id.startsWith('item') ? `item${spec.kind[0].toUpperCase()}${spec.kind.slice(1)}` : spec.kind}Value` : spec.id;
    const values = eligible.map(row => row.values[rawKey]);
    return [spec.id, { action: 'keep', value: values.length && values.every(value => value === values[0]) && typeof values[0] === 'string' ? values[0] : '' }];
  })) };
}
/** @param {any} source @param {any} initialPath @param {any} generatedOwnerAtPath */
export function bulkFieldConstraintsDialogDraft(source, initialPath = [], generatedOwnerAtPath = null) {
  const tables = schemaObjectTables(source);
  if (!tables.length) throw new Error('This schema has no object declaration with fields.');
  const path = Array.isArray(initialPath) ? initialPath : initialPath?.path || [];
  const current = tables.filter(table => table.path.every((part, index) => path[index] === part)).sort((left, right) => right.path.length - left.path.length)[0] || tables[0];
  const rows = tables.flatMap(table => Object.keys(at(source, table.path).properties || {}).filter(key => object(at(source, table.path).properties[key])).map(key => ({ target: JSON.stringify(table.path), path: table.path, key,
    generated: Boolean(generatedOwnerAtPath?.(source, [...table.path, 'properties', key])), values: fieldConstraintDraft(source, table.path, key) })));
  const keys = [...new Set(rows.map(row => row.key))].sort((left, right) => rows.filter(row => row.key === right).length - rows.filter(row => row.key === left).length || left.localeCompare(right));
  return cleanBulkData({ mode: 'declaration', target: JSON.stringify(current.path), filter: '', rows, cross: constraintCrossSelection(rows, keys[0]) });
}
export function bulkFieldConstraintsDialogCandidate(source, state, generatedOwnerAtPath = null) {
  const candidate = structuredClone(source), allowGeneratedSubtrees = [], changes = [];
  if (state.mode === 'field-key') {
    const rows = crossRows(state.rows, state.cross.key, state.cross.group).filter(row => state.cross.selected.includes(row.target));
    if (!rows.length) throw new Error('Select at least one editable declaration.');
    const [kind, itemKind] = JSON.parse(state.cross.group);
    const fields = templateChanges(crossTemplateSpecs(kind, itemKind).map(spec => ({ spec, action: { value: state.cross.templates[spec.id].action }, value: { value: state.cross.templates[spec.id].value } })));
    if (!Object.keys(fields).length) throw new Error('Choose an action for at least one constraint.');
    for (const row of rows) { schemaWithBulkFieldConstraints(source, row.path, [{ key: row.key, changes: fields }], generatedOwnerAtPath, candidate); changes.push({ path: [...row.path, 'properties', row.key], changes: fields }); allowGeneratedSubtrees.push([...row.path, 'properties', row.key]); if (Object.hasOwn(fields, 'required')) allowGeneratedSubtrees.push([...row.path, 'required']); }
  } else {
    for (const row of state.rows) {
      const baseline = fieldConstraintDraft(source, row.path, row.key), activeItemType = row.values.itemType || baseline.itemKind;
      const fields = Object.fromEntries(Object.entries(row.values).filter(([key, value]) => {
        if (['kind', 'itemKind'].includes(key) || same(value, baseline[key])) return false;
        if (['itemMinLength', 'itemMaxLength', 'itemPattern'].includes(key)) return activeItemType === 'string';
        if (key.startsWith('item') && key !== 'itemType') return ['number', 'integer'].includes(activeItemType);
        return true;
      }));
      if (!Object.keys(fields).length) continue;
      schemaWithBulkFieldConstraints(source, row.path, [{ key: row.key, changes: fields }], generatedOwnerAtPath, candidate);
      changes.push({ path: [...row.path, 'properties', row.key], changes: fields }); allowGeneratedSubtrees.push([...row.path, 'properties', row.key]);
      if (Object.hasOwn(fields, 'required')) allowGeneratedSubtrees.push([...row.path, 'required']);
    }
  }
  if (!changes.length) throw new Error('Edit at least one constraint cell before previewing.');
  if (same(candidate, source)) throw new Error('The template already matches every selected declaration.');
  return { candidate, allowGeneratedSubtrees, changes };
}
/** @param {Record<string, any>} props */
export function FieldConstraintRow({ source, row, onChange }) {
  const values = row.values, key = row.key, kind = values.kind;
  const set = (name, value) => onChange({ ...row, values: { ...values, [name]: value, ...(name.endsWith('Kind') && !value ? { [name.replace(/Kind$/, 'Value')]: '' } : {}) } });
  const text = (name, label) => <BulkText label={`${label} for ${key}`} value={values[name]} onChange={value => set(name, value)} />;
  const bounds = (prefix, lower) => <><BulkSelect label={`${lower ? 'Lower' : 'Upper'} ${prefix ? 'item ' : ''}bound kind for ${key}`} value={values[`${prefix}${prefix ? lower ? 'Lower' : 'Upper' : lower ? 'lower' : 'upper'}Kind`]} choices={boundOptions(lower)} onChange={value => set(`${prefix}${prefix ? lower ? 'Lower' : 'Upper' : lower ? 'lower' : 'upper'}Kind`, value)} />{text(`${prefix}${prefix ? lower ? 'Lower' : 'Upper' : lower ? 'lower' : 'upper'}Value`, `${lower ? 'Lower' : 'Upper'} ${prefix ? 'item ' : ''}bound`)}</>;
  const items = at(source, [...row.path, 'properties', key])?.items, canCreate = items === undefined || object(items) && !Object.keys(items).length, itemType = values.itemType || values.itemKind;
  return <tr data-kind={kind || 'other'}><td><strong>{key}</strong>{row.generated ? <span>Generated · editable here</span> : null}</td><td>{kindLabel(kind)}</td><td><BulkToggle label={`Required ${key}`} value={values.required} onChange={value => set('required', value)} /></td><td>{kind === 'string' ? text('minLength', 'Minimum length') : ['number', 'integer'].includes(kind) ? bounds('', true) : kind === 'array' ? text('minItems', 'Minimum items') : kind === 'object' ? text('minProperties', 'Minimum properties') : '—'}</td><td>{kind === 'string' ? text('maxLength', 'Maximum length') : ['number', 'integer'].includes(kind) ? bounds('', false) : kind === 'array' ? text('maxItems', 'Maximum items') : kind === 'object' ? text('maxProperties', 'Maximum properties') : '—'}</td><td>{kind === 'string' ? text('pattern', 'Pattern') : kind === 'object' ? <BulkSelect label={`Extra properties for ${key}`} value={values.additionalProperties} choices={[...extras, ['custom', 'Custom · inspect field']]} disabled={values.additionalProperties === 'custom'} onChange={value => set('additionalProperties', value)} /> : kind === 'array' ? <div className="schema-bulk-array-constraints"><BulkSelect label={`Unique items for ${key}`} value={values.uniqueItems} choices={[[ '', 'Unspecified' ], ['true', 'Unique'], ['false', 'Duplicates allowed']]} onChange={value => set('uniqueItems', value)} /><BulkSelect label={`Item type for ${key}`} value={itemType} choices={[[ '', canCreate ? 'No item schema' : 'Custom item schema' ], ...kinds.map(kind => [kind, kindLabel(kind)])]} disabled={!canCreate} onChange={value => set('itemType', value)} />{itemType === 'string' ? <div>{text('itemMinLength', 'Minimum item length')}{text('itemMaxLength', 'Maximum item length')}{text('itemPattern', 'Item pattern')}</div> : ['number', 'integer'].includes(itemType) ? <div>{bounds('item', true)}{bounds('item', false)}</div> : null}</div> : '—'}</td></tr>;
}
const templateOptions = spec => spec.kind === 'required' ? [['keep', 'Keep'], ['required', 'Require'], ['optional', 'Optional']] : spec.kind === 'lower' ? [['keep', 'Keep'], ['remove', 'Remove'], ['minimum', 'Inclusive'], ['exclusiveMinimum', 'Exclusive']] : spec.kind === 'upper' ? [['keep', 'Keep'], ['remove', 'Remove'], ['maximum', 'Inclusive'], ['exclusiveMaximum', 'Exclusive']] : spec.kind === 'unique' ? [['keep', 'Keep'], ['remove', 'Unspecified'], ['true', 'Unique'], ['false', 'Allow duplicates']] : spec.kind === 'extra' ? [['keep', 'Keep'], ['remove', 'Unspecified'], ...extras.filter(([value]) => value)] : [['keep', 'Keep'], ['set', 'Set value'], ['remove', 'Remove']];
/** @param {Record<string, any>} props */
export function BulkFieldConstraintsEditor({ source, draft, onDraftChange }) {
  if (!source) return null;
  const state = bulkState(draft), tables = schemaObjectTables(source), change = next => updateBulkState(onDraftChange, next), cross = state.cross;
  const keys = [...new Set(state.rows.map(row => row.key))].sort((left, right) => String(left).localeCompare(String(right))), groups = crossGroups(state.rows, cross.key);
  const eligible = crossRows(state.rows, cross.key, cross.group), selected = eligible.filter(row => cross.selected.includes(row.target)), [kind, itemKind] = JSON.parse(cross.group);
  const setCross = next => change({ ...state, cross: { ...cross, ...next } });
  return <section><p>Inspect and edit constraints within declarations or apply a template across matching field keys. Unknown schema keywords survive.</p><BulkSelect label="Editing scope" value={state.mode} choices={[[ 'declaration', 'One object declaration' ], ['field-key', 'Same field across declarations']]} onChange={mode => change({ ...state, mode })} />{state.mode === 'declaration' ? <section><div className="schema-bulk-toolbar"><BulkSelect label="Object declaration" value={state.target} choices={tables.map(table => [JSON.stringify(table.path), `${bulkPointer(table.path)} · ${table.title} · ${table.count} fields`])} onChange={target => change({ ...state, target })} /><BulkSelect label="Show field types" value={state.filter} choices={[[ '', 'All types' ], ...kinds.map(kind => [kind, kindLabel(kind)])]} onChange={filter => change({ ...state, filter })} /></div><p>Changes remain staged when switching declarations. Minimum and maximum follow the field type; generated fields can be edited here.</p><div className="schema-bulk-table-wrap"><table className="schema-structure-table schema-bulk-table schema-bulk-constraints-table"><thead><tr>{['Field', 'Type', 'Required', 'Minimum', 'Maximum', 'Pattern / item rules / extra properties'].map(title => <th key={title}>{title}</th>)}</tr></thead><tbody>{state.rows.filter(row => row.target === state.target && (!state.filter || row.values.kind === state.filter)).map(row => <FieldConstraintRow key={row.key} source={source} row={row} onChange={next => change({ ...state, rows: state.rows.map(item => item === row ? next : item) })} />)}</tbody></table></div></section> : <section className="schema-bulk-cross-panel"><BulkSelect label="Field key" value={cross.key} choices={keys.map(key => [key, `${key} · ${state.rows.filter(row => row.key === key).length} declarations`])} onChange={key => change({ ...state, cross: constraintCrossSelection(state.rows, key) })} /><BulkSelect label="Field shape" value={cross.group} choices={groups.map(group => { const [kind, item] = JSON.parse(group); return [group, `${kindLabel(kind)}${item ? ` of ${kindLabel(item)}` : ''} · ${crossRows(state.rows, cross.key, group).length} declarations`]; })} onChange={group => change({ ...state, cross: constraintCrossSelection(state.rows, cross.key, group) })} /><p>{selected.length} selected of {eligible.length} matching declarations. Only actions other than Keep will change.</p><BulkButton onClick={() => setCross({ selected: eligible.map(row => row.target) })}>Select eligible</BulkButton><BulkButton onClick={() => setCross({ selected: [] })}>Clear selection</BulkButton><div className="schema-bulk-cross-declarations">{eligible.map(row => <BulkToggle key={row.target} label={`Apply to ${bulkPointer([...row.path, 'properties', row.key])}`} value={cross.selected.includes(row.target)} onChange={checked => setCross({ selected: checked ? [...cross.selected, row.target] : cross.selected.filter(target => target !== row.target) })} />)}</div><table className="schema-structure-table schema-bulk-table"><thead><tr>{['Constraint', 'Current across selection', 'Action', 'New value'].map(title => <th key={title}>{title}</th>)}</tr></thead><tbody>{crossTemplateSpecs(kind, itemKind).map(spec => { const template = cross.templates[spec.id], current = selected.map(row => templateValue(fieldConstraintDraft(source, row.path, row.key), spec)); const edit = values => setCross({ templates: { ...cross.templates, [spec.id]: { ...template, ...values } } }); return <tr key={spec.id}><td>{spec.label}</td><td>{!current.length ? 'Select a declaration' : current.every(value => value === current[0]) ? current[0] : `Mixed · ${new Set(current).size} values`}</td><td><BulkSelect label={`${spec.label} action`} value={template.action} choices={templateOptions(spec)} onChange={action => edit({ action })} /></td><td>{['text', 'lower', 'upper'].includes(spec.kind) ? <BulkText label={`${spec.label} new value`} value={template.value} disabled={!['set', 'minimum', 'exclusiveMinimum', 'maximum', 'exclusiveMaximum'].includes(template.action)} onChange={value => edit({ value })} /> : '—'}</td></tr>; })}</tbody></table></section>}</section>;
}
/** @param {Record<string, any>} options */
export function createBulkFieldConstraintsDialog({ getDocument, validateCandidate, applyCandidate, generatedOwnerAtPath = null }) {
  return createCandidateDialog({ title: 'Bulk field constraints', toolId: 'bulkConstraints', className: 'schema-bulk-constraints-dialog', getDocument, validateCandidate, applyCandidate,
    initialDraft: (source, context) => bulkFieldConstraintsDialogDraft(source, context, generatedOwnerAtPath), buildCandidate: (source, state) => bulkFieldConstraintsDialogCandidate(source, state, generatedOwnerAtPath), Editor: BulkFieldConstraintsEditor,
    message: 'Applied bulk field constraints. Save the schema to keep the changes.' });
}

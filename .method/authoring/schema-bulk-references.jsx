import { fieldUiBehavior } from '@fullmeta/module/annotations.js';
import React from '@fullmeta/module/ui.js';
import { schemaObjectTables } from './schema-bulk-authoring.js';
import { createCandidateDialog } from '@fullmeta/module/model-editor/candidate-dialog.js';
import { ReferenceFilterEditor, referenceFilterDraft, referenceFilterDraftAfterCommand, referenceTargetSchemaFromDraft } from '@fullmeta/module/widgets/reference-selector/widget.js';
import { referenceDraft, referenceKeys, referenceFields, schemaWithBulkReferences } from './schema-bulk-references.model.js';
import { bulkState, updateBulkState, cleanBulkData, sameBulkValue as same, bulkPointer, BulkText, BulkSelect, BulkToggle, BulkButton } from '@fullmeta/module/model-editor/bulk-dialog-controls.js';
export { schemaWithBulkReferences } from './schema-bulk-references.model.js';
const at = (source, path) => path.reduce((value, key) => value?.[key], source);
const object = value => value && typeof value === 'object' && !Array.isArray(value);

/** Data-only state also preserves unfinished filter rows across debug export/restore. */
/** @param {any} source @param {any} initialPath @param {any} generatedOwnerAtPath */
export function bulkReferenceDialogDraft(source, initialPath = [], generatedOwnerAtPath = null) {
  const tables = schemaObjectTables(source,{references:true});
  if (!tables.length) throw new Error('This schema has no object declaration with fields.');
  const entries = new Map();
  for (const table of tables) {
    const declaration = at(source, table.path);
    const fields = [...(table.standalone || referenceKeys.some(key => object(declaration?.[key])) ? [{ key: table.path.at(-1) || '(declaration)', child: declaration, path: table.path }] : []),
      ...Object.entries(declaration?.properties || {}).map(([key, child]) => ({ key, child, path: [...table.path, 'properties', key] }))];
    for (const { key, child, path } of fields) {
      if (!object(child)) continue;
      const present = referenceKeys.filter(name => object(child[name]));
      const candidate = present.length > 0 || /(?:Id|Ids|Ref|Refs|Reference|References)$/.test(key) || key === 'membership' || fieldUiBehavior(child)?.payload?.widget?.type === 'referenceSelector';
      for (const annotationKey of present.length ? present : [referenceKeys[0]]) {
        const identity = `${bulkPointer(path)}/${annotationKey}`;
        const existing = entries.get(identity);
        if (existing) { existing.groups.push(JSON.stringify(table.path)); continue; }
        entries.set(identity, { identity, path, key, groups: [JSON.stringify(table.path)], candidate, annotationKey, selectedKey: annotationKey,
          fixedKey: present.length > 0, locked: Boolean(generatedOwnerAtPath?.(source, path) || generatedOwnerAtPath?.(source, [...path, annotationKey])),
          values: referenceDraft(child[annotationKey]), filter: referenceFilterDraft(child[annotationKey]?.targetSchema), expanded: false });
      }
    }
  }
  const path = Array.isArray(initialPath) ? initialPath : initialPath?.path || [];
  const current = path.length && tables.filter(table => table.path.every((part, index) => path[index] === part)).sort((left, right) => right.path.length - left.path.length)[0];
  return cleanBulkData({ target: current ? JSON.stringify(current.path) : 'all-candidates', rows: [...entries.values()] });
}
export function bulkReferenceDialogCandidate(source, state, generatedOwnerAtPath = null) {
  const edits = [];
  for (const row of state.rows) {
    if (row.locked) continue;
    const field=at(source,row.path);
    if (row.selectedKey!==row.annotationKey || (row.annotationKey!==referenceKeys[0] && !Object.hasOwn(field || {},row.annotationKey)))
      throw new Error('New field references use '+referenceKeys[0]+'.');
    const original = field?.[row.annotationKey];
    const values = { ...row.values, targetSchema: referenceTargetSchemaFromDraft(original?.targetSchema, row.filter) };
    if (!same(values, referenceDraft(original)) || row.selectedKey !== row.annotationKey) edits.push({ path: row.path, annotationKey: row.selectedKey, values });
  }
  return { candidate: schemaWithBulkReferences(source, edits, generatedOwnerAtPath), changes: edits };
}
/** @param {Record<string, any>} props */
export function BulkReferencesEditor({ source, draft, onDraftChange }) {
  if (!source) return null;
  const state = bulkState(draft), tables = schemaObjectTables(source,{references:true}), all = state.target === 'all-candidates';
  const rows = state.rows.filter(row => all ? row.candidate : row.groups.includes(state.target));
  const change = next => updateBulkState(onDraftChange, next);
  const patch = (identity, values) => change({ ...state, rows: state.rows.map(row => row.identity === identity ? { ...row, ...values } : row) });
  const field = (row, name, value) => patch(row.identity, { values: { ...row.values, [name]: value, ...(name === 'enabled' ? {} : { enabled: true }) } });
  return <section><p>Edit reference paths, target filters, uniqueness, and deletion behavior. Changes in different declarations stay staged together.</p>
    <BulkSelect label="Object declaration" value={state.target} choices={[[ 'all-candidates', 'All reference candidates · across declarations' ], ...tables.map(table => [JSON.stringify(table.path), `${bulkPointer(table.path)} · ${table.title} · ${table.count} fields`])]} onChange={target => change({ ...state, target })} />
    <p>{rows.length} reference slots. Generated fields remain read only. Paths use dotted property keys.</p>
    <div className="schema-bulk-table-wrap"><table className="schema-structure-table schema-bulk-table schema-bulk-reference-table"><thead><tr>{['Field', 'Use', 'Scope', 'Target path', 'Target property', 'Target label', 'Target filter'].map(name => <th key={name}>{name}</th>)}</tr></thead><tbody>{rows.map(row => <React.Fragment key={row.identity}><tr><td><strong>{row.key}</strong><small>{bulkPointer(row.path)}</small>{row.annotationKey!==referenceKeys[0] && <small>{row.annotationKey}</small>}<BulkButton aria-expanded={row.expanded} onClick={() => patch(row.identity, { expanded: !row.expanded })}>More reference settings</BulkButton>{row.locked ? <span>Generated · read only</span> : null}</td><td><BulkToggle label={`Enable reference for ${row.key}`} value={row.values.enabled} disabled={row.locked} onChange={value => field(row, 'enabled', value)} /></td><td><BulkSelect label={`Reference scope for ${row.key}`} value={row.values.scope} disabled={row.locked} choices={[['', 'Default component'], ['component', 'Component'], ['model', 'Model'], ['root', 'Root']]} onChange={value => field(row, 'scope', value)} /></td>{['targetPath', 'targetProperty', 'targetLabel'].map(name => <td key={name}><BulkText label={`Reference ${name.replace(/([A-Z])/g, ' $1').toLowerCase()} for ${row.key}`} value={row.values[name]} disabled={row.locked} onChange={value => field(row, name, value)} /></td>)}<td><span>{row.filter.mode === 'none' ? 'Any target' : 'Filtered'}</span><BulkButton onClick={() => patch(row.identity, { expanded: true })}>Edit filter</BulkButton></td></tr>{row.expanded ? <tr className="schema-bulk-annotation-detail-row"><td colSpan={7}><div className="schema-bulk-reference-extra">{referenceFields.slice(4).map(([name, label]) => <BulkText key={name} label={`${label} for ${row.key}`} value={row.values[name]} disabled={row.locked} onChange={value => field(row, name, value)} />)}<BulkSelect label={`Key reference for ${row.key}`} value={row.values.keyReference} choices={[['', 'Unspecified'], ['true', 'Yes'], ['false', 'No']]} disabled={row.locked} onChange={value => field(row, 'keyReference', value)} /><BulkText label={`Entities by dimension for ${row.key}`} placeholder="2:domain,boundary; 3:domain,boundary,edge" value={row.values.entitiesByDimension} disabled={row.locked} onChange={value => field(row, 'entitiesByDimension', value)} /></div><ReferenceFilterEditor view={{ draft: row.filter, disabled: row.locked }} onCommand={command => patch(row.identity, { filter: referenceFilterDraftAfterCommand(row.filter, command), values: { ...row.values, enabled: true } })} /></td></tr> : null}</React.Fragment>)}</tbody></table></div>
  </section>;
}
/** @param {Record<string, any>} options */
export function createBulkReferenceDialog({ getDocument, validateCandidate, applyCandidate, generatedOwnerAtPath = null }) {
  return createCandidateDialog({ title: 'References', toolId: 'bulkReferences', className: 'schema-bulk-reference-dialog', getDocument, validateCandidate, applyCandidate,
    initialDraft: (source, context) => bulkReferenceDialogDraft(source, context, generatedOwnerAtPath),
    buildCandidate: (source, state) => bulkReferenceDialogCandidate(source, state, generatedOwnerAtPath), Editor: BulkReferencesEditor,
    message: 'Applied bulk field references. Save the schema to keep the changes.' });
}

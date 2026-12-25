import React from '@fullmeta/module/ui.js';
import { schemaObjectTables } from './schema-bulk-authoring.js';
import { createCandidateDialog } from '@fullmeta/module/model-editor/candidate-dialog.js';
import { schemaWithBulkEditActions, insertionEffectDraft, insertionEffectFromDraft, insertionEffectsFromTsv, setString } from './schema-bulk-edit-actions.model.js';
import { bulkState, updateBulkState, cleanBulkData, bulkPointer, BulkText, BulkSelect, BulkToggle, BulkButton } from '@fullmeta/module/model-editor/bulk-dialog-controls.js';
export { schemaWithBulkEditActions } from './schema-bulk-edit-actions.model.js';
const at = (source, path) => path.reduce((value, key) => value?.[key], source);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const mark = (values, name) => [...new Set([...values, name])];
const declarations = source => schemaObjectTables(source).filter(table => Object.values(at(source, table.path)?.properties || {}).some(value => object(value) && (value.type === 'array' || object(value.items) || object(value['x-fullmeta-edit']))));
/** @param {any} source @param {any} initialPath @param {any} generatedOwnerAtPath */
export function bulkEditActionsDialogDraft(source, initialPath = [], generatedOwnerAtPath = null) {
  const tables = declarations(source);
  if (!tables.length) throw new Error('This schema has no collection fields.');
  const path = Array.isArray(initialPath) ? initialPath : initialPath?.path || [];
  const current = tables.filter(table => table.path.every((part, index) => path[index] === part)).sort((left, right) => right.path.length - left.path.length)[0] || tables[0];
  const rows = tables.flatMap(table => Object.entries(at(source, table.path).properties).filter(([, value]) => object(value) && (value.type === 'array' || object(value.items) || object(value['x-fullmeta-edit']))).map(([key, declaration]) => {
    const path = [...table.path, 'properties', key], edit = object(declaration['x-fullmeta-edit']) ? declaration['x-fullmeta-edit'] : {}, move = object(edit.move) ? edit.move : null;
    return { path, key, target: JSON.stringify(table.path), expanded: false, locked: Boolean(generatedOwnerAtPath?.(source, path) || generatedOwnerAtPath?.(source, [...path, 'x-fullmeta-edit'])), edit,
      dirty: [], moveEnabled: Boolean(move), group: typeof move?.group === 'string' ? move.group : '', itemSchema: typeof move?.itemSchema === 'string' ? move.itemSchema : '', scope: typeof move?.scope === 'string' ? move.scope : '',
      effects: (Array.isArray(edit.onInsert) ? edit.onInsert : []).map(rule => insertionEffectDraft(object(rule) ? rule : {})), batchText: '', batchPending: false, batchError: '' };
  }));
  return cleanBulkData({ target: JSON.stringify(current.path), rows });
}
export function bulkEditActionsDialogCandidate(source, state, generatedOwnerAtPath = null) {
  if (state.rows.some(row => row.batchPending)) throw new Error('Load or Clear pending batch text before Preview.');
  const edits = [];
  for (const row of state.rows) {
    if (row.locked) continue;
    const effectDirty = row.effects.some(effect => effect.dirty.length || effect.matchesChanged || effect.matches.some(match => match.dirty.length));
    if (!row.dirty.length && !effectDirty) continue;
    /** @type {Record<string, any>} */ const changes = { path: row.path };
    if (['moveEnabled', 'group', 'itemSchema', 'scope'].some(key => row.dirty.includes(key))) {
      if (!row.moveEnabled) changes.move = null;
      else {
        const move = object(row.edit.move) ? structuredClone(row.edit.move) : {};
        for (const key of ['group', 'itemSchema', 'scope']) if (row.dirty.includes(key)) setString(move, key, row[key]);
        if (!Object.keys(move).length) throw new Error(`${bulkPointer(row.path)}: set a move group, item schema, or scope.`);
        changes.move = move;
      }
    }
    if (row.dirty.includes('effects') || effectDirty) changes.onInsert = row.effects.map((effect, index) => insertionEffectFromDraft(effect, `${bulkPointer(row.path)} effect ${index + 1}`));
    edits.push(changes);
  }
  return { candidate: schemaWithBulkEditActions(source, edits, generatedOwnerAtPath), changes: edits };
}
/** @param {Record<string, any>} props */
export function InsertionEffectEditor({ effect, index, disabled, onChange, onDuplicate, onRemove }) {
  const field = (name, value) => onChange({ ...effect, values: { ...effect.values, [name]: value }, dirty: mark(effect.dirty, name) });
  const matches = next => onChange({ ...effect, matches: next, matchesChanged: true });
  return <section className="schema-bulk-edit-rule"><header><strong>Insertion effect {index + 1}</strong><BulkButton disabled={disabled} onClick={onDuplicate}>Duplicate effect</BulkButton><BulkButton disabled={disabled} onClick={onRemove}>Remove effect</BulkButton></header>
    <div className="schema-bulk-edit-grid">{[['operation', 'Insertion operation'], ['scope', 'Insertion scope'], ['targetPath', 'Insertion target path'], ['valuePath', 'Insertion value path'], ['requireValidReference', 'Required valid reference'], ['relatedPath', 'Related collection path'], ['relatedScope', 'Related scope']].map(([name, label]) => <BulkText key={name} label={label} value={effect.values[name]} disabled={disabled} onChange={value => field(name, value)} />)}<BulkSelect label="Create missing target" value={effect.values.create} disabled={disabled} choices={[['', 'Unspecified'], ['true', 'Create target'], ['false', 'Do not create']]} onChange={value => field('create', value)} /></div>
    <h4>Related item matches</h4>{effect.matches.map((match, at) => <div key={at} className="schema-bulk-edit-match">{[['path', `Match ${at + 1} path`], ['equalsTargetParent', `Match ${at + 1} target parent path`]].map(([name, label]) => <BulkText key={name} label={label} value={match[name]} disabled={disabled} onChange={value => matches(effect.matches.map((item, position) => position === at ? { ...item, [name]: value, dirty: mark(item.dirty, name) } : item))} />)}<BulkButton disabled={disabled} onClick={() => matches(effect.matches.filter((_, position) => position !== at))}>Remove match</BulkButton></div>)}
    <BulkButton disabled={disabled} onClick={() => matches([...effect.matches, { base: {}, dirty: [], path: '', equalsTargetParent: '' }])}>Add match</BulkButton>
    <details><summary>Existing effect code</summary><pre>{JSON.stringify(effect.base, null, 2)}</pre></details>
  </section>;
}
/** @param {Record<string, any>} props */
export function BulkEditActionsEditor({ source, draft, onDraftChange }) {
  if (!source) return null;
  const state = bulkState(draft), change = next => updateBulkState(onDraftChange, next);
  const patch = (row, values) => change({ ...state, rows: state.rows.map(item => item === row ? { ...row, ...values } : item) });
  const setEffects = (row, effects) => patch(row, { effects, dirty: mark(row.dirty, 'effects'), batchError: '' });
  const load = row => { try { const additions = insertionEffectsFromTsv(row.batchText).map(insertionEffectDraft); patch(row, { effects: [...row.effects, ...additions], dirty: mark(row.dirty, 'effects'), batchText: '', batchPending: false, batchError: '' }); } catch (error) { patch(row, { batchError: error.message }); } };
  const duplicate = (row, index) => { try { const effects = [...row.effects]; effects.splice(index + 1, 0, insertionEffectDraft(insertionEffectFromDraft(effects[index], 'Insertion effect', false))); setEffects(row, effects); } catch (error) { patch(row, { batchError: error.message }); } };
  return <section><p>Edit move behavior and insertion effects. Unknown settings are preserved. Edits across declarations remain staged together.</p><BulkSelect label="Object declaration" value={state.target} choices={declarations(source).map(table => [JSON.stringify(table.path), `${bulkPointer(table.path)} · ${table.title}`])} onChange={target => change({ ...state, target })} />
    <div className="schema-bulk-table-wrap"><table className="schema-structure-table schema-bulk-table schema-bulk-edit-table"><thead><tr>{['Collection field', 'Move', 'Move group', 'Item schema', 'Scope', 'On insert'].map(name => <th key={name}>{name}</th>)}</tr></thead><tbody>{state.rows.filter(row => row.target === state.target).map(row => <React.Fragment key={bulkPointer(row.path)}><tr><td><strong>{row.key}</strong><code>{bulkPointer(row.path)}</code>{row.locked ? <span>Generated · read only</span> : null}</td><td><BulkToggle label={`${row.key} enable move`} value={row.moveEnabled} disabled={row.locked} onChange={moveEnabled => patch(row, { moveEnabled, dirty: mark(row.dirty, 'moveEnabled') })} /></td>{[['group', 'move group'], ['itemSchema', 'move item schema'], ['scope', 'move scope']].map(([name, label]) => <td key={name}><BulkText label={`${row.key} ${label}`} value={row[name]} disabled={row.locked} onChange={value => patch(row, { [name]: value, dirty: mark(row.dirty, name) })} /></td>)}<td><BulkButton aria-expanded={row.expanded} onClick={() => patch(row, { expanded: !row.expanded })}>Edit {row.effects.length} effects</BulkButton></td></tr>{row.expanded ? <tr className="schema-bulk-edit-detail"><td colSpan={6}>{row.effects.map((effect, index) => <InsertionEffectEditor key={index} effect={effect} index={index} disabled={row.locked} onChange={next => setEffects(row, row.effects.map((item, at) => at === index ? next : item))} onDuplicate={() => duplicate(row, index)} onRemove={() => setEffects(row, row.effects.filter((_, at) => at !== index))} />)}<BulkButton disabled={row.locked} onClick={() => setEffects(row, [...row.effects, insertionEffectDraft({})])}>Add insertion effect</BulkButton><details><summary>Paste multiple effects…</summary><p>TSV columns: operation, scope, target path, value path, optional create target, optional reference key. Paths use dotted keys.</p><BulkText multiline label={`${row.key} tab-separated insertion effects`} value={row.batchText} disabled={row.locked} onChange={batchText => patch(row, { batchText, batchPending: Boolean(batchText) })} /><BulkButton disabled={row.locked} onClick={() => load(row)}>Add rows</BulkButton><BulkButton disabled={row.locked} onClick={() => patch(row, { batchText: '', batchPending: false, batchError: '' })}>Clear batch text</BulkButton>{row.batchError ? <p role="alert">{row.batchError}</p> : null}</details><details><summary>Existing collection action code</summary><pre>{JSON.stringify(row.edit, null, 2)}</pre></details></td></tr> : null}</React.Fragment>)}</tbody></table></div>
  </section>;
}
/** @param {Record<string, any>} options */
export function createBulkEditActionsDialog({ getDocument, validateCandidate, applyCandidate, generatedOwnerAtPath = null }) {
  return createCandidateDialog({ title: 'Bulk collection actions', toolId: 'bulkEditActions', className: 'schema-bulk-edit-dialog', getDocument, validateCandidate, applyCandidate,
    initialDraft: (source, context) => bulkEditActionsDialogDraft(source, context, generatedOwnerAtPath), buildCandidate: (source, state) => bulkEditActionsDialogCandidate(source, state, generatedOwnerAtPath), Editor: BulkEditActionsEditor,
    message: 'Applied collection actions. Save the schema to keep the changes.' });
}

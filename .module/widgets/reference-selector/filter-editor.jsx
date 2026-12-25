/** Controlled reference-filter presentation; parsing and preservation stay in filter-model. */
import React from '../../shared/react/react-runtime.js';
import { mountReactComponent } from '../../shared/react/mount.js';
import { referenceFilterDraft, referenceTargetSchemaFromDraft, referenceFilterDraftAfterCommand } from './filter-model.js';

/** @param {any} props */
export function ReferenceFilterEditor({ view, onCommand }) {
  const { draft, disabled = false } = view;
  const command = (type, payload = {}) => onCommand({ type, ...payload });
  if (draft.mode === 'complex') return <div className="schema-reference-filter-editor"><p className="schema-bulk-note">
    This filter has conditions that this table cannot safely edit. It will be kept unchanged.
  </p><button type="button" className="button" disabled={disabled} onClick={() => command('filter.replace')}>Replace with property filter</button></div>;
  return <div className="schema-reference-filter-editor">
    <div className="schema-bulk-toolbar"><label className="schema-bulk-field">Filter mode<select value={draft.mode} disabled={disabled}
      onChange={event => command('filter.mode', { mode: event.target.value })}>
      <option value="none">No filter</option><option value="single">Property equals value</option><option value="oneOf">Any of these alternatives</option>
    </select></label></div>
    {draft.mode === 'none' ? null : <><div className="schema-bulk-table-wrap"><table className="schema-bulk-table schema-reference-filter-table" style={{ minWidth: '720px' }}>
      <thead><tr>{['Property', 'Value type', 'Equals', 'Role (optional)', ''].map(title => <th key={title}>{title}</th>)}</tr></thead>
      <tbody>{draft.rows.map((row, index) => {
        const patch = (key, value) => command('filter.patch', { index, patch: { [key]: value } });
        return <tr key={index}><td><input type="text" value={row.property} placeholder="property key" disabled={disabled}
          aria-label={'Filter row ' + (index + 1) + ' property'} onChange={event => patch('property', event.target.value)} /></td>
          <td><select value={row.valueType} disabled={disabled} aria-label={'Filter row ' + (index + 1) + ' value type'}
            onChange={event => command('filter.valueType', { index, valueType: event.target.value })}>
            {['string', 'number', 'boolean', 'null'].map(type => <option key={type} value={type}>{type}</option>)}
          </select></td><td>{row.valueType === 'null' ? <span>null</span> : row.valueType === 'boolean'
            ? <select value={row.value} disabled={disabled} aria-label={'Filter row ' + (index + 1) + ' equals'} onChange={event => patch('value', event.target.value)}>
              <option value="true">true</option><option value="false">false</option></select>
            : <input type={row.valueType === 'number' ? 'number' : 'text'} value={row.value} disabled={disabled}
              aria-label={'Filter row ' + (index + 1) + ' equals'} onChange={event => patch('value', event.target.value)} />}</td>
          <td><input type="text" value={row.role} placeholder="optional role" disabled={disabled}
            aria-label={'Filter row ' + (index + 1) + ' role'} onChange={event => patch('role', event.target.value)} /></td>
          <td><button type="button" className="button" disabled={disabled} aria-label={'Remove filter row ' + (index + 1)}
            onClick={() => command('filter.remove', { index })}>Remove</button></td></tr>;
      })}</tbody></table></div><button type="button" className="button" disabled={disabled} onClick={() => command('filter.add')}>Add alternative</button></>}
  </div>;
}

/** Existing factory result retained; meaningful state is now explicit data. */
export function createReferenceFilterEditor(originalTargetSchema, onChange) {
  const node = document.createElement('div');
  let draft = referenceFilterDraft(originalTargetSchema), disabled = false, mount;
  const render = () => mount.update({ view: { draft, disabled }, onCommand });
  const onCommand = command => {
    if (disabled) return;
    draft = referenceFilterDraftAfterCommand(draft, command); render(); onChange?.();
  };
  mount = mountReactComponent(node, ReferenceFilterEditor, { view: { draft, disabled }, onCommand });
  return { node, value: () => referenceTargetSchemaFromDraft(originalTargetSchema, draft),
    disable() { disabled = true; render(); }, snapshot: () => ({ format: 'fullmeta-reference-filter-state/1', draft: structuredClone(draft), disabled }),
    dispose: () => mount.dispose() };
}

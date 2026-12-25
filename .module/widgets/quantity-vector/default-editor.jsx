/** Fixed-vector raw drafts are data; React owns all visible controls. */
import React from '../../shared/react/react-runtime.js';
import { mountReactComponent } from '../../shared/react/mount.js';
/** @param {any} props */
export function QuantityVectorDefaultEditor({ view, onCommand }) {
  const { row, values, present, open, commonExpression, commonUnit } = view;
  return <div className="schema-vector-default"><div className="schema-vector-default-actions">
    <button type="button" className="button" onClick={() => onCommand({ type: 'vector.open' })}>{present ? 'Edit component defaults' : 'Set component defaults'}</button>
    <button type="button" className="button" onClick={() => onCommand({ type: 'vector.clear' })}>Clear default</button>
    <span className="settings-empty">{present ? values.length + ' component values' : 'No default'}</span>
  </div><div className="schema-vector-default-editor" hidden={!open}><div className="schema-vector-default-common">
    <input type="text" value={commonExpression} aria-label={row.key + ' expression for all components'} placeholder="Expression for all"
      onChange={event => onCommand({ type: 'vector.common', key: 'commonExpression', value: event.target.value })} />
    <input type="text" value={commonUnit} aria-label={row.key + ' unit for all components'} placeholder="Unit for all"
      onChange={event => onCommand({ type: 'vector.common', key: 'commonUnit', value: event.target.value })} />
    <button type="button" className="button" onClick={() => onCommand({ type: 'vector.fill' })}>Fill all rows</button>
  </div><table className="schema-vector-default-table"><thead><tr><th>Component</th><th>Expression</th><th>Unit</th></tr></thead>
    <tbody>{values.map((value, index) => {
      const label = typeof row.vectorLabels?.[index] === 'string' && row.vectorLabels[index].trim() ? row.vectorLabels[index] : 'Component ' + (index + 1);
      return <tr key={index}><td>{label}</td>{['expression', 'unit'].map(key => <td key={key}><input type="text" value={value[key]}
        aria-label={row.key + ' ' + label + ' ' + key} onChange={event => onCommand({ type: 'vector.value', index, key, value: event.target.value })} /></td>)}</tr>;
    })}</tbody></table></div></div>;
}
export function mountQuantityVectorDefaultEditor({ cell, row, control }) {
  const count = Number(row.itemCount), current = row.defaultValue;
  if (!Number.isInteger(count) || count < 1 || count > 64 || current !== undefined && (!Array.isArray(current)
    || current.length !== count || current.some(value => value === null || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).some(key => key !== 'expression' && key !== 'unit') || typeof value.expression !== 'string' || typeof value.unit !== 'string'))) return false;
  control.type = 'hidden';
  const host = document.createElement('div'); cell.append(host);
  let view = { row, values: current ? structuredClone(current) : Array.from({ length: count }, () => ({ expression: '', unit: '' })),
    present: current !== undefined, open: false, commonExpression: '', commonUnit: '' }, mount;
  const sync = () => { control.value = view.present ? JSON.stringify(view.values.map(value => ({ expression: value.expression.trim(), unit: value.unit.trim() }))) : ''; };
  const onCommand = command => {
    view = { ...view, values: view.values.map(value => ({ ...value })) };
    if (command.type === 'vector.open') view.open = !view.open;
    else if (command.type === 'vector.clear') { view.present = false; view.open = false; }
    else if (command.type === 'vector.common') view[command.key] = command.value;
    else if (command.type === 'vector.value') { view.values[command.index][command.key] = command.value; view.present = true; }
    else if (command.type === 'vector.fill') {
      if (!view.commonExpression.trim() || !view.commonUnit.trim()) return;
      view.values = view.values.map(() => ({ expression: view.commonExpression.trim(), unit: view.commonUnit.trim() })); view.present = true;
    } else throw new Error('Unknown vector default command ' + command.type);
    sync(); mount.update({ view, onCommand });
    if (['vector.clear', 'vector.value', 'vector.fill'].includes(command.type)) control.dispatchEvent(new Event('input', { bubbles: true }));
  };
  mount = mountReactComponent(host, QuantityVectorDefaultEditor, { view, onCommand });
  return { update(next) { view = { ...view, ...next }; sync(); mount.update({ view, onCommand }); },
    snapshot: () => structuredClone(view), dispose() { mount.dispose(); host.remove(); } };
}

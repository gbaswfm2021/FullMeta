/** JSON Schema primitive/enum/array defaults with explicit presence and raw drafts. */
import React from './react/react-runtime.js';
import { mountReactComponent } from './react/mount.js';
import { annotationRow, adoptAnnotationRows } from '../annotation-editor/widget.js';
const scalarTypes = ['string', 'number', 'integer', 'boolean', 'null'], arrayTypes = ['string', 'number', 'integer', 'boolean'];
/** @param {any} props */
export function TypedDefaultEditor({ view, onCommand }) {
  const { configuration: copy, schema, enabled, type, arrayType, choices, choiceIndex, raw, rows } = view;
  const change = (patch, event) => onCommand({ type: 'default.change', patch }, event);
  const scalar = (value, label, update, kind) => kind === 'null' ? <span>{copy.nullLabel || 'Null'}</span> : kind === 'boolean'
    ? <select value={String(value)} aria-label={label} onChange={event => update(event.target.value === 'true', event)}><option value="true">{copy.yesLabel || 'Yes'}</option><option value="false">{copy.noLabel || 'No'}</option></select>
    : <input type="text" inputMode={['number', 'integer'].includes(kind) ? 'decimal' : undefined} value={value} aria-label={label} onChange={event => update(event.target.value, event)} />;
  return <section className="sd-widget-detail"><h3>{copy.heading || 'Default value'}</h3><label>
    <input type="checkbox" checked={enabled} onChange={event => change({ enabled: event.target.checked }, event)} />{' '}{copy.declareLabel || 'Declare a default'}</label>
    <label hidden={!enabled}>{type === 'array' ? copy.arrayLabel || 'Values' : copy.valueLabel || 'Value'}
      {choices ? <select value={String(choiceIndex)} aria-label={copy.ariaLabel || 'Default value'} onChange={event => change({ choiceIndex: Number(event.target.value) }, event)}>
        {choices.map((value, index) => <option key={index} value={String(index)}>{value === null ? copy.nullLabel || 'Null' : String(value)}</option>)}</select>
        : type === 'array' ? <div className="sd-annotation-row-list"><div className="sd-annotation-row-list">{rows.map((row, index) => <div className="sd-annotation-row" key={row.id}>
          {scalar(row.value, (copy.itemAriaLabel || 'Default item') + ' ' + (index + 1), (value, event) => change({ rows: rows.map(item => item.id === row.id ? { ...item, value } : item) }, event), arrayType)}
          <button type="button" hidden={rows.length <= (schema.minItems || 0)} onClick={event => change({ rows: rows.filter(item => item.id !== row.id) }, event)}>{copy.removeItemLabel || 'Remove'}</button>
        </div>)}</div><button type="button" hidden={Number.isInteger(schema.maxItems) && rows.length >= schema.maxItems}
          onClick={event => change({ rows: [...rows, { ...annotationRow(''), value: arrayType === 'boolean' ? true : '' }] }, event)}>{copy.addItemLabel || 'Add value'}</button></div>
          : scalar(raw, copy.ariaLabel || 'Default value', (value, event) => change({ raw: value }, event), type)}
    </label></section>;
}
/** @param {any} parent @param {any} schema @param {any} source @param {any} state @param {any} configuration */
export function renderTypedDefaultEditor(parent, schema, source, state, configuration) {
  if (configuration?.control !== 'jsonSchemaTyped') return null;
  const key = configuration.key || 'default', allowed = Array.isArray(schema.enum) && schema.enum.every(value => value === null || ['string', 'number', 'boolean'].includes(typeof value)) ? schema.enum : null;
  const arrayType = schema.type === 'array' && arrayTypes.includes(schema.items?.type) ? schema.items.type : null;
  const type = scalarTypes.includes(schema.type) ? schema.type : arrayType ? 'array' : allowed?.length ? allowed[0] === null ? 'null' : typeof allowed[0] : null;
  if (!type) return null;
  const original = Object.hasOwn(source, key) ? JSON.stringify(source[key]) : '', saved = state && typeof state === 'object' ? state : { value: state };
  const rawText = typeof saved.value === 'string' ? saved.value : original;
  let current; try { current = JSON.parse(rawText); } catch { current = source[key]; }
  const choices = allowed ? allowed.some(choice => Object.is(choice, current)) || current === undefined ? allowed : [...allowed, current] : null;
  let dirty = typeof saved.value === 'string' && saved.value !== original;
  let view = { configuration, schema, enabled: rawText !== '', type, arrayType, choices,
    choiceIndex: choices ? Math.max(0, choices.findIndex(choice => Object.is(choice, current))) : 0,
    raw: type === 'boolean' ? current !== false : current == null ? '' : String(current),
    rows: (Array.isArray(current) ? current : []).map(value => ({ ...annotationRow(''), value: arrayType === 'boolean' ? value !== false : String(value) })) }, mount;
  if (Array.isArray(saved.numericTexts)) {
    if (type === 'array' && ['number', 'integer'].includes(arrayType)) view.rows.forEach((row, index) => { if (typeof saved.numericTexts[index] === 'string') row.value = saved.numericTexts[index]; });
    else if (['number', 'integer'].includes(type) && typeof saved.numericTexts[0] === 'string') view.raw = saved.numericTexts[0];
  }
  if (saved.format === 'fullmeta-typed-default-state/1') { view = { ...view, ...structuredClone(saved.view) }; dirty = saved.dirty; adoptAnnotationRows(view.rows); }
  const host = document.createElement('div'); parent.append(host);
  const onCommand = (command, event) => { view = { ...view, ...command.patch }; dirty = true; mount.update({ view, onCommand });
    if (!event || event.type === 'click') host.dispatchEvent(new Event('input', { bubbles: true })); };
  mount = mountReactComponent(host, TypedDefaultEditor, { view, onCommand });
  const read = (value, kind) => kind === 'boolean' ? value === true : kind === 'null' ? null : ['number', 'integer'].includes(kind) ? Number(value) : value;
  const value = () => !dirty ? original : view.enabled ? JSON.stringify(choices ? choices[view.choiceIndex] : type === 'array' ? view.rows.map(row => read(row.value, arrayType)) : read(view.raw, type)) : '';
  const numericTexts = () => choices ? [] : type === 'array' && ['number', 'integer'].includes(arrayType) ? view.rows.map(row => String(row.value)) : ['number', 'integer'].includes(type) ? [String(view.raw)] : [];
  return { label: configuration.label || 'Default value', keys: [key], type: 'json', input: { get value() { return value(); } }, original,
    snapshot: () => ({ value: value(), numericTexts: numericTexts() }), snapshotState: () => ({ format: 'fullmeta-typed-default-state/1', view: structuredClone(view), dirty }),
    dispose() { mount.dispose(); host.remove(); },
    validateDraft() {
      if (!view.enabled) return;
      if (numericTexts().some(text => !text.trim() || !Number.isFinite(Number(text)))) throw new Error(configuration.numberMessage || 'Enter a finite number for every default value.');
      if (type === 'array' && arrayType === 'integer' && view.rows.some(row => !Number.isInteger(Number(row.value)))) throw new Error(configuration.arrayMessage || 'Default values must match the array declaration.');
    } };
}

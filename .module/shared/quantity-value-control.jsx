/** Controlled quantity authoring; adapter owns resources, explicit draft owns values. */
import React from './react/react-runtime.js';
import { mountReactComponent } from './react/mount.js';
/** @param {any} props */
export function QuantityValueControl({ draft, allowedUnits = [], label = 'Quantity', unitReadOnly = false, onChange, disabled = false }) {
  const units = [...new Set(allowedUnits.filter(Boolean))];
  if (draft.unit && !units.includes(draft.unit)) units.push(draft.unit);
  return <><input type="text" data-quantity-role="expression" placeholder="⟨expression⟩" value={draft.expression} disabled={disabled}
    aria-label={label + ' expression'} onChange={event => onChange({ ...draft, expression: event.target.value }, event)} />
    {unitReadOnly ? <span className="setting-unit-value" data-quantity-role="unit">{draft.unit}</span>
      : allowedUnits.length ? <select className="schema-design-unit-button" data-quantity-role="unit" value={draft.unit} disabled={disabled}
        aria-label={label + ' unit'} onChange={event => onChange({ ...draft, unit: event.target.value }, event)}>
        <option value="">⟨unit⟩</option>{units.map(unit => <option key={unit} value={unit}>{unit}{allowedUnits.includes(unit) ? '' : ' (not in schema)'}</option>)}</select>
      : <input className="schema-design-unit-button" data-quantity-role="unit" type="text" placeholder="⟨unit⟩" value={draft.unit} disabled={disabled}
        aria-label={label + ' unit'} onChange={event => onChange({ ...draft, unit: event.target.value }, event)} />}</>;
}
/** @param {any} options */
export function createQuantityValueControl(options = {}) {
  let configuration = options, draft = { expression: typeof options.value?.expression === 'string' ? options.value.expression : '',
    unit: typeof options.value?.unit === 'string' ? options.value.unit : options.defaultUnit || '' }, mount;
  const element = document.createElement('div'); element.className = 'setting-inline schema-design-quantity';
  const props = () => ({ ...configuration, draft, onChange(next, event) { draft = next; mount.update(props()); configuration.onInput?.(event); } });
  mount = mountReactComponent(element, QuantityValueControl, props());
  return { element, get expression() { return element.querySelector('[data-quantity-role="expression"]'); },
    get unit() { return element.querySelector('[data-quantity-role="unit"]'); },
    value: () => ({ ...draft }), snapshot: () => ({ ...draft }),
    clear() { draft = { expression: '', unit: configuration.unitReadOnly ? draft.unit : '' }; mount.update(props());
      configuration.onInput?.(); element.dispatchEvent(new Event('input', { bubbles: true })); },
    update(next) { configuration = { ...configuration, ...next }; if (next.value) draft = { ...next.value }; mount.update(props()); },
    dispose: () => mount.dispose() };
}

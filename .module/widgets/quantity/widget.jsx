/** Public React expression/unit presentation with legacy string render adapters. */
import React, { createViewWidget, renderWidgetMarkup } from '../../ui.js';
export { quantityDesignLabel, renderQuantityDesignEditor } from './design-editor.js';
export { validateQuantityAnnotation } from './fullmeta-ui-quantity-1.schema.js';
/** @param {any} props Legacy argument compatibility; Widget is the checked component boundary. */
export function QuantityUnitControl({ value, path = [], schema = {}, context = {}, label, onChange, onCommand, disabled = false }) {
  const unitSchema = context.resolveSchema?.(context.schemaProperty?.(schema, value, 'unit')) || {};
  const allowed = context.unitChoices?.(schema, unitSchema, value) || (Array.isArray(unitSchema.enum) ? unitSchema.enum : context.defaultUnits || []);
  const units = context.compatibleUnits?.(value || '1', allowed) || allowed;
  const unavailable = value !== undefined && value !== null && (!allowed.includes(value) || !units.includes(value));
  return <select data-setting-path={JSON.stringify([...path, 'unit'])} data-setting-type="string" aria-label={label + ' unit'} value={value ?? ''} disabled={disabled}
    onChange={event => onCommand ? onCommand({ type: 'field.change', path: [...path, 'unit'], value: event.target.value,
      rawValue: event.target.value, valueType: 'string' }, event) : (onChange || context.onChange)?.({ path: [...path, 'unit'], value: event.target.value, type: 'string' }, event)}>
    {unavailable ? <option value={value}>Unavailable ({value})</option> : null}
    {units.filter(unit => !unavailable || unit !== value).map(unit => <option key={unit} value={unit}>{unit}</option>)}
  </select>;
}
/** @param {any} props Legacy argument compatibility; Widget is the checked component boundary. */
export function Quantity({ label, value, path = [], schema = {}, context = {}, ui = {}, onChange, onCommand, disabled = false }) {
  const expression = value?.expression ?? '', unit = value?.unit ?? ui.defaultUnit ?? '1';
  const readOnly = schema.readOnly === true || ui.readOnly === true;
  return <tr><td>{label}</td><td><div className="setting-inline">
    <input type="text" value={expression} aria-label={label + ' expression'} placeholder={ui.placeholder}
      readOnly={readOnly} disabled={disabled} aria-readonly={readOnly ? 'true' : undefined}
      {...(!readOnly ? { 'data-setting-path': JSON.stringify([...path, 'expression']), 'data-setting-type': 'string' } : {})}
      onChange={event => onCommand ? onCommand({ type: 'field.change', path: [...path, 'expression'], value: event.target.value,
        rawValue: event.target.value, valueType: 'string' }, event) : (onChange || context.onChange)?.({ path: [...path, 'expression'], value: event.target.value, type: 'string' }, event)} />
    {readOnly || ui.unitReadOnly ? <span className="setting-unit-value">{unit}</span>
      : <QuantityUnitControl {...{ value: unit, path, schema, context, label, onChange, onCommand, disabled }} />}
  </div>{schema.description ? <div className="settings-empty">{schema.description}</div> : null}</td></tr>;
}
export const Widget = createViewWidget(Quantity);
export const renderQuantity = props => renderWidgetMarkup(<Quantity {...props} />);
export const renderQuantityUnitControl = props => renderWidgetMarkup(<QuantityUnitControl {...props} />);
export const mountWidget = Widget.mount;

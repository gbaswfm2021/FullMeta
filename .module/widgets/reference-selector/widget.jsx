/** Authoritative React reference selection; original exports remain public. */
import React, { createViewWidget, renderWidgetMarkup } from '../../ui.js';
export { referenceSelectorDesignLabel, renderReferenceSelectorDesignEditor } from './design-editor.js';
export { referenceFilterDraft, referenceTargetSchemaFromDraft, referenceFilterDraftAfterCommand } from './filter-model.js';
export { ReferenceFilterEditor, createReferenceFilterEditor } from './filter-editor.js';
export { validateReferenceSelectorAnnotation, validateReferenceSelectorOptions } from './fullmeta-ui-referenceSelector-1.schema.js';
/** @param {any} props Legacy argument compatibility; Widget is the checked component boundary. */
export function ReferenceSelector({ label, value, path = [], schema = {}, ui = {}, referenceOptionsUi = ui, options, context = {}, onChange, onCommand, disabled = false }) {
  const multiple = Array.isArray(value) || schema.type === 'array' || Array.isArray(schema.type) && schema.type.includes('array');
  // Explicit widget bindings use the same declared reference service as the
  // generic schema-form reference fallback. Explicit options retain priority.
  let resolvedOptions, providerError = '';
  try { resolvedOptions = options === undefined && schema['x-fullmeta-modelReference'] ? context.referenceOptions?.(schema['x-fullmeta-modelReference'], value ?? '', label, referenceOptionsUi) : options; }
  catch (error) { providerError = error?.message || 'The reference provider failed.'; }
  if (!providerError && resolvedOptions !== undefined && (!Array.isArray(resolvedOptions) || resolvedOptions.some(option => !option || typeof option.value !== 'string' || typeof option.label !== 'string' || !option.label.length))) providerError = 'The reference provider returned invalid options.';
  if (!providerError && Array.isArray(resolvedOptions)) {
    const values = new Set();
    const hasDuplicateValues = resolvedOptions.some(option => {
      if (values.has(option.value)) return true;
      values.add(option.value);
      return false;
    });
    if (hasDuplicateValues) providerError = 'The reference provider returned duplicate option values.';
  }
  const available = Array.isArray(resolvedOptions) ? resolvedOptions.filter(option => option && typeof option.value === 'string' && typeof option.label === 'string' && option.label.length) : null;
  const choices = multiple ? available?.filter(option => option.value !== '') : available;
  const noAvailableChoices = !available || !available.some(option => option.value !== '' && option.unavailable !== true);
  const valueType = multiple ? 'array-string-select' : 'string';
  const emit = event => {
    const next = multiple ? [...event.target.selectedOptions].map(option => option.value) : event.target.value;
    if (onCommand) onCommand({ type: 'field.change', path, value: next, rawValue: next, valueType }, event);
    else (onChange || context.onChange)?.({ path, value: next, type: valueType }, event);
  };
  if (providerError) return <tr><td>{label}</td><td><div role="alert">Could not load reference options: {providerError}</div>{value !== undefined && value !== null ? <div className="settings-empty">Saved reference: {JSON.stringify(value)}</div> : null}</td></tr>;
  return <tr><td>{label}</td><td>{!choices || multiple && !choices.length
    ? <span className="settings-empty">{ui.emptyMessage || 'No matching options are available.'}{value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && !value.length) ? ` Saved reference: ${JSON.stringify(value)}` : ''}</span>
    : <select data-setting-path={JSON.stringify(path)} data-setting-type={valueType} aria-label={ui.ariaLabel || label}
      disabled={disabled || schema.readOnly === true || ui.readOnly === true} multiple={multiple}
      size={multiple ? Math.max(2, Math.min(Number.isInteger(ui.maxVisibleOptions) ? ui.maxVisibleOptions : 6, available.length)) : undefined}
      value={multiple ? (Array.isArray(value) ? value.map(String) : []) : String(value ?? '')} onChange={emit}>
      {choices.map(option => <option key={option.value} value={option.value} title={option.description || undefined}>{option.label}</option>)}
    </select>}{choices && !(multiple && !choices.length) && noAvailableChoices ? <div className="settings-empty" role="status">{ui.emptyMessage || 'No matching options are available.'}</div> : null}{schema.description ? <div className="settings-empty">{schema.description}</div> : null}</td></tr>;
}
export const Widget = createViewWidget(ReferenceSelector);
export const renderReferenceSelector = props => renderWidgetMarkup(<ReferenceSelector {...props} />);
export const mountWidget = Widget.mount;

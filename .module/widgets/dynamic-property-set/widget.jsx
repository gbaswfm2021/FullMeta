/** Dynamic property presentation resolves supplied descriptors without owning domain policy. */
import React, { createViewWidget } from '../../ui.js';
import { renderLegacyWidgetMarkup } from '../../shared/react/render-markup.js';
export { dynamicPropertySetDesignLabel, renderDynamicPropertySetDesignEditor } from './design-editor.js';
export { validateDynamicPropertySetAnnotation } from './fullmeta-ui-dynamicPropertySet-1.schema.js';
/** @param {any} props Legacy argument compatibility; Widget is the checked component boundary. */
export function DynamicPropertySet({ label, value, path = [], schema = {}, context = {}, ui = {}, renderField, renderObject, onCommand, fields: suppliedFields }) {
  let providerError = '', providerInvoked = suppliedFields != null;
  let descriptors = suppliedFields;
  if (descriptors == null && context.dynamicPropertySet) {
    providerInvoked = true;
    try { descriptors = context.dynamicPropertySet(ui.source, { label, value, path, schema }); }
    catch (error) { providerError = error instanceof Error ? error.message : String(error); descriptors = []; }
  }
  if (!providerError && providerInvoked) {
    if (descriptors && typeof descriptors.then === 'function') providerError = 'The provider returned an asynchronous response; it must return descriptors synchronously.';
    else if (!Array.isArray(descriptors)) providerError = 'The provider did not return a descriptor list.';
    else if (descriptors.some(field => !field || typeof field.key !== 'string' || !field.key
      || !field.schema || typeof field.schema !== 'object' || Array.isArray(field.schema))) providerError = 'The provider returned malformed field descriptors.';
    else if (new Set(descriptors.map(field => field.key)).size !== descriptors.length) providerError = 'The provider returned duplicate field keys.';
  }
  const fields = providerError ? [] : Array.isArray(descriptors) ? descriptors : [];
  const keys = fields.map(field => field.key), identity = renderObject?.({ value, path, schemaNode: schema, context, skip: keys, onCommand });
  return <>{identity}{providerError ? <tr><td colSpan={2} role="alert" className="settings-empty">Could not load dynamic fields: {providerError}</td></tr> : fields.length ? <><tr className="settings-group"><th colSpan={2}>{ui.groupLabel || label || schema.title || 'Properties'}</th></tr>
    {fields.map(field => <React.Fragment key={field.key}>{renderField?.({ label: field.label || field.schema.title || field.key,
      value: Object.hasOwn(value || {}, field.key) ? value[field.key] : field.default, present: Object.hasOwn(value || {}, field.key),
      defaultHint: field.default, path: [...path, field.key], schemaNode: field.schema, context, onCommand })}</React.Fragment>)}</>
    : ui.emptyMessage ? <tr><td colSpan={2} className="settings-empty">{ui.emptyMessage}</td></tr> : null}</>;
}
export const Widget = createViewWidget(DynamicPropertySet);
export const renderDynamicPropertySet = props => renderLegacyWidgetMarkup(DynamicPropertySet, props, ['renderField', 'renderObject']);
export const mountWidget = Widget.mount;

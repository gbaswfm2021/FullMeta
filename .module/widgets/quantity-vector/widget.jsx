/** Authoritative JSX composition of schema-declared quantities. */
import React, { createViewWidget } from '../../ui.js';
import { renderLegacyWidgetMarkup } from '../../shared/react/render-markup.js';
import { legacyFieldUiView, writeFieldUiBehavior } from '../../annotations/annotation-language.js';
export { QuantityVectorDefaultEditor, mountQuantityVectorDefaultEditor } from './default-editor.js';
export { quantityVectorDesignLabel, renderQuantityVectorDesignEditor } from './design-editor.js';
export { initialQuantityVectorValue } from './value.js';
export { validateQuantityVectorAnnotation } from './fullmeta-ui-quantityVector-1.schema.js';
/** @param {any} props Legacy argument compatibility; Widget is the checked component boundary. */
export function QuantityVector({ label, value, path = [], schema = {}, context = {}, ui = {}, renderField, onCommand, fields }) {
  const entries = Array.isArray(value) ? value : [], labels = Array.isArray(ui.componentLabels) ? ui.componentLabels : [];
  let descriptors = [], providerError = '';
  if (typeof ui.componentSource === 'string') {
    try {
      const result = context.quantityVectorComponents?.(ui.componentSource, path) ?? [];
      if (!Array.isArray(result)) throw new Error('The component provider did not return a list.');
      descriptors = result;
      if (entries.length && !descriptors.length) providerError = 'No vector component descriptors are available.';
    } catch (error) { providerError = error?.message || 'The vector component provider failed.'; }
  }
  const resolved = fields || entries.map((entry, index) => {
    const componentLabel = typeof labels[index] === 'string' && labels[index].trim() ? labels[index] : descriptors[index]?.label || descriptors[index]?.symbol || null;
    const itemSchema = context.resolveSchema?.(context.schemaItem?.(schema, value, index)) || {};
    const itemView = legacyFieldUiView(itemSchema);
    const schemaNode = ui.unitReadOnly === true ? writeFieldUiBehavior({ ...itemView, 'x-fullmeta-ui-quantity': {
      ...(itemView['x-fullmeta-ui-quantity'] || {}), unitReadOnly: true, defaultUnit: descriptors[index]?.unit || '1',
    } }, { context: 'projectEditing' }) : itemSchema;
    return { label: componentLabel || String(index + 1), labelOverride: componentLabel, value: entry,
      path: [...path, index], schemaNode, context };
  });
  return <><tr className="settings-group"><th colSpan={2}>{label}</th></tr>
    {providerError ? <tr><td colSpan={2}><div role="alert">Could not load vector components: {providerError}</div></td></tr> : null}
    {schema.description ? <tr><td colSpan={2} className="settings-empty">{schema.description}</td></tr> : null}
    {resolved.map((field, index) => <React.Fragment key={field.id || JSON.stringify(field.path) || index}>{renderField?.({ ...field, onCommand })}</React.Fragment>)}
  </>;
}
export const Widget = createViewWidget(QuantityVector);
export const renderQuantityVector = props => renderLegacyWidgetMarkup(QuantityVector, props, ['renderField']);
export const mountWidget = Widget.mount;

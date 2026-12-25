/** Authoritative JSX grouping of one object and declared sibling objects. */
import React, { createViewWidget } from '../../ui.js';
import { renderLegacyWidgetMarkup } from '../../shared/react/render-markup.js';
export { relatedFieldsDesignLabel, renderRelatedFieldsDesignEditor } from './design-editor.js';
export { validateRelatedFieldsAnnotation } from './fullmeta-ui-relatedFields-1.schema.js';
/** @param {any} props Legacy argument compatibility; Widget is the checked component boundary. */
export function RelatedFields({ label, value, path = [], schema = {}, context = {}, ui = {}, renderObject, onCommand, siblings }) {
  const related = siblings || (ui.siblings || []).flatMap(({ path: siblingPath, label: siblingLabel }) => {
    const siblingSchema = context.schemaAtPath?.(siblingPath); if (!siblingSchema) return [];
    const resolved = context.resolveSchema?.(siblingSchema) || {};
    return [{ label: siblingLabel || resolved.title || siblingPath.at(-1), value: siblingPath.reduce((current, key) => current?.[key], context.rootValue) ?? {},
      path: siblingPath, schemaNode: siblingSchema, context }];
  });
  return <><tr className="settings-group"><th colSpan={2}>{label}</th></tr>{renderObject?.({ value, path, schemaNode: schema, context, onCommand })}
    {related.map((sibling, index) => {
      const onSiblingCommand=(command,event)=>onCommand?.({...command,rootPath:true},event);
      const rows = renderObject?.({ ...sibling, context:{...sibling.context,rootSettingPath:true}, onCommand:onSiblingCommand }); if (!rows) return null;
      return <React.Fragment key={sibling.id || JSON.stringify(sibling.path) || index}><tr className="settings-group"><th colSpan={2}>{sibling.label}</th></tr>{rows}</React.Fragment>;
    })}</>;
}
export const Widget = createViewWidget(RelatedFields);
export const renderRelatedFields = props => renderLegacyWidgetMarkup(RelatedFields, props, ['renderObject']);
export const mountWidget = Widget.mount;

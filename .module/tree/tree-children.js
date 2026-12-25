import {legacyFieldUiView} from '../annotations/annotation-language.js';

// A declaration may own a lazy group even before it has populated children.
export function treeChildren(schema, resolveSchema, value, declaredOnly = false) {
  const children = [];
  for (const [key, declaration] of Object.entries(schema?.properties || {})) {
    if (!declaredOnly && (!value?.[key] || typeof value[key] !== 'object')) continue;
    const field = legacyFieldUiView(resolveSchema(declaration) || {});
    const ui = field?.['x-fullmeta-ui-tree'];
    if (ui?.role === 'children') children.push({key, declaration, ui, iconSvg: field['x-fullmeta-ui-icon']});
  }
  return children;
}

export function dynamicTreeEntries(value, schema) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return Object.entries(value).filter(([key]) => !Object.hasOwn(schema?.properties || {}, key));
}

export function childRenderer(schemaChildren, render) {
  return (parent, value, path, definition, scope, includeExplicit = true) => {
    schemaChildren(parent, value, path, definition, scope);
    if (includeExplicit) for (const child of definition.children || []) render(parent, value, path, child, scope);
  };
}

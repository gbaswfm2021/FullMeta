// Compile a project tree from field declarations. Never write inferred paths to a
// schema or project. Application actions still receive the original JSON paths.
import { fieldUiBehavior } from '../annotations/annotation-language.js';
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const label = key => key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase());

// Read the two supported source layouts without writing inferred destinations
// into the editable schema. Explicit rules keep their original precedence.
export function collectionInsertions(tree) {
  const declared = Array.isArray(tree?.insertions) ? tree.insertions : [];
  const result = [...declared];
  for (const menu of tree?.actionMenus || []) {
    const when = menu?.when;
    if (!Array.isArray(when?.path) || (when.scope || 'collection') !== 'collection') continue;
    for (const entry of menu.entries || []) {
      if (!record(entry) || !(entry.factory || Object.hasOwn(entry, 'template'))) continue;
      if (!entry.action && !entry.catalog) continue;
      const condition = entry.visibleWhen && when.visibleWhen
        ? {all: [when.visibleWhen, entry.visibleWhen]} : entry.visibleWhen;
      result.push({...entry, when: condition ? {...when, visibleWhen: condition} : when,
        destination: entry.destination ?? {kind:'array', from:'arrayPath'}});
    }
  }
  return result;
}

export function effectiveTree(schema) {
  const tree = schema?.['x-fullmeta-ui-tree'];
  if (tree?.infer !== true) return tree;
  const editor = schema['x-fullmeta-ui-modelEditor'];
  const tables = editor?.definitionCollections || {};
  const base = editor?.componentPath || ['model'];
  const resolve = node => {
    if (!node?.$ref?.startsWith?.('#/')) return node;
    const value = node.$ref.slice(2).split('/').reduce((v,k) =>
      v?.[k.replaceAll('~1','/').replaceAll('~0','~')], schema);
    return value || node;
  };
  const objectField = node => {
    const s = resolve(node);
    return record(s) && !(s.properties?.expression && s.properties?.unit && !s.properties?.id) && (s.type === 'object' || s.properties
      || (s.oneOf || s.anyOf || []).some(v => resolve(v)?.properties));
  };
  function children(owner, prefix, ancestors, top = false) {
    owner = resolve(owner);
    if (!record(owner) || ancestors.has(owner)) return [];
    const branch = new Set(ancestors).add(owner);
    const fields = owner.properties || {};
    const order = fieldUiBehavior(owner)?.payload?.presentation?.propertyOrder || [];
    const result = [];
    for (const key of new Set([...order, ...Object.keys(fields)])) {
      if (!Object.hasOwn(fields,key)) continue;
      const raw = fields[key], field = resolve(raw);
      if (!record(field)) continue;
      const mode = raw['x-fullmeta-tree'] ?? field['x-fullmeta-tree'];
      if (mode === 'settings' || mode === 'hidden') continue;
      // Existing field widgets own their contents (including recursive tree widgets).
      const widget = fieldUiBehavior(field)?.payload?.widget?.type;
      if (!mode && (widget || field['x-fullmeta-ui-tree']?.role === 'children')) continue;
      const path = [...prefix,key];
      const def = { path, title: raw.title || field.title || label(key) };
      if (raw['x-fullmeta-tree-when']) def.visibleWhen = raw['x-fullmeta-tree-when'];
      const array = field.type === 'array' || !!field.items;
      const target = array ? resolve(field.items) : field;
      if (!objectField(target)) continue;
      if (array && top && Object.hasOwn(tables,key)) {
        result.push({...def,role:'collectionLink',collection:key});
        continue;
      }
      const nested = children(target, [], branch);
      if (!array && objectField(field.additionalProperties)) {
        nested.push({role:'objectEntries',path:[],disabledClass:'tree-item-inactive',selectDisabledItems:true});
      }
      if (!array && mode === 'transparent') {
        for (const child of nested) result.push({...child,path:[...path,...child.path]});
        continue;
      }
      def.role = array ? 'collection' : 'objectRoot';
      if (array && mode === 'transparent') def.heading = false;
      if (nested.length) def.children = nested;
      result.push(def);
    }
    return result;
  }
  const model = resolve(base.reduce((s,key) => resolve(s)?.properties?.[key], schema));
  const nodes = children(model,base,new Set(),true);
  // A flat model still needs an editable node. In the generic editor, keep
  // direct scalar settings accessible when a collection is added later.
  const directSettings = !editor?.componentPath && Object.values(model?.properties || {}).some(field =>
    field?.['x-fullmeta-tree'] !== 'hidden' && ['string','number','integer','boolean','null'].includes(resolve(field)?.type));
  if (model?.properties && (!nodes.length || directSettings)) {
    nodes.unshift({role:'objectRoot',path:base,title:model.title || label(base.at(-1) || 'model')});
  }
  const { infer, ...actions } = tree;
  return {...actions, children:nodes};
}


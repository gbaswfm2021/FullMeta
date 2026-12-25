// Runtime projections never replace the source document owned by Schema Editor.
// Recurse through schema declarations only. A default, example or validation
// literal can contain arbitrary application data and must not be reinterpreted.
import { withRuntimeRules } from '@fullmeta/core/validation.js';
import { fieldEnvelope, fieldUiBehavior, writtenFieldBehavior, implicitReferenceSelector, FIELD_UI_BEHAVIOR_KEY }
  from './annotation-language.js';

import { schemaMaps as maps, subschemaKeys as subschemas } from '@fullmeta/core/schema.js';

// Normalize explicit annotations before combining layers. A child can override
// just part of an inherited widget, so inference must wait for the merged schema.
export function withFieldBehaviors(document, { infer = true, sourceFor } = {}) {
  function visit(node,tree=false,local) {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return map(node,(child,key) => visit(child,tree,local?.[key]));
    let result = node;
    function update(key,value) {
      if (value === node[key]) return;
      if (result === node) result = {...node};
      result[key] = value;
    }
    if (Object.hasOwn(node, FIELD_UI_BEHAVIOR_KEY)) {
      const envelope = fieldEnvelope(node[FIELD_UI_BEHAVIOR_KEY]);
      // In the authoring view, inherited paths must match the local source
      // spelling so an override edits only the corresponding local field.
      const value = sourceFor && envelope?.payload && typeof envelope.payload === 'object'
        ? writtenFieldBehavior(local?.[FIELD_UI_BEHAVIOR_KEY], envelope) : envelope;
      update(FIELD_UI_BEHAVIOR_KEY, value);
    } else if (infer && implicitReferenceSelector(node)) {
      update(FIELD_UI_BEHAVIOR_KEY, fieldUiBehavior(node));
    }
    if (tree) {
      for (const key of ['children','items']) if (Array.isArray(node[key])) update(key,visit(node[key],true,local?.[key]));
      return result;
    }
    if (node['x-fullmeta-ui-tree']) update('x-fullmeta-ui-tree',visit(node['x-fullmeta-ui-tree'],true,local?.['x-fullmeta-ui-tree']));
    for (const key of maps) if (node[key] && typeof node[key] === 'object') update(key,map(node[key],(child,name) => visit(child,false,local?.[key]?.[name])));
    for (const key of subschemas) if (node[key] && typeof node[key] === 'object') update(key,visit(node[key],false,local?.[key]));
    return result;
  }
  function map(source,convert) {
    let result = source;
    for (const [key,value] of Object.entries(source)) {
      const next = convert(value,key);
      if (next === value) continue;
      if (result === source) result = Array.isArray(source) ? source.slice() : {...source};
      Object.defineProperty(result,key,{value:next,enumerable:true,configurable:true,writable:true});
    }
    return result;
  }
  return visit(document,false,sourceFor);
}

export function runtimeSchema(document) {
  return withRuntimeRules(withFieldBehaviors(document));
}


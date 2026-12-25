import { effectiveTree } from './tree-inference.js';

// Compiled rules are owned by a loaded application schema. Targets, visibility,
// generated IDs and new values are always evaluated against the open document.
const compiled = new WeakMap();
const same = (a,b) => a?.length === b.length && b.every((part,i) => part === a[i]);
const token = value => String(value).replace(/([a-z0-9])([A-Z])/g,'$1-$2').replace(/\s+/g,'-').toLowerCase();
const pretty = value => value.replace(/([a-z0-9])([A-Z])/g,'$1 $2')
  .replace(/[._-]+/g,' ').replace(/^./, c => c.toUpperCase());
const named = { source:'item', path:['name'], exists:true };

function resolve(schema, field) {
  const seen = new Set();
  while (field?.$ref?.startsWith?.('#/')) {
    if (seen.has(field)) return null;
    seen.add(field);
    field = field.$ref.slice(2).split('/').reduce((v,k) =>
      v?.[decodeURIComponent(k).replaceAll('~1','/').replaceAll('~0','~')], schema);
  }
  return field;
}

function choices(schema, items, key, order) {
  const branches = items.oneOf || [items];
  const result = [];
  for (const raw of branches) {
    const field = resolve(schema,raw);
    if (!field?.properties || field.readOnly) continue;
    const props = field.properties;
    const id = props.type?.const ?? Object.values(props).find(p => typeof p?.const === 'string')?.const
      ?? raw.$ref?.split('/').at(-1) ?? (branches.length === 1 ? key : null);
    if (typeof id !== 'string' || !id) continue;
    const options = field['x-fullmeta-actions'];
    if (options === false) continue;
    const dims = field['x-fullmeta-geometryDimensions']
      ?? (field['x-fullmeta-geometryDimension'] ? [field['x-fullmeta-geometryDimension']] : undefined);
    const name = options?.name || field.title || pretty(id);
    const entry = {action:'add-' + token(id), label:'Add ' + (options?.label || name),
      factory:'schemaItemTemplate', variant:id, declaration:raw, dimensions:dims};
    if (result.some(r => r.entry.action === entry.action)) {
      throw new Error('Ambiguous inferred action ' + entry.action + ' in ' + key + '. Declare an explicit collection menu.');
    }
    // A recursive child is the same item union, not just another array on a row.
    const child = Object.keys(props).find(k => {
      const value = resolve(schema,props[k]);
      return value?.items && !value.readOnly && resolve(schema,value.items) === items;
    });
    result.push({id, entry, child});
  }
  if (Array.isArray(order)) {
    const rank = r => order.includes(r.id) ? order.indexOf(r.id) : order.length;
    result.sort((a,b) => rank(a)-rank(b));
  }
  return result;
}

export function actionPolicy(schema, descriptor) {
  const options = descriptor?.inferActions;
  if (!options || !schema) return descriptor;
  const cached = compiled.get(schema);
  if (cached?.descriptor === descriptor) return cached.policy;

  const explicit = descriptor.actionMenus || [];
  const linked = [];
  const itemMenus = [], collectionMenus = [], targets = [...(descriptor.menuTargets || [])];
  const hasMenu = (scope,path) => explicit.some(m =>
    (m.when?.scope || 'collection') === scope && same(m.when?.path,path));
  function visit(nodes, prefix = []) {
    for (const node of nodes || []) {
      const path = [...prefix,...(node.path || [])];
      const collection = node.role === 'collection' || node.role === 'collectionLink';
      const field = path.reduce((current,k) => resolve(schema,
        k === '*' ? current?.items : current?.properties?.[k]),schema);
      if (!field || field.readOnly) continue;
      visit(node.children,collection ? [...path,'*'] : path);
      if (!collection || field['x-fullmeta-actions'] === false) continue;
      if (node.role === 'collectionLink') linked.push(path);
      const settings = field['x-fullmeta-actions'] || {};
      const items = resolve(schema,field.items);
      if (!items || items.readOnly) continue;
      const itemPath = [...path,'*'];
      const inferAdd = settings.add !== false && !hasMenu('collection',path);
      const variants = inferAdd ? choices(schema,items,path.at(-1),settings.order) : [];
      const adds = variants.map(v => v.entry);
      if (adds.length) {
        collectionMenus.push({when:{scope:'collection',path}, entries:adds, collection:field});
        if (node.heading === false) {
          targets.push({when:{scope:'item',path:path.slice(0,-1)},
            arrayPath:{from:'itemPath',append:[path.at(-1)]}});
        }
      }
      if (node.role === 'collectionLink' || hasMenu('item',itemPath)) continue;
      const fields = (items.oneOf || [items]).map(v => resolve(schema,v));
      const canRename = fields.every(f => {
        const name = resolve(schema,f?.properties?.name);
        return name?.type === 'string' && !name.readOnly && name.const === undefined;
      });
      const before = [], after = [];
      if (canRename) before.push({action:'rename',label:'Rename…',available:false});
      if (settings.duplicate !== false) {
        before.push({action:options.duplicate || 'add-duplicate',label:settings.duplicateLabel || 'Duplicate item',
          duplicate:true, ...(!options.duplicate && {template:{$copy:'item'},afterIndex:'target'})});
      }
      after.push({action:options.delete || 'delete',label:'Delete item',remove:true});
      const addItemMenu = (when, extra) => itemMenus.push({
        when:{scope:'item',path:itemPath,...(canRename && {visibleWhen:named}),...when},
        entries:[...before,...extra,...after], collection:field,
      });
      if (node.heading === false && adds.length) {
        const recursive = variants.filter(v => v.child);
        const when = recursive.length ? {path:[...itemPath,'**'],
          recursiveKeys:[...new Set(recursive.map(v=>v.child))]} : {};
        for (const key of when.recursiveKeys || []) {
          addItemMenu({...when,types:recursive.filter(v => v.child === key).map(v=>v.id)},
            adds.map(e => ({...e,destination:{from:'itemPath',append:[key],kind:'array'}})));
        }
        addItemMenu({...when,...(recursive.length && {types:variants.filter(v=>!v.child).map(v=>v.id)})},
          adds.map(e => ({...e,label:e.label+' after',afterIndex:'target',
            destination:{from:'itemArrayPath',kind:'array'}})));
      } else addItemMenu({},[]);
    }
  }
  visit(effectiveTree(schema)?.children);
  // Explicit item policies have priority. A collection rule also matches its
  // rows in the legacy matcher, so try the inferred row policy before it.
  const policy = {...descriptor,linked,menuTargets:targets,actionMenus:[
    ...explicit.filter(m=>m.when?.scope==='item'),...itemMenus,
    ...explicit.filter(m=>m.when?.scope!=='item'),...collectionMenus,
  ]};
  compiled.set(schema,{descriptor,policy});
  return policy;
}


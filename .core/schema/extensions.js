/**
 * Method-neutral schema extensions. This module composes schemas in
 * memory; it never copies application files or writes a combined schema.
 *
 * An extension schema declares "x-fullmeta-extends": "<same method ID>".
 * Parent applications are discovered strictly from the owning folder upward,
 * followed by applications/<id>. Objects merge recursively, while arrays and
 * other JSON values replace the previous value. The most local layer wins.
 * Schema $ref values retain the normal JSON Schema resolution rules.
 */
import { visitSchemaNodes } from './document.js';
import { loadOrdinarySchemaDocuments, loadWorkspaceJson } from './reader.js';
import { canonicalWorkspaceSchemaUrl, schemaResourceUrl } from './paths.js';

const applicationIdPattern = /^[a-z][a-z0-9-]{0,47}$/;
const extensionKey = 'x-fullmeta-extends';
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const clone = value => structuredClone(value);
const encodePointer = part => String(part).replace(/~/g, '~0').replace(/\//g, '~1');

function workspaceUrl(value, root) {
  const url = canonicalWorkspaceSchemaUrl(new URL(value, root), root);
  if (url.protocol !== root.protocol || url.origin !== root.origin
    || !url.pathname.startsWith(root.pathname) || url.search || url.hash
    || /%2f|%5c/i.test(url.pathname)) {
    throw new Error('Schema extension paths must stay inside FullMeta.');
  }
  return url;
}

/**
 * Identify the application that physically owns a schema. A local owner is
 * the visible directory immediately above .applications/<id>.
 */
function schemaOwner(schemaUrl, root) {
  const relative = schemaUrl.pathname.slice(root.pathname.length);
  const parts = relative.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) return null;
  if (parts[0] === 'applications' && parts.length >= 3 && applicationIdPattern.test(parts[1])) {
    return { id: parts[1], global: true, directory: new URL(`applications/${parts[1]}/`, root), owner: [] };
  }
  const index = parts.indexOf('.applications');
  if (index < 0 || parts.length < index + 3 || !applicationIdPattern.test(parts[index + 1])) return null;
  const owner = parts.slice(0, index);
  if (owner.some(part => part.startsWith('.'))) return null;
  return { id: parts[index + 1], global: false,
    directory: new URL(`${owner.length ? owner.join('/') + '/' : ''}.applications/${parts[index + 1]}/`, root), owner };
}

/** Return null only for a genuinely missing file, not for a failed read. */
export async function readOptionalWorkspaceJson(url, root) {
  url = workspaceUrl(url, root);
  if (url.protocol === 'file:') {
    try{return await loadWorkspaceJson(url,root);}
    catch(e){if(e.code==='ENOENT'||e.code==='ENOTDIR')return null;throw e;}
  }
  // Discovery gives a positive, replayable answer even when this ancestor
  // has no descriptor. Never interpret a permission error as a missing file.
  const relative = url.pathname.slice(root.pathname.length);
  const scoped = /^(?:(.+)\/)?\.applications\/[a-z][a-z0-9-]{0,47}\/catalog\.json$/.exec(relative);
  if (scoped) {
    const endpoint = new URL('api/scoped-applications', root);
    endpoint.searchParams.set('folder', decodeURIComponent(scoped[1] || '.'));
    const response = await fetch(endpoint, { cache: 'no-store' });
    if (!response.ok) throw new Error('Could not discover scoped methods (' + response.status + ').');
    const listing = await response.json();
    if (listing?.format !== 'fullmeta-scoped-application-discovery/1' || !Array.isArray(listing.applications)) {
      throw new Error('Invalid scoped method listing.');
    }
    return listing.applications.find(entry => entry.descriptorPath === decodeURIComponent(relative)) ?? null;
  }
  const response = await fetch(url, { cache: 'no-store' });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Could not load ${url.pathname} (${response.status}).`);
  return response.json();
}

function catalogSchemaUrl(catalog, descriptorUrl, directory, id, global, root) {
  if (!isObject(catalog) || catalog.format !== 'fullmeta-application/1' || catalog.id !== id) {
    throw new Error(`Invalid parent method descriptor at ${descriptorUrl.pathname}.`);
  }
  const reference = catalog.schema ?? (global ? `applications/${id}/${id}.schema.json` : `./${id}.schema.json`);
  if (typeof reference !== 'string' || !reference.endsWith('.json') || reference.startsWith('/')
    || /[\\:?#%]/.test(reference) || reference.split('/').some(part => part === '..')) {
    throw new Error(`Invalid schema path in ${descriptorUrl.pathname}.`);
  }
  const relative = reference.startsWith('./');
  const url = workspaceUrl(new URL(reference, relative ? descriptorUrl : root), root);
  if (!url.pathname.startsWith(directory.pathname)) {
    throw new Error(`Parent schema must stay inside its method folder: ${descriptorUrl.pathname}.`);
  }
  return url;
}

async function findParent(owner, root, readOptional) {
  const id = owner.id;
  if (owner.global) throw new Error(`Global method ${id} cannot extend itself.`);
  // Begin one level above the extension owner; never search a sibling branch.
  for (let depth = owner.owner.length - 1; depth >= 0; depth--) {
    const prefix = owner.owner.slice(0, depth).join('/');
    const directory = new URL(`${prefix ? prefix + '/' : ''}.applications/${id}/`, root);
    const descriptorUrl = new URL('catalog.json', directory);
    const catalog = await readOptional(descriptorUrl);
    if (catalog !== null) return { catalogUrl: descriptorUrl,
      schemaUrl: catalogSchemaUrl(catalog, descriptorUrl, directory, id, false, root) };
  }
  const directory = new URL(`applications/${id}/`, root);
  const descriptorUrl = new URL('catalog.json', directory);
  const catalog = await readOptional(descriptorUrl);
  if (catalog !== null) return { catalogUrl: descriptorUrl,
    schemaUrl: catalogSchemaUrl(catalog, descriptorUrl, directory, id, true, root) };
  throw new Error(`No parent method ${JSON.stringify(id)} was found in the ancestor chain.`);
}

function pointerParts(pointer) {
  if (pointer === '' || pointer === '#') return [];
  let text = pointer;
  if (typeof text !== 'string') throw new Error('A JSON pointer must be a string.');
  if (text.startsWith('#')) {
    try { text = decodeURIComponent(text.slice(1)); }
    catch { throw new Error('Invalid JSON pointer encoding.'); }
  }
  if (!text.startsWith('/')) throw new Error('A JSON pointer must begin with / or #/.');
  return text.slice(1).split('/').map(part => {
    if (/~(?![01])/.test(part)) throw new Error('Invalid JSON pointer escape.');
    return part.replace(/~1/g, '/').replace(/~0/g, '~');
  });
}

const normalizedPointer = pointer => pointerParts(pointer).map(part => '/' + encodePointer(part)).join('');
function pointerValue(document, pointer) {
  let current = document;
  for (const part of pointerParts(pointer)) {
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, part)) {
      throw new Error(`No schema definition exists at ${pointer}.`);
    }
    current = current[part];
  }
  return current;
}

function rememberTree(value, pointer, url, origins) {
  origins.set(pointer, url.href);
  if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      rememberTree(child, `${pointer}/${encodePointer(key)}`, url, origins);
    }
  }
}
function clearTree(pointer, origins) {
  for (const key of origins.keys()) if (key === pointer || key.startsWith(pointer + '/')) origins.delete(key);
}
function setOwn(object, key, value) {
  // defineProperty also treats a schema property literally named __proto__ as data.
  Object.defineProperty(object, key, { value, enumerable: true, writable: true, configurable: true });
}
function mergeLayer(previous, next, pointer, origin, origins) {
  if (!isObject(previous) || !isObject(next)) {
    clearTree(pointer, origins);
    const result = clone(next);
    rememberTree(result, pointer, origin, origins);
    return result;
  }
  origins.set(pointer, origin.href);
  for (const [key, value] of Object.entries(next)) {
    if (pointer === '' && key === extensionKey) continue;
    const child = `${pointer}/${encodePointer(key)}`;
    if (Object.hasOwn(previous, key)) setOwn(previous, key, mergeLayer(previous[key], value, child, origin, origins));
    else {
      const copied = clone(value);
      setOwn(previous, key, copied);
      rememberTree(copied, child, origin, origins);
    }
  }
  return previous;
}

/**
 * Load an application schema and its ancestor schemas as an in-memory view.
 *
 * readJson, when provided, receives (URL, workspaceRoot) and returns a parsed
 * JSON document or null for a missing file. It is useful for isolated tests or
 * an existing workspace transport. A non-404 failure must throw.
 *
 * Returns {schema, sources, layers, originOf, resolveResource}. `sources` is
 * shaped like loadSchemaDocuments: the effective root first, then ordinary
 * referenced schema documents. `layers` is ordered from parent to extension.
 * resolveResource(pointer, {pathType, sourceUrl}) resolves a declared path
 * using its own origin; sourceUrl optionally selects a referenced document. A sibling pathType in a legacy schema takes precedence over the
 * ./-relative/FullMeta-root convention; callers may also supply pathType.
 * No source document is modified.
 */
export async function loadExtendedSchema(rootUrl, workspaceUrlValue, { readJson, binding, rootDocument, authoring = false, onReference, runtimeSchema = value => value, withFieldBehaviors = value => value } = {}) {
  const root = new URL('./', workspaceUrlValue);
  const selected = workspaceUrl(rootUrl, root);
  const reader = readJson ?? readOptionalWorkspaceJson;
  if (typeof reader !== 'function') throw new Error('Schema reader must be a function.');
  const cache = new Map();
  if (rootDocument !== undefined) cache.set(selected.href, Promise.resolve(rootDocument));
  const readOptional = async value => {
    const url = workspaceUrl(value, root);
    if (!cache.has(url.href)) cache.set(url.href, Promise.resolve().then(() => reader(url, root)));
    const valueRead = await cache.get(url.href);
    return valueRead === null || valueRead === undefined ? null : clone(valueRead);
  };
  const readRequired = async value => {
    const document = await readOptional(value);
    if (document === null) throw new Error(`Could not load schema ${new URL(value, root).pathname}.`);
    return document;
  };

  const found = [], visited = new Set();
  let current = selected, catalogUrl;
  while (true) {
    if (visited.has(current.href)) throw new Error('Cyclic method definition extension.');
    if (found.length >= 128) throw new Error('Too many method definition extension layers.');
    visited.add(current.href);
    const raw = await readRequired(current);
    if (!isObject(raw) || typeof raw.$id !== 'string') throw new Error('Each method definition requires a string $id.');
    const owner = schemaOwner(current, root);
    const parentId = raw[extensionKey]?.name ?? raw[extensionKey];
    found.push({ url: current, raw, owner, catalogUrl });
    if (parentId === undefined) break;
    if (typeof parentId !== 'string' || !(binding ? /^[A-Za-z0-9_-]+$/ : applicationIdPattern).test(parentId)) {
      throw new Error('x-fullmeta-extends must name a valid method ID.');
    }
    if (binding) {
      const path=binding.schemas[found.length];
      if(!path)throw Error('Missing parent schema for '+parentId);
      const location=workspaceUrl(new URL(path,root),root);
      const document=await readRequired(location);
      current=workspaceUrl(new URL(binding.modules?.[path]||path,root),root);
      cache.set(current.href,Promise.resolve(document));
      catalogUrl=undefined;
      if(binding.registrations?.[path]){
        catalogUrl=new URL('catalog.json',current);
        cache.set(catalogUrl.href,Promise.resolve(binding.registrations?.[path]));
      }
      continue;
    }
    if (!owner || owner.id !== parentId) throw new Error('An extension must name its own method ID.');
    const parent = await findParent(owner, root, readOptional);
    current = parent.schemaUrl;
    catalogUrl = parent.catalogUrl;
  }

  const layers = found.reverse();
  const ids = new Set();
  const origins = new Map();
  const externalById = new Map(), externalByUrl = new Map();
  let schema = {};
  // Normalize each layer's ordinary JSON Schema imports relative to the
  // physical layer that declares them, before composing its root definition.
  for (const layer of layers) {
    const graph = await loadOrdinarySchemaDocuments(layer.url, root, { readJson: readRequired, onReference });
    const document = graph[0].document;
    const logicalId = new URL(document.$id).href;
    if (ids.has(logicalId)) throw new Error(`Duplicate schema identifier ${logicalId} in extension chain.`);
    ids.add(logicalId);
    layer.document = document;
    layer.external = graph.slice(1);
    // Merge the same field paths across direct and wrapped declarations.
    schema = mergeLayer(schema, withFieldBehaviors(document, { infer: false }), '', layer.url, origins);
  }
  // Preserve the application identity selected by the ancestor lookup.
  const selectedId = layers.at(-1).owner?.id;
  const declaredId = schema.properties?.application?.const;
  if (layers.length > 1 && selectedId !== undefined && declaredId !== undefined && declaredId !== selectedId) {
    throw new Error(`Composed schema method ID must remain ${JSON.stringify(selectedId)}.`);
  }
  for (const layer of layers) {
    for (const entry of layer.external) {
      const id = new URL(entry.document.$id).href, location = entry.url.href;
      if (ids.has(id)) throw new Error(`Schema import ${id} conflicts with an extension layer.`);
      if (externalById.has(id) && externalById.get(id) !== location) throw new Error(`Duplicate schema identifier ${id}.`);
      if (externalByUrl.has(location) && externalByUrl.get(location).document.$id !== id) throw new Error(`Conflicting schema import ${location}.`);
      externalById.set(id, location);
      if (!externalByUrl.has(location)) externalByUrl.set(location, entry);
    }
  }
  // A schema document imported by a parent may refer back to that parent's
  // logical $id. Once the parent is composed, those references must point at
  // the effective root, so local definitions remain visible to the validator.
  // The graph loader only mutates cloned documents, never the source files.
  const effectiveId = new URL(schema.$id).href;
  const rebaseLayerReferences = document => visitSchemaNodes(document, value => {
    if (typeof value.$ref !== 'string') return;
    const index = value.$ref.indexOf('#');
    const targetId = index < 0 ? value.$ref : value.$ref.slice(0, index);
    const fragment = index < 0 ? '' : value.$ref.slice(index);
    if (ids.has(targetId) && targetId !== effectiveId) value.$ref = effectiveId + fragment;
  });
  rebaseLayerReferences(schema);
  for (const entry of externalByUrl.values()) rebaseLayerReferences(entry.document);
  // Infer fields and compile rules only in the merged view. Layers remain authored JSON.
  schema = runtimeSchema(schema);
  const sources = [{ document: schema, url: selected }, ...Array.from(externalByUrl.values(),
    entry => ({...entry,document:runtimeSchema(entry.document)}))];
  const layerInfo = [];
  for (const layer of layers) {
    const info = { schemaUrl: new URL(layer.url), applicationId: layer.owner?.id ?? null };
    // Reuse the exact catalog read during ancestor lookup, even if discovery
    // changes while an editor is opening.
    if (layer.catalogUrl) {
      info.catalogUrl = new URL(layer.catalogUrl);
      info.catalog = await readRequired(layer.catalogUrl);
    }
    layerInfo.push(info);
  }
  function selectedSource(sourceUrl) {
    if (sourceUrl === undefined) return sources[0];
    const url = workspaceUrl(sourceUrl, root);
    const source = sources.find(entry => entry.url.href === url.href);
    if (!source) throw new Error(`Schema source ${url.pathname} is not in the loaded graph.`);
    return source;
  }
  function originOf(pointer, { sourceUrl } = {}) {
    const source = selectedSource(sourceUrl);
    if (source !== sources[0]) {
      try { pointerValue(source.document, pointer); return new URL(source.url); }
      catch { return null; }
    }
    const key = normalizedPointer(pointer);
    const value = origins.get(key);
    return value ? new URL(value) : null;
  }
  function resolveResource(pointer, { pathType, sourceUrl } = {}) {
    const source = selectedSource(sourceUrl);
    const reference = pointerValue(source.document, pointer);
    if (typeof reference !== 'string') throw new Error(`Schema value at ${pointer} is not a path.`);
    const origin = originOf(pointer, { sourceUrl });
    if (!origin) throw new Error(`No declaring schema was found for ${pointer}.`);
    const parts = pointerParts(pointer);
    const containerPointer = parts.slice(0, -1).map(part => '/' + encodePointer(part)).join('');
    const container = pointerValue(source.document, containerPointer);
    const declaredMode = isObject(container) && parts.at(-1) !== 'pathType' ? container.pathType : undefined;
    const mode = pathType ?? declaredMode ?? (reference.startsWith('./') || reference.startsWith('../') ? 'relative' : 'absolute');
    return schemaResourceUrl(reference, { rootUrl: root, schemaUrl: origin, pathType: mode });
  }
  const result = { schema, sources, layers: layerInfo, originOf, resolveResource };
  if (authoring && layers.length > 1) {
    // Keep the author's spelling of references, independent of the normalized
    // graph used by the validator. Only the local draft can ever be saved.
    const parentOrigins = new Map();
    let parent = {};
    for (const layer of layers.slice(0,-1)) {
      const inherited = withFieldBehaviors(layer.raw, { infer: false, sourceFor: layers.at(-1).raw });
      parent = mergeLayer(parent, inherited, '', layer.url, parentOrigins);
    }
    result.authoring = {
      parent,
      parentOrigin(pointer) {
        const url = parentOrigins.get(normalizedPointer(pointer));
        return url ? new URL(url) : null;
      },
      compose(draft) {
        if (JSON.stringify(draft?.[extensionKey]) !== JSON.stringify(layers.at(-1).raw[extensionKey])) throw new Error('The extension must keep its parent name.');
        if (typeof draft.$id !== 'string' || !/^https?:\/\//.test(draft.$id) || /[?#]/.test(draft.$id)
            || layers.slice(0,-1).some(layer => new URL(layer.raw.$id).href === new URL(draft.$id).href)) {
          throw new Error('Choose a distinct absolute HTTP(S) schema ID.');
        }
        const effective = mergeLayer(clone(parent), draft, '', selected, new Map());
        if (effective.properties?.application?.const !== declaredId) throw new Error('The inherited method ID cannot change.');
        return effective;
      },
    };
  }
  return result;
}

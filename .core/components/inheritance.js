import { validateApplicationCatalog } from './catalog.js';
import { normalizeScopedRegistration } from './registration.js';

// Opening uses a private model. Launchers let the adapter build its normal
// defaults and pass a unique URL object to the same editor instead. Never
// key by URL text, since concurrent launches can share a physical schema.
const editorGraphs = new WeakMap();
export function bindEditorGraph(model,graph){editorGraphs.set(model,graph);}
export function inheritedEditorGraph(model, modelLocation) {
  return editorGraphs.get(model) ?? editorGraphs.get(modelLocation);
}

// Use the same document contract as the editor. Packages without a document
// validator can create partial starters and validate later in their engine.
export async function validateInheritedDraft(pkg, model) {
  if (!pkg.schemaExtension || typeof pkg.validateDocument !== 'function') return;
  const errors = await pkg.validateDocument({
    value: structuredClone(model), validate: pkg.validateFullMetaModel?.bind(pkg),
  });
  if (errors.length) throw new Error(errors[0]);
}

// Adapt module asset conventions after the kernel has selected the declaration.
export function moduleRegistration(catalog,root) {
  if(!catalog.runtimePackage&&!catalog.package&&!catalog.schemaLoader)return catalog;
  const url=new URL(catalog.moduleUrl,root);
  return catalog.schema?.startsWith('./')
    ? normalizeScopedRegistration(catalog,new URL('catalog.json',url),root,catalog.id)
    : validateApplicationCatalog({format:'fullmeta-application-discovery/1',applications:[catalog]}).applications[0];
}

function parentRegistration(layer, root, id) {
  const { catalog, catalogUrl, schemaUrl } = layer;
  const entry=moduleRegistration({...catalog,moduleUrl:schemaUrl.href},root);
  if (entry.id !== id || new URL(entry.schema, root).href !== schemaUrl.href
      || entry.runtimePackage !== true || (entry.schemaLoader && !entry.package)) {
    throw new Error('No compatible parent runtime at ' + catalogUrl.pathname);
  }
  return entry;
}

// Stop at the closest complete adapter. A self-contained package can extend
// a schema without inheriting any JavaScript.
export function packageChain(registration, extension, root) {
  if (registration.schemaLoader) return [registration];
  if (!extension || !registration.descriptorPath || !registration.runtimePackage) {
    throw new Error('A package without a schema loader requires a local runtime and x-fullmeta-extends.');
  }
  const chain = [registration];
  for (const layer of extension.layers.slice(0, -1).reverse()) {
    const parent = parentRegistration(layer, root, registration.id);
    chain.unshift(parent);
    if (parent.schemaLoader) return chain;
  }
  throw new Error('No complete runtime adapter in the method ancestry.');
}

export async function inheritPackage(chain, options, root, createBase, importModule) {
  const { schemaExtension: extension, model, modelLocation } = options;
  const selectedUrl = extension.sources[0].url;
  const baseUrl = new URL(chain[0].schema, root);
  const opening = model && modelLocation;
  const baseOptions = { ...options, schemaUrl: baseUrl };
  delete baseOptions.localRegistration;
  delete baseOptions.schemaExtension;
  if (opening) {
    baseOptions.model = structuredClone(model);
  } else {
    baseOptions.modelLocation = new URL('model.json', selectedUrl);
  }
  const key = opening ? baseOptions.model : baseOptions.modelLocation;
  editorGraphs.set(key, { sources: extension.sources, baseUrl });
  let parent;
  try {
    parent = await createBase(chain[0], baseOptions, baseUrl);
  } finally {
    editorGraphs.delete(key);
  }
  const composed = parent?.schemaExtension === extension && parent?.modelSchema?.$id === extension.schema.$id;
  if (parent?.id !== chain[0].id || new URL(parent.schemaPath, root).href !== (composed ? selectedUrl : baseUrl).href) {
    throw new Error('The inherited runtime does not match its method or schema.');
  }
  const schemaPath = decodeURIComponent(selectedUrl.pathname.slice(root.pathname.length));
  if (parent.modelSchema?.$id !== extension.schema.$id) {
    // Replacing a parent's validator here would silently lose its domain rules.
    throw new Error('The parent adapter must use the shared editor with the supplied model or modelLocation, or implement loadInheritedSchema.');
  }
  if (!composed) parent = { ...parent, schemaPath, modelSchema: extension.schema,
    schemaDocuments: extension.sources.map(source => source.document), schemaExtension: extension };
  let parentModule = chain[0].package;
  for (let index = 1; index < chain.length; index++) {
    const entry = chain[index];
    if (!entry.package) continue;
    const module = await importModule(entry.package);
    if (typeof module.extendApplicationPackage !== 'function') {
      throw new Error(entry.package + ' must export extendApplicationPackage(parent, context).');
    }
    const patch = await module.extendApplicationPackage(Object.freeze({ ...parent }), {
      ...options, schemaUrl: selectedUrl, registration: entry, moduleUrl: new URL(entry.package, root),
      parentModuleUrl: new URL(parentModule, root),
    });
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)
        || ![Object.prototype, null].includes(Object.getPrototypeOf(patch))) {
      throw new Error(entry.package + ' must return a package object.');
    }
    for (const key of ['id', 'schemaPath', 'modelSchema', 'schemaDocuments', 'schemaExtension', 'applicationRegistration']) {
      if (Object.hasOwn(patch, key)) throw new Error(entry.package + ' cannot override ' + key);
    }
    parent = { ...parent, ...patch };
    parentModule = entry.package;
  }
  return parent;
}

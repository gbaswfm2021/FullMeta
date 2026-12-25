import {installComponents} from './component-imports.js';
const workspaceUrl = new URL("../../..", import.meta.url);
const hostUrl = new URL("../../../module.module", import.meta.url);
let editorModuleRetrySequence = 0;
/**
 * Summarize browser resource-timing evidence for a failed editor-module import.
 * Resource Timing can expose an HTTP status in current Chromium browsers, but
 * older browsers and failed/opaque requests may report no status. This is a
 * diagnostic snapshot only; it never retries or changes module loading.
 */
export function editorModuleImportDiagnostic(moduleUrl, performanceApi = globalThis.performance, startedAt = 0) {
  let target;
  try { target = new URL(moduleUrl); }
  catch { return `Module-load diagnostic: invalid editor module URL ${String(moduleUrl)}.`; }

  let entries;
  try { entries = performanceApi?.getEntriesByType?.('resource') || []; }
  catch { entries = []; }
  const sameOrigin = entry => {
    try { return new URL(entry.name, target).origin === target.origin; }
    catch { return false; }
  };
  const recent = entries.filter(entry => sameOrigin(entry)
    && (entry.startTime == null || !Number.isFinite(startedAt) || entry.startTime >= startedAt)
    && ['script', 'link'].includes(entry.initiatorType));
  const exact = entries.filter(entry => {
    try { return new URL(entry.name, target).href === target.href; }
    catch { return false; }
  }).slice(-1);
  const selected = recent.slice(-8);
  for (const entry of exact) {
    if (selected.includes(entry)) continue;
    if (selected.length === 8) selected.shift();
    selected.push(entry);
  }
  if (!selected.length) {
    return `Module-load diagnostic: Resource Timing has no relevant entries for ${target.href}; HTTP status unavailable.`;
  }
  const details = selected.map(entry => {
    const url = (() => { try { const value = new URL(entry.name, target); return value.origin + value.pathname + value.search; } catch { return String(entry.name); } })();
    const status = typeof entry.responseStatus !== 'number' ? 'HTTP status unavailable'
      : entry.responseStatus === 0 ? 'responseStatus=0 (no HTTP status reported)' : `HTTP ${entry.responseStatus}`;
    const duration = Number.isFinite(entry.duration) ? `, ${entry.duration.toFixed(1)} ms` : '';
    const transfer = Number.isFinite(entry.transferSize) ? `, ${entry.transferSize} B transferred` : '';
    return `${url} (${status}${duration}${transfer})`;
  });
  return `Module-load diagnostic (Resource Timing snapshot; not proof of cause): ${details.join('; ')}.`;
}

/**
 * Retry an editor entry import once with a cache-busting URL. Browser module
 * graphs can fail transiently while the workspace is being opened; failed
 * module fetches are not reliably recoverable by repeating the identical URL.
 * The second error remains visible and retains the first attempt as its cause.
 */
export async function importEditorModule(moduleUrl, importer = url => import(url)) {
  try { return await importer(moduleUrl); }
  catch (firstError) {
    const retryUrl = new URL(moduleUrl, import.meta.url);
    retryUrl.searchParams.set("__fullmeta_retry", `${Date.now()}-${++editorModuleRetrySequence}`);
    try { return await importer(retryUrl.href); }
    catch (retryError) {
      const firstMessage = firstError instanceof Error ? firstError.message : String(firstError);
      const retryMessage = retryError instanceof Error ? retryError.message : String(retryError);
      throw new Error(`Editor module import failed twice. First attempt: ${firstMessage}. Retry: ${retryMessage}`, { cause: retryError });
    }
  }
}

async function importEditorModuleWithDiagnostic(moduleUrl) {
  const startedAt = globalThis.performance?.now?.() ?? 0;
  try {
    return await importEditorModule(moduleUrl);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const diagnostic = editorModuleImportDiagnostic(moduleUrl, globalThis.performance, startedAt);
    throw new Error(`${message}\n${diagnostic}`, { cause: error });
  }
}

function checkDocumentPath(path) {
  if (typeof path !== 'string' || !(/\.(json|module|method|task)$/i.test(path)) || /[\\?#:]/.test(path)
    || path.startsWith('/') || path.split('/').some(part => !part || part === '..' || part === '.')) throw new Error('Choose a workspace JSON document.');
}

export function documentEditorUrl(path, action = null, rootUrl = workspaceUrl) {
  checkDocumentPath(path);
  const target = new URL('loader.html', rootUrl);
  target.searchParams.set('model', path);
  if (action) target.searchParams.set('action', action);
  return target;
}

export async function mountRegisteredEditor(container, { modelPath = null, interpreter = null, action = null } = {}) {
  async function readDocument(path) {
    checkDocumentPath(path);
    const parts = path.split('/'), file = parts.pop(), folder = parts.join('/') || '.';
    const endpoint = new URL('/api/model', workspaceUrl);
    endpoint.searchParams.set('folder', folder); endpoint.searchParams.set('file', file);
    if(path===modelPath && interpreter!==null) endpoint.searchParams.set('interpreter',interpreter);
    const response = await fetch(endpoint, { cache: 'no-store' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `Could not open ${path}.`);
    return result;
  }
  async function resolveEditor(result) {
    if(!result)return resolveInterpreter(new URL(host.defaultSchema,hostUrl));
    const binding=result.binding;
    if(!binding?.schemas?.length)throw Error('This document has no resolved interpreter.');
    const [path]=binding.schemas;
    const location=new URL(path,workspaceUrl);
    const schema=await loadWorkspaceJson(location,workspaceUrl);
    const base=new URL(binding.modules?.[path]||path,workspaceUrl);
    return {...await resolveInterpreter(base,schema,binding),location};
  }
  async function resolveInterpreter(schemaUrl,source,binding) {
    const selected = await loadSchemaSelection(schemaUrl, workspaceUrl, source ? {
      readJson:(url,root)=>url.href===schemaUrl.href?source:loadWorkspaceJson(url,root),binding
    } : {});
    const { schema, extension } = selected;
    checkInterpreterResources(schema, schemaUrl, workspaceUrl);
    const selection = await resolveEditorWidget({ schema, schemaUrl, extension, defaultWidget: host.defaultEditor, loadJson: loadWorkspaceJson });
    return { ...selected, schemaUrl, selection };
  }
  const result=modelPath ? await readDocument(modelPath) : null;
  if (result?.binding?.error) {
    const {mountUnresolvedDocument} = await import('./loader-view.js');
    return mountUnresolvedDocument(container, result.binding.error, result.model);
  }
  installComponents(result?.binding?.dependencies);
  // Bind dependencies before evaluating modules that import other components.
  const [{checkInterpreterResources},{loadWorkspaceJson,loadSchemaSelection},{resolveEditorWidget}] =
    await Promise.all([import('./schema-access.js'),import('../annotations/schema-selection.js'),import('../shared/editor-contract.js')]);
  const host=(await loadWorkspaceJson(hostUrl,workspaceUrl))['x-fullmeta-host'];
  const resolved = await resolveEditor(result);
  const { selection, schema, schemaUrl } = resolved;
  const module = await importEditorModuleWithDiagnostic(selection.widget.moduleUrl);
  const mount = module[selection.widget.editor.mount];
  if (typeof mount !== 'function') throw new Error(`Editor ${selection.widget.id} has no callable mount entry.`);
  let editor, disposed = false;
  const services = Object.freeze({
    disposeEditor(){
      if (disposed || !editor) return;
      disposed = true;
      editor.dispose();
    },
    homeUrl(folder) {
      const target = new URL(workspaceUrl);
      if (folder && folder !== '.') target.searchParams.set('folder',folder);
      return target;
    },
    documentUrl: documentEditorUrl,
    readDocument, resolveEditor, resolveInterpreter, workspaceUrl,
    navigate(path, action = null) {
      const target = documentEditorUrl(path, action);
      location.assign(target.href);
    },
  });
  editor = await mount(container, {
    document: result?.model ?? null, schema, schemaUrl, options: selection.options, services,
    initial: { path: modelPath, result, selection, resolved, action },
  });
  if (typeof editor?.dispose !== 'function') throw Error('Editor must supply a dispose method.');
  return Object.freeze({...editor, dispose:services.disposeEditor});
}

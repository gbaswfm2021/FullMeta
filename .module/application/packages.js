import { documentProvider, creationForm } from './document-providers.js';
import { bindDocumentPolicy } from '../runtime/document-policy.js';
import { bindEditorGraph, inheritPackage, packageChain } from '@fullmeta/core/components.js';
import {localSchemaRegistration} from '@fullmeta/core/components.js';
import { applicationProjectStorage } from "@fullmeta/core/document/storage.js";
import { normalizeNativeApiContract, nativeOperationActionContract, loadNativeOperationRegistry } from '@fullmeta/core/runtime/native-operations.js';

import { schemaWidget } from "../shared/schema-widget.js";
import { loadTools } from "../model-editor/tools.js";
import { modelEditorUiIssues } from "../model-editor-behavior/widget.js";
import { resolveSchemaReference, checkInterpreterResources } from '../runtime/schema-access.js';
import { loadSchemaSelection, loadWorkspaceJson } from "../annotations/schema-selection.js";
import { loadWidgetCatalogs, sharedWidgetCatalog, loadReactWidgetProviders } from "../shared/catalog.js";
import { applicationModuleUrl, loadApplicationCatalog } from "@fullmeta/core/components.js";
import { applicationSchemaUrl } from "@fullmeta/core/schema.js";

const applicationIdPattern = /^[a-z][a-z0-9-]{0,47}$/;

function applicationImportUrl(path, retryKey) {
  const url = applicationModuleUrl(path);
  if (typeof retryKey === "string" && retryKey) url.searchParams.set("__fullmeta_retry", retryKey);
  return url.href;
}

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isName = value => typeof value === 'string' && Boolean(value.trim());

function conflictingEditorApiRoutes(editorApi, contracts) {
  const routes = Object.values(editorApi);
  return routes.some((route, index) => routes.indexOf(route) !== index && (
    route !== '/api/kernel/command/run'
    || Object.entries(contracts).filter(([name]) => editorApi[name] === route).some(([, contract]) =>
      !isRecord(contract) || contract.method !== 'POST'
      || !isName(contract.externalProgram?.registryId)
      || contract.externalProgram?.protocol !== 'json-stdio'
      || (!contract.operationContract && contract.handler !== 'kernel.command.run'))
  ));
}

function validWorkflowInputs(workflowInputs, executionInputs, requiredNames) {
  return isRecord(workflowInputs)
    && requiredNames.every(name => isName(workflowInputs[name]))
    && Object.values(workflowInputs).every(name => isName(name) && Object.hasOwn(executionInputs, name));
}

function validActionWorkflow(execution, editorApi, editorApiContracts, previewOperationKind) {
  const workflow = execution.workflow;
  if (!isRecord(workflow)) return false;
  switch (workflow.kind) {
    case 'documentValidation':
      return execution.command !== undefined || execution.api !== undefined;
    case 'nativeOperation': {
      try { const resolved = nativeOperationActionContract({ execution }, editorApiContracts); return Boolean(resolved && Object.hasOwn(editorApi, resolved.apiName)); }
      catch { return false; }
    }
    case 'commandPreview': {
      const artifact = execution.output?.previewArtifact;
      return execution.command !== undefined
        && isName(workflow.operationKind)
        && (!previewOperationKind || workflow.operationKind === previewOperationKind)
        && validWorkflowInputs(workflow.inputs, execution.inputs, ['model', 'folder', 'file', 'storageDirectory', 'previewTarget'])
        && isRecord(workflow.api) && isName(workflow.api.command) && isName(workflow.api.artifact)
        && isName(artifact)
        && Array.isArray(execution.command.expectedOutputs)
        && execution.command.expectedOutputs.some(output => output?.path === artifact);
    }
    case 'storageCleanup': {
      const transport = workflow.transport;
      if (!isRecord(transport)) return false;
      if (transport.kind === 'endpoint') {
        if (!isName(transport.name) || !execution.storageOperation || transport.storageKind !== execution.storageOperation.kind) return false;
      } else if (transport.kind === 'actionApi') {
        if (!isName(transport.binding) || !isName(execution.api?.[transport.binding])
          || !Object.hasOwn(editorApi, execution.api[transport.binding])) return false;
      } else return false;
      if(transport.bodyInputs!==undefined&&(!isRecord(transport.bodyInputs)||!Object.values(transport.bodyInputs).every(name=>isName(name)&&Object.hasOwn(execution.inputs,name))||Object.keys(transport.bodyInputs).some(name=>['operation','operationId','__proto__','constructor','prototype'].includes(name))))return false;
      return (!workflow.progress || (isName(workflow.progress.kind)
          && (!previewOperationKind || (!workflow.clearPreview && !workflow.progress.previewStatus)
            || workflow.progress.kind === previewOperationKind)))
        && (!workflow.preconditions?.input || Object.hasOwn(execution.inputs, workflow.preconditions.input))
        && (!workflow.confirmation?.folderInput || Object.hasOwn(execution.inputs, workflow.confirmation.folderInput))
        && (!workflow.path?.folderInput || Object.hasOwn(execution.inputs, workflow.path.folderInput));
    }
    case 'streamRun': {
      const apiName = execution.api?.[workflow.apiRole];
      return isName(workflow.operationKind)
        && isName(workflow.apiRole) && isName(apiName) && Object.hasOwn(editorApi, apiName)
        && editorApiContracts[apiName]?.output?.contentType === 'application/x-ndjson'
        && validWorkflowInputs(workflow.inputs, execution.inputs, ['model', 'folder', 'file', 'selection'])
        && isName(workflow.selectionRole)
        && Number.isInteger(workflow.selectionDepth) && workflow.selectionDepth > 0
        && Number.isInteger(workflow.selectionIndex) && workflow.selectionIndex >= 0
        && workflow.selectionIndex < workflow.selectionDepth;
    }
    default:
      return false;
  }
}

function validStorageOperation(operation, storage) {
  return operation?.kind === 'removeMatchingDirectories'
    && typeof operation.storage === 'string' && typeof storage?.[operation.storage] === 'string'
    && typeof operation.manifest === 'string' && /^[A-Za-z0-9._-]+$/.test(operation.manifest)
    && operation.match && typeof operation.match === 'object' && !Array.isArray(operation.match)
    && Object.values(operation.match).every(value => value === null || ['string', 'number', 'boolean'].includes(typeof value));
}

function validActionExecution(execution, editorApi, editorApiContracts, externalPrograms, storage, previewOperationKind) {
  if (!execution || typeof execution.operation !== 'string' || !execution.operation) return false;
  if (!execution.inputs || typeof execution.inputs !== 'object' || Array.isArray(execution.inputs)) return false;
  if (Object.values(execution.inputs).some(source => typeof source !== 'string' || !source)) return false;
  const hasApi = execution.api !== undefined;
  if (hasApi) {
    if (!execution.api || typeof execution.api !== 'object' || Array.isArray(execution.api)) return false;
    if (!Object.values(execution.api).every(name => typeof name === 'string' && Object.hasOwn(editorApi, name))) return false;
  }
  const hasCommand = execution.command !== undefined;
  if (execution.command !== undefined) {
    const { registryId, entry } = execution.command || {};
    if (typeof registryId !== 'string' || !/^[A-Za-z][A-Za-z0-9]*$/.test(registryId)
      || typeof entry !== 'string' || !entry.trim()
      || !externalPrograms?.[registryId]?.allowedEntries?.includes(entry)) return false;
  }
  const hasStorageOperation = execution.storageOperation !== undefined;
  if (hasStorageOperation && !validStorageOperation(execution.storageOperation, storage)) return false;
  return (hasApi || hasCommand || hasStorageOperation)
    && validActionWorkflow(execution, editorApi, editorApiContracts, previewOperationKind);
}

function schemaWidgetNames(documents) {
  const names = new Set();
  const visited = new Set();
  const visit = (value) => {
    if (!value || typeof value !== "object" || visited.has(value)) return;
    visited.add(value);
    if (!Array.isArray(value)) {
      const widget = schemaWidget(value);
      if (typeof widget === "string" && widget) names.add(widget);
    }
    for (const child of Array.isArray(value) ? value : Object.values(value)) visit(child);
  };
  for (const document of documents || []) visit(document);
  return names;
}

/** Prepare the selected editor provider and its schema revision. */
async function withReactProviders(value, interpreter){
  const packageValue=await value;
  packageValue.widgetCatalog ||= await loadWidgetCatalogs({schema:packageValue.modelSchema,schemaUrl:packageValue.schemaExtension?.originOf('/x-fullmeta-ui-graphicsInterfaces/catalogs') ?? new URL(packageValue.schemaPath,new URL('../../../..',import.meta.url)),loadJson:loadWorkspaceJson});
  packageValue.reactWidgetProviders=await loadReactWidgetProviders(packageValue.widgetCatalog);
  const interpretingSchemas=(packageValue.schemaDocuments||[]).map(entry=>entry.document||entry.schema||entry);
  const bytes=new TextEncoder().encode(JSON.stringify([packageValue.modelSchema,interpretingSchemas]));
  packageValue.interpretingSchemaRevision=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(byte=>byte.toString(16).padStart(2,'0')).join('');
  return bindDocumentPolicy(packageValue, interpreter ?? packageValue.modelSchema);
}
export async function loadApplicationPackage(applicationId, options = {}) {
  const workspaceRoot = new URL('../../../..', import.meta.url);
  const { __fullmetaModuleRetryKey: retryKey, resolved, forCreation, ...packageOptions } = options;
  const opening = options.model && options.modelLocation;
  const selectedUrl = resolved?.schemaUrl ?? (opening
    ? resolveSchemaReference(options.model, options.modelLocation, workspaceRoot)
    : options.schemaUrl && new URL(options.schemaUrl, workspaceRoot));
  if (!selectedUrl) throw new Error('Select a schema before opening the editor.');
  if (resolved && resolved.schemaUrl.href !== selectedUrl.href) throw new Error('The interpreting schema changed while opening.');
  // Reuse the host's selection for this opening only. Resolve external
  // references once, without retaining a document or graph in a global cache.
  const graph = resolved?.sources ? resolved : await loadSchemaSelection(selectedUrl, workspaceRoot, {
    documents: true,
    readJson: !resolved ? undefined : async (url, root) => {
      const value = resolved && url.href === selectedUrl.href ? resolved.schema : await loadWorkspaceJson(url, root);
      if (url.href !== selectedUrl.href || !value || Object.hasOwn(value,'$id')) return value;
      return { ...value, $id: new URL(url.pathname, 'https://fullmeta.local').href };
    }
  });
  if(opening){
    const selected={sources:graph.sources,baseUrl:selectedUrl};
    bindEditorGraph(options.model,selected);
    bindEditorGraph(options.modelLocation,selected);
  }
  const { schema: selectedSchema, sources, extension } = graph;
  checkInterpreterResources(selectedSchema, selectedUrl, workspaceRoot);
  const provider = documentProvider(selectedSchema);
  if (!provider.registered) {
    if (opening) return withReactProviders(provider.open({ ...packageOptions, sources }), selectedSchema);
    if (forCreation) {
      await loadTools();
      return creationForm(selectedSchema,selectedUrl);
    }
  }
  const declared = selectedSchema.properties?.application?.const;
  if (typeof declared !== 'string' || !applicationIdPattern.test(declared) ||
      (applicationId !== undefined && applicationId !== declared) ||
      (opening && options.model.application !== undefined && options.model.application !== declared)) {
    throw new Error('The method identifier does not match its interpreting schema.');
  }
  applicationId = declared;
  const local = opening ? await localSchemaRegistration(selectedUrl, workspaceRoot) : options.localRegistration;
  if (local) {
    if (local.id !== applicationId || selectedUrl.href !== new URL(local.schema, workspaceRoot).href)
      throw new Error('The selected schema must match the local method.');
  } else {
    applicationSchemaUrl(selectedUrl, workspaceRoot, applicationId);
  }
  const registration = local || (await loadApplicationCatalog()).applications.find(entry => entry.id === applicationId);
  if (!registration) throw new Error('The interpreting schema requires a registered method package.');
  if (extension) packageOptions.schemaExtension = extension;
  const hasRegisteredRuntime = registration.runtimePackage === true
    && selectedSchema["x-fullmeta-runtime"]?.schema === "fullmeta-model-runtime/1";
  if (opening && !hasRegisteredRuntime) {
    const { createSchemaProjectPackage } = await import("../model-editor/widget.js");
    const project = await createSchemaProjectPackage({ ...packageOptions, sources });
    if (extension) project.schemaExtension = extension;
    return withReactProviders(project, selectedSchema);
  }
  if (!registration.package && !registration.runtimePackage) {
    throw new Error(`Method "${applicationId}" is a schema draft. Add its package before opening task models.`);
  }
  const chain = packageChain(registration, extension, workspaceRoot);
  const importModule = path => import(applicationImportUrl(path, retryKey));
  async function createBase(entry, args, url) {
    const loader = await importModule(entry.schemaLoader);
    if (chain.length > 1 && typeof loader.loadInheritedSchema === 'function') {
      const inherited = await loader.loadInheritedSchema(extension, applicationId);
      const module = await importModule(entry.package);
      return module.createApplicationPackage({ ...packageOptions, schemaUrl:selectedUrl, inherited });
    }
    if (opening && !resolved && typeof loader.activateModelSchema === 'function') {
      await loader.activateModelSchema(args.model, args.modelLocation, args.schemaExtension);
    } else if (typeof loader.loadModelSchema === 'function') {
      await loader.loadModelSchema(url, applicationId, args.schemaExtension);
    } else throw new Error(`Registered schema loader for "${applicationId}" cannot load a model schema.`);
    const module = await importModule(entry.package);
    if (typeof module.createApplicationPackage !== 'function') {
      throw new Error(entry.package + ' must export createApplicationPackage.');
    }
    const modelLocation=args.modelLocation||new URL('draft.task',url);
    bindEditorGraph(modelLocation,{sources:graph.sources,baseUrl:url});
    return module.createApplicationPackage({...args,modelLocation,schemaUrl:url,selectedGraph:graph});
  }
  const applicationPackage = chain.length === 1
    ? await createBase(registration, packageOptions, selectedUrl)
    : await inheritPackage(chain, packageOptions, workspaceRoot, createBase, importModule);
  if (!applicationPackage || applicationPackage.id !== applicationId) {
    throw new Error(`Method package "${applicationId}" has an invalid package contract.`);
  }
  const packageSchemaUrl = new URL(applicationPackage.schemaPath, workspaceRoot);
  if (extension) {
    if (packageSchemaUrl.href !== selectedUrl.href || applicationPackage.modelSchema?.$id !== selectedSchema.$id
      || Object.hasOwn(applicationPackage.modelSchema, 'x-fullmeta-extends')) {
      throw new Error('The method adapter must use the composed schema for the selected extension.');
    }
    applicationPackage.schemaExtension = extension;
  }
  const registryBase = extension?.originOf('/x-fullmeta-runtime/operationRegistry') ?? packageSchemaUrl;
  const operationDigest = await loadNativeOperationRegistry(applicationPackage.modelSchema, registryBase);
  applicationPackage.nativeOperationsDigest = operationDigest;
  applicationPackage.applicationRegistration = registration;
  applicationPackage.widgetCatalog = await loadWidgetCatalogs({
    schema: applicationPackage.modelSchema,
    schemaUrl: extension?.originOf('/x-fullmeta-ui-graphicsInterfaces/catalogs') ?? packageSchemaUrl,
    loadJson: loadWorkspaceJson,
  });
  await withReactProviders(applicationPackage, selectedSchema);
  for (const key of ["manifest", "modelSchema", "schemaDocuments", "uiProfileSchema", "modelEditorSchema", "modelEditorUi", "graphicsWidgets", "graphicsConsole", "createWidgetRenderers", "actionBindings", "treeActionPlans", "resolveResourceUrl", "prepareModelForEditor"]) {
    if (!Object.hasOwn(applicationPackage, key)) throw new Error(`Method package "${applicationId}" is missing ${key}.`);
  }
  if (!applicationPackage.nativeBindings && applicationPackage.creationTransport === "document") {
    if (applicationPackage.manifest?.id !== applicationId) {
      throw new Error(`Schema task package "${applicationId}" manifest id does not match its model discriminator.`);
    }
    if (applicationPackage.modelSchema?.properties?.application?.const !== applicationId) {
      throw new Error(`Schema task package "${applicationId}" model schema does not declare the same method discriminator.`);
    }
    return applicationPackage;
  }
  applicationPackage.scenarioMetadata ||= {};
  applicationPackage.engineCapabilities ||= {};
  applicationPackage.editorFactories ||= {};
  if (typeof applicationPackage.treeActionPlans !== "function") {
    throw new Error(`Method package "${applicationId}" has no tree action plan factory.`);
  }
  if (applicationPackage.manifest?.id !== applicationId) throw new Error(`Method package "${applicationId}" manifest id does not match its model discriminator.`);
  if (applicationPackage.modelSchema?.properties?.application?.const !== applicationId) {
    throw new Error(`Method package "${applicationId}" model schema does not declare the same method discriminator.`);
  }
  if (applicationPackage.modelSchema["x-fullmeta-runtime"]?.schema !== "fullmeta-model-runtime/1") {
    throw new Error(`Method package "${applicationId}" model schema has no runtime declaration.`);
  }
  applicationPackage.projectStorage = applicationProjectStorage(applicationPackage.modelSchema["x-fullmeta-runtime"]?.storage);
  const editorApiContracts = Object.fromEntries(Object.entries(applicationPackage.modelSchema["x-fullmeta-runtime"]?.editorApi || {}).map(([name, contract]) => [name, normalizeNativeApiContract(contract, operationDigest)]));
  const externalPrograms = applicationPackage.modelSchema["x-fullmeta-runtime"]?.externalPrograms || {};
  const editorApi = Object.fromEntries(Object.entries(editorApiContracts).map(([name, contract]) =>
    [name, typeof contract === 'string' ? contract : contract?.route]));
  if (Object.entries(editorApiContracts).some(([name, contract]) => {
    const route = editorApi[name];
    return typeof route !== 'string' || !/^\/api\/[A-Za-z0-9/_-]+$/.test(route)
      || (typeof contract !== 'string' && (!(Array.isArray(contract?.method) ? contract.method.length > 1 && contract.method.every(method => ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) : ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(contract?.method))
        || typeof contract?.handler !== 'string' || !contract.handler
        || (contract?.schemaOperation !== undefined && (typeof contract.schemaOperation !== 'string' || !contract.schemaOperation))));
  }) || conflictingEditorApiRoutes(editorApi, editorApiContracts)) {
    throw new Error(`Method package "${applicationId}" has invalid model editor API routes.`);
  }
  applicationPackage.editorApi = editorApi;
  applicationPackage.editorApiContracts = editorApiContracts;
  if (applicationPackage.modelEditorUi?.newModel?.api && !Object.hasOwn(editorApi, applicationPackage.modelEditorUi.newModel.api)) {
    throw new Error(`Method package "${applicationId}" has no registered New-model API.`);
  }
  const declaredGraphicsWidgets = applicationPackage.manifest?.graphicsWidgets;
  if (!Array.isArray(declaredGraphicsWidgets) || declaredGraphicsWidgets.some((id) => typeof id !== "string" || !applicationPackage.graphicsWidgets[id])) {
    throw new Error(`Method package "${applicationId}" has invalid graphics widget declarations.`);
  }
  const {graphicsConsoleIssues} = await loadTools();
  const graphicsIssues = graphicsConsoleIssues(applicationPackage.graphicsConsole, Object.fromEntries(declaredGraphicsWidgets.map(id => [id, applicationPackage.graphicsWidgets[id]])));
  if (graphicsIssues.length) throw new Error(`Method graphics console: ${graphicsIssues[0]}`);
  if (applicationPackage.resultPresentation !== undefined
    && (!applicationPackage.resultPresentation
      || typeof applicationPackage.resultPresentation !== 'object'
      || Array.isArray(applicationPackage.resultPresentation)
      || Object.values(applicationPackage.resultPresentation).some(method => typeof method !== 'function'))) {
    throw new Error(`Method package "${applicationId}" result presentation must be a table of functions.`);
  }
  if (Object.values(applicationPackage.graphicsConsole.scenes || {}).some(scene => scene?.onSelect)
    && typeof applicationPackage.selectionActions !== 'function') {
    throw new Error(`Method package "${applicationId}" has no Graphics selection actions.`);
  }
  const editorUiIssues = modelEditorUiIssues(applicationPackage.modelEditorUi);
  if (editorUiIssues.length) throw new Error(`Method model editor UI: ${editorUiIssues[0]}`);
  const defaultGraphicsWidget = applicationPackage.graphicsWidgets[applicationPackage.manifest?.defaultGraphicsWidget];
  if (!defaultGraphicsWidget) {
    throw new Error(`Method package "${applicationId}" has no registered default Graphics widget.`);
  }
  for (const id of declaredGraphicsWidgets) {
    const widget = applicationPackage.graphicsWidgets[id];
    if (widget.id !== id || !["geometry", "scene", "series", "scalarSurface", "table"].includes(widget.kind)) {
      throw new Error(`Method package "${applicationId}" graphics widget ${id} has an invalid descriptor.`);
    }
    if (widget.sceneRenderer && (widget.kind !== "geometry" || widget.sceneRenderer.kind !== "scene" || typeof widget.sceneRenderer.render !== "function")) {
      throw new Error(`Method package "${applicationId}" graphics widget ${id} has an invalid scene renderer.`);
    }
    if (widget.kind !== "geometry" && (typeof widget.render !== "function" || !Array.isArray(widget.dimensions))) {
      throw new Error(`Method package "${applicationId}" plot widget ${id} has no reusable renderer contract.`);
    }
  }
  if (!Array.isArray(applicationPackage.actionBindings) || applicationPackage.actionBindings.some((entry) => {
    const nativeDocumentValidation = entry?.id === "document.validate" && entry?.selector === "#validate" && entry?.execution == null;
    return typeof entry?.id !== "string" || typeof entry?.selector !== "string"
    || (!nativeDocumentValidation && !validActionExecution(entry.execution, editorApi, editorApiContracts, externalPrograms,
      applicationPackage.modelSchema["x-fullmeta-runtime"]?.storage, applicationPackage.previewOperationKind))
    || (entry.placement && entry.placement !== "selection")
    || (entry.placement === "selection" && !/^#[A-Za-z][A-Za-z0-9_-]*$/.test(entry.selector))
    || (entry.tone && !["primary", "danger"].includes(entry.tone));
  })) {
    throw new Error(`Method package "${applicationId}" has invalid action bindings.`);
  }
  const widgetRenderers = applicationPackage.createWidgetRenderers({
    getModel: () => null,
    getSettingsDraft: () => null,
    escapeHtml: (value) => String(value ?? ""),
    formatChoiceLabel: () => "",
  });
  if (!widgetRenderers || typeof widgetRenderers !== "object" || Array.isArray(widgetRenderers)) {
    throw new Error(`Method package "${applicationId}" has invalid settings widget registrations.`);
  }
  const sharedWidgets = new Set([...sharedWidgetCatalog.widgets.filter(widget=>widget.field).map(widget=>widget.id),'group']);
  for (const widget of schemaWidgetNames(applicationPackage.schemaDocuments)) {
    if (!sharedWidgets.has(widget) && !applicationPackage.reactWidgetProviders[widget] && typeof widgetRenderers[widget] !== "function") {
      throw new Error(`Method package "${applicationId}" declares settings widget "${widget}" but does not register its renderer.`);
    }
  }
  return applicationPackage;
}

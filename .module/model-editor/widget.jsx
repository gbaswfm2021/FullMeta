import { loadTools } from "./tools.js";
import { mountSurface } from '../runtime/editor-surface.js';
/** Public editor UI and schema-authoring interfaces. Mounting is explicit. */
export { resolveDeclaredSettings } from "./declared-settings-resolver.js";
export { editorWidgetNames, renderSchemaStructure } from "./schema-form.js";
export {SchemaField,SchemaObject,SchemaStructure,SettingRow} from './schema-form.js';
export { schemaItemTemplateFactory } from "../application/task-initializer.js";
export { createSchemaBasedProject } from "../application/task-initializer.js";

export { createSchemaProjectPackage } from "./schema-project-package.js";

export { modelEditorAvailability } from "./model-editor-availability.js";
export { compareEditorRuntime, describeEditorRuntimeMismatches } from "./model-editor-compatibility.js";
export { captureEditorDialogState, validateEditorDialogState, restoreEditorDialogState,
  captureEditorPanelState, restoreEditorPanelState, validateEditorWorkspaceState,
  captureEditorFocus, restoreEditorFocus, inspectEditorSurface } from './editor-state.js';

export { createApplicationPanelLifecycle } from './application-panel-lifecycle.js';

import React from '../shared/react/react-runtime.js';
import {mountReactComponent} from '../shared/react/mount.js';
import {EditorLayout} from './layout.js';
export const Widget=EditorLayout;

const styles=["../fullmeta.css","./widget.css","../shared/schema-authoring-path-picker.css","./schema-conditional-definitions.css","../widgets/json-choice-table/widget.css","../widgets/scan/widget.css","../widgets/scan-table/widget.css","../widgets/quantity/widget.css","../validation-program/widget.css","../shared/react/surfaces.css","../validation-program/declarative-editor.css","./editor-debug.css","./layout.css","../shared/file-picker/file-picker.css","../menus/standard-menus.css"];

/** Mount the complete three-panel editor. The host supplies document services. */
export async function mountEditor(container, context) {
  if(!(container instanceof Element))throw new Error('An editor container is required.');
  const document=container.ownerDocument;
  if(!context?.services?.resolveEditor)throw new Error('The editor needs document services from its host.');
  return mountSurface(container,import.meta.url,[...styles,...(await loadTools()).widgetStyles],'fullmeta-model-editor',async onDispose=>{
    const layout=mountReactComponent(container,EditorLayout,{});
    onDispose(()=>layout.dispose());
    const dialogs=new Set();
    let observer;
    onDispose(()=>{observer?.disconnect();dialogs.forEach(node=>node.remove());});
    observer=new MutationObserver(records=>records.forEach(record=>record.addedNodes.forEach(node=>{if(node instanceof Element&&node.tagName==='DIALOG')dialogs.add(node);})));observer.observe(document.body,{childList:true});
    const {mountModelEditorRuntime}=await import('./runtime.js');
    const {installExport, recordDocument} = await import('./portable-export.js');
    recordDocument(context.initial);
    const instance=await mountModelEditorRuntime(container,context);
    onDispose(()=>instance.dispose());
    installExport(container, instance);
    return instance;
  });
}

export { createEditorWidgetDialog } from './editor-selection-dialog.js';
export { createCandidateDialog, SchemaCandidateDialog, CandidateField, CandidateRows, draftProperty, withDraftProperty } from './candidate-dialog.js';
export { createController as createSettingsController } from './controllers/settings-controller.js';
export { createController as createTreeController } from './controllers/tree-controller.js';
export { createController as createDocumentController } from './controllers/document-controller.js';
export { createController as createWorkspaceController } from './controllers/workspace-controller.js';
export { validateDialogPrivateState } from './dialog-private-state.js';
export { createAdditionalEditorCommands, describeAdditionalEditorCommands, inspectAdditionalEditorAvailability } from './controllers/command-adapters.js';

export { schemaWithConditionalDefinitions } from './schema-conditional-definitions.js';
export { createConditionalDefinitionsDialog } from './schema-conditional-definitions.js';

export { createSchemaBranchAuditDialog } from './schema-branch-audit.js';

// Preserve the public widget interface for callers of contributed actions.
export const {
  BulkEditActionsEditor,
  BulkFieldConstraintsEditor,
  BulkReferencesEditor,
  BulkSchemaAuthoringEditor,
  FieldConstraintRow,
  InsertionEffectEditor,
  ProjectIntegrationForm,
  bulkEditActionsDialogCandidate,
  bulkEditActionsDialogDraft,
  bulkFieldConstraintsDialogCandidate,
  bulkFieldConstraintsDialogDraft,
  bulkReferenceDialogCandidate,
  bulkReferenceDialogDraft,
  bulkSchemaAuthoringDialogCandidate,
  bulkSchemaAuthoringDialogDraft,
  constraintCrossSelection,
  createBulkAnnotationDialog,
  createBulkEditActionsDialog,
  createBulkFieldConstraintsDialog,
  createBulkReferenceDialog,
  createBulkRootContractsDialog,
  createBulkSchemaAuthoringDialog,
  createBulkWidgetSettingsDialog,
  createDefinitionPatchesDialog,
  createDefinitionRefactorDialog,
  createDefinitionWorksheetDialog,
  createGeneratedFieldOverlaysDialog,
  createLocalDefinitionsDialog,
  createNestedStructureDialog,
  createObjectRulesDialog,
  createRootConstraintsDialog,
  createRuntimeRouteDialog,
  createSchemaDocumentPackage,
  createSchemaTreeAnnotationsDialog,
  createSiblingDefinitionCopyDialog,
  declaredSchemaAuthoringTools,
  fieldConstraintDraft,
  loadSchemaDocumentInterpreter,
  nestedStructureTargets,
  parseSchemaPointer,
  projectIntegrationFormInput,
  projectIntegrationInputValue,
  renderProjectIntegrationForm,
  rootContractImportPath,
  runtimeRouteFromDraft,
  schemaAuthoringRowsFromText,
  schemaTreeAnnotationEditPaths,
  schemaTreeAnnotationNodes,
  schemaWithAuthoringBatch,
  schemaWithBulkEditActions,
  schemaWithBulkFieldConstraints,
  schemaWithBulkReferences,
  schemaWithDefinitionPatches,
  schemaWithDefinitionRows,
  schemaWithFactoredDefinition,
  schemaWithGeneratedFieldOverlays,
  schemaWithLocalDefinitions,
  schemaWithObjectRules,
  schemaWithRootConstraints,
  schemaWithRuntimeRoutes,
  schemaWithSiblingDefinitionCopies,
  schemaWithTreeAnnotationEdits,
  schemaWithValidationRuleDrafts,
  schemaWithValidationRuleRecipes,
  siblingDefinitionOwners,
  stageSchemaAuthoringRows
} = await loadTools();

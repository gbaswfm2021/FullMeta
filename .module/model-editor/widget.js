// Generated from widget.jsx by scripts/build-frontend.mjs.
import { loadTools } from "./tools.js";
import { mountSurface } from "../runtime/editor-surface.js";
import { resolveDeclaredSettings } from "./declared-settings-resolver.js";
import { editorWidgetNames, renderSchemaStructure } from "./schema-form.js";
import { SchemaField, SchemaObject, SchemaStructure, SettingRow } from "./schema-form.js";
import { schemaItemTemplateFactory } from "../application/task-initializer.js";
import { createSchemaBasedProject } from "../application/task-initializer.js";
import { createSchemaProjectPackage } from "./schema-project-package.js";
import { modelEditorAvailability } from "./model-editor-availability.js";
import { compareEditorRuntime, describeEditorRuntimeMismatches } from "./model-editor-compatibility.js";
import {
  captureEditorDialogState,
  validateEditorDialogState,
  restoreEditorDialogState,
  captureEditorPanelState,
  restoreEditorPanelState,
  validateEditorWorkspaceState,
  captureEditorFocus,
  restoreEditorFocus,
  inspectEditorSurface
} from "./editor-state.js";
import { createApplicationPanelLifecycle } from "./application-panel-lifecycle.js";
import React from "../shared/react/react-runtime.js";
import { mountReactComponent } from "../shared/react/mount.js";
import { EditorLayout } from "./layout.js";
const Widget = EditorLayout;
const styles = ["../fullmeta.css", "./widget.css", "../shared/schema-authoring-path-picker.css", "./schema-conditional-definitions.css", "../widgets/json-choice-table/widget.css", "../widgets/scan/widget.css", "../widgets/scan-table/widget.css", "../widgets/quantity/widget.css", "../validation-program/widget.css", "../shared/react/surfaces.css", "../validation-program/declarative-editor.css", "./editor-debug.css", "./layout.css", "../shared/file-picker/file-picker.css", "../menus/standard-menus.css"];
async function mountEditor(container, context) {
  if (!(container instanceof Element)) throw new Error("An editor container is required.");
  const document = container.ownerDocument;
  if (!context?.services?.resolveEditor) throw new Error("The editor needs document services from its host.");
  return mountSurface(container, import.meta.url, [...styles, ...(await loadTools()).widgetStyles], "fullmeta-model-editor", async (onDispose) => {
    const layout = mountReactComponent(container, EditorLayout, {});
    onDispose(() => layout.dispose());
    const dialogs = /* @__PURE__ */ new Set();
    let observer;
    onDispose(() => {
      observer?.disconnect();
      dialogs.forEach((node) => node.remove());
    });
    observer = new MutationObserver((records) => records.forEach((record) => record.addedNodes.forEach((node) => {
      if (node instanceof Element && node.tagName === "DIALOG") dialogs.add(node);
    })));
    observer.observe(document.body, { childList: true });
    const { mountModelEditorRuntime } = await import("./runtime.js");
    const { installExport, recordDocument } = await import("./portable-export.js");
    recordDocument(context.initial);
    const instance = await mountModelEditorRuntime(container, context);
    onDispose(() => instance.dispose());
    installExport(container, instance);
    return instance;
  });
}
import { createEditorWidgetDialog } from "./editor-selection-dialog.js";
import { createCandidateDialog, SchemaCandidateDialog, CandidateField, CandidateRows, draftProperty, withDraftProperty } from "./candidate-dialog.js";
import { createController } from "./controllers/settings-controller.js";
import { createController as createController2 } from "./controllers/tree-controller.js";
import { createController as createController3 } from "./controllers/document-controller.js";
import { createController as createController4 } from "./controllers/workspace-controller.js";
import { validateDialogPrivateState } from "./dialog-private-state.js";
import { createAdditionalEditorCommands, describeAdditionalEditorCommands, inspectAdditionalEditorAvailability } from "./controllers/command-adapters.js";
import { schemaWithConditionalDefinitions } from "./schema-conditional-definitions.js";
import { createConditionalDefinitionsDialog } from "./schema-conditional-definitions.js";
import { createSchemaBranchAuditDialog } from "./schema-branch-audit.js";
const {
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
export {
  BulkEditActionsEditor,
  BulkFieldConstraintsEditor,
  BulkReferencesEditor,
  BulkSchemaAuthoringEditor,
  CandidateField,
  CandidateRows,
  FieldConstraintRow,
  InsertionEffectEditor,
  ProjectIntegrationForm,
  SchemaCandidateDialog,
  SchemaField,
  SchemaObject,
  SchemaStructure,
  SettingRow,
  Widget,
  bulkEditActionsDialogCandidate,
  bulkEditActionsDialogDraft,
  bulkFieldConstraintsDialogCandidate,
  bulkFieldConstraintsDialogDraft,
  bulkReferenceDialogCandidate,
  bulkReferenceDialogDraft,
  bulkSchemaAuthoringDialogCandidate,
  bulkSchemaAuthoringDialogDraft,
  captureEditorDialogState,
  captureEditorFocus,
  captureEditorPanelState,
  compareEditorRuntime,
  constraintCrossSelection,
  createAdditionalEditorCommands,
  createApplicationPanelLifecycle,
  createBulkAnnotationDialog,
  createBulkEditActionsDialog,
  createBulkFieldConstraintsDialog,
  createBulkReferenceDialog,
  createBulkRootContractsDialog,
  createBulkSchemaAuthoringDialog,
  createBulkWidgetSettingsDialog,
  createCandidateDialog,
  createConditionalDefinitionsDialog,
  createDefinitionPatchesDialog,
  createDefinitionRefactorDialog,
  createDefinitionWorksheetDialog,
  createController3 as createDocumentController,
  createEditorWidgetDialog,
  createGeneratedFieldOverlaysDialog,
  createLocalDefinitionsDialog,
  createNestedStructureDialog,
  createObjectRulesDialog,
  createRootConstraintsDialog,
  createRuntimeRouteDialog,
  createSchemaBasedProject,
  createSchemaBranchAuditDialog,
  createSchemaDocumentPackage,
  createSchemaProjectPackage,
  createSchemaTreeAnnotationsDialog,
  createController as createSettingsController,
  createSiblingDefinitionCopyDialog,
  createController2 as createTreeController,
  createController4 as createWorkspaceController,
  declaredSchemaAuthoringTools,
  describeAdditionalEditorCommands,
  describeEditorRuntimeMismatches,
  draftProperty,
  editorWidgetNames,
  fieldConstraintDraft,
  inspectAdditionalEditorAvailability,
  inspectEditorSurface,
  loadSchemaDocumentInterpreter,
  modelEditorAvailability,
  mountEditor,
  nestedStructureTargets,
  parseSchemaPointer,
  projectIntegrationFormInput,
  projectIntegrationInputValue,
  renderProjectIntegrationForm,
  renderSchemaStructure,
  resolveDeclaredSettings,
  restoreEditorDialogState,
  restoreEditorFocus,
  restoreEditorPanelState,
  rootContractImportPath,
  runtimeRouteFromDraft,
  schemaAuthoringRowsFromText,
  schemaItemTemplateFactory,
  schemaTreeAnnotationEditPaths,
  schemaTreeAnnotationNodes,
  schemaWithAuthoringBatch,
  schemaWithBulkEditActions,
  schemaWithBulkFieldConstraints,
  schemaWithBulkReferences,
  schemaWithConditionalDefinitions,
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
  stageSchemaAuthoringRows,
  validateDialogPrivateState,
  validateEditorDialogState,
  validateEditorWorkspaceState,
  withDraftProperty
};

//# sourceMappingURL=widget.js.map

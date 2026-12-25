// Public tools contributed to the editor by this component.
export { authoringChoices, declaredSchemaAuthoringTools, describedAuthoringTools } from "./authoring/schema-authoring-tools.js";
export { observeSchemaAuthoringDialogs, schemaAuthoringWorkflowState } from "./authoring/schema-authoring-workflow.js";
export { createBulkAnnotationDialog } from "./authoring/schema-bulk-authoring.js";
export { BulkFieldConstraintsEditor, FieldConstraintRow, bulkFieldConstraintsDialogCandidate, bulkFieldConstraintsDialogDraft, constraintCrossSelection, createBulkFieldConstraintsDialog, fieldConstraintDraft, schemaWithBulkFieldConstraints } from "./authoring/schema-bulk-constraints.js";
export { BulkEditActionsEditor, InsertionEffectEditor, bulkEditActionsDialogCandidate, bulkEditActionsDialogDraft, createBulkEditActionsDialog, schemaWithBulkEditActions } from "./authoring/schema-bulk-edit-actions.js";
export { BulkReferencesEditor, bulkReferenceDialogCandidate, bulkReferenceDialogDraft, createBulkReferenceDialog, schemaWithBulkReferences } from "./authoring/schema-bulk-references.js";
export { BulkSchemaAuthoringEditor, bulkSchemaAuthoringDialogCandidate, bulkSchemaAuthoringDialogDraft, createBulkSchemaAuthoringDialog, schemaAuthoringRowsFromText, schemaWithAuthoringBatch, stageSchemaAuthoringRows } from "./authoring/schema-bulk-schema-authoring.js";
export { createBulkValidationDialog, schemaWithValidationRuleDrafts } from "./authoring/schema-bulk-validation.js";
export { createBulkWidgetSettingsDialog } from "./authoring/schema-bulk-widgets.js";
export { createDefinitionPatchesDialog, schemaWithDefinitionPatches } from "./authoring/schema-definition-patches.js";
export { createDefinitionRefactorDialog, parseSchemaPointer, schemaWithFactoredDefinition } from "./authoring/schema-definition-refactor.js";
export { createDefinitionWorksheetDialog, schemaWithDefinitionRows } from "./authoring/schema-definition-worksheet.js";
export { loadSchemaDocumentInterpreter } from "./authoring/schema-document-interpreter.js";
export { createSchemaDocumentPackage } from "./authoring/schema-document-package.js";
export { createRuntimeSectionDialog, createSchemaBranchAuditDialog } from "./authoring/schema-extra-candidate-dialogs.js";
export { createGeneratedFieldOverlaysDialog, schemaWithGeneratedFieldOverlays } from "./authoring/schema-generated-overlays.js";
export { mountSchemaGraphicsContext } from "./authoring/schema-graphics-context.js";
export { inheritedSchemaWidget } from "./authoring/schema-inherited-widget.js";
export { createLocalDefinitionsDialog, schemaWithLocalDefinitions } from "./authoring/schema-local-definitions.js";
export { createNestedStructureDialog, nestedStructureTargets } from "./authoring/schema-nested-structure.js";
export { createObjectRulesDialog, schemaWithObjectRules } from "./authoring/schema-object-rules.js";
export { projectIntegrationDefaults } from "./authoring/schema-project-integration-authoring.js";
export { ProjectIntegrationForm, projectIntegrationFormInput, projectIntegrationInputValue, renderProjectIntegrationForm, restoreProjectIntegrationForm, snapshotProjectIntegrationForm } from "./authoring/schema-project-integration-form.js";
export { createRootConstraintsDialog, schemaWithRootConstraints } from "./authoring/schema-root-constraints.js";
export { createBulkRootContractsDialog, rootContractImportPath } from "./authoring/schema-root-contracts.js";
export { createValidationRuleRecipeDialog, schemaWithValidationRuleRecipes } from "./authoring/schema-rule-recipes.js";
export { createRuntimeRouteDialog, runtimeRouteFromDraft, schemaWithRuntimeRoutes } from "./authoring/schema-runtime-route-authoring.js";
export { SchemaAuthoringPreview, SchemaTduvMetrics, SchemaToolButtons, renderSchemaOptionList } from "./authoring/schema-session-views.js";
export { createSiblingDefinitionCopyDialog, schemaWithSiblingDefinitionCopies, siblingDefinitionOwners } from "./authoring/schema-sibling-definition-copy.js";
export { duplicateSchemaMember, editSchemaStructure, isSchemaTreeDeclaration, schemaCollectionTreePresentation, schemaDeclarationScope, schemaGeneratedOwnerAtPath, schemaGeneratedOwnershipIssue, schemaSingleItemPolicy, schemaWithAuthoringOperation, schemaWithEditedProperties } from "./authoring/schema-structure-authoring.js";
export { schemaWithEditedStructureFields, structureCellEditIssue } from "./authoring/schema-structure-edit.js";
export { inspectSchemaStructure } from "./authoring/schema-structure-inspector.js";
export { createSchemaTreeAnnotationsDialog, schemaTreeAnnotationEditPaths, schemaTreeAnnotationNodes, schemaWithTreeAnnotationEdits } from "./authoring/schema-tree-annotations.js";
export { mountSchemaUiAnnotationAuthoring } from "./authoring/schema-ui-annotation-authoring.js";
export { createSchemaUiAnnotationEditor } from "./authoring/schema-ui-annotation-dialog.js";
export { validateSchemaValueDeclarationCompatibility } from "./authoring/schema-value-control-authoring.js";
export { schemaWidgetDesignContext } from "./authoring/schema-widget-context.js";

import template from './templates/empty.schema.json' with {type:'json'};
export function createDeclarationTemplate() { return structuredClone(template); }

export const widgetStyles = [
  "./authoring/schema-root-contracts.css",
  "./authoring/schema-tree-annotations.css",
  "./authoring/schema-bulk-edit-actions.css",
  "./authoring/schema-rule-recipes.css",
  "./authoring/schema-bulk-validation.css",
  "./authoring/schema-bulk-schema-authoring.css",
  "./authoring/schema-root-constraints.css",
  "./authoring/schema-object-rules.css",
  "./authoring/schema-local-definitions.css",
  "./authoring/schema-definition-patches.css",
  "./authoring/schema-generated-overlays.css",
  "./authoring/schema-definition-worksheet.css",
  "./authoring/schema-definition-refactor.css",
  "./authoring/schema-sibling-definition-copy.css"
].map(path => new URL(path,import.meta.url).href);

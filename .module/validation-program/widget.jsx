/** Public entry point for the validation-program widget.
 * Callers outside this folder use this module; sibling modules are implementation details.
 */
export { createValidationExpressionDialog } from './expression-dialog.js';
export { createValidationExpressionInput } from './expression-input.js';
export { validationOperationNames, validationTextCompletions, sameValidationExpression, parseValidationExpression, printableValidationExpression, losslessValidationExpression, validationExpressionVariables, validationExpressionReadTargets, validationAssertionEditIssue } from '@fullmeta/core/validation.js';
export { validationEditDraftIssue, validationRulePointerParts, validationRuleAtPointer, documentWithValidationAssertion, documentWithValidationEdits } from '@fullmeta/core/validation.js';
export { validationRuleRecipeFromRule, validationRuleFromRecipe, createValidationRuleRecipeTable } from './recipe-editor.js';
export { semanticAssertions, createValidationProgramDesigner } from './runtime.js';
export { createValidationProgramTableDialog, validationStatementFromDraft, validationProgramDraft } from './table-editor.js';
export { validationRulesFromJson, validationRuleImportTemplates, validationRuleChangeCounts } from '@fullmeta/core/validation.js';
export { validationProgramWithImportedRules } from './table-editor.js';
export { validationRuleRecipeTemplates, createValidationRuleRecipeRow } from './recipe-editor.js';
export { validationProgramDiagnostics, assertValidationProgramSemantics } from '@fullmeta/core/validation.js';
export { fullMetaValidationProgramKeys, isFullMetaValidationProgram, isFullMetaValidationProgramKey } from '@fullmeta/core/validation.js';
export { declarativeValidationFormat, declarativeRuleSources, declarativeConstraintTypes, createDeclarativeObligation,
  compileDeclarativeValidation, declarativeValidationDiagnostics, declarativeProgramState, equivalentDeclarativeObligations, compareDeclarativeObligations, compareConditions,
  programWithDeclarativeObligations, declarativeDocumentDiagnostics, assertDeclarativeDocument } from '@fullmeta/core/validation.js';
export { createDeclarativeRuleAuthoring } from './declarative-editor.js';
export { declarativeValidationDefinitions, declarativeValidationProgramSchema } from '@fullmeta/core/validation.js';
import React, { useLayoutEffect, useReducer, useRef } from '../shared/react/react-runtime.js';
import { mountReactComponent } from '../shared/react/mount.js';
import { DeclarativeView, createDeclarativeRuleAuthoring } from './declarative-editor.js';
export { DeclarativeView, sortDeclarativeRows } from './declarative-editor.js';
export { ValidationProgramTable } from './table-editor.js';
export { ValidationDialog, ValidationRecipeRow, ValidationRecipeTable } from './recipe-editor.js';
export { ValidationExpressionInput, validationExpressionTokens } from './expression-input.js';
export { ValidationExpressionDialog } from './expression-dialog.js';
export { ValidationDesignerTree, ValidationDesignerSettings } from './designer.js';
/** @param {Record<string, any>} props */
export function ValidationProgram({ view, onCommand, program, pickPath }) {
  const [, refresh] = useReducer(value => value + 1, 0), presentation = useRef(null), controller = useRef(null), live = useRef(false), command = useRef(onCommand);
  command.current = onCommand;
  if (!controller.current) controller.current = createDeclarativeRuleAuthoring({ renderView(next) { presentation.current = next; if (live.current) refresh(); }, pickPath,
    onChange() { command.current?.({ type: 'widget.action', widget: 'validationProgram', path: view?.path || [], action: 'draftChanged', args: { snapshot: controller.current.snapshot() } }); } });
  useLayoutEffect(() => { live.current = true; controller.current.load(view?.program || view?.value || program || { maximumErrors: 80, rules: [] }, { programKey: view?.programKey || 'x-fullmeta-rules' }); return () => { live.current = false; }; }, [view?.program, view?.value, program]);
  return <section data-jsx-widget="validation-program"><DeclarativeView {...presentation.current} /></section>;
}
/** @param {import('../runtime/types').WidgetProps} props */
export function Widget(props) { return <ValidationProgram {...props} />; }
export const mountWidget = (container, props) => mountReactComponent(container, Widget, props);

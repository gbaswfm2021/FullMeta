// Editor-facing controls stay separate from pure annotation inspection.
export {schemaWidget} from './shared/schema-widget.js';
export {hasWidgetDesignEditor, renderWidgetDesignEditor} from './shared/design-editor.js';
export {mountSchemaAnnotationAuthoring} from './model-editor/schema-annotation-authoring.js';
export {validateInlineUiEditorState} from './model-editor/inline-ui-state.js';
export {inspectSchemaDocument, schemaStructureSummary} from './model-editor/schema-branch-audit.js';

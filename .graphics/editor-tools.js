// Public tools contributed to the editor by this component.
export { createGraphicsLayerRegistry, genericGraphicsWidgets, graphicsConsoleIssues, graphicsFocusTargets, graphicsLayerForRole, graphicsSceneForSelection, graphicsSceneInputs, graphicsSelectionRule, graphicsTabForRole, graphicsWidgetForLayer, mountGraphicsConsoleDesignEditor, mountGraphicsInterfacesDesignEditor, validateGraphicsInterfacesEditorState } from "./graphics-console/widget.js";
export { mountPlotTableSections, mountWidget as mountPlotTable, selectPlotTableView } from "./plot-table/widget.js";
export { resolveResultView, showResultViewSurface } from "./result-view/widget.js";
export { drawLayeredScene, drawSceneView, sceneViewRenderer } from "./scene-view/widget.js";
export { selectionHighlightPrimitives } from "./selection-highlight/widget.js";

export const widgetStyles = [
  "./graphics-console/design-editor.css"
].map(path => new URL(path,import.meta.url).href);

/** Public entry point for the graphics-console widget.
 * Callers outside this folder use this module; sibling modules are implementation details.
 */
import React, { mountReactComponent } from '@fullmeta/module/ui.js';
import { GraphicsContext } from './context-view.js';
export { GraphicsContext, mountGraphicsContextView } from './context-view.js';
export { graphicsPathMatches, graphicsSelectionRule, graphicsSceneForSelection, graphicsWidgetForLayer, graphicsLayerForRole, graphicsLayerInput, graphicsTabForRole, graphicsBindingValue, graphicsSceneInputs, graphicsFocusTargets, graphicsConsoleIssues } from './contract.js';
export { mergeGraphicsConsoleDraft, mountGraphicsConsoleDesignEditor } from './design-editor.js';
export { renderGraphicsConsoleAuthoring } from './graphics-console-authoring.js';
export { mergeGraphicsInterfacesDraft, mountGraphicsInterfacesDesignEditor, validateGraphicsInterfacesEditorState } from './interfaces-editor.js';
export { drawGraphicsConsoleOverview, graphicsConsoleOverviewTooltipAt, graphicsConsoleOverviewWidget } from './overview.js';
export { genericGraphicsWidgets, drawPlot1d, drawPlot2d, drawPlot3d, drawScalarPlot, plot1dColors, plot1dColor } from './graphics-registry.js';
export { createGraphicsLayerRegistry } from './layer-registry.js';
export { GraphicsConsoleDesignEditor } from './design-editor.js';
export { GraphicsInterfacesEditor } from './interfaces-editor.js';
export { GraphicsConsoleAuthoring } from './graphics-console-authoring.js';
/** @param {Record<string, any>} props */
export function GraphicsConsole({ view, context, onCommand }) {
  const definition = view?.definition || view?.value || view;
  if (!definition?.scenes) return <GraphicsContext context={context} view={view} />;
  const selected = view?.selectedSceneId || definition.defaultScene || Object.keys(definition.scenes)[0];
  return <section className="graphics-console" data-jsx-widget="graphics-console"><h3>{view?.label || definition.label || 'Graphics console'}</h3><nav aria-label="Graphics scenes">{Object.entries(definition.scenes).map(([id, scene]) => <button type="button" key={id} aria-pressed={selected === id} onClick={() => onCommand?.({ type: 'widget.action', widget: 'graphicsConsole', path: view?.path || [], action: 'selectScene', args: { id } })}>{scene.label || id}</button>)}</nav><GraphicsContext context={{ label: view?.label || definition.label || 'Graphics console', sceneId: selected, scene: definition.scenes[selected] }} /></section>;
}
export { GraphicsConsole as Widget };
export const mountWidget = (container, props) => mountReactComponent(container, GraphicsConsole, props);

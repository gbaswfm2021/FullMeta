/** Public entry point for the scene-view widget.
 * Callers outside this folder use this module; sibling modules are implementation details.
 */
import React, { mountReactComponent } from '@fullmeta/module/ui.js';
import { drawSceneView } from './runtime.js';
import { CanvasSurface } from '../shared/canvas-surface.js';
import { drawLayeredScene } from './compositor.js';
export { drawSceneView, sceneViewRenderer } from './runtime.js';
export { CanvasSurface } from '../shared/canvas-surface.js';
export { drawLayeredScene } from './compositor.js';

/** @param {Record<string, any>} props */
function SceneSurface({ label = 'Scene view', className = '', width, height, style, onDraw, onError, ...options }) {
  return <CanvasSurface draw={drawSceneView} options={options} label={label} className={className}
    width={width} height={height} style={style} onDraw={onDraw} onError={onError} />;
}
/** @param {Record<string, any>} props */
export function SceneView({ view, onCommand, ...props }) { return <SceneSurface {...props} {...view} scene={view?.scene || view?.value || props.scene} />; }
export { SceneView as Widget };
/** @param {Record<string, any>} props */
export function LayeredScene({ view, onCommand, label = 'Layered scene', width, height, style, className, onDraw, onError, ...props }) {
  return <CanvasSurface draw={drawLayeredScene} options={{ ...props, ...view }} label={view?.label || label} width={width} height={height} style={style} className={className} onDraw={onDraw} onError={onError} />;
}
export const mountWidget = (container, props) => mountReactComponent(container, SceneView, props);

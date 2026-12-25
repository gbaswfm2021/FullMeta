/** Public entry point for the colorbar widget.
 * Callers outside this folder use this module; sibling modules are implementation details.
 */
export { drawColorbar } from './runtime.js';
import React, { useCallback, useMemo, useRef, useState, mountReactComponent } from '@fullmeta/module/ui.js';
import { CanvasSurface } from '../shared/canvas-surface.js';
import { drawColorbar } from './runtime.js';
/** @param {Record<string, any>} props */
function drawColorbarCanvas({ canvas, ...options }) {
  const bounds = canvas.getBoundingClientRect(), ratio = globalThis.devicePixelRatio || 1;
  canvas.width = Math.round(bounds.width * ratio); canvas.height = Math.round(bounds.height * ratio);
  const context = canvas.getContext('2d'); if (!context) return;
  context.setTransform(ratio, 0, 0, ratio, 0, 0); context.clearRect(0, 0, bounds.width, bounds.height);
  drawColorbar({ range: [0, 1], ...options, context, width: bounds.width, height: bounds.height });
}
/** @param {Record<string, any>} props */
function ColorbarSurface({ label = '', units = '', width = 120, height = 360, style, className, onError, ...options }) {
  const [error,setError]=useState('');
  const stableOptions=useRef(null),previous=stableOptions.current,keys=Object.keys(options);
  if(!previous||keys.length!==Object.keys(previous).length||keys.some(key=>!Object.is(options[key],previous[key])))stableOptions.current={...options};
  const drawOptions=useMemo(()=>({range:[0,1],...stableOptions.current,label,units}),[stableOptions.current,label,units]);
  const clearError=useCallback(()=>setError(''),[]);
  const reportError=useCallback(failure=>{const message=failure instanceof Error?failure.message:String(failure||'Unknown drawing error.');setError(message);onError?.(failure);},[onError]);
  return <figure className={`colorbar ${className || ''}`} data-jsx-widget="colorbar">
    <CanvasSurface draw={drawColorbarCanvas} options={drawOptions} label={units ? `${label} (${units})` : label || 'Color scale'} width={width} height={height} style={{ width, ...style }} onDraw={clearError} onError={reportError} />
    {error?<p className="colorbar-error" role="alert">Color scale could not be drawn: {error}</p>:null}
    {label ? <figcaption>{label}{units ? ` (${units})` : ''}</figcaption> : null}
  </figure>;
}
/** @param {Record<string, any>} props */
export function Colorbar({ view, onCommand, ...props }) { return <ColorbarSurface {...props} {...(view?.value && !Array.isArray(view.value) ? view.value : {})} {...view} range={view?.range || (Array.isArray(view?.value) ? view.value : view?.value?.range) || props.range || [0, 1]} />; }
export { Colorbar as Widget };
export const mountWidget = (container, props) => mountReactComponent(container, Colorbar, props);

import React, { mountReactComponent } from '@fullmeta/module/ui.js';
import { CanvasSurface } from './canvas-surface.js';

export function createScalarPlot(draw, defaultLabel) {
  /** @param {Record<string, any>} props */
  function ScalarPlot({ view, onCommand, ...props }) {
    const { label = defaultLabel, width, height, style, className, onDraw, onError, ...options } = {
      ...props, ...view, data: view?.data || view?.value || props.data
    };
    return <CanvasSurface draw={draw} options={options} label={label} width={width} height={height}
      style={style} className={className} onDraw={onDraw} onError={onError} />;
  }
  ScalarPlot.mount = (container, props) => mountReactComponent(container, ScalarPlot, props);
  return ScalarPlot;
}

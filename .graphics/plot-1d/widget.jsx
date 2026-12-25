/** Public entry point for the plot-1d widget.
 * Callers outside this folder use this module; sibling modules are implementation details.
 */
export { drawPlot1d } from './runtime.js';
export { drawTabularPlot } from './tabular-adapter.js';
import React, { mountReactComponent } from '@fullmeta/module/ui.js';
import { CanvasSurface } from '../shared/canvas-surface.js';
import { drawPlot1d, readyPlot1dSeries } from './runtime.js';
import { tabularPlotData } from './tabular-adapter.js';
import { PlotLegend } from './legend.js';
export { PlotLegend } from './legend.js';

/** @param {Record<string, any>} props */
function PlotSurface({ label = 'Line plot', className = '', width, height, style, showLegend = true, onDraw, onError, ...options }) {
  const series = readyPlot1dSeries(options.data?.series || options.series);
  return <figure className={`plot-1d ${className}`} data-jsx-widget="plot1d">
    <CanvasSurface draw={drawPlot1d} options={options} label={label} width={width} height={height} style={style} onDraw={onDraw} onError={onError} />
    {series.length ? showLegend ? <figcaption className="plot-legend"><PlotLegend series={series} /></figcaption> : null : <p className="plot-empty" role="status">No ready plot data is available.</p>}
  </figure>;
}
/** @param {Record<string, any>} props */
export function Plot1d({ view, onCommand, ...props }) { return <PlotSurface {...props} {...view} data={view?.data || view?.value || props.data} />; }
export { Plot1d as Widget };
/** @param {Record<string, any>} props */
export function TabularPlot({ entries = [], axes = {}, ...props }) { return <Plot1d {...props} data={tabularPlotData(entries, axes)} />; }
export const mountWidget = (container, props) => mountReactComponent(container, Plot1d, props);

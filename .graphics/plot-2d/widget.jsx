/** Public entry point for the plot-2d widget.
 * Raster-grid views own wheel zoom, drag pan, reset, and local viewport redraw.
 * Supply interaction.drawOverlay for annotations that must follow the view;
 * interaction.onChange observes new limits and must not rebuild the host canvas.
 * Callers outside this folder use this module; sibling modules are implementation details.
 */
export { beginPlot2dFrame, drawPlot2d } from './runtime.js';
import { createScalarPlot } from '../shared/scalar-plot.js';
import { drawPlot2d } from './runtime.js';
export const Plot2d = createScalarPlot(drawPlot2d, '2D scalar plot');
export { Plot2d as Widget };
export const mountWidget = Plot2d.mount;

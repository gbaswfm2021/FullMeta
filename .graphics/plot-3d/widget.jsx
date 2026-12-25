/** Public entry point for the plot-3d widget.
 * Callers outside this folder use this module; sibling modules are implementation details.
 */
export { drawPlot3d } from './runtime.js';
import { createScalarPlot } from '../shared/scalar-plot.js';
import { drawPlot3d } from './runtime.js';
export const Plot3d = createScalarPlot(drawPlot3d, '3D scalar plot');
export { Plot3d as Widget };
export const mountWidget = Plot3d.mount;

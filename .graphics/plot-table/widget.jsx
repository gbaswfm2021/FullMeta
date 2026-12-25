/** Public entry point for the plot-table widget.
 * Callers outside this folder use this module; sibling modules are implementation details.
 */
export { selectPlotTableView, renderPlotTableToolbar, showPlotTableView, renderPlotTableSections } from './runtime.js';
export { PlotTable, PlotTable as Widget, PlotTableToolbar, PlotTableSections, mountPlotTableToolbar, mountPlotTableSections, mountWidget } from './view.js';

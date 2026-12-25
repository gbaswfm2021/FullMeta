/** Public entry point for the result-view widget.
 * Callers outside this folder use this module; sibling modules are implementation details.
 */
export { resolveResultView, showResultViewSurface } from './runtime.js';
export { ResultView, ResultView as Widget, mountWidget } from './view.js';

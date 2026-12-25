/** Public entry point for the document-resources widget.
 * Callers outside this folder use this module; sibling modules are implementation details.
 */
export { declaredDocumentWidgets, documentWidgetAtPath, documentValueAtPath } from './registry.js';
export { DocumentResources, DocumentResources as Widget, mountDocumentWidgetIndex, mountWidget } from './resources.js';

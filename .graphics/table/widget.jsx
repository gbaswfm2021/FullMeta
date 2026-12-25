/** Public entry point for the table widget.
 * Callers outside this folder use this module; sibling modules are implementation details.
 */
import { mountReactComponent } from '@fullmeta/module/ui.js';
import { Table } from './render.js';
export { Table, renderTabularTable, renderTabularTable as renderTable } from './render.js';
export { Table as Widget } from './render.js';
export const mountWidget = (container, props) => mountReactComponent(container, Table, props);

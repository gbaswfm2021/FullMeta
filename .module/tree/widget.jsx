/** Public entry point for the tree widget.
 * Use this entry for UI. The separate treeInference export is usable without React.
 */
export { treeDesignLabel, renderTreeDesignEditor } from './design-editor.js';
export { populateTreeSection, renderSchemaTree, configureTreeSections, labelCase } from './runtime.js';
export { treePathMatches, treeConditionMatches, resolveTreeDescriptor, createSchemaTreeActionPlans } from './tree-declarations.js';
export { createTreeItem, setTreeToggleState, createTreeToggle } from './tree-primitives.js';
export { validateUiTreeAnnotation } from './tree-schema.js';
export { createTreeViewState, reduceTreeViewState, projectSchemaTree, visibleTreeItems } from './tree-projection.js';
export { SchemaTree, mountReactTree, TreeInlineRename } from './react-tree.js';
export { TreeDesignEditor } from './design-editor.js';
import React from '../shared/react/react-runtime.js';
import { mountReactComponent } from '../shared/react/mount.js';
import { SchemaTree } from './react-tree.js';
/** @param {Record<string, any>} props */
export function Tree({ view, onCommand, callbacks = {}, ...props }) {
  const handlers = { ...props, ...view, ...callbacks };
  return <SchemaTree {...props} {...view} {...callbacks}
    projection={view?.projection || view?.value || props.projection || view}
    onSelect={(node, element) => {
      handlers.onSelect?.(node, element);
      onCommand?.({ type: 'widget.action', widget: 'tree', path: node.path || [], action: 'select', args: { id: node.id } });
    }}
    onToggle={command => {
      handlers.onToggle?.(command);
      onCommand?.({ type: 'widget.action', widget: 'tree', path: command.path || [], action: 'toggle', args: { id: command.id, expanded: command.expanded } });
    }} />;
}
export { Tree as Widget };
export const mountWidget = (container, props) => mountReactComponent(container, Tree, props);

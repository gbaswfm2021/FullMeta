import assert from 'node:assert/strict';
import test from 'node:test';
import { projectSchemaTree, reduceTreeViewState } from '@fullmeta/module/tree/tree-projection.js';
import { createApplicationPackage } from '../package.js';

const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });
const profiles = ['acoustic-2d', 'acoustic-3d', 'em-2d', 'em-3d', 'elastic-2d', 'elastic-3d', 'thermal-2d', 'thermal-3d'];

function findFeatureGroup(nodes, featureId) {
  for (const node of nodes || []) {
    if (node.kind === 'group' && node.owner?.id?.includes(`id=${featureId}:`)) return node;
    const nested = findFeatureGroup(node.children, featureId);
    if (nested) return nested;
  }
  return null;
}

function project(model, state) {
  const schemaForPath = (path, options) => app.modelEditorSchema.modelEditorSchemaForPath(model, path, options);
  const descriptor = app.treeDescriptorForModel(model, schemaForPath([])?.['x-fullmeta-ui-tree']);
  return projectSchemaTree(model, descriptor, {
    schemaForPath,
    resolveSchema: node => app.modelEditorSchema.resolveModelEditorSchema(node),
    collapsedByDefault: false,
    state,
  });
}

test('G1-03 nested feature expansion state follows stable feature identity across reorder', () => {
  for (const [index, profileId] of profiles.entries()) {
    const model = app.createModelDocument({ profileId, modelId: `TreeExpansion${index}`, folder: `projects/tree_expansion/${profileId}` });
    const q = (expression, unit) => ({ expression, unit });
    const rectangle = { id: 'expansion-rectangle', name: 'Nested rectangle', type: 'rectangle', position: [q('0', 'm'), q('0', 'm')], size: [q('1', 'm'), q('1', 'm')] };
    const circle = { id: 'expansion-circle', name: 'Nested circle', type: 'circle', center: [q('0', 'm'), q('0', 'm')], radius: q('0.5', 'm') };
    const union = { id: 'expansion-union', name: 'Combined domain', type: 'union', features: [rectangle] };
    const intersection = { id: 'expansion-intersection', name: 'Clipped domain', type: 'intersection', features: [circle] };
    model.model.geometry.features.push(union, intersection);

    const initial = project(model);
    const originalGroup = findFeatureGroup(initial.nodes, union.id);
    assert.ok(originalGroup, `${profileId} tasks the Union child group`);
    const collapsedState = reduceTreeViewState(initial.state, { type: 'toggle', id: originalGroup.id, expanded: false });

    model.model.geometry.features.reverse();
    const reordered = project(model, collapsedState);
    const movedGroup = findFeatureGroup(reordered.nodes, union.id);
    assert.ok(movedGroup, `${profileId} tasks the reordered Union group`);
    assert.equal(movedGroup.id, originalGroup.id, `${profileId} retains the group identity derived from the feature ID`);
    assert.equal(movedGroup.path.at(-1), 1, `${profileId} updates the group's source path after reorder`);
    assert.equal(movedGroup.expanded, false, `${profileId} preserves the collapsed presentation state`);
    assert.equal(movedGroup.lazy, true, `${profileId} does not materialize hidden child rows while collapsed`);
  }
});

# Shared widget interface reference

This index binds the acceptance matrix to the current catalog's public entries and existing settings/data schemas. Each schema describes its own JSON shape and settings; it does not alone specify every visible interaction. The [widget contract](shared-ui-widgets.md) and [acceptance matrix](widget-acceptance.md) supply cross-cutting requirements and cases. A public entry is implementation evidence, not an independent normative specification. Where only an entry or README exists, missing exact input, output and interaction contracts remain pending.

| Widget | Catalog category | Public entry | Settings/data contracts and guides |
| --- | --- | --- | --- |
| `workspaceEditor` | component | [widget.js](../../../ui/widgets/workspace-editor/widget.js) | [Component contract CW-04](component-widgets.md) |
| `colorbar` | component | [widget.js](../../../ui/widgets/colorbar/widget.js) | [Component contract CW-03](component-widgets.md) |
| `documentResources` | component | [widget.js](../../../ui/widgets/document-resources/widget.js) | [Component contract CW-01](component-widgets.md) |
| `dynamicPropertySet` | field | [widget.js](../../../ui/widgets/dynamic-property-set/widget.js) | [fullmeta-ui-dynamicPropertySet-1.schema.json](../../../ui/widgets/dynamic-property-set/fullmeta-ui-dynamicPropertySet-1.schema.json) |
| `graphicsConsole` | component | [widget.js](../../../ui/widgets/graphics-console/widget.js) | [fullmeta-ui-graphics-console-1.schema.json](../../../ui/widgets/graphics-console/fullmeta-ui-graphics-console-1.schema.json), [README.md](../../../ui/widgets/graphics-console/README.md) |
| `jsonChoiceTable` | component | [widget.js](../../../ui/widgets/json-choice-table/widget.js) | [README.md](../../../ui/widgets/json-choice-table/README.md) |
| `keyedChoiceMatrix` | field | [widget.js](../../../ui/widgets/keyed-choice-matrix/widget.js) | [fullmeta-ui-keyedChoiceMatrix-1.schema.json](../../../ui/widgets/keyed-choice-matrix/fullmeta-ui-keyedChoiceMatrix-1.schema.json) |
| `modelEditorBehavior` | component | [widget.js](../../../ui/widgets/model-editor-behavior/widget.js) | [fullmeta-ui-model-editor-1.schema.json](../../../ui/widgets/model-editor-behavior/fullmeta-ui-model-editor-1.schema.json) |
| `plot1d` | graphics | [widget.js](../../../ui/widgets/plot-1d/widget.js) | [fullmeta-ui-plot1d-1.schema.json](../../../ui/widgets/plot-1d/fullmeta-ui-plot1d-1.schema.json) |
| `plot2d` | graphics | [widget.js](../../../ui/widgets/plot-2d/widget.js) | [fullmeta-ui-plot2d-1.schema.json](../../../ui/widgets/plot-2d/fullmeta-ui-plot2d-1.schema.json) |
| `plot3d` | graphics | [widget.js](../../../ui/widgets/plot-3d/widget.js) | [fullmeta-ui-plot3d-1.schema.json](../../../ui/widgets/plot-3d/fullmeta-ui-plot3d-1.schema.json) |
| `plotTable` | component | [widget.js](../../../ui/widgets/plot-table/widget.js) | [README.md](../../../ui/widgets/plot-table/README.md) |
| `quantity` | field | [widget.js](../../../ui/widgets/quantity/widget.js) | [fullmeta-ui-quantity-1.schema.json](../../../ui/widgets/quantity/fullmeta-ui-quantity-1.schema.json) |
| `quantityVector` | field | [widget.js](../../../ui/widgets/quantity-vector/widget.js) | [fullmeta-ui-quantityVector-1.schema.json](../../../ui/widgets/quantity-vector/fullmeta-ui-quantityVector-1.schema.json) |
| `referenceSelector` | field | [widget.js](../../../ui/widgets/reference-selector/widget.js) | [fullmeta-ui-referenceSelector-1.schema.json](../../../ui/widgets/reference-selector/fullmeta-ui-referenceSelector-1.schema.json) |
| `relatedFields` | field | [widget.js](../../../ui/widgets/related-fields/widget.js) | [fullmeta-ui-relatedFields-1.schema.json](../../../ui/widgets/related-fields/fullmeta-ui-relatedFields-1.schema.json) |
| `repeatableChoiceTable` | field | [widget.js](../../../ui/widgets/repeatable-choice-table/widget.js) | [fullmeta-ui-repeatableChoiceTable-1.schema.json](../../../ui/widgets/repeatable-choice-table/fullmeta-ui-repeatableChoiceTable-1.schema.json) |
| `resultView` | component | [widget.js](../../../ui/widgets/result-view/widget.js) | [README.md](../../../ui/widgets/result-view/README.md) |
| `scan` | field | [widget.js](../../../ui/widgets/scan/widget.js) | [fullmeta-ui-scan-1.schema.json](../../../ui/widgets/scan/fullmeta-ui-scan-1.schema.json) |
| `scanTable` | field | [widget.js](../../../ui/widgets/scan-table/widget.js) | [fullmeta-ui-scanTable-1.schema.json](../../../ui/widgets/scan-table/fullmeta-ui-scanTable-1.schema.json) |
| `sceneView` | component | [widget.js](../../../ui/widgets/scene-view/widget.js) | [README.md](../../../ui/widgets/scene-view/README.md), [scene-view-data-1.schema.json](../../../ui/widgets/scene-view/scene-view-data-1.schema.json) |
| `selectionHighlight` | component | [widget.js](../../../ui/widgets/selection-highlight/widget.js) | [fullmeta-ui-selection-highlight-1.schema.json](../../../ui/widgets/selection-highlight/fullmeta-ui-selection-highlight-1.schema.json), [README.md](../../../ui/widgets/selection-highlight/README.md) |
| `table` | graphics | [widget.js](../../../ui/widgets/table/widget.js) | [fullmeta-ui-table-1.schema.json](../../../ui/widgets/table/fullmeta-ui-table-1.schema.json) |
| `tabularSliceSelector` | field | [widget.js](../../../ui/widgets/tabular-slice-selector/widget.js) | [fullmeta-ui-tabularSliceSelector-1.schema.json](../../../ui/widgets/tabular-slice-selector/fullmeta-ui-tabularSliceSelector-1.schema.json) |
| `tree` | field | [widget.js](../../../ui/widgets/tree/widget.js) | [fullmeta-ui-tree-1.schema.json](../../../ui/widgets/tree/fullmeta-ui-tree-1.schema.json) |
| `validationProgram` | component | [widget.js](../../../ui/widgets/validation-program/widget.js) | [README.md](../../../ui/widgets/validation-program/README.md) |
| `valueControl` | field | [widget.js](../../../ui/widgets/value-control/widget.js) | [fullmeta-ui-valueControl-1.schema.json](../../../ui/widgets/value-control/fullmeta-ui-valueControl-1.schema.json) |
| `modelEditor` | component | [widget.js](../../../ui/widgets/model-editor/widget.js) | [fullmeta-ui-profile-1.schema.json](../../../ui/widgets/model-editor/fullmeta-ui-profile-1.schema.json), [README.md](../../../ui/widgets/model-editor/README.md) |

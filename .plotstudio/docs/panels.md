# Panels
Choose a panel for its title and placement. Choose Axes or click an axis to change limits, categories, ticks and scaling. Expand the settings sections as needed. Add a legend in Decorations and choose its panel.

Choose Drawing panel for a frameless canvas. The panel defaults to the whole page when added first. Use Plot panel for numerical axes. Click a panel and choose Duplicate and replace dataset to reuse its plots with another data source. Matching column names are required. Keep axes, colour scale and annotations independently.

Create component on a panel or group marks it as a reusable source in Definitions. Choose Insert component on that source. Change the placement of the copy and select its data. Linked instances inherit appearance and contour levels. Group members also share local positions. Names and text remain editable. Detach instance makes the current copy independent. Review the instance changes when adding or removing members.

Duplicate and replace dataset rebinds attached text, variables and evaluations. Match columns by name and use Preview to check the result. Colour bars can be copied separately. On a Free page move the new panel away from its source using the four page fractions. A Drawing panel has Canvas instead of Axes. Additional elements are available in the Add list.

Use Instance table on a component to create multiple group or free-layout panel instances at once. Enter a name and position per row. Panels can replace a dataset. Adding or removing members on a source previews the affected instance counts before applying. Independent text and names remain local. Detach first if a column needs independent styling.

Shift-click panel names in the tree and choose **Edit together**. Share X, Y, axes or appearance to propagate changes. The first panel in tree order supplies the starting settings. Share Scale reuses a colour scale already assigned to the first panel. Use **Defaults and property transfer** to unlink panel settings. In a nested layout drag a panel to a group or before another panel.


## Repeating an example

Right-click a panel or drawing group and choose **Repeat over cases**. Select the settings that vary from the dropdown. The first example supplies the initial values. Use **Apply cases** to preview all cases. A tree entry with the case count reopens the editor. See [Build a series from one example](README.md) for linked settings and multi-panel selection.

## 3D panels

Place a self-contained GLB file with embedded textures in the task folder or a subfolder. Choose **+ 3D panel**, enter the relative **GLB file** path and choose **Apply**. You can also switch an existing panel to **3D**. Other layers in the panel remain 2D overlays. Use **Orthographic** for parallel lines or **Perspective** for depth.

Drag to orbit, right-drag to pan, scroll to zoom and double-click to reset. Finish pending form edits before moving the camera. **File → Save** stores the camera in the task and a static view in the companion SVG. Geometry and materials are authored in the GLB. To change them, replace the GLB and reopen the task.

Set the resolution in **Export**. At 600 dpi a 2-inch panel renders to 1200 pixels across, regardless of the size of the editor. SVG and the PDF print view use a transparent PNG for the 3D panel. Ordinary SVG text and axes remain vector elements.

To make a portable viewer, save, reopen and wait for the model to appear before using **File → Export HTML**. Open the extracted index.html in a WebGL 2 browser. The viewer includes the GLB and rendering library. Offline camera changes stay in the tab unless you download the edited JSON. Retain the GLB and matching SVG if you move a task between FullMeta workspaces.

### Geometry parameters

Select a 3D panel in the tree. If the model declares adjustable dimensions, **Geometry parameters** appears under Apply. Enter positive numbers in the indicated units and click **Apply**. A matching parameter under Definitions shares the same value. The panel creates missing parameters when you apply edited values. **Restore original dimensions** loads the model defaults into the form. Apply to commit. Camera settings stay fixed when dimensions change. Zoom out to fit a larger object.

For GLB authors, add a custom property named `plotstudio` to the Blender scene and export with Custom Properties enabled. Example scene extras for the GLB:

```json
{"plotstudio":{"version":1,"parameters":{"length":{"unit":"mm","base":25}}}}
```

On an axis-aligned object add this GLB node declaration:

```json
{"plotstudio":{"scale":{"y":"length"},"pivot":[0,0,0]}}
```

Axes use glTF coordinates (Blender Z becomes glTF Y). The pivot is a point in the parent coordinate system, in exported scene units. Every update applies the current value divided by the base dimension to the original scale and offset from the pivot. Several axes or objects may use the same symbol. An optional `maxParameter` names another dimension in the same units that must be at least as large. The controls accept numbers and do not execute code from GLB files. Changing geometry updates the illustration only. Scientific results require their own calculation.

# Plots
Choose a dataset. Select a local column or type an expression in the same X or Y box. For a mesh choose Quantity and an optional domain number. For a matrix choose a dataset and extent. Connect the color scale under General.
Use Filter and transform for row limits and transforms. Select by and Selected values match a unique table key to an ordered list such as [4,20]. Use the resulting column values directly. Expand Series and sweep for cases. Choose Appearance for lines, symbols and fills. Coordinate and tick tables accept literal numbers. Expressions remain editable in the corresponding text boxes.
Check warnings as you edit. Apply triggers a full numerical check with Live on. When paused click Refresh. Validate checks the task schema.
## Scientific annotations

Add a Curve annotation after its reference line or points. Select a case for a sweep. The coordinate defaults to X. Set Curve coordinate on a parametric plot to a monotone variable such as frequency. Direction and Distance take start and end values. Point and Value interpolate between samples. Minimum and Maximum use sampled Y extrema. Intersection uses the first crossing of two increasing-X curves. Distance uses Euclidean distance in the plotted coordinates. Horizontal guide uses Y positions and an X interval.

In Data mode, line probes use up to 10,000 finite samples per series. Field and image probes use a sampled grid of up to 400 by 400. Readouts are for inspection. A field annotation captures the sampled value. Numerical evaluations use the dataset directly.

## Drawings and text boxes

Use a panel with Frame set to off, no grid and explicit X and Y limits for a diagram. Choose equal units on both axes for circular corners. Under Add plot or annotation, choose Rectangle / text box. X and Y locate its lower left. Use zero corner radius for square corners. Enter none in Fill or Color for a transparent interior or invisible outline. Label preserves indentation and newlines. Set the horizontal and vertical alignment and text padding in local units. Check the enlarged preview for long lines, which do not wrap automatically.

Add a Drawing group in the same panel. Choose it in the Drawing group list of each rectangle, arrow, text, polygon or circle. A local point (x, y) is placed at (X + scale × x, Y + scale × y). Start with X and Y at zero and scale at one to group existing objects in place. Change the origin to move the whole group. Scale also affects strokes and fonts. Select the group to highlight members, or turn off Visible to hide them together. Groups can contain other groups. Ungroup preserves literal positions. Layer order controls stacking.

## Editing on the page

Add objects inside their group using its own menu. In Selection, drag an orange border to move an object or group. Circles mark points and the square resizes a box. Hold Alt to bypass origin snapping. Coordinates driven by expressions or log axes are edited in Settings.

Shift-click or Ctrl-click drawings in the tree or on the page to select siblings. Use Edit selection at the top of the tree to group, align, distribute centres, match sizes or change stacking. Alignment uses the first sibling as reference and uses the insertion anchor for text. Up and Down reorder siblings. Right-click a group to ungroup. Use Undo after a mistake.

For an attached arrow add Connector in the panel, choose two rectangles and the sides to join, then select Straight or Orthogonal. Hidden endpoints hide the connector.

Example: on a 700 × 500 drawing, add two boxes at (30,200) and (440,200), each 220 wide and 80 tall. Link Right to Left. Move one and watch the link update.

Connectors accept rectangles, groups, text anchors, circles, polygons, images and junctions. Add a Junction for a shared branch point. Auto faces the other endpoint along the dominant axis. Start and end offsets are in panel data units. The optional label sits on the middle segment. Orthogonal routing does not avoid obstacles. Text uses its insertion point. Use Position relative to for a label anchored to another object.

Build expression offers quantities and operations once the dataset has been previewed. The expression remains editable. Use the table preview to check the input range.

For text, Coordinate system selects the page, an attached panel or panel data. Group and object positions are available in data coordinates. Annotations can also follow a sweep using Match series colour. Select a series and a numeric case to bind the colour.

## Canvas editing and reuse

Choose a canvas tool and drag inside a linear panel. Apply the resulting settings. Text starts at the selected point. For polygons, click vertices and Shift-click the last one. Use Shift for constrained lines or square boxes. Alt-drag copies a drawing. Use the arrow keys to nudge it and Shift for a larger step. Ctrl+C and Ctrl+V copy and paste within the open composition. Double-click to edit or right-click for item actions.

Shift-click tree items or Shift-drag on the canvas to select several objects. **Edit together** applies only changed fields. A mixed placeholder leaves existing differences intact. **Copy properties from** transfers a category from a peer. Review the settings and Apply.

Use **Repeat…** for editable copies. Specify count, column count and offsets, then adjust individual rows, datasets, visibility or a property override. A panel copy includes its contents. For ongoing links choose **Create component** and use the **Instance table**. A drawing group can arrange its direct rectangle and image children horizontally, vertically, in a grid, as an overlay or in a flow. Free mode retains explicit placement.


## Repeating an example

Right-click a panel or drawing group and choose **Repeat over cases**. Select the settings that vary from the dropdown. The first example supplies the initial values. Use **Apply cases** to preview all cases. A tree entry with the case count reopens the editor. See [Build a series from one example](README.md) for linked settings and multi-panel selection.

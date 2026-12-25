# Building a figure from the tree

Choose **New composition → Start empty** for a new draft. Add data or use a drawing panel. Applying a setting changes the draft. **File → Save** keeps the task. Export the PDF separately.

## Start with a panel

Select a saved panel and choose **Build plot**. The result consists of ordinary editable tree items. Expand the panel to inspect their expressions and appearance. Refresh the preview after connecting a dataset so the quantity suggestions include the available columns. A paused preview can show old suggestions.

- **Comparison** takes one horizontal quantity and one response across the checked datasets. Give the reference curve its own dataset and response. A blank reference X uses the common horizontal quantity. Keep or clear Include legend.
- **XY** adds a curve. **Sweep** uses either a sweep style or a discrete sweep quantity. **Complex** generates the checked views of one expression. Multiple views divide a free panel vertically. Phase is in degrees here.
- **Field** uses a triangular mesh. Select the field and optional contour lines, outer edges and colorbar. Edit the resulting scale, extent and limits in the tree. Boundaries include interior holes.
- **Distribution** makes a histogram. **Grouped bars** places one bar series per checked dataset at the common X positions.
- **Geometry** uses polygon vertices. **Image** uses a task image path. Adjust the bounds in the new layer.

**Duplicate and change quantities** copies a panel. One replacement affects each identical expression on that copy. For example, change a response shared by three point series once, then change the reference Y independently. A replacement is a complete expression, not a substring. Check that it exists in every relevant dataset. Choose Below, Right or Custom. Uncheck the axis link when the new plot needs independent labels or limits. Edit styles through the generated layers or shared styles. This command switches to Free layout.

**Arrange panel** splits the selected area, inserts a neighbour, matches dimensions, aligns plot areas, equalizes a pair of widths or heights, reserves a strip for a colorbar or merges layers onto one set of axes. The gap is a page fraction. Check the surviving axes before keeping a merge. Use Undo to revert. Free layout also has drag handles and guides.

## Quantities and annotations

Use **Build quantity** on an expression field or **Derive quantity** on a table, mesh or definition. Choose the output and operands, then inspect the editable expression. The expression builder uses radians for angle. Data shapes are hints from the preview. The renderer checks expressions against actual data.

Choose **Add reference** for a horizontal level, shaded interval or circle. Use equal axis scales to draw a round circle. Choose **Annotate curve** for extrema, endpoints, direction, projection, case trajectories or complex labels. A trajectory connects identical sample indices in sweep order. Use curves with equal sample counts and corresponding order. Select the maximum case for final coordinates. Decimal places controls precision. Labels move vertically to reduce local overlap. Check margins and other artwork visually.

**Add drawing** creates boxes, code, flowcharts, dimensions, callouts and highlights. Flowcharts take one step per line. Select a highlight target to follow a box. Use Position relative to for local anchors. A connector links two objects in one panel. Use the Connector drawing tool and drag between objects. For multi-part drawings group the objects first.

Double-click a title or axis to focus its settings, or a curve to edit its appearance. Right-click a curve for annotations. Drag an ordinary legend or colorbar to adjust placement. Review the live preview before export, particularly with trimmed margins. **Repeat style** also suggests previous dimensions and plot inputs. Check the suggested quantities when moving between datasets. Turn it off to start with defaults.

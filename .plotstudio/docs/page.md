# Page and export
Width and height are in inches. Font size is in points. Select Export for the preview filename, optional download name and raster DPI. Interactive SVG and PNG downloads use the task JSON basename by default. **Export PDF** opens the browser print dialog for the same figure. Choose Save as PDF. Use no margins, disable headers and footers and keep the scale at 100%. Selection outlines and editor controls are omitted.

## Edit individual SVG objects

1. Wait for **Interactive preview**. Choose **SVG graphics** in the view selector.
2. Click a label, curve, marker or image. Drag or use the arrow keys to move it. Shift-click to select several objects.
3. Enter text, colours, opacity, rotation or scale and choose **Apply graphics**. Use a colour name or hex colour. Positive Y moves down.
4. Use **Group** for joint selection and editing. **To front** and **To back** change the order within the same SVG parent. **Delete** hides the object. Use Undo or Reset all graphics to restore it.
5. Switch to **Selection** for scientific settings. Use **File > Save** online or **Download JSON** offline to keep edits. Send the JSON back to the author for continued editing.

Changes to a template apply to its repeated copies. Graphics edits apply to the selected copies alone. Use graphics editing for presentation. Moving a plotted mark leaves the numerical data unchanged. Changing row order or sample counts can change which mark a positional edit refers to.

The SVG download groups panels, axes, plots and legends. Editing that file in a vector editor leaves the task unchanged. Keep an externally edited SVG under a separate filename. A task only reads an SVG file when it is explicitly used as a source image.

Interactive exports use the full page. For figures that require Matplotlib, server exports use the configured filename and can replace the matching output file. Trim margins and padding apply to those server exports.

Check figure renders the latest inputs. It flags failed expressions or files, potential text collisions, clipping, small text, low resolution and unused definitions. These are suggestions. Intentional overlays may produce warnings. Page dimensions remain in inches.

Choose Panel labels to generate letters or numbers from the panel positions or tree order. For composite panels select Skip panel label on the secondary axes. Choose Title or an inside corner. Automatic letters use the publication typeface. Select Manual to retain the original titles.

## Simplifying a figure

Choose **Simplify figure** after assembling the panels. Expand a suggestion to see the affected items and common properties. Clear a checkbox to keep those properties local. The editor checks that the resolved settings are unchanged before applying the selection. **Undo** restores the previous configuration. The preview reports the estimated change in saved properties.

Open **Defaults and property transfer** on an item. Inherited values follow the shared rule. A local value takes precedence. Use **Reset** to return to the inherited value. **Set default** changes the shared value for the current scope. A group can override its panel, and a panel can override the figure. Publication style remains available through the linked style file.

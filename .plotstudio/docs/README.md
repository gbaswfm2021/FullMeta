# PlotStudio

[Build a figure from the tree](scientific.md)

For a quick plot choose **+ CSV**, select a file and Apply. Choose Line beneath the generated panel, select X and Y, then export a PDF. Use File > Save to keep the editable figure.

- [Files and completed task runs](sources.md)
- [Shared dataset definitions](definitions.md)
- [Tables, meshes and matrices](datasets.md)
- [Global parameters and variables](variables.md)
- [Numerical evaluations](evaluations.md)
- [Publication and series styles](styles.md)
- [Layout and dividers](layout.md)
- [Panels](panels.md)
- [Curves and scientific annotations](layers.md)
- [Attached decorations](decorations.md)
- [Export](page.md)

Publication shows clean artwork. Selection highlights dependencies. Layout shows panel guides and dividers. In Data mode hover over a series or field and right-click a sample to prepare an annotation. Inspect the draft before applying. Use Refresh after changing files. The editor checks syntax while typing and runs numerical checks during preview. Validate checks document structure.

## Start with a task

- For a plot, expand Data, add a CSV and choose Line. Select columns or use ƒ beside an expression. Click a quantity then Insert, or double-click it. Normalize uses peak magnitude. RMS uses equal sample weights. Use Evaluations for area-weighted FEM integrals.
- For a diagram choose **Drawing panel**. It uses 100 units per inch on a full page with the origin at lower left. A 7 by 5 inch page spans 700 by 500. Use Layout for panel placement.
- For a screenshot choose Image under a drawing panel. Browse for PNG, JPEG or SVG. Image placement starts at lower left. Enter a crop as [left, top, right, bottom] in original pixels from top left. SVG imports render as pixels. Use native shapes for vector output.
- For several comparable fields use Duplicate and replace dataset from the panel. Confirm axes, colours and annotations, then arrange the new panel.
- Before export, run Check figure. Select an issue to inspect its object. Check the exported PDF at print size as well.

## Exploring inputs

Search tree filters by name, type or symbol. Tree view offers Composition, Data dependencies, Modified settings and Warnings. Run Check figure to refresh warnings. Selecting artwork reveals its parents in Composition. Basic settings hides less common controls. All settings restores them. Modified only compares fields with creation defaults. Repeat style starts new objects with recent choices of the same type. These are independent copies. Use a named style for continued linkage.

Select a table after Refresh. Click a quantity name for a new plot, selection, evaluation, expression or dependency view. The miniature graph samples real values or the magnitude of complex values. Click a mesh region or its numbered button to start a domain selection. Verify its tag before applying. The thumbnail uses a finite resolution so use the numbered buttons for thin regions.

Save shared style writes publication.style.json beside the task after confirmation. Link publication style connects this figure. Use Edit shared style after Refresh, save the file and relink. Shared typography and axes apply to linked figures on refresh. Publication appearance opts individual drawings, labels and maps into additional defaults. Explicit named styles and colour scales take priority.

## Build a series from one example

1. Use the input tree and Settings to make one complete panel or drawing group. For a series of panels use Free page layout.
2. Right-click the item and choose **Repeat over cases**. To repeat a pair of panels, Shift-click both names and choose **Repeat selected over cases**.
3. Open **Included items** to review the drawings, datasets and evaluations. Set **Number of cases**. Under **Vary**, choose a setting such as the left position, label or mesh prefix and click **Vary setting**.
4. Only the chosen settings appear in the case grid. The current values fill the rows. Change the values that differ. To share a checkbox or another value between objects, select the second property and choose the first column under **Use values from**.
5. Choose **Apply cases**. Each repeated item shows its case count in the tree. Click the case name to edit the values again. Give successive panels different positions to avoid overlap. For an attached colour bar, choose **Last** under **Attach case** when appropriate.

For a plot indexed by sample, start with its first sample. Select **Repeat for each value**, choose a vector and tick the coordinates that vary. Use **Stop repeating** to return to the first sample.

## Advanced bulk editing

Open **Advanced → Worksheet** on the toolbar. Choose an object type and **Choose columns** for a starting grid. Type into the cells or paste tab-separated rows with a heading line. The **Type** column uses the names shown in the editor. Use names or symbols to refer to earlier items. A blank cell keeps a default or the previous value if Repeat style is active. Enter ~ to clear a value. Use ↵ for an internal line break. Each Quantities cell accepts one name=expression per line. **Apply rows** commits the table as a single undoable edit. To update existing rows, select tree items and choose **Edit selection**.

Open **Advanced → Case tables** to define one row per experiment. Use simple column names, such as Prefix and Left. In the worksheet, put the table name in **Repeat over** and use {{Prefix}}_xy for the coordinates or [{{Left}},0.2,0.18,0.4] for the panel position. Place related repeated items in consecutive rows. **Include if** accepts a column containing 1 or 0. **Attach case** accepts a one-based number or Last. The tree shows the template count. Click the table name to change its rows. Check panel spacing after adding cases.

Use **Repeat rows** with a vector expression to draw one graphical object for each value. Use {{index}} for its zero-based index and {{value}} for the sample. Select a table or mesh and use **Plot selected columns** to create a new panel directly.

To reuse a worksheet in other tasks, replace exposed values with [[input]] placeholders, open **Component library** and save under a new name. Refresh the preview to discover new components. Choose a component, enter its values and review the worksheet before applying. Inserting a component creates editable objects. Updating a library entry does not modify existing tasks.

Enable **Auto apply** to commit valid edits to saved items on leaving a field. Press Enter to advance or use **Add another**. Pause Live to defer rendering. Use **Construction and repetition** to select a starting appearance or set defaults for new objects.

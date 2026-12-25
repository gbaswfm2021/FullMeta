# PlotStudio

Open [the user guide](docs/README.md) in Help > Documentation. Right-click is not required. The tree has visible add buttons and a plot selector beneath each panel.

The editor uses the FullMeta schema-project document.editProject transaction for draft updates. Include the corresponding platform controller when deploying. The registered renderer needs NumPy and Matplotlib. Its shebang points to the Spark environment. Run test_plotstudio.py with the same interpreter to verify rendering and expression checks.

Save writes two files in the task folder. The JSON holds settings, references,
axis mappings and resolved samples under model.page[0].scene. The matching
SVG is a standalone figure. Keep both files together with the same basename.
Refresh on the server after changing inputs. Save and reopen before sharing.
The server reads source and dataset tables on demand in memory. The ordinary
platform HTML export includes the figure pair and viewer code. It does not
collect full source files or transformed tables. Plotted values and summaries
may still disclose scientific data.

## Interactive preview

PlotStudio builds an editable SVG in the browser when all visible layers have
supported inputs. The same renderer runs in the workspace and in an exported
viewer. Open the document and wait for **Interactive preview** before exporting
a new ZIP. Existing ZIPs contain their own copies of the old code.

The task links to the SVG by filename and verifies its contents by hash.
Python evaluates expressions and interpolates fields. It stores full curve
samples separately from hover probes. For grids up to two million pixels per
layer, it packs little-endian float32 values by byte plane and compresses them
with zlib. Invalid samples stay masked.

- `scene-data.js` matches layers to prepared samples, decodes grids and caches
  raster images by palette and range.
- `scene-instances.js` maps case rows and sweep series back to editor
  templates, applies presentation changes and routes diagram connectors.
- `scene-svg.js` implements axes, curves, labels and drawing primitives.
- `scene-renderer.js` places panels, layers, legends and colorbars. It also
  builds clean SVG and PNG downloads without selection highlights.
- graphics.js associates SVG elements with task objects, applies stored
  overrides and manages selection, movement and graphics editing.
- `package.js` mounts the scene, handles editing and requests fresh scientific
  data when the current inputs cannot be drawn locally.

Offline, use **Download JSON** to return edits to the author. Also use **Export SVG**. Give both downloads the same basename and keep them beside the original model so relative references resolve. The JSON does not contain the sources. Refreshing the offline page
discards in-memory edits. **Export SVG** and **Export PNG** produce browser
renders of supported scenes. PDF uses the browser print dialog for these scenes.
Typography, automatic ticks, margins and mathematical text can differ.

For repeated panels and drawings, Python resolves the templates, evaluates
annotations and computes contour paths. JavaScript draws those paths and
applies edits to every instance of a shared template. For example, changing
a repeated label to plain text gives each copy the same text. Preserve the
{{column}} placeholder to keep the value from each case row. Changing
scientific expressions, case tables or sweep inputs needs a server refresh.

Figures with unsupported primitives such as histograms retain the Matplotlib
preview. The panel preview helper supports basic offline moves and title
changes on suitable non-repeated panels there.

## SVG editing

Use **SVG graphics** to edit one generated instance independently. The model
stores edits in page.graphicsOverrides. Each record addresses a primitive with
a key derived from the model ID, case, row or series and graphical role.
Coordinates are SVG points. Transform matrices use the parent coordinate system.
A group links selections for joint edits, including across panel boundaries.
Layer order controls operate among siblings. Source expressions and scientific
samples stay separate. A graphics edit can move a mark away from its data
coordinate. Inspect the original data in Data mode before using such a figure.

Standalone SVG uses standard SVG elements, IDs, groups and embedded images.
The browser adds editing attributes only to its live copy. PlotStudio reads
the paired SVG for its artwork and image assets. It never executes imported
markup. A missing or changed SVG requires a rebuild from the original data.
External changes are not merged into task settings. Preserve externally
edited files under a different name before saving. Missing override targets
are skipped and reported. Preserve a copy before reordering cases or samples.

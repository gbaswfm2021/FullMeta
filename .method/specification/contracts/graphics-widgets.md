# Graphics and component widget contracts

Methods supply normalized data and declare which shared components consume
it. The widget interface index links the authoritative data schemas and public
interfaces. Method Editor authors and inspects those declarations; the registered
host and provider supply the scene, data, events and resources in replay.

## Scene and selection

**GW-01 Scene view.** A normalized scene has dimension 2 or 3 and an ordered
`primitives` array of `point`, `polyline` and `triangle` records. A point has
one position, a polyline at least two, and a triangle three. Positions and
optional stroke, fill, line width, opacity and closed style follow the
[scene data schema](../../../ui/widgets/scene-view/scene-view-data-1.schema.json).
The renderer draws those primitives; method geometry conversion, selection,
axes and pointer interaction belong to the host. A supplied projection shares
the host camera; otherwise the renderer fits an orthographic view. Layered
drawing must support the documented non-clearing mode.

**GW-02 Selection highlight.** The console resolves its declared focus mode
against the current selected value and source bindings. The highlight component
returns target and values and can form an overlay from primitives tagged by
`id` or `ownerId`, or a supplied identity callback. It must not change source
geometry. The adapter owns domain conversion and the host owns selection state.

## Plots, tables and composition

**GW-03 Plot inputs.** `plot1d` consumes normalized ordered series with points,
optional labels, axis selection, style and color; its axes have optional labels
and bounds. `plot2d` and `plot3d` consume the data shapes declared by their
respective versioned schemas, including supported surfaces, ranges and display
settings. The method adapter supplies data; the renderer must not infer an
method's physical meaning. Rendering and host interaction must use the
current input and not retain old values after replacement.

For `scalarSurface` widgets rendered by the generic schema-project host, pass
the current host camera as the renderer's `view` when no shared projection is
provided. The renderer must use its finite `center`, `yaw`, `pitch`, `zoom` and
`pan`/`panX`/`panY` values for the current frame; absent values retain the
documented fitted defaults. This handoff is required for host drag and wheel
input to affect the visible task scene.

**GW-04 Table.** The table receives a `view` with ordered columns and rows,
optional column overrides and resize key. Each column identifies its key and
can supply a label and unit. The host chooses the data and selection. Render the
specified values and order, with a distinguishable empty state as defined by the
host, without mutating source data.

**GW-05 Console and result composition.** Graphics Console chooses a scene from
ordered selection rules, the first matching rule taking effect. A scene composes
ordered layers on a surface or ordered tabs; input bindings resolve from the
declared model, selected item, runtime or view source. The host supplies inputs
and handles pointer/camera state. Result view resolves layered or tabbed scenes
and selects the relevant renderer; it does not load artifacts or decide domain
meaning. Plot/table composition presents the declared tabs and shared data; the
method adapter prepares rows, series and freshness.

**GW-06 Presentation and command routes.** `plot1d`, `plot2d`, `plot3d` and
`sceneView` expose their normalized data through a canvas surface with an
accessible label and drawing/error callbacks. The 1D figure can show a legend
for its ready series. The 2D raster-grid interaction owns its local wheel zoom,
drag pan and reset. Double-clicking within a raster plot resets that plot's
viewport to the bounds declared by its current axes, without resetting other
plots on the canvas or changing input data. A data replacement redraws the new
grid in the current plot identity; a replacement with different axis bounds
starts from the new bounds. The row-major first grid row maps to maximum y when
the axis direction is `up` (the default), and to minimum y when it is `down`.
Overlays that follow the view are supplied through the documented interaction
callback. Other camera and method selection behavior belongs to the host.
Updates must redraw with the current data without changing the caller's input.

**GW-07 Scene and tab commands.** The Graphics Console component shows the
declared scene choices, chooses the requested scene or the declared/default first
scene, and emits `widget.action` for `graphicsConsole` with `selectScene` and
the selected ID. Result View emits `selectTab` for `resultView`; Plot Table emits
`selectTab` and `saveFigure` for `plotTable`. Each command includes its bound
path. The host owns any resulting persistent change; choosing a view or tab is
not itself a project-model edit.

**GW-08 2D and 3D scalar data.** A 2D input declares either polygon `surfaces`
or `grid`, `xAxis` and `yAxis`. A grid has integer width and height of at least
two and row-major numeric values; drawing requires exactly width × height
samples. Each axis has a label and finite increasing minimum/maximum. A y-axis
direction of `down` places row zero at the top; the default `up` places it at
the bottom. A 3D input requires `surfaces`, with three-coordinate vertices and
polygon faces containing at least three vertex indices. Both data contracts
allow a two-number color range and opacity from zero to one. Invalid grid
cardinality or non-increasing axes must not be mistaken for a successful plot.

**GW-09 Selection matching.** Graphics selection rules are examined in declared
order. A path pattern matches a path with that prefix and allows `*` for one
segment. Additional declared paths, types, dimensions and required properties
must also match. The first matching rule selects its scene; absent a matching
scene rule the declared default is used. Focus reference steps resolve their
declared collection, key and conditions against supplied sources, and remove
duplicate resolved identities. A missing collection yields no focus values; it
does not create a method record.

**GW-10 Line plot and table rendering.** The 1D renderer filters points that
cannot provide two finite numeric coordinates and omits series with no usable
points; it returns no rendered legend when there is no canvas or ready series.
It assigns a palette color when a series has none, uses the left axis unless
`axis` is `right`, honors declared bounds and expands a zero-width measured
range. The public data schema still requires numeric point pairs. The table
renderer takes `view.value`, `view.data` or the view itself, uses a supplied
column override when present, and renders rows in input order by column key.
Labels and unit formatting follow the shared table-data adapter. Empty and
invalid-data presentation beyond that renderer is the host's responsibility.

**GW-11 Scene projection.** Without a host projection, scene view fits finite
positions to an orthographic view, supports supplied center, yaw, pitch, zoom
and pan, and defaults its 3D yaw and pitch to `0.68` and `-0.42` radians.
The 2D projection uses the x/y plane. For pan, each finite component of the
`view.pan` array takes precedence; if that component is absent or non-finite,
the corresponding finite `view.panX` or `view.panY` value is used, otherwise
the component is zero. Zoom is clamped to `[0.05, 100]`. A host-supplied
projection can align multiple layers. Scene View draws primitives but does not
itself perform schema validation, method geometry conversion or pointer
selection; those boundaries belong to the host and the scene data contract.
The current renderer filters non-finite positions and unsupported primitive
types while drawing; do not treat a successful draw call as proof that the
input passed the schema.

**GW-12 Graphics freshness and lifecycle.** A graphics surface must associate
its displayed image, accessible name, legend, range and any error state with the
currently selected data and document. When input becomes empty, invalid, pending
or unavailable, clear or replace the previous image and legend with an explicit
state; do not leave an old image looking like the current result. A failed redraw
must produce an accessible diagnostic through the widget or host. A later valid
input clears the error and renders the new data. Preserve the caller's input and
all task values during drawing, resize, zoom, pan and reset.

Resize, repeated updates and mount/dispose cycles must not accumulate observers,
listeners, canvas interactions or stale callbacks. After a document switch or
disposal, an old callback or delayed provider response cannot draw over the new
view. Reset restores the documented viewport for the current dataset, not a
previous dataset. When multiple layers share a canvas, clearing a stale layer
must not accidentally erase unrelated layers without their coordinated redraw.
Plot1d and table renderers clear or replace prior output when no ready rows
remain and expose an accessible empty or error state; a later valid input
removes that state and displays the new data.

**GW-13 Highlight resolution.** A focus mode chooses a target and an initial
source binding from model, selected, runtime, view or layer. A binding's dotted
path traverses property names under that source; it cannot encode a literal dot
inside a property name. Starting with the selected source record, each step
reads the specified properties as reference values, resolves them against the
step's collection by its configured key (default id), then retains records
matching every declared where property by typed equality. Steps execute in order.
A missing mode returns no target and no values; a missing collection returns the
mode target and no values. Duplicate resolved records are reduced by ID when
present. An unavailable target must clear the previous highlight or present an
explicit missing state, rather than keeping the previous selection visible.

The default overlay matches selected identities to primitive id or ownerId;
an explicit identity callback can supply an additional identity. Matched
primitives keep their geometry and ordering while the overlay supplies its
highlight stroke, opacity and line width; points also use the highlight fill.
The default highlight is #48d7b2 with line width 2.8. Unmatched primitives and
the input scene remain unchanged. The host owns selection, data normalization
and coordinated redraw.

**GW-14 Table presentation.** The public table takes an ordered view with
columns and rows; a supplied column override determines the visible column order.
Each column has a stable nonempty key and may supply a label, unit and positive
finite display scale. The label defaults to the key and appends a nonempty,
nondimensionless unit in parentheses. A finite numeric cell is divided by its
display scale for display and formatted to at most 12 significant digits;
null, missing and nonfinite numeric values display an em dash. Other values use
their string representation. Formatting never changes the source row or the raw
value used by a selection or plot. Row order follows the supplied view; selection
and sorting are host responsibilities unless explicitly supplied by an adapter.

An empty view is distinguishable from a failed or malformed view, and its
message is available through the component or host. Duplicate/missing column
keys, invalid display scales and non-array rows or columns must produce an
accessible diagnostic rather than an ambiguous table or a renderer exception.
Replacing data or columns removes stale cells and headings. Resize state is
scoped by its supplied key; a different table or document must not inherit an
unrelated resize target. The component identifies empty and malformed views;
the host exposes their accessible states, owns selection, and coordinates
redraws across the task surface.

**GW-15 Schema-authored task graphics.** A generic task host must honor
the interpreting schema's `x-fullmeta-ui-graphicsConsole` declaration and
validate each referenced renderer against its shared widget registry. Resolve
scene input bindings from the current task model and selected item, then pass
the normalized value to the declared renderer or component. Render the default
scene after the task and its layout are ready, and redraw after a scene,
selection, data or viewport change. No unrelated tree interaction may be needed
to make the initial view appear. A table component must be presented as
accessible tabular content rather than coerced into canvas drawing. Empty,
malformed and unavailable inputs replace stale output with the widget's
accessible state; a subsequent valid input recovers. Switching tasks clears
all prior graphics data and interaction state.

## Schema and replay acceptance

| Case | Level 1 declaration | Level 2 observable result |
| --- | --- | --- |
| GW-A1 | Declare a scene view and normalized 2D data binding; verify its public data contract. | Provide point `[1,2]`, polyline `[[0,0],[2,0]]` and triangle `[[0,0],[1,0],[0,1]]` with distinct IDs/styles. Verify their relative positions and order, then layer a highlight without clearing the base scene. Record canvas and selected targets. |
| GW-A2 | Declare two selection rules, focus bindings and two scenes in a known order. | Select a fixture item matching both rules and verify the first scene wins; select another item and verify the second. Change or remove a target and verify the current overlay follows the resolved IDs without altering primitives. |
| GW-A3 | Declare 1D plot with x axis `time`, left y axis `level`, and two series using the public plot schema. | Render series `[[0,1],[1,2]]` and `[[0,3],[1,4]]`; replace with a different data set. Verify labels, axes and current series; ensure previous data is not retained. |
| GW-A4 | Declare a table with `name` and `value` columns and a plot/table view bound to the same fixture selection. | Supply rows `[{"name":"A","value":1},{"name":"B","value":2}]`, select a subset and inspect plot and table. Verify order, labels, selected row set and unchanged source; exercise empty input. |
| GW-A5 | Declare 2D raster and surface bindings and a 3D surface according to their separate public schemas. | Supply a 2 × 2 raster with row-major `[1,2,3,4]` and distinct labeled axes; compare `up` and `down` directions and verify row-zero placement. Reject three samples and non-increasing axis bounds. Render a 3D triangle with three distinct vertices, change the input and supported view, then reset. Record the rendering and data; do not treat an image alone as proof of saved schema bindings. |
| GW-A6 | Declare a layered scene and a tabbed scene with registered widget IDs and required input ports. | Switch selection and tab, toggle an available layer, then remove its input. Verify ordering, selected renderer and unavailable state; check that saved task model values remain unchanged. |
| GW-A7 | Declare two 1D series using separate left/right axes and a table with a column override. | Supply a series containing valid and invalid points and one containing no valid points. Check retained valid points, omitted empty series, right-axis selection and legend. Render the table with reordered columns and verify row order and values. |

For each case record the schema declaration, normalized fixture data, resolved
binding, host/adapter identity, interaction, expected/observed rendering or
action and a source-data comparison. A renderer without a sufficiently precise
public contract or observable fixture remains pending, not implicitly covered by
another method's graphics test.

| GW-A8 | Declare a 1D plot with a valid series, an explicit empty state and an error route in the host fixture. | Render a distinguishable series A, replace it with empty and then malformed data, and observe that neither pixels nor legend still imply A is current. Check the accessible empty/error state. Replace with valid series B and verify recovery, B's label and unchanged task data. Record the current host result if it does not clear stale content. |
| GW-A9 | Declare a 2D raster view and a second view with independent data and reset capability. | Pan and zoom A, switch to B, resize, reset and verify B's data and default viewport. Repeat mount/update/dispose, then issue a delayed response associated with A. Confirm no old drawing, duplicate interaction or callback affects B and no model data changes. |

| GW-A10 | Declare a focus mode whose selected source contains references first and second, with a collection keyed by id and a where filter kind = "eligible". Bind an overlay to a scene. | Select {first:"a",second:"b"}; supply a as eligible and b as ineligible. Only a resolves. Include primitives with id a, ownerId a and id b; the first two receive the overlay style in original order, while input primitives stay identical. Remove a or switch to an unknown focus and verify the previous overlay clears and the missing state is visible. |
| GW-A11 | Declare a two-step focus chain and a custom primitive identity callback through the supported host interface. | Supply repeated references to one record, plus a second independently identifiable record. Verify deduplication, ordered traversal and exact matching with number versus string IDs. Remove the second step's collection and verify an empty focus for the declared target; restore it and verify recovery without task mutation. |

| GW-A12 | Declare a table with columns temperature (label Temperature, unit K, scale 1000) and name; configure a host empty/error state and a resize key. | Supply rows [{"temperature":2000,"name":"A"},{"temperature":null,"name":"B"}]. Verify Temperature (K), displayed values 2 and em dash, source order and unchanged raw 2000. Override columns to name then temperature and verify headings and cells change order without changing data. |
| GW-A13 | Declare two independent tables with different resize keys and a neutral host. | Resize the first, switch to the second and confirm it does not inherit the first width. Replace valid rows with empty, invalid rows/columns, duplicate keys and a bad display scale: show the appropriate empty/error state without stale cells or a crash. Restore valid data and verify recovery and no task mutation. |
| GW-A14 | Create a neutral task schema with a model-bound 1D plot and table scene; reopen it through `loader.html`. | On first load, verify the plotted series appear before any tree interaction. Validate, Save, reopen and confirm the same data and view. Change selection and input data, then check empty, malformed and recovery cases; the table must render as accessible cells, and task fields outside the graphics input remain unchanged. |
| GW-A15 | Create a neutral 2D `sceneView` task with point, polyline and triangle primitives, stable IDs, a selected-source focus mode, and a tree collection exposing each primitive. | In the normal loader, select each primitive and another tree target; verify the overlay follows the ID and clears on nonmatching selection. Pan and zoom through the host, then load an empty replacement task. Verify the visible camera change, empty canvas, cleared overlay, validation result and unchanged source fixtures. |

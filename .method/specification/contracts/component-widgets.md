# Shared component widget contracts

Component widgets expose public entries in the [interface index](widget-reference-index.md).
Unlike field widgets, some are supplied a host view or normalized inputs instead
of a field annotation. The host owns document services, method data, action
dispatch and persistence. Each component's public contract must state which
inputs it receives, what it renders or returns and which actions it emits.

## Document resources

**CW-01.** The interpreter's document-widget registration is an array under
`x-fullmeta-ui-schemaAuthoring.presentation.documentWidgets`. Each entry has a
unique ID and data path, nonempty label, context `schemaAuthoring`, placement
`rootSettings`, and widget type `graphicsConsole`, `graphicsInterfaces`,
`structured` or `source`. A path is an array of nonempty strings or nonnegative
integer indices; the empty path addresses the document root. Related resources
have a label and path. Reject duplicate IDs or paths and malformed entries.

The resource index displays non-source entries in declaration order. A present
path shows **Open**; an absent path shows **Create**, enabled only when an
initial value and creation route are supplied. Commands carry the entry ID and
declared path. The source resource is presented by the host's source control.
Opening a resource does not itself change the schema.

## JSON choice table

**CW-02.** The choice table receives an optional value, optional serializable
draft, label, and optional display labels. Absence is distinct from a declared
empty enum. The presence checkbox, **Add value**, per-row move and remove
actions, and optional type/label editors operate on a staged ordered list. Types
are text, number, boolean, null, array and object. A simple homogeneous
text/number/boolean list may hide the Type column until requested.

Read rejects a malformed non-array source, a declared empty list, invalid JSON,
a value of the wrong selected type, a nonfinite number and duplicate JSON
values. Object-key order does not distinguish duplicates. A bad existing source
is preserved while unchanged and displayed with an error; it is not silently
normalized. Rows have stable draft identity across reorder. Display-label edits
are optional and update the corresponding choice labels without replacing
unrelated labels. The host decides when to apply and save the resulting enum.

**CW-02a Choice edits and label identity.** Presence off returns an absent
local enum; turning it back on retains the staged rows until the author changes
or discards them. Add makes the table present and appends a row; a homogeneous
text, number or boolean list uses that type for the new row, otherwise it starts
as text. Moving rows moves their values, labels and draft identities together.
Type conversion must show or preserve the resulting value before Apply; if it
would replace user-entered content, explain the change and allow cancellation.
Invalid raw text remains visible for repair and cannot partially change the host
schema. Readonly/disabled contexts do not allow mutation.

The host's choice-label representation is keyed by string, so different JSON
values can map to the same key (for example number 1 and text "1", or multiple
objects). When editable labels cannot be represented independently, the widget
must report the collision and prevent a misleading or destructive label update;
it must preserve the original enum and unrelated labels. It may allow the enum
without labels if the host supports that operation. When label editing is off,
leave labels unchanged. Label updates must be atomic with the enum update.
The current choice model uses String(value) as the label key and can overwrite
colliding labels; its type switch also directly supplies replacement values.
These are implementation gaps relative to this shared-widget contract.

## Colorbar

**CW-03.** The colorbar accepts a numeric two-endpoint `range`, optional `label`,
`units`, color callback, dimensions and styles. The component uses `[0,1]` when
no range is supplied and exposes a canvas name from the label and units, or
`Color scale`. The renderer samples the supplied color function across the
range, draws the upper and lower numeric endpoints and labels the scale with its
unit when present. The host supplies the numerical meaning and data range; the
component does not derive a physical quantity from a task model.

**CW-03a Colorbar range and lifecycle.** A supplied range is exactly two finite
numbers in nondecreasing order, with the lower endpoint first. A missing range
uses [0,1]; malformed, nonfinite or reversed ranges are errors, not a request to
reuse the prior scale or silently substitute a default. Equal endpoints describe
a constant domain: render a uniform color, identify the single value and avoid
division by zero. The color callback receives the sampled value and the entire
range; color output must be suitable for the drawing surface. Invalid callback
results produce a visible, recoverable error. The host owns palette meaning.

For a nonconstant range, the existing canvas renderer samples 21 evenly spaced
stops from lower to upper and draws upper and lower numeric labels rounded to
three significant digits. Label and unit are reflected in the accessible canvas
name and visible caption; without a label use Color scale, with the unit appended
when present. A range,
palette, label or dimension change replaces the old display. Resize and disposal
must not retain listeners or draw stale data. A drawing failure clears or marks
the previous display so that it cannot appear current, without mutating the
supplied range or task. The present drawing function assumes usable range and
callback values and has no independent equal-range/error presentation; host and
component behavior need replay against the stronger contract.

## Workspace and editor behavior

**CW-04.** Workspace Editor mounts a `fullmeta-workspace/1` document with its
interpreting schema and supplied document services. The workspace view exposes
File, Edit, View and Help, canonical workspace path, Explorer, Graphics Console
and Settings. Explorer identifies file and folder paths; expanding a directory,
loading more entries, refreshing, selecting and opening a file dispatches the
corresponding host command. JSON files are opened through the host; a file
without an interpreting schema reports that state. Folder discovery, text and
optional Markdown previews report loading, errors and truncation. The host owns
filesystem effects and canonical identity. Mount rejects invalid workspace data
or a second mount on the same container; dispose releases its owned resources.

**CW-05.** Model Editor behavior consumes its versioned UI profile and supplies
shared selection matching, titles/notes, action bindings, unit choices and
workflow dispatch. The method supplies schema paths, action and provider
behavior. Model Editor mounts the active document and owns its selection, draft,
validation and save transaction. A workspace or Model Editor command must not
write a different document after the target has changed.

The UI profile declares `schema: "fullmeta-model-editor-ui/1"`. When supplied,
`layout.defaultLayout` is `stacked` or `columns`; scenario profile and dimension
bindings are paths; unit choice and action catalog bindings are paths. New-model
configuration requires a registered API name or supported local endpoint and a
description. Invalid declarations are reported by the profile validator rather
than silently inventing a default method-specific action.

## Result and plot/table composition

**CW-06.** `resultView` accepts a `layered` or `tabs` scene and registered
widgets. Layered scenes resolve a surface and at least one rendered content
layer, checking supported dimensions. Tabbed scenes require at least one tab;
the requested tab is selected if present, otherwise the declared default or
first tab. Missing registrations, incompatible dimensions or unsupported scene
kinds are errors. The component switches the host's spatial or tabbed surface.
Result loading, freshness, clearing and method semantics remain host-owned.

**CW-07.** Plot/table composition requires a tabbed scene with plot and table
roles. It selects the requested tab, otherwise the declared default, otherwise
the plot tab, and takes entries from that tab's input binding or the supplied
fallback. The toolbar offers the declared tabs and a figure action that is
disabled when the supplied save state is not enabled. Table sections display
valid nonempty views using the supplied renderer and empty message otherwise.
The method adapter prepares rows, plot data and freshness text.

**CW-07a Plot/table tab and action ownership.** A supported scene is tabbed
and declares a plot-role and a table-role tab. A requested matching tab takes
precedence, then a matching defaultTab, then the plot tab. Each tab resolves its
own declared input from the supplied inputs map; use fallback entries when that
binding does not yield an array. A tab switch updates only presentation state
and emits its selected ID at the component's bound path. When the host supplies
a controlled selected tab it must update that value after selection; a stale
controlled value must not be misrepresented as a successful tab change.

Render valid nonempty table entries in supplied order, using the supplied title,
columns and resize identity; a missing, malformed or failed entry must be
reported or excluded without crashing the whole view or mutating the data.
When no usable table entries remain, show an accessible empty or error state.
Switching inputs must not retain previous rows or a previous plot as current.
Save figure is enabled only by current host save state, exposes its disabled
reason, and invokes one host operation for one user activation. The callback
and command interfaces are alternate integration surfaces: a host wiring both
must not cause a duplicate save or duplicate model mutation. The current React
component calls both supplied callbacks and emits commands, so a host that wires
both needs explicit deduplication. The section implementation also assumes a
view with a rows array; malformed-entry recovery must be verified or improved.

**CW-08 Validation Program.** The component loads a supplied program (or an
empty program with `maximumErrors: 80` and `rules: []`) and target program key.
It renders the declarative authoring view and emits a `validationProgram`
`draftChanged` widget action with a serializable snapshot at its bound path.
The enclosing editor owns Preview, candidate validation, Apply and Save. The
public widget also provides expression, program inspection and compatibility
interfaces described by the [validation specification](../VALIDATION.md); a
component draft notification is not execution of a task validation rule.

## Two-level acceptance

| Case | Level 1: declaration or interface | Level 2: replay and expected outcome |
| --- | --- | --- |
| CW-A1 | Register one existing structured resource, one absent resource with initial value, and the source resource. Reject duplicate paths and malformed placement. | Open the existing resource and create the absent one; verify emitted ID/path and exact schema changes only after Apply/Save. Source is not duplicated in the resource index. |
| CW-A2 | Declare an enum field and optional display labels using the shared choice editor. | Stage text `a`, number `0`, boolean `false` and null, reorder them, and verify types and order. A duplicate or malformed number blocks read/Apply without replacing the original enum. Disable local declaration and verify absence. |
| CW-A3 | Resolve the public colorbar component with label, units and range input. | Render `[0,10]` then `[5,15]`; verify endpoints, label and new scale. Mount without range and verify `[0,1]`. Confirm drawing does not mutate source data. |
| CW-A4 | Resolve Workspace Editor and its interpreting schema; prepare an isolated workspace containing an interpretable JSON file and a file without an interpreter. | Expand and page a folder, select both files and open the supported JSON. Verify canonical paths, disabled/unavailable state, loading/error reporting and cleanup after disposal. |
| CW-A5 | Declare a layered result scene, a tabbed scene and registered renderers; inspect dimension support. | Resolve the selected/default tab and surface. Reject an unregistered or incompatible renderer; confirm the host, not the result-view resolver, owns freshness and artifact loading. |
| CW-A6 | Declare plot and table tabs with distinct input names and a save-action state. | Switch tabs, verify each uses its declared input, test missing data and disabled Save figure, then enable it via host state. Verify the component emits the chosen action without modifying source data. |
| CW-A7 | Bind a validation program and select its authoring surface. | Edit one requirement and inspect the `draftChanged` command's bound path and serializable snapshot. Preview/Apply/Save through the host, then execute the resulting program in the validation replay cases. |

Record candidate identity, fixture declaration, normalized input, visible
output, emitted command, and saved changes when the host supports persistence.
The cases supplement, rather than replace, each widget's public interface and
the catalog-wide [widget matrix](widget-acceptance.md).

| CW-A8 | Declare an enum field with ordered text choices and editable display labels. Also prepare a field with an absent enum and one with a malformed existing enum. | Stage a reorder and verify values and labels move together. Turn presence off and on, cancel and reopen; the original schema remains intact. Enter invalid JSON in an object row; retain the raw draft and block Apply. An unchanged malformed source remains visible without silent normalization. |
| CW-A9 | Declare an enum containing numeric 1 and text "1", with editable labels under the string-keyed label representation. | Assign distinct labels and attempt Apply. Explain the label-key collision and leave enum and labels unchanged. Repeat with label editing off and verify that a valid enum can be retained without changing unrelated label data. Record current behavior as a gap if it silently overwrites a label. |
| CW-A10 | Declare a field with a permitted enum including a text value and use the shared choice editor. | Stage a type change that would replace the value; inspect the proposed result, cancel and verify the complete schema remains unchanged. Confirm on a disposable copy, Save/reopen, then open a neutral task and validate a value accepted by the revised enum and one rejected by it. |

| CW-A11 | Resolve a colorbar interface with a finite range, explicit palette, label and unit. | Render [0,10] with a deterministic color callback and verify 21 ordered samples including both endpoints, endpoint labels, accessible name and unchanged source. Change to [5,15] and a new palette; verify the scale, caption and callbacks use only current input. |
| CW-A12 | Prepare absent, constant, reversed and nonfinite range inputs and a callback that fails. | No supplied range uses [0,1]. A constant range shows one value and uniform color. Reversed/nonfinite ranges and callback failure produce an accessible error and cannot leave an old scale looking current; valid input restores the scale. Resize and dispose, then confirm stale callbacks do not redraw. |

| CW-A13 | Declare a plot role bound to plotData and a table role bound to tableData, a default tab, and a host save action. | Provide distinct inputs to each tab. Verify selected/default/fallback precedence and correct per-tab data, including an invalid requested ID. In controlled mode update the host-selected ID and confirm the view follows it; without that update expose the unchanged controlled state. Tab selection does not change the task. |
| CW-A14 | Declare the table renderer and save state with explicit empty/error messages. | Supply a valid row, then empty, error and malformed entries; show the appropriate state without stale rows or a crash. Disable Save and show its reason. Enable it and activate once while both callback and command surfaces are instrumented; verify exactly one host save operation and no duplicate task mutation. Switch documents and ensure an old save or tab callback cannot target the new document. |

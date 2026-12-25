# Shared widget acceptance matrix

Use [shared widget behavior](shared-ui-widgets.md) and each widget's public
catalog entry and versioned contract for its exact input and settings. This
matrix makes both acceptance levels mandatory for the candidate catalog. Use
disposable, neutral schemas and data; the labels and values below are fixture
examples, not names a widget may assume. For every row record the actual
declaration, version, provider data, before/after document, visible controls,
diagnostics and artifact or rendered output. The fixed scope is **acceptance
matrix v1**: each WA row has exactly its L1 and L2 requirements below, plus the
focused case set explicitly assigned in the table's final column. Shared WID
requirements are tracked once in the cross-cutting suite; they are not silently
added to a WA denominator. New findings go to a follow-up list. Change this
scope only in a reviewed, explicitly versioned matrix revision. A missing
fixture, contract or observation is PENDING, not N/A.

Requirement identifiers are stable: `WA-nn-L1`, `WA-nn-L2`, plus the focused
IDs listed for that row.

Execute open WA cases in ascending numeric order, completing each case's fixed
rows in their listed order before starting the next case. Keep prerequisite
cases ahead of dependent widgets (for example, `quantity` before
`quantityVector`). Do not return to a completed case unless a candidate change
invalidates its recorded evidence; carry unrelated defects as follow-ups linked
to the existing fixed requirement.

## Fixed scope and acceptance-monitor presentation

Expand the acceptance scope exactly once, before replay begins. For a case with
no historical checklist yet (including a legacy `0/0`), derive its fixed set
from the applicable contract and catalog entry, assign stable requirement IDs,
and record that set in this matrix version. Then freeze it. Do not expand that
case again as findings or replay notes accumulate; do not add a checkbox, replay
step, or denominator item during execution. Record a newly found gap in a
separate follow-up list and link it to an existing requirement. A genuine scope
change requires an explicitly versioned matrix revision. A completed
requirement stays complete and is not replayed unless a relevant candidate
change invalidates its evidence.

The live monitor at
[`http://127.0.0.1:8765/platform/method/evidence/acceptance-monitor-live.html`](http://127.0.0.1:8765/platform/method/evidence/acceptance-monitor-live.html)
must show the fixed 28 WA cases and the separately scoped Method Editor Level 1
observations. Each WA summary shows its stable ID and widget, ledger status,
evidence summary, and a quantitative fixed-requirement count in `i/N` form
(for example, `2/3 requirements complete`). Expanding a case once reveals the
complete fixed checklist: `WA-nn-L1`, `WA-nn-L2`, and one item for each focused-
case ID assigned to that WA in this matrix version. Each item keeps its stable
ID and COMPLETE or OPEN state, with dated evidence supporting completion. The
list and denominator are frozen for the matrix version: replay notes, newly
found gaps, and follow-up work must never append checklist items or change `N`.
Record those separately in an explicitly uncounted follow-up section linked to
an existing requirement. Completed items remain visibly complete and are not
replayed unless a relevant candidate change invalidates their evidence. A case
with no focused cases says `None`; its L1 and L2 remain fixed items. Do not show
`0/0`: perform the one-time scope expansion for a legacy case before replay. If
a fixed item's state has not been reconciled, show it OPEN instead of omitting
it from the count. Use the dynamic monitor for current replay progress. The
`acceptance-monitor.html` is the frozen layout and content reference for
`acceptance-monitor-live.html`; the dashboard and monitor history pages remain
static snapshots. Do not overwrite the frozen pages when changing the live
implementation. The live page and new snapshots must reconcile to the same
fixed set and status source.

`PASS` means all fixed WA requirements and assigned focused cases have evidence
for the recorded candidate. `PARTIAL` means at least one fixed requirement is
still open; previously completed evidence remains visible and accepted. An
implementation defect discovered during replay is recorded as a follow-up
against its existing requirement and does not reset unrelated completed cases.

Level 1 (L1) checks the authored and saved binding, source/target paths, settings,
constraints and public interface through Method Editor. Level 2 (L2) opens the
saved schema and fixture in the registered task or component host, exercises
the actual widget, and compares the observed result with the expected outcome.
For a host component that does not persist model data, compare normalized input,
visible output, emitted action and lifecycle instead; explain that applicability
in evidence. Check the Method Editor's own use separately under WID-09.

| ID / widget | L1: declaration and expected schema evidence | L2: inputs, action and expected result | Fixed focused cases |
| --- | --- | --- |
| WA-01 `valueControl` | Bind primitive text, number, boolean and string/numeric/boolean/null enum fields, including number `1` beside string `"1"`; declare a readonly field and an optional field with a default. | Edit each value; enter an invalid number; view readonly and absent default. Verify the exact selected JSON value and type after host validation and Save/reopen, including boolean, null, and same-text distinct types. An unavailable saved value remains visible and unchanged by untouched Save. | VC-01–04 |
| WA-02 `quantity` | Bind a quantity with expression and unit, allowed units and an optional variant. | Edit only expression, then only unit; inspect each stored object. Invalid expression or unavailable unit follows the contract without altering unrelated data; test clear and reopen. | QV-01–05; record QV-03 and QV-04 as N/A here because their definitions require quantity vectors, and execute them under WA-03. |
| WA-03 `quantityVector` | Bind ordered fixed labels and a provider-sourced variant, including readonly unit. | Provide two distinct components, edit the second, and reorder provider descriptors in a separate case. Verify labels, units, stored order and unchanged first value; check optional initialization/clear. | QV-01–05 |
| WA-04 `referenceSelector` | Declare source path, stable value property, display label, empty choice and target filter. | Supply two eligible IDs and one excluded ID; select the second and verify stored ID. Reopen with a missing saved ID, then remove an option; preserve and diagnose the unavailable ID. | RF-01–04 |
| WA-05 `dynamicPropertySet` | Declare an object field and an opaque provider key with a declared field and dynamic descriptors. | Return two distinct provider fields, edit one, then provide an empty response and simulate a provider failure. Verify stored keys remain intact; the empty response shows the configured message, and a provider exception produces an accessible inline diagnostic without breaking the editor. | None |
| WA-06 `keyedChoiceMatrix` | Bind a source of keyed choices, value map, omitted value and conditional choice set. | Set one key to a non-omitted value and another to omitted; reorder source records. Check stable key mapping, omitted entry absence and changed choices under the controlling condition. | KM-01–04 |
| WA-07 `repeatableChoiceTable` | Declare choice source, row identity, uniqueness, minimum count and sibling mirror. | Add two distinct choices, change one, move a row and remove one. Verify identities and mirror order; duplicate and below-minimum actions are unavailable or rejected with an accessible reason. Record a missing reason as a current gap. Execute the object, primitive, unavailable and typed-identity fixtures in [RC-01–05](field-widget-configuration.md#repeatable-choice-focused-replay). | RC-01–05 |
| WA-08 `scan` | Declare linear and explicit variants with quantity/unit fields and their labels. | Open each variant with distinct units and values; edit one endpoint or explicit entry. Check the selected shape, endpoint labels and unchanged other values after reopen. | SC-01–03 |
| WA-09 `scanTable` | Bind a collection whose row schema selects `scan`, including ordering actions. | Add two distinguishable rows, move and remove one. Verify row-specific names, shapes and order, including empty collection state. | ST-01–03 |
| WA-10 `relatedFields` | Declare the related paths, defaults and edit effect for two fields. | Start with one optional field absent; edit the controlling field and observe only contract-declared related changes. Open and Save without edits and verify absence persists. | RF-01–04 |
| WA-11 `tabularSliceSelector` | Bind normalized table source, owner/table identity, fixed values and varying-column fields; declare slice and fixed configurations. | Use a table with two independent columns and distinct values. Change the selected tuple/axis; compare saved fields and rendered rows. An unavailable saved value produces adjustment/error state without a silent rewrite. | TS-01–04 |
| WA-12 `tree` | Declare child collection, item identity, labels and supported actions. | Select, add, reorder and remove distinct items; inspect focus, selected target and full data. A stale or referenced target is blocked according to the declared action policy. | TR-01–04 |
| WA-13 `workspaceEditor` | Resolve editor mount and workspace/file service interface through the catalog. | Navigate folders and a paged listing, select a file and switch documents; verify canonical path and selection. A stale file target cannot act on the new document. | None |
| WA-14 `colorbar` | Resolve the component interface and the supplied palette, numeric range and label inputs. | Render two distinct ranges in succession and an empty/missing input. Verify ticks/colors correspond to the current range and no prior scale remains. | CW-A11–A12 |
| WA-15 `documentResources` | Declare two distinct root resources with their paths and a source view. | Open each resource, edit one and reopen. Only its declared schema path changes; absent resource creation follows its declaration. | None |
| WA-16 `graphicsConsole` | Declare two selection rules, scenes, layers, controls and normalized data bindings. | Change selection, toggle a layer and remove its source data. Verify current scene, retained preferences where supplied by the host, actual unavailable-control presentation and unchanged model. | None |
| WA-17 `jsonChoiceTable` | Resolve its public component interface and typed choice configuration. | Add, edit and remove mixed JSON choices, including false and zero; reject malformed JSON without partial staging or type conversion. | CW-A8–A10 |
| WA-18 `modelEditorBehavior` | Declare supported default layout and labels in the UI profile. | Open the task, change layout and resize panels through host controls; verify presentation state and unchanged model JSON after reopen as defined by the host. | None |
| WA-19 `modelEditor` | Register the document editor, interpreter and public mount interface. | Open schema A and task B; check active title, selection, draft, validation and Save routing. Switch documents with an unfinished interaction and reject a stale action. | None |
| WA-20 `plotTable` | Bind plot and table views to the same normalized dataset and selection. | Select one tuple, inspect both views, then supply no matching rows. Verify the same selected rows and explicit empty state without source mutation. | CW-A13–A14 |
| WA-21 `resultView` | Declare a layered default scene and a tabs scene with registered renderers; bind the selectable scene to a named method selection action. | Open a neutral task through the normal loader. Verify the layered default; select the tabbed result and verify the method action routes it to the shared result view, each tab displays its registered renderer, and tab changes preserve the active scene. Reject an unregistered or dimension-incompatible renderer. Method-owned freshness and clearing are checked in the host/application cases. | None |
| WA-22 `sceneView` | In a disposable neutral schema, register normalized point, polyline and triangle data, a `sceneView` renderer, a stable-ID focus mode and a tree collection that exposes individual primitive rows. Record the saved declaration and source paths. | Open the populated task through the normal loader. Verify the initial geometry, select each primitive and then a different primitive; verify the overlay follows the selected ID and clears on a nonmatching tree selection. Pan and zoom through the host and verify the camera visibly changes without editing source data. Open an empty replacement task and verify all geometry and overlay disappear, then Validate. Compare fixture identities and hashes; do not Save unless the case explicitly edits task data. | GW-A15 |
| WA-23 `selectionHighlight` | Declare focus mode and stable target ID mapping to normalized primitives. | Select an existing target, a different target and a missing target. Verify the highlighted primitives follow the current target and the missing state is handled per contract. | GW-A10–A11 |
| WA-24 `validationProgram` | Declare a validation program and its authoring/profile entry. | Author a rule, Preview, Apply, Save/reopen; exercise invalid and stale output. Run the validation acceptance protocol against a task. | None |
| WA-25 `plot1d` | Declare normalized 1D data, axes, units and series labels in a neutral interpreting schema. | Open its task through the normal loader and verify the first view appears before any tree action. Render two distinguishable series, update the dataset, and test empty or invalid samples. Verify filtered series, accessible empty state without stale plotted data, recovery, and unchanged unrelated task data after Save/reopen. | GW-A8 |
| WA-26 `plot2d` | In a disposable schema, author a graphics binding to a normalized asymmetric 2D raster, with explicit axes and applicable units; include a second raster view when checking independent viewport state. | Open the bound task through the normal loader and record the schema/project identities. Verify row-major orientation for `up` (first row at maximum y) and `down` (first row at minimum y), labeled axis bounds and current raster values. Pan and wheel-zoom one view, then double-click within it; verify only that view returns to its current axis bounds, while values and other view state remain unchanged. Replace the raster with distinguishable values and changed axis bounds; verify the new grid renders at the new bounds without stale pixels or data, and that the task model is unchanged by view gestures. Verify any declared selection overlay follows the host selection without altering raster input; if the schema declares no raster selection behavior, record selection as not applicable. | GW-A9 |
| WA-27 `plot3d` | Declare normalized 3D data and labels under the public graphics interface. | Open an asymmetric sample, rotate and zoom it, then switch to a separate task with changed surface data and another task with an empty surface. Verify the replacement data is current, task switching restores the default camera, empty input clears the surface, validation reports the result and source fixtures remain unchanged. | None |
| WA-28 `table` | Declare normalized ordered columns, labels, units and rows in a neutral interpreting schema. | Open the task through the normal loader. Render distinct rows as accessible table cells; change selection/data and exercise empty, malformed and error data. Verify row/column order, values, labels, accessible empty/error state, recovery and no retained prior rows. | GW-A12–A13 |

Matrix v1 was frozen against the 28-entry widget catalog at SHA-256
`E829C1B409F5EC7BCC6CAE72A91A3B3563B02A0B20E446242AD2F05851D55830` and the
Method Editor interpreter at SHA-256
`0497AEF286D5046698B068E9E227C85B26FCA5752F6DE64B2A459C8EB04A46CF`. A later
catalog or public-interface change requires a new, explicitly versioned matrix
revision; it does not alter v1's denominator.


Quantity and vector acceptance also includes [QV-01–05](field-widget-configuration.md#quantity-and-vector-focused-replay), including companion preservation and unavailable units.

Keyed matrix acceptance includes [KM-01–04](field-widget-configuration.md#keyed-matrix-focused-replay), including bounded combination search and missing source keys.

Reference and composed-field acceptance includes [RF-01–04](field-widget-configuration.md#references-and-composed-fields-focused-replay).

Tree acceptance includes [TR-01–04](field-widget-configuration.md#tree-focused-replay), including the public command route, identity and keyboard navigation.

Scan acceptance includes [SC-01–03](field-widget-configuration.md#scan-conversion-focused-replay), especially loss disclosure, cancel and stale confirmation.

Graphics acceptance also includes [GW-A8–A9](graphics-widgets.md#schema-and-replay-acceptance) for stale images, recovery, viewport and lifecycle.

JSON choice-table acceptance also includes [CW-A8–A10](component-widgets.md#two-level-acceptance) for label collisions, draft preservation and type changes.

Primitive-control acceptance also includes [VC-01–04](field-widget-configuration.md#primitive-value-focused-replay) for typed choices, identity policy and unambiguous array editing.

Colorbar acceptance includes [CW-A11–A12](component-widgets.md#two-level-acceptance) for range validation, current data and lifecycle.

Plot/table acceptance includes [CW-A13–A14](component-widgets.md#two-level-acceptance) for independent bindings, controlled tabs and single-action ownership.

Selection-highlight acceptance includes [GW-A10–A11](graphics-widgets.md#schema-and-replay-acceptance) for chained focus and overlay isolation.

Scan-table acceptance includes [ST-01–03](field-widget-configuration.md#scan-table-focused-replay) for initialization, limits and row isolation.

Table acceptance includes [GW-A12–A13](graphics-widgets.md#schema-and-replay-acceptance) for formatting, invalid input, empty states and resize isolation.

Tabular slice acceptance includes [TS-01–04](field-widget-configuration.md#tabular-slice-focused-replay), including sparse data and disclosed adjustments.

## Frozen cross-cutting suite v1

The WA-specific focused sets above are closed. The following shared requirements are a separate, fixed suite gate and are not appended to individual WA denominators: WID-01–08 for generic field and widget behavior, WID-09 for the Method Editor use inventory below, and SWC-01–08 for the named composite behaviors. Applicability is frozen against the catalog and interpreter hashes above; record N/A only where the contract explicitly makes a behavior inapplicable. Evidence can satisfy the same shared requirement across multiple WA cases. Do not create new WA requirements from a newly found bug: record it in the follow-up list and change this matrix only by a versioned scope revision.

The frozen WID-09 inventory is the 12 interpreter profiles `dynamicPropertySet`, `keyedChoiceMatrix`, `quantity`, `quantityVector`, `referenceSelector`, `relatedFields`, `repeatableChoiceTable`, `scan`, `scanTable`, `tabularSliceSelector`, `tree`, and `valueControl`; plus the seven schema-document widget bindings `graphicsConsole`, `graphicsConsoleOverview`, `graphicsInterfaces`, `modelEditor`, `source`, `structured`, and `validationProgram`. Exercise each listed use once against its declaring path, widget identity/version, supplied context, permitted action, and expected draft effect. Existing dated evidence counts; gaps stay open without causing repeated work on completed entries.

# Shared UI widget contract

This contract defines what the shared UI widget acceptance suite must prove.
It applies to widgets registered in `platform/ui/widgets/catalog.json` and
shared controls assembled by those widgets. Method packages own their
providers, labels, schemas and domain rules; this contract owns generic rendering,
editing, state, accessibility and persistence behavior at the shared boundary.
Each widget's versioned JSON contract remains authoritative for its settings and
normalized input/output shapes.

The shared catalog serves two distinct uses. The Method Editor consumes shared
widgets to present and edit schema documents. It also lets method authors
declare widgets that the Model Editor will use for task documents. A widget
does not have to appear in the Method Editor's own Settings to be in scope: a
registered widget usable by a method must have a documented contract and
an applicable neutral acceptance fixture. Component and Graphics widgets are
exercised through their supported host and normalized inputs when they are not
field widgets. Method-owned widgets and provider semantics retain their
own contracts.

## Ownership and failure attribution

| Concern | Owner | Evidence |
| --- | --- | --- |
| Stored value shape, required members, defaults and constraints | Interpreting schema | Schema validation and before/after document comparison |
| Generic control rendering, interaction, draft update and disposal | Shared widget | Focused widget contract cases and registered-host replay |
| Option eligibility, labels/data supplied by method, domain meaning | Method provider/declaration | Provider contract and method acceptance |
| Selection, path resolution, document transaction, Save and reopen | Shared editor host | Level 2 replay through normal UI and commands |
| Graphics normalization and domain conversion | Method adapter | Method-specific graphics acceptance |

Classify a failure before repair. A wrong declaration or provider response is
method-owned. A correct declaration and provider response that renders,
edits or persists incorrectly is a shared-widget or host defect. Keep both the
method reproduction and a minimal neutral regression case when a shared
defect was first found by a method.

## Required shared guarantees

These are the intended reusable widget/host guarantees. Current implementation
differences are recorded in [implementation comparison](../../evidence/implementation-comparison.md)
and remain failed or pending until exercised and resolved. The contract does not
claim that an unobserved case already passes.

- **WID-01 Path isolation.** A widget reads and writes only its bound value and
  declared sibling fields. Escaped keys, nested paths, array indices and
  repeated controls resolve to the intended location. The host's targeted
  transaction preserves unrelated JSON values and meaningful ordering. A
  selection or document switch uses the host's current-target guards.
- **WID-02 Value fidelity.** Render the effective stored value without changing
  its JSON type, units, array order, IDs or optional-member presence. A displayed
  default for an absent member remains absent until an explicit user edit calls
  for storage. No-op open, selection and Save do not normalize unrelated data.
- **WID-03 Draft lifecycle.** Valid edits update the active document draft and
  mark it dirty. Invalid input, cancellation and disabled actions do not write a
  partial value. Preview/Apply/Save/Validate remain host-owned operations; a
  widget cannot write directly to the file or bypass the current transaction.
  Saving and reopening displays the saved value and clears the dirty state.
- **WID-04 Context and freshness.** Options and derived presentation respond to
  the current schema, model and selection. If those inputs change during an
  edit, the control either refreshes against the new context or rejects the
  stale commit with a visible reason; it never writes to the previous target.
- **WID-05 Failure states.** Empty collections, missing optional values,
  unavailable references, malformed input and provider failures have explicit,
  recoverable states through the widget or host. Preserve unavailable saved
  values until an explicit repair or clear; associate diagnostics with the
  relevant control. Record which component owns each message.
- **WID-06 Accessible interaction.** Every interactive control has an accessible
  name tied to its field or row. Keyboard users can reach, operate and leave each
  action. A disabled action exposes its reason through the supported UI; focus
  remains meaningful after add, remove, reorder and cancellation. Some current
  components do not attach a reason to every disabled button; record that as a
  gap rather than presenting it as a passing observation.
- **WID-07 Lifecycle.** Mounting, updating, switching documents and disposing a
  widget do not duplicate event handlers, leak stale state or retain resources
  from the prior document. Repeated mount/update/dispose cycles produce the same
  behavior as one cycle.
- **WID-08 Provider boundary.** The widget treats provider values as data and
  does not invent method eligibility or semantics. Empty, delayed, malformed
  and rejected provider responses are handled through the documented widget or
  host interface without corrupting the draft, with an actionable state for the
  user. Provider callbacks at this shared widget boundary are synchronous; a
  Promise-like result is an invalid response and must produce an actionable
  diagnostic rather than being treated as an empty result. Malformed descriptor
  lists must likewise be diagnosed rather than silently filtered. Record which
  component owns the state and any current gap.

## Widget-specific contract matrix

For every registered widget below, use the widget's own JSON contract to build
the fixture and verify its actual public catalog entry in the Model Editor. The
widget-specific behavior maps to the fixed WA and focused cases in acceptance
matrix v1. WID-01 through WID-08 are tracked once in that matrix's frozen
cross-cutting suite, not multiplied into a moving checklist for every widget.
Do not infer passing coverage from a helper test alone.

| Widget | Required focused behavior |
| --- | --- |
| `valueControl` | Primitive and enum selections preserve declared JSON types, including null, and distinguish values with identical display text such as `1` and `"1"`. Invalid numeric input remains repairable; readonly controls do not write, and absent optional values stay absent until explicitly activated. Unknown saved values remain visible and unchanged until explicitly repaired. |
| `quantity` | Expression and unit edit independently; compatible unit options follow the host; stored expression, unit token and optionality round-trip unchanged. |
| `quantityVector` | Fixed and provider-sourced descriptors preserve component order; labels and units match descriptors; editing one component leaves others unchanged; optional initialization and clear follow the declaration. |
| `referenceSelector` | Empty choice, eligible options and unavailable saved ID are distinct; changing choice writes only the bound ID; option changes do not silently replace an unavailable value. |
| `dynamicPropertySet` | Declared and provider-generated fields use the normal schema renderer; stable keys, defaults and field edits survive provider refresh; an empty provider shows its configured empty state; a thrown provider error produces an accessible inline diagnostic and leaves the editor usable without erasing saved fields. |
| `keyedChoiceMatrix` | Rows track stable source keys through source reorder; omitted values remain omitted; conditional choice sets update correctly; edits preserve other row mappings. |
| `repeatableChoiceTable` | Add/change/remove/reorder preserve row identity and order; uniqueness restrictions are enforced; sibling mirror fields stay synchronized; minimum and no-choice states disable or reject the applicable action. |
| `scan` | Linear and explicit-value variants use distinct shapes and display each endpoint's unit. Changing mode uses the documented endpoints and count or fallback. A conversion that discards intermediate values or metadata first explains the loss and offers cancel; only explicit confirmation replaces the payload. |
| `scanTable` | Row add/remove/reorder preserves row values and order; each row uses the declared scan variant; empty state and row-specific labels remain clear. |
| `relatedFields` | Editing linked fields updates only declared related paths; absent optional values stay absent; derived display does not become stored data without an explicit edit. |
| `tabularSliceSelector` | Slice and fixed modes write their documented owner fields; exact selected values, varying column and unit persist; unavailable columns or values produce a visible adjustment/error state without rewriting saved filters on open. |
| `tree` | Child collection edits target the declared array; selection, focus and row identity survive reorder; add/remove respects schema and reference constraints; stale row actions are rejected. `enabled: false` disables selection unless `selectDisabledItems: true`; the disabled item remains visible with an accessible reason. |
| `workspaceEditor` | File selection, paging, navigation and document switching retain the canonical target; stale picker choices are rejected; edits respect the owning document service. |
| `colorbar` | A declared range and palette produce a matching scale and labels; changed or missing data updates the scale without retaining a prior range. |
| `documentResources` | Declared resource paths open the correct schema document sections; edits target only that resource and preserve other root declarations. |
| `graphicsConsole` | Selection resolves the declared scene, tabs and layers; unavailable data disables the affected control with a reason; authoring edits preserve unrelated scene and interface declarations. |
| `jsonChoiceTable` | Choice rows preserve JSON value types and ordering; add/remove and selection changes affect only the staged table; invalid rows cannot partially apply. |
| `modelEditorBehavior` | Layout, panel and label settings apply to the intended editor surface and persist as presentation configuration without entering task model data. |
| `modelEditor` | Mount the selected document with its interpreter and public host services; route selection, draft changes, validation and Save to the active document; dispose the previous session on document switch. |
| `plotTable` | Plot and table views use their declared input bindings; the host/adapter supplies their data and selection. Empty and missing data follow the supplied view and message. |
| `resultView` | Resolve the declared layered or tabbed scene and registered renderers; result identity, freshness, loading and clearing belong to the host/application. |
| `sceneView` | Normalized points, lines and faces render from supplied coordinates and projection; the host owns selection and camera interaction. The renderer filters invalid positions and unsupported primitive types; schema validation is a separate boundary. |
| `selectionHighlight` | Declared focus rules resolve stable target IDs; missing targets clear or report the highlight according to contract; overlays do not mutate source geometry. |
| `validationProgram` | Structured edits preserve rule and expression shape; invalid or cyclic programs report the affected path; Preview/Apply/Save do not leave generated output stale. |
| `plot1d`, `plot2d`, `plot3d`, `table` | Normalized inputs render with declared axes, units, labels and missing-data behavior; selection and resize updates do not retain stale data or alter source values. |

The matrix names the widgets registered in the current shared catalog. For each
candidate, compare it with the current catalog before acceptance: additions or
contract changes require a corresponding matrix row and fixture case. Widgets
that render Graphics, tables, plots, scenes, workspace files or validation
programs use the same WID guarantees for their public inputs and actions. Their
normalized data, action and rendering details remain in the widget-specific
contracts. Include each registered category in the catalog smoke matrix; add
focused visual or interaction cases when it accepts user input or maintains
state.

## Composite interactions

Add explicit cases for interactions that cross widget and host boundaries:

| Case | Interaction and required observation |
| --- | --- |
| SWC-01 Conditional field | Change a discriminator or controlling field; dependent widget visibility, value and validation agree; hidden optional data follows its declared preservation policy. |
| SWC-02 Reference refresh | Edit a reference while its source collection is added, removed or reordered; choices refresh by stable ID and an unavailable saved ID is preserved and explained. |
| SWC-03 Collection lifecycle | Add, edit, reorder and remove rows containing at least two widget types; verify stable identity, order, nested values and exact saved JSON. |
| SWC-04 Invalid then repair | Enter an invalid value, verify no partial save and a field-specific diagnostic, repair it, Save and reopen, and verify the repair plus unrelated values. |
| SWC-05 Context switch | Start an edit, switch selection or document to another target with the same path/ID, then commit; old state must be canceled or rejected and neither target may receive the wrong value. |
| SWC-06 Optional default | Open an absent optional field with a displayed default, validate and Save without editing; confirm absence remains. Activate/edit it, Save/reopen, then explicitly clear and confirm the declared removal behavior. |
| SWC-07 Keyboard flow | Complete representative scalar, collection and dialog edits without a pointer; verify accessible names, focus after each action, Escape cancellation and Enter/commit behavior. |
| SWC-08 Repeated lifecycle | Repeat open, selection, edit, close and reopen across multiple documents; confirm no duplicate actions, stale options or prior-document values. |

## Case authoring

For each widget, write the expected value and visible state before running the
case. Start from the smallest valid schema/project pair that reaches the
behavior. Create focused variants by changing one value or state at a time:
absent, defaulted, valid, invalid, boundary, empty collection and populated
collection as supported. Add one unrelated supported metadata member to detect
loss during serialization. Record the exact bound path and expected complete
document diff. Use generated combinations only for combinations declared valid;
also exercise documented rejection cases.

A widget case is complete only when it has (1) a focused contract test for
repeatable value/state rules where useful, and (2) a registered-host replay for
visible behavior, draft routing and persistence. Focused tests diagnose; host
replay establishes the user-facing contract. Record non-applicable states with
the widget contract clause and reason.

## Acceptance across both uses

**WID-09 Editor consumption.** For every shared widget selected by the Schema
Editor's interpreter or used by one of its supported authoring surfaces, record
the declaring path or host integration, widget identity and version, supplied
value and context, permitted actions, and expected draft effect. Exercise the
widget in a schema-document session, including Save/reopen when it edits data.
Map each use to a case and the widget's own contract. A working task fixture
does not by itself establish the Method Editor's specific binding.

**WID-10 Method authoring and replay.** For every registered widget that
can be selected or bound by a method definition, include a neutral fixture
schema declaring a supported binding and a task or normalized input that
reaches it. Author or inspect the binding through the Method Editor, validate
and save the schema, open the fixture through the supported host, and exercise
the widget's own matrix cases. Check its declared configuration, host-supplied
inputs, visible output and, when editable, the exact draft and saved value.
Include widgets not selected by the Method Editor's self-interpreting schema.

**WID-11 Catalog coverage.** At acceptance freeze, enumerate the shared catalog
for the candidate and map each public widget ID and declared interface to its
contract, applicable fixture, focused checks, host replay and evidence status.
Record a reason for an inapplicable surface; a missing contract or untested
supported interface is pending. Changes to a widget or its public interface
require rerunning affected editor and application-fixture cases. A catalog entry
or successful schema validation alone does not establish widget behavior.

Use fixture methods with deliberately different model shapes and generic
providers so that hard-coded field names or a particular method's data do
not satisfy the cases by accident. A pass provides evidence for the documented
interfaces and exercised combinations; a future method must still check its
own declarations, provider data and integrations.

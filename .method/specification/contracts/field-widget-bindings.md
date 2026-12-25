# Field widget binding contract

Field widget declarations belong on the method's schema field in the
`fullmeta-ui-behavior/1` envelope, target `field`, context `projectEditing`.
The field's JSON Schema controls value type and constraints. The selected widget
and its `payload.widget.settings` control supported interaction. The field
`title` supplies the caption. See the [annotation format](../../docs/ui-annotation-language.md)
and the individual versioned schemas in the [widget interface index](widget-reference-index.md)
for exact accepted settings. Unknown or invalid settings are diagnosed by the
applicable contract; they must not cause unrelated field annotations to be lost.

## Widget-specific binding and case obligations

| Widget | Schema settings to resolve | Required method-neutral behavior |
| --- | --- | --- |
| `valueControl` | Optional toggle, sibling visibility, placeholder, multiline, choice labels/source and on-change action. | Render declared primitive type and eligible choices. A multiline text edit preserves newlines; hidden or disabled state follows the declared condition. Apply an optional toggle only to its bound value. |
| `quantity` | Hidden/optional toggle, `createWithProperties`, `clearWithProperties`, readonly unit, unit group and default unit. | Edit expression and compatible unit separately; create and clear the declared sibling properties together when configured. A displayed default must follow the shared absence/persistence contract. |
| `quantityVector` | Component labels or provider source, unit and value settings in its schema. | Resolve ordered component descriptors and render each quantity under its associated label/unit. A component edit cannot change neighboring components. Fixed and provider-driven configurations are distinct cases. |
| `referenceSelector` | Reference declaration and selector settings, including maximum visible options and empty message. | Show host-provided `{value,label,description?}` options and preserve stored identity. Empty, filtered and unavailable selections are distinguishable. Eligibility comes from the host's declared filter/provider. |
| `dynamicPropertySet` | Provider `source`, group label and empty message. | Render schema fields and provider descriptors keyed by stable property key using the ordinary field renderer; provider refresh is not an instruction to erase saved properties. A provider exception is caught at the widget boundary and shown as an accessible inline error while the editor remains usable. |
| `keyedChoiceMatrix` | Choice source/key, value-map property, optional omitted value, conditional choice sets, labels, limits and messages. | Bind each choice to its source key. Omitted values are represented by absent map entries when so configured; choice/source reorder does not reassign values to a different key. |
| `repeatableChoiceTable` | Choice source/value, assignments, uniqueness key, generated identity, defaults, sibling mirrors, limits and labels. | Add/change/remove/reorder rows with stable identities. Exclude or reject duplicate choices as declared and keep configured sibling mirrors synchronized in row order. |
| `relatedFields` | Declared sibling field relationships in `siblings`. | Show and update only the declared related fields and preserve absent optional siblings unless the configured action explicitly creates them. |
| `scan` | Choice source and value property; row choice/values, source expression/unit and range start/end/count property names; labels. | Resolve a choice and its linear or explicit value mode using the declared row schema. The selected mode and each endpoint's stored unit remain associated with their own values. |
| `scanTable` | Labels and the array item schema selecting `scan`. | Delegate row content to the configured scan renderer; the table owns row insertion, removal and order, subject to declared collection limits. |
| `tabularSliceSelector` | Data source, table/owner IDs, selection mode, varying column, fixed-value and unit properties, default/label/message settings. | Resolve normalized table columns and values. `slice` selects a varying column plus fixed values; `fixed` selects fixed values. Store only declared owner fields and report an unavailable saved selection without silently rewriting it. |
| `tree` | Tree descriptors, child paths, action menus, insertions, targets, labels and visibility. | Task the declared tree and route actions to the selected canonical target. Display groups do not create data paths. Preserve IDs and references according to the action's declared policy. |

## Required schema and replay checks

For every binding above, Level 1 must inspect the saved envelope, target path,
settings, value schema and registered provider interface. Level 2 must perform
the matching WA case in the [widget matrix](widget-acceptance.md), checking
visible state, action target, full task diff, Save and reopen. Include an
editor-owned use when the Method Editor uses that widget. If a widget's own
settings schema omits interaction or error semantics, record the missing clause
as pending instead of inferring a complete implementation contract from its
name or configuration fields.

## Field command and display details

**FW-01 Primitive.** A field change reports the canonical path, value, raw input
and value type to the host's `field.change` route. Keep invalid numeric text as a
repairable draft; do not turn it into a different valid number. A schema `const`
or readonly value is displayed without an editable control. A host-declared generated identity uses
the automatic/read-only presentation. An ordinary editable field must not become
readonly solely because its key is `id`. A repeatable-choice table's declared
`generatedIdProperty` protects that immediate row property; other generated
identities require a read-only schema or presentation declaration. A one-value
discriminator at a `type` path is not shown as an editable selection. A multiline field keeps its exact text.
Enum selections must preserve the original declared JSON value and type,
including booleans and null. Distinct values with the same display text, such
as number `1` and string `"1"`, must remain distinguishable. Option identity
must not be inferred from the current value's type or a stringified HTML value.
See the [implementation comparison](../../evidence/implementation-comparison.md)
for the repaired coercion defect and current acceptance evidence.
The visible label can differ from the option's value. Schema/host validation and
the final saved result must be checked separately.

**FW-01a Primitive and array fidelity.** Available controls are selected from
the declared schema and explicit host policy, including an absent optional
value. A text value, boolean, finite number, integer and null retain their JSON
type. An enum option resolves to the original typed JSON value, not a value
inferred from a prior selection or a stringified HTML option. Values such as
number 1 and string "1" remain distinguishable. Unknown saved choices are
reported and preserved until explicitly repaired. A numeric edit keeps invalid
raw input available for correction without writing it as a valid number; integer
constraints and bounds are enforced by the host before commit.

If the control supports a primitive array, it must preserve each element's type,
order and exact string contents, including commas, whitespace and empty strings.
If its input method cannot represent an array unambiguously, present another
safe editor or report that it cannot edit the value; opening and saving must
not coerce it. The current comma-joined primitive-array display and its type
choice do not establish such fidelity. The host validates any on-change action
and uses the same bound target and transaction as the value edit.

**FW-02 Quantity and vector.** Quantity expression and unit commands target
`[...fieldPath,"expression"]` and `[...fieldPath,"unit"]` respectively.
Unit choices come from the host's declared compatible units. A readonly quantity
or readonly unit presents the unit as text. A vector renders each entry through
the normal field renderer at `[...fieldPath,index]`; use configured labels,
provider labels/symbols, or the one-based index as a fallback. A unit-readonly
vector passes that behavior to its item quantity renderer.

**FW-02a Quantity presence and units.** The quantity widget displays an
expression string and a unit. For an absent unit, display the configured default
unit, otherwise `1`; display alone must not write it. Resolve allowed units
from the host's unit-choice service, otherwise the unit schema enum, otherwise
the host's default list; filter by the host's compatibility service when
provided. A stored unit that is unavailable must be visible and diagnosable,
not silently converted by opening the editor. Changing the expression must not
change the unit; changing the unit must not reinterpret or change the expression.
The host validates, applies and saves each command.

The host owns the optional presence toggle and companion properties. On
activation, initialize the field from its schema default if supplied. Initialize
only absent properties named by `createWithProperties`; preserve already
present companion values. On clearing, remove the bound field and properties
named by `clearWithProperties`, falling back to `createWithProperties` only
when the former setting is absent. Apply those changes as one draft transaction,
and leave unrelated siblings untouched.

**FW-02b Quantity vector initialization.** Explicit component labels take
precedence over provider labels; provider labels precede provider symbols and a
one-based index is the final fallback. Provider descriptors are positional and
must not reorder persisted entries. For optional activation, an explicit schema
default takes precedence; absent that, a source-backed host may construct one
entry per descriptor, with empty expression and the descriptor unit or `1`.
Presenting an absent vector does not activate it. An item edit targets only that
index; readonly units prohibit unit writes. If a provider is missing or fails,
report the state and preserve stored entries and their units rather than replacing
them with an empty vector.

**FW-03 References.** Array-valued references use a multiple selector and emit
an array of selected strings; scalar references emit one string. The host
supplies options with string `value` and nonempty `label`. Multi-select omits
an empty option and bounds its visible size through the supported setting.
Readonly controls cannot commit. The host's reference resolver must retain an
unavailable saved identity as a visible or diagnosable option; rendering alone
does not infer eligible records.

**FW-04 Composed fields.** Dynamic property descriptors contain a nonempty key
and schema; each field targets `[...ownerPath,key]`, and its default is a hint
when the member is absent. Related fields resolve their configured sibling paths
against the root model and render them at those exact paths. Neither component
may materialize a displayed default solely by opening the view.

**FW-03a Reference option resolution.** Explicitly supplied options take
precedence over reference options requested from the host. A valid option has a
string value, a nonempty label and an optional description. Multiple selection
applies when the value or schema is an array and emits an array of selected
string values; the empty option is excluded. Scalar selection emits one string.
The multiple control shows between two and the configured maximum visible rows
(default six). Its visible options must uniquely identify values; duplicate or
malformed provider entries must not silently redirect a selection. With no
usable choices, show the configured empty message or the default. An unavailable
saved value must remain visible or have an accessible diagnostic; neither the
component nor host may silently clear it. Readonly and disabled states reject
writes. Option refresh is display input, not a task edit.

**FW-04a Dynamic and related fields.** A dynamic-property host supplies
ordered descriptors keyed by nonempty property name and carrying an object
schema, optional label and optional default hint. Render ordinary object fields
once, excluding descriptor keys, then render each dynamic field in descriptor
order at its exact owner-relative key. Explicit stored values override hints;
missing values can display hints but are not written until the user edits or
activates them. Duplicate descriptor keys are a provider error: do not render
ambiguous controls or modify data. Empty and failed provider results are
observable, and previously saved fields are preserved. The current component
filters malformed descriptors but does not itself report duplicate keys or catch
provider failures; a host must provide the missing error handling.

Related fields render the bound object and each resolvable configured sibling
in declaration order. Each sibling path is resolved against the root, not
against the bound object's path. A missing sibling may render through an empty
view, but opening it must not create it. Editing one sibling writes its declared
path only. Missing schema paths or unavailable siblings need an observable
explanation, rather than a silent data change. The current component skips a
sibling whose schema cannot be resolved; host feedback remains to be verified.

**FW-05 Keyed matrix.** Keys already stored in a row but missing from the
current source remain visible as missing choices. Changing a keyed value writes
only the selected row/key; choosing the configured omitted value removes that
key. Adding a row selects an unused combination within the configured limit;
no source choices, no unused combination and maximum count produce their
respective disabled or error states. A row reorder retains the mappings by key.

**FW-05a Keyed matrix transitions.** The source is an ordered record list; the
configured key property identifies a column and the configured value-map property
holds each row's assignments. The map value schema's enum defines the allowed
values. When a choice set is configured for the current controlling property,
use its intersection with the declared enum, in configured order; otherwise use
the declared enum. The configured omitted value represents an absent map entry,
not a stored copy of that value. A saved key absent from the source remains
visible and is not erased by opening, reordering the source, or saving untouched.

For Add, reject when readonly, at the effective maximum, the source is empty,
the omitted value is unavailable, or no unused combination can be found within
the configured search limit. Compare combinations by sorted key/value map rather
than object member order. For the first row only, if a configured initial choice
is allowed and not omitted, try that value for the first source key; otherwise
try combinations in source-key order, with the first key varying fastest and
the first allowed choice as digit zero. Insert the first unused map and omit its
omitted-value entries. Existing row identity and data remain unchanged. The host
owns Save and applies removal and ordering against the effective collection
limits. A change must select an allowed choice for that key, retain the key's
identity across source reorder, and reject duplicate maps when row uniqueness is
declared. Disable or explain unavailable actions accessibly.

The current reducer uses this bounded enumeration for Add but accepts change
values without checking the allowed set or duplicate maps. The current Add
presentation also checks UI maximum without the schema maximum and does not
precompute search exhaustion; see [implementation evidence](../../evidence/implementation-comparison.md).
The acceptance requirements remain intended behavior, and these differences
must not be reported as passes without a host-level replay.

**FW-06 Slice selection.** The selector resolves a table whose configured table
ID matches the owner ID. The owner carries the varying-column property and fixed
values property as configured. A fixed-value edit accepts only a finite sampled
value from a parameter column. In slice mode the varying column is removed from
the fixed filter and its configured unit property is updated from that column.
Invalid table/selection or an unavailable value leaves the owner unchanged and
reports the error. Display-unit formatting must not change the stored raw value.

**FW-06a Table selection and adjustment.** The host supplies normalized tables.
The selector matches the owner to a table using the configured identity
properties, defaulting both to id. Parameter-role columns supply selectable
axes and sampled raw numeric values; displayScale affects labels only. Slice
mode chooses one varying column and stores fixed filters for all other parameter
columns; fixed mode stores filters for every parameter and has no varying
selector. The configured owner property names identify the only writable fields.
A change to a varying axis removes that axis from fixed filters and updates the
configured unit from the new column; other required defaults are selected from
an observed compatible tuple. Readonly, invalid table or invalid explicit
selection rejects the action without writing the owner.

A saved axis or filter absent from refreshed data must be presented as an
adjustment or error without mutation on open. If a later explicit edit would
also reset or remove a saved selection, disclose those additional changes and
allow cancellation before writing them; unrelated owner data remains intact.
The current selector resolves unavailable choices using reset policy and can
commit the resolved filter set on a subsequent edit. The host's disclosure and
cancel behavior must be verified rather than assumed.

**FW-07 Repeatable choice rows.** Resolve choice records from the declared
source. The selected value property defaults to `id`; the uniqueness property
uses the declared `uniqueBy`, otherwise the configured assignment or choice
property. Each row's selector retains its own current choice and excludes
choices used by other rows. Readonly locks the row and actions. Add is disabled
when no unused source choice exists or the maximum is reached; removal is
disabled at the configured minimum. Movement appears when collection ordering is
allowed. Actions identify the collection path and row to the shared host; the
reducer owns the resulting draft transaction and configured mirror updates.

**FW-07a Repeatable choice transitions.** The choice source supplies ordered
records. `choiceValueProperty` selects their identity, defaulting to `id`.
For object rows, `uniqueBy` identifies the row member containing that identity;
when omitted it is the target of the assignment from the identity property,
if any, otherwise the identity property itself. For primitive rows the row
value is the identity. Comparison must distinguish JSON types and an absent
identity must not be treated as an available choice. A row selector shows its
current choice and excludes identities in use by other rows. If the saved choice
is unavailable, show its value and an accessible explanation without changing
it on open; allow the user to select an available replacement.

Add chooses the first eligible source record in source order. For an object row,
copy `rowDefaults`, copy each declared `choiceAssignments` source property to
its target, and set the unique member to the selected identity. If configured,
generate a unique ID from the template or prefix and preserve that ID when the
choice changes or the row moves. For a primitive row, store the selected identity.
Changing an object-row choice replaces the choice-derived assignments and unique
member, preserving its generated ID and other unrelated row members. Duplicate,
missing and unavailable choices are rejected without changing the draft. Add,
remove and adjacent moves respect readonly, configured limits and ordering
availability. Every successful change updates each configured sibling mirror to
the source member of each row in the new order, in the same draft transaction;
failed or unavailable actions leave both rows and mirrors unchanged. The host
owns Apply and Save and does not persist an untouched display state.

This is the intended shared-widget contract, including primitive rows and typed
identity. Current rendering and reducers do not yet meet all of it; see the
[implementation comparison](../../evidence/implementation-comparison.md).

**FW-08 Scan composition.** A scan resolves its row-choice and row-values keys
from the annotation and gets selectable records from the configured source.
Other rows' choices are excluded while the row's own current choice stays
available. The item schema defines value modes. Explicit mode renders ordered
quantity expressions with their own units and add/remove/move actions subject
to the item array limits. Linear mode renders each endpoint's expression and
that endpoint's unit plus the declared count field. A missing endpoint unit may
use the resolved source/fallback unit for display. The scan table delegates
each row to the scan renderer, adds/removes/reorders rows through host commands,
and disables Add when no unused choice or capacity exists.
When switching modes, the current implementation constructs a new values object.
Explicit-to-linear uses the first and last explicit quantities as endpoints and
uses the previous count or quantity count subject to the target minimum; any
intermediate explicit entries are not stored in the new linear object. In the
opposite direction the available endpoint quantities become the explicit list.
If no quantity is available, initialization uses the resolved fallback. This is
a conversion on an explicit mode action, not a reversible preservation of the
previous mode's complete payload.

**FW-08a Loss-aware scan conversion.** When a mode conversion would discard
stored information, the shared widget/host must identify the affected scan and
explain which values or metadata will be lost before changing the draft. Offer
an explicit continue and cancel. Cancel leaves mode, quantities, units, count,
other row properties, draft and saved task unchanged. Continue performs the
documented conversion on that row only. The confirmation must remain tied to
the document revision and row identity; a target change makes it stale. Conversion
that retains all data may proceed without this warning. A subsequent Save uses
the ordinary host transaction. This is an intended robustness requirement; the
current mode reducer replaces the payload directly, and the current scan
component dispatches the mode action without presenting that warning itself.
The host's actual behavior must be tested separately.

**FW-08b Scan table rows.** The table resolves each item schema and the scan
settings on that item. Item labels override table labels for the same setting;
other table labels remain available. Add chooses the first source record not
already used by a row, respecting typed identity and the schema maximum. It
creates the configured row choice and value members, selecting the first
explicit-array mode when available, otherwise the first declared mode. With no
explicit quantities, initialize from the source expression and unit, defaulting
each to "1" when absent. An undeclared usable mode, empty/exhausted choice
source or maximum blocks Add without changing the collection. Remove observes
minimum; move exchanges adjacent rows when ordering is permitted. Existing row
values, identities and unrelated members survive a change to another row.
Readonly blocks row and value edits. Each row's scan actions address that row,
not another row after reorder or selection change.

A mode's discriminator key must follow its declaration, including a key other
than `type`. The current scan helper discovers an arbitrary constant-property
key, but its mode-change and rendering paths also read `values.type`; the
non-type discriminator case therefore needs host replay and may be a current
gap. Current choice matching also stringifies values, so identities that differ
only by JSON type require explicit verification. Lossy conversions use FW-08a.

**FW-09 Selection state.** A tabular slice selector identifies its owner from
the field's parent path and asks the host for normalized tables. A missing table
shows the configured empty message; a table error is shown as an alert. Its
parameter columns supply the available varying column and fixed sampled values.
In fixed mode it does not present a varying-column selector. In slice mode the
varying selector presents parameter columns and fixed selectors omit the
varying one. A repaired/adjusted selection must be surfaced; a display value is
not written until a supported user action commits it.

**FW-10 Tree projection and interaction.** The tree projection is derived
from a model and declared descriptor without mutating either. Its presentation
state records selected ID/path, focused ID and expanded states separately from
the model. Closed lazy branches do not populate children until projected again
expanded. A presentation heading is not a model member. A collection item uses
its nonempty string ID when available, otherwise its symbol or path; duplicate
identities produce diagnostics and path-based disambiguation. Reordering items
with unique IDs retains their identity and selection while their source paths
change. Ambiguous duplicate identities must not silently redirect an edit.

Selectable items and toggles expose names and keyboard access. Up/Down move
among visible enabled buttons; Home/End move to the first/last; Right expands a
collapsed group or advances, and Left collapses an expanded group or moves to
its parent. Inline rename starts with focus and selected text; Enter commits,
Escape cancels, blur requests commit, and an error retains editable text. The
host decides whether a rename or other model edit is allowed and how it saves.
Read-only source declarations remain visible and cannot invoke editing actions.
For task records, `enabled: false` disables selection unless the descriptor
that creates the item sets `selectDisabledItems: true`. With an `objectProperties`
descriptor, place the setting on that descriptor, not only on an enclosing
`objectRoot`. The disabled item remains visible and must expose an accessible
reason. A schema that allows users to change that record's enabled state must
opt into selecting disabled items on the item-producing descriptor so the
value can be repaired through its normal Settings control.
Select and toggle emit the node ID and source path through the widget command
boundary; expansion and focus alone never persist model changes.

The current public Tree wrapper passes a callbacks object to SchemaTree, while
SchemaTree declares individual callback props. The current wrapper therefore
does not by itself connect those select/toggle handlers; a particular host may
provide individual callbacks separately. Tree replay must verify actual command
delivery rather than inferring it from projection or markup. See
[implementation evidence](../../evidence/implementation-comparison.md).

Level 1 confirms each binding, path and setting, including a negative case.
Level 2 invokes the visible control and verifies the emitted command, selected
host target, draft and saved/reopened data. These are independent obligations:
an implementation gap is a failed or pending case, not a reason to weaken the
required type or preservation behavior.

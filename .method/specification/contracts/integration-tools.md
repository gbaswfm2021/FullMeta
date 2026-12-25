# Integration and remaining authoring tools

All candidate tools in this contract use the shared Preview, Apply, stale-source,
validation and Save boundaries in [authoring](authoring.md). They edit the
opened schema document; a saved declaration alone does not create a method
provider, executable or runtime route implementation.

## Widget and collection authoring

**IT-01 Bulk widget settings.** Select a field scope, optionally filter field
paths, and choose registered field widgets and their settings. Specialized
profiles use their supported controls; a widget without one uses structured
settings. **Guess widgets and review additions** skips already assigned widgets,
schema condition checks and root metadata, creates empty settings for proposed
widgets and leaves schema defaults untouched. Existing settings load for edit.
The import has five tab-separated columns: field JSON Pointer, widget ID or
blank, `set`/`remove`, setting JSON Pointer, and JSON value. Setting paths are
relative to widget settings; `#` selects the settings object. Load overlays rows;
Replace resets the selected target's staged rows before overlay; Clear discards
the batch. A malformed row or changed target rejects the candidate without
partial method. Preserve other field presentation and extension metadata.

**IT-01a Widget guessing and setting paths.** For each eligible unassigned
schema declaration, guessing first chooses referenceSelector for a non-key
model reference on a non-object, non-array field; then quantityVector for an
array whose item declarations provide quantity evidence; then quantity for a
non-array declaration with quantity evidence; then valueControl for a supported
non-null scalar or scalar enum/const. Quantity evidence includes a quantity
widget, quantity-validation annotation, or resolved object properties named
expression and unit. A tuple vector needs at least two quantity item schemas;
where minItems is present it must be at least two. Local references are followed
up to 16 hops with cycle protection. A guess proposes empty settings; it does
not infer units, defaults or providers, or guarantee required settings exist.
Conditions beneath if/not and the designated root metadata fields are excluded.

Choosing a different widget replaces its widget settings with an empty object;
choosing the same widget keeps them. Removing a widget removes that payload
member while preserving other field behavior. Settings import paths address the
settings object: `#` set replaces it with an object and remove empties it.
Within an array, set at length or at `-` appends, remove shifts later items,
and an index beyond length rejects set. Removing a missing path is a no-op;
reserved prototype keys and crossing a scalar on set are rejected. Unloaded,
malformed or invalid rows block candidate method.

**IT-02 Bulk collection actions.** Select an object declaration and inspect
collection field, Move, Move group, Item schema, Scope and On insert. Expanded
rows support adding, duplicating and removing insertion effects. Effect fields
include operation, scope, target/value paths, optional create-target flag and
reference/related-collection settings. Pasted TSV columns are operation, scope,
target path, value path, optional create target and optional reference key;
paths use dotted keys. Generated-owned rows are read-only. Preserve unknown
settings and existing effect data that were not explicitly edited. Reject
unloaded or malformed batch text before applying any row.

**IT-02a Insertion policy and native execution.** The editor's effect form
retains the existing effect as a base and changes only edited controls, including
unknown fields. An effect requires a nonempty operation, target path and value
path. Each edited related match requires both the record path and the target
parent path. Dotted form paths split into trimmed nonempty segments; they cannot
encode a literal dot in one key. TSV import accepts four to six columns:
operation, scope, target path, value path, optional create and optional reference
property. Create accepts true or false; malformed rows do not partially load.
Removing all effects removes onInsert; disabling Move removes only move, retaining
unrelated edit settings. A move enabled with no group, item schema or scope is
rejected by the form. Selecting a different object declaration changes the
visible rows without discarding staged edits for other declarations.

The current native insertion executor supports the operation `appendUnique`.
It obtains the first value addressed relative to the newly inserted item, then
resolves the effect scope and expands targetPath, including `*` over collection
members. Scope root or model means the document root; another name selects the
nearest enclosing matching editing scope, or errors if missing. For each matched
target, append the value only if an equal value is not already present. A missing
final target is created only if create is true, its declared schema is an array,
and its parent is an object; otherwise a missing or non-array target has no
append. Missing inserted value and unsupported operations are errors. An optional
requireValidReference property gates the effect: the inserted reference must
resolve to an eligible declared target or that effect is skipped. Optional
related matches further gate each target. Match values are resolved from a
related record and compared with the target parent or explicitly scoped value;
all declared match conditions must hold for one related record.

The editor stores author-entered operation and scope as text; saving that text
alone does not prove that a runtime supports or executes it. Task acceptance
must use the actual registered native operation and declared host route, not a
simulated UI update. A schema-level Preview cannot establish the task effect.

## Definition and tree tools

**IT-03 Local definitions.** Require at least one discoverable `$defs` owner.
Start with no rows. The existing-definition selector and **Load existing
definition** append a row for its selected owner/key, with the current shape and
flattened typed path/type/value rows. New rows identify owner path, key, whether
the definition already exists, shape and typed facts. Supported shapes include
a generic schema, object, string, number, integer, boolean, null, array, union and
boolean schema. The initial new-row template is an object definition with type
and properties facts. Loading the same definition twice makes a duplicate edit,
which Preview rejects.

For a boolean schema shape the candidate is the selected boolean. For any other
shape the submitted typed rows reconstruct the entire selected definition from
an empty object; the shape name alone does not populate or validate those rows.
Retain all loaded rows needed to preserve facts. Unsubmitted definitions remain
unchanged. Row paths are relative, nonempty and slash-separated, using ~0 and
~1 escapes. Rows can contain text, escaped text, reference text, finite number,
boolean, null, object and array. Arrays use contiguous zero-based positions;
duplicate paths, incompatible parent values and malformed typed rows reject the
batch. An implicitly created parent is an array when the next path segment is a
canonical nonnegative integer, so explicitly create an object parent when a
numeric key is intended. Reject invalid owners, duplicate/conflicting keys,
stale existing definitions and protected generated declarations before Apply.

**IT-04 Copy reusable definitions.** Choose a discovered source owner, one or
more definition keys and one or more discovered sibling target owner paths.
Sibling owners have the same nonempty parent path and equal path length; the
source itself is not a target. The initial key and target lists are empty.
**Remap relative references** starts enabled; **Adapt owner constants** starts
disabled. Copy each selected source definition only where the target key is
absent. Existing target definitions are skipped unchanged and Preview reports
created and skipped paths. If all selected definitions already exist, reject the
candidate instead of reporting an empty successful copy.

With remapping enabled, recursively replace the source owner pointer prefix
followed by a slash in `$ref` strings with the target owner pointer prefix;
other references remain unchanged. With constant adaptation enabled, recursively
replace any `const` value equal to the source owner's final path segment with
the target owner's final segment. This applies throughout the copied definition,
not just to a named owner field. With either option off, retain that class of
source values. Reject missing definitions, stale or nonsibling owners, and a
new target under generated ownership. An error in any selected copy rejects the
whole candidate; no earlier copy is applied. Save remains separate.

**IT-05 Generated field overlays.** Require a discoverable generated property
field. Rows select Generated field, `set`/`remove`, nonempty relative path,
fact type and value. Start with no rows. An owner of the whole field is split
in the candidate into separate generated-ownership records for each existing
direct keyword, retaining the original owner; this permits new unowned overlay
keywords while protecting all original generated keywords. If ownership is
already recorded on descendants, keep it and edit only nonoverlapping paths.
A field inside a different generated fragment, overlapping whole-field and
child ownership, missing/empty ownership or a core generated keyword target
rejects the candidate. Validate every row before committing any change. Preserve
the generated values, owner metadata and unmentioned overlay facts; Preview and
Apply handle the ownership split together with the overlay, and Save is separate.

**IT-06 Tree annotations.** Require a tree node. Rows select node, field, type
(`text`, `boolean`, `number`, `null`, `unset`, `svg`) and value. The read-only
current-tree metadata view shows existing facts. Update only selected labels,
links, visibility or icons and preserve unmentioned metadata. Invalid targets
and malformed typed values reject the candidate.

**IT-06a Tree annotation rows.** Tree nodes are identified by zero-based child
positions such as `0` and `0/1`; each position descends into that node's
children. Rows select node, field, type and value. Supported fields are title,
collection, scope, itemClass, disabledClass, heading, visibleWhen.source,
visibleWhen.path, visibleWhen.equals, visibleWhen.notEquals, visibleWhen.exists
and icon. Title, collection, scope, classes, visibility source and path require
nonblank text; heading and exists require boolean true/false; equals and
notEquals accept text, boolean, finite number or null. Unset removes the selected
fact. Visibility path splits slash-separated nonempty keys; it is not a JSON
Pointer or an escaped literal-key format.

An icon row accepts nonblank inline SVG text that begins with an SVG element and
ends with its closing tag; the current authoring check rejects script elements
and inline event-handler attributes. This syntax check is not a general SVG
sanitization guarantee. The icon is stored in the node's presentation behavior.
Unsetting the final visibleWhen member removes its empty container. Unsetting
the last icon removes an empty presentation; if its payload then has no other
members, the current implementation removes the entire behavior envelope.
Other fields in that envelope are therefore not independently preserved in that
case; test an envelope with additional metadata before relying on preservation. Duplicate node/field rows,
unknown fields, invalid types, malformed values and stale node paths reject the
candidate without partially applying other rows. The current-tree metadata view
is read-only. Changes to structure, bindings and action menus are outside this
tool's targeted rows.

**IT-07 Nested field structure.** Select an available object or array schema
owner and edit its structured declaration. The initial owner is the selected
path or closest available ancestor, otherwise the first available owner. When
the owner is no longer available, or a change targets protected generated
content, reject the candidate. An empty owner path targets the document root;
another path targets only that subtree. Preserve all unrelated branches.

## Runtime and editor integration

**IT-08 Runtime API routes.** Edit entries under
`x-fullmeta-runtime.editorApi` with action key, route, native operation,
version, registry and handler. Selecting a known operation infers its contract
metadata and makes those fields read-only; route and registry remain explicit.
The explicit legacy option exposes contract shape, method, content types, entry,
protocol and schema operation. Advanced controls expose input/output labels,
projection, sorting, cancellation and completion metadata. Add/remove routes
through the dialog and retain compact source and untouched explicit facts.
Unsupported versions and conflicting inferred metadata reject Preview. Registering
a route is distinct from installing or executing its provider.

**IT-08a Runtime route rows.** The dialog initially loads each existing
`x-fullmeta-runtime.editorApi` entry in order. Add creates a draft named
`newActionN`; Remove removes the selected row from the candidate. Existing
unchanged route values are preserved, including route-only strings and unknown
fields. The root runtime must be an object, and editorApi, if present, must be
an object. Every resulting action key is unique, begins with a letter, and
otherwise uses letters, digits, underscore, dot or hyphen. The route is an
`/api/` path with letters, digits, slash, underscore or hyphen.

A legacy route-only row stores just that route string. A detailed row requires
at least one unique GET/POST/PUT/PATCH/DELETE method, a registered-handler-shaped
name and nonblank input/output content types. Input and output label rows require
nonblank key and label; projection rows require nonblank unique keys and paths.
Sort direction, if specified, is true or false. When an external registry is
provided, use exactly one entry or an entries list of at least two distinct
names. Cancellation requires both entry and run-ID pointer. Environment rows
require a name and either a header source with header name or storage source
with storage location. Completion validation requires event type and output
files pointer; optional minimum bytes is a nonnegative integer. Incomplete
external details without a registry are rejected.

Selecting a supported native operation sets detailed shape, its supported
version, default transport metadata and entry/protocol; the operation-bound
metadata is shown as inferred and must agree with the native descriptor. The
route and registry remain author-entered. Do not combine operationContract with
schemaOperation. On writing a compact operation-bound row, omit inferred defaults
that were absent from the original source; preserve explicitly supplied values
and unrelated existing facts. A candidate is checked against the authoritative
operation contract and generated-ownership guard before Apply. An unchanged
unsupported existing binding is displayed for repair; it is not evidence that
its runtime operation can execute.

**IT-09 Editor widget.** Load widget catalogs relative to the open schema and
offer catalog entries with an editor interface in **Editor component**, plus
**Use platform default**. Show editable **Editor options** and the selected
component's supported options. Load the saved `x-fullmeta-ui-editor.widget` and
options as the initial draft. Choosing the same saved component retains its
saved options, including unknown keys; choosing a different component starts
with empty options. Preview checks the component and options against the loaded
catalog. Apply stores `x-fullmeta-ui-editor` with the selected widget and
nonempty options, or removes that declaration when the platform default is
chosen. If the document changes while catalogs load, or the dialog is closed
before loading finishes, reject the stale load. Save remains separate.

**IT-11 Task integration.** Task integration is a separate surface and presents
storage, runtime resources/creation, default graphics scene, catalogs,
external executable registry, result adapters, compatibility, capability facts,
graphics widgets and validation boundaries. Applicable embedded profile groups
present profile, field, material and annotation rows. Catalog loading lists
registered widgets; **Use catalog Graphics widget** is enabled only for an
available graphics entry. A method ID must be declared before opening
these controls. A newer form edit invalidates an earlier asynchronous catalog
load. Preview validates selected bindings and preserves unrelated schema facts.
Task creation readiness and executable availability depend on the separately
registered method interfaces.

**IT-10 Schema branch audit.** Open a read-only inventory of the current schema,
show structure summary and expandable declaration, annotation, icon and rule
details, and provide **Refresh audit**. Refresh reads the active document; it
does not modify the draft. Report an unavailable or malformed document as an
error and identify the counted document. Counters are not acceptance evidence
for the correctness of individual declarations.

**IT-10a Audit counting.** Audit starts at the current schema root and follows
reachable local `#/` references with a per-reference recursion guard. It walks
object properties, array items and prefixItems, allOf/anyOf/oneOf, conditional
if/then/else/not, additionalProperties and patternProperties. It does not count
an unreachable definition merely because it exists. A logical field path uses
escaped property names and `*` for array or map members; D is the number of
distinct paths introduced by properties. DDeclarations counts distinct pairs of
logical field path and declaring schema path. A repeated logical field in two
branches counts once in D and once per distinct declaring path in DDeclarations.

T counts children recursively under the root tree descriptor, excluding its
container. U counts distinct pairs of logical field path and leaf path within
the resolved `x-fullmeta-ui-behavior` field body. Multiple values
for the same field/payload-leaf pair are retained in the detail but count once;
empty objects and arrays contribute no leaves. Physical UI keys count every
stored object key beginning `x-fullmeta-ui` during a separate recursive walk
of the entire JSON document, including unreachable declarations. V counts the
root `x-fullmeta-rules.rules` array entries, not declarative obligations or all
nested rule nodes. The detailed audit separately inventories rule objects and
other information; none of the counters establish correctness or coverage.

The visible summary labels are treeNodes, fieldPaths, fieldDeclarations,
uiBehaviorFacts, uiPhysicalKeys and validationRules. It includes the active
document label and a scope note. Expandable details show declaration branches,
logical annotations, physical UI annotation declarations, icon declarations
and rules. Opening or Refresh reads the active draft without applying or saving
it; a read error is displayed and must not mutate the document.

## Acceptance cases

For each applicable candidate-editing case, record the initial schema and
identity, exact input, Preview, draft before Save, and complete saved/reopened
document. Repeat with a changed source between Preview and Apply and confirm
stale rejection. The read-only audit case instead records its input and display
before and after Refresh.

| ID | Required declaration and replay observation |
| --- | --- |
| IT-A1 | Import two widget-setting rows and one invalid later row; verify rejection and retained prior staged rows. Correct, Preview and Apply; reopen and verify only the selected field settings changed. |
| IT-A2 | Configure collection move and two insertion effects, duplicate and remove one, then load a malformed TSV row. Verify no partial Apply; after correction, instantiate the collection in a neutral task and verify declared actions and preserved sibling data. |
| IT-A3 | Load an existing local definition, create another under a nested owner and Save/reopen. Attempt a conflicting key and a generated-owned edit; verify rejection with original definitions intact. |
| IT-A4 | Copy two definitions to two sibling owners where one target already exists. Preview identifies created and skipped entries; existing target content is unchanged and selected reference remapping is correct. |
| IT-A5 | Add a permitted generated-field annotation; reject an attempt to replace a protected core keyword. Verify all other generated facts survive reopen. |
| IT-A6 | Change one tree node title and icon through typed rows; inspect the corresponding schema/project tree, and verify unrelated metadata and stored model data are unchanged. Reject a malformed typed value. |
| IT-A7 | Edit a nested object declaration, then reopen the dialog and change its owner before Apply. Confirm stale/missing owner protection and unchanged unrelated branches. |
| IT-A8 | Bind a known native operation and registry, inspect inferred transport and metadata, Save/reopen and compare compact source. Reject an unknown version or conflicting inferred metadata before effects. Invoke only a separately supplied fixture provider when testing a route. |
| IT-A9 | Open Editor widget with a saved component and an unknown supported option; preserve it on a no-op. Select a different editor and verify empty initial options, then select platform default and verify the editor declaration is removed only on Apply/Save. Change the document during catalog loading and verify stale-load rejection. |
| IT-A10 | Open branch audit, record counts and details, change a disposable declaration and Refresh. Verify the displayed document and affected inventory update without audit itself editing the schema. |
| IT-A11 | Open task integration with a declared method ID, load a neutral widget catalog and register a graphics entry; confirm a non-graphics choice cannot use the graphics action. Reopen the schema and render its fixture scene with the selected registration. Without a method ID the controls report the prerequisite. |

| IT-A12 | Use sibling owners under properties named left and right. In left, define A with a reference to left's B and a nested const "left"; give right an existing B. Copy A and B with remapping on and constant adaptation off: right/A refers to right/B, its const remains "left", and the existing right/B is skipped unchanged. Repeat on a fresh fixture with adaptation on and verify the nested const becomes "right". Reject an all-skipped selection, missing key, nonsibling target and generated-owned new target without changing the schema. |
| IT-A13 | From IT-A12's saved copied schema, bind a neutral task to right/A. Validate values that satisfy and violate right/B, confirming the copied reference uses the target definition rather than left/B; repair and Save/reopen. Separately demonstrate the effect of adapted versus unchanged const on an appropriate fixture. |

| IT-A14 | Load a definition containing a nested object, an array and an unrelated description. Change one leaf row, Preview, Apply, Save and reopen; the other loaded facts survive. Remove the description row on a fresh copy and verify it is absent from the rebuilt definition. Explicitly create an object parent with key "0" and verify it remains an object. Duplicate paths, a sparse array, an invalid number and duplicate edits to the same definition each reject atomically. |
| IT-A15 | Reference the definition produced in IT-A14 from a neutral task schema. Validate a valid task, one violating the changed fact, and a repaired task; Save/reopen and verify the reference and unrelated task members. |

| IT-A16 | Begin with a generated property whose whole-field ownership covers type and title. Add an unowned description overlay; Preview shows ownership split into records for type and title with the same owner, plus description on the field. Apply, Save and reopen, verifying the complete registry and field. A later attempt to change type, a field with overlapping ownership, or a malformed second row rejects the full candidate. |
| IT-A17 | In a neutral task using the saved generated field, verify the original generated type constraint still rejects an incompatible value and accepts a repaired one, while the new description is displayed where supported. Opening and validating do not mutate the generated registry or task. |

| IT-A18 | On a disposable schema include an ordinary scalar, a scalar model reference, a quantity object, an array of two quantity items, an existing widget, a field under an if condition and root metadata. Invoke Guess and review additions. Verify the first four eligible unassigned declarations get valueControl, referenceSelector, quantity and quantityVector respectively, each with empty settings; existing and excluded entries stay unchanged. Configure any required settings before Preview/Apply, then Save/reopen. |
| IT-A19 | Give a selected field a widget settings array and unrelated presentation metadata. Import set at the end, append using -, and remove one item in order; verify the exact resulting array and preserved presentation. A skipped array index, scalar-crossing path, reserved key or invalid later row rejects the batch. Selecting a different widget clears old settings while selecting the same one preserves them. |
| IT-A20 | Use the saved IT-A18 schema in a neutral task. Edit a scalar and a quantity and select a reference using deterministic provider data. Check each bound task path and untouched siblings, then Save/reopen. A correct guess is not a pass until the configured widget and its provider work in replay. |

| IT-A21 | Declare an array rows whose onInsert effect is appendUnique, scope root, targetPath ["selected"], valuePath ["id"], create true. Stage it through the collection tool, including a second effect with unknown metadata; edit one visible property and verify the unknown metadata survives. A malformed second TSV row, missing required path, duplicate edited declaration or generated-owned target blocks the candidate without a partial schema change. |
| IT-A22 | Using IT-A21's saved schema and native edit route, start with rows [] and selected ["a"]. Insert {"id":"a"}: selected stays ["a"]. Insert {"id":"b"}: selected becomes ["a","b"]. On a separate valid fixture with selected absent and declared as an array, insert b and verify it is created as ["b"]. With an invalid required reference, the item insertion's effect is skipped. Check transaction outcome, entire task, Save/reopen and unrelated members. |
| IT-A23 | Declare a wildcard target and a related match with two candidate parent records, only one satisfying all conditions. Insert a value and verify only the matching target array changes. Repeat with an unsupported operation or missing valuePath and verify the native route reports failure rather than claiming a successful effect; inspect the complete transaction outcome. |

| IT-A24 | Create a disposable tree with a root child 0 and nested child 0/1, plus unrelated metadata. Set the nested title, visibility source/path/equality and a valid inline SVG icon. Preview, Apply, Save/reopen and verify the exact nested node changes while sibling nodes, bindings and action menus remain unchanged. Unset the last visibility member and icon on a fresh copy and verify empty containers are removed; also record whether non-payload envelope metadata survives, since the current implementation removes the entire envelope when its payload becomes empty. Duplicate rows, stale nodes, invalid booleans/numbers, empty path segments and SVG containing a script or inline event handler reject atomically. |
| IT-A25 | Use IT-A24's saved tree in a neutral task with matching and nonmatching visibility data. Verify the intended node title, icon and visibility, then change the controlling value and observe the declared transition without writing task data merely to render the tree. Check selecting the nested node targets its actual model path. |

| IT-A26 | Prepare a nested tree node with generated ownership on its title and compare the actual mutated path with the path submitted for generated-edit authorization. The two must identify the same node; verify an authorized edit and a disallowed neighboring edit using the full controller. Record the current nested-path mismatch and do not claim either outcome without the controller result. | Open the resulting neutral task only after a permitted schema edit. Confirm the intended nested title appears and unrelated tree nodes and task data remain unchanged. |

| IT-A27 | Use a disposable schema with a two-node tree; properties x and arr, where arr.items has property y; x has behavior payload presentation.hidden = true and widget.type = valueControl with empty settings; root x-fullmeta-rules has one rule. Refresh the audit and verify treeNodes 2, fieldPaths 3, fieldDeclarations 3, uiBehaviorFacts 2, uiPhysicalKeys 2 and validationRules 1. Add a second branch declaring x with a different hidden value: verify D remains distinct by path and the same payload leaf is not counted twice for that path. Check local reference recursion terminates and an unreachable definition changes physical UI keys if it contains one, without becoming a reachable field path. | Open a neutral task using the same schema and exercise an affected field or rule. Confirm the audit counts remain descriptive and do not change the task or themselves validate it. Record the actual task result separately. |

| IT-A28 | Start with one route-only string and one detailed route carrying unrelated metadata. Add a route-only action with a valid key and /api/ path; edit one field on the detailed row, remove another row on a separate copy, Preview/Apply/Save and compare the complete editorApi map. Duplicate action keys, a non-api path, unsupported method, incomplete cancellation pair, repeated projection keys or an invalid later row reject the whole candidate. | Open a neutral task using a separately registered fixture route. Invoke only the action bound to that route and verify its declared input/output and unchanged unrelated task data. If no provider is registered, report it as unavailable rather than claiming that authoring installed one. |
| IT-A29 | Bind a supported operation/version with its registry. Verify inferred method, handler, content types and protocol, compact source after Save/reopen and preservation of explicit unrelated facts. Reject a conflicting descriptor, unsupported version or simultaneous schemaOperation. | With a matching fixture provider installed, invoke the route and compare request, result and error handling to the descriptor. Repeat without the provider and observe a clear unavailable/failure state without inventing a successful action. |

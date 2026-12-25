# Field widget configuration and acceptance

The [field widget binding contract](field-widget-bindings.md) defines shared
behavior and the [interface index](widget-reference-index.md) links each
versioned configuration schema. This contract identifies required settings and
negative cases that must be covered for the current field-widget catalog. The
versioned schema is authoritative for the complete list of optional fields,
types, additional-property policy and bounds. The accepting implementation
must use the current envelope `fullmeta-ui-behavior/1` at the field declaration,
with target `field`, context `projectEditing`, and the widget ID in
`payload.widget.type`; do not copy legacy wrapper keys into the task value.

For every row, Level 1 authors a supported configuration, previews, applies,
saves and reopens the method definition. Then it attempts the listed invalid
configuration and records the field-specific diagnostic and unchanged source.
Level 2 opens a valid task interpreted by the saved schema, performs the
listed interaction through the registered host and checks the exact bound value,
unrelated members, draft/Save boundary and reopened task. A configuration
check alone cannot establish the field interaction.

## Primitive and quantity controls

| Widget | Level 1: declaration and invalid case | Level 2: input, action, expected effect |
| --- | --- | --- |
| `valueControl` | Primitive field and optional widget settings. For a dynamic `choiceSource`, `scope` and a nonempty `path` are required. A `hiddenWhenSiblingPropertyEquals` record requires `property` and `value`; reject a missing member. | Use a text field with multiline enabled and stored `one\ntwo`; change the second line and verify newlines remain text. Use string, numeric, boolean, null, and same-text distinct-type enum values; verify the exact selected JSON value and type after Save/reopen. Open an absent optional field and Save without activating it; it stays absent. |
| `quantity` | Configure `unitGroup`, optional toggle, `unitReadOnly`, and optional `createWithProperties`/`clearWithProperties`; their entries are nonempty names. Reject a non-array companion-property setting. | Start with `{"expression":"2","unit":"m"}` under the bound field. Edit the expression to `3` and verify the unit and unrelated fields stay unchanged. Where a companion is declared, activate/clear explicitly and inspect the declared companion effects. |
| `quantityVector` | Configure exactly one supported alternative: nonempty `componentLabels` or nonempty `componentSource`, optionally `unitReadOnly`. Reject missing/both incompatible alternatives or an empty labels array. | Supply two component descriptors with distinct labels and units and a two-item quantity array. Edit item 2; verify item 1 and order unchanged. Repeat with provider labels and readonly unit. |
| `referenceSelector` | Selector settings may include `maxVisibleOptions` from 2 to 20 and a nonempty `emptyMessage`; the host reference declaration supplies source/target. Reject 1 or 21 as the maximum. | Provide options `{value:"a",label:"Alpha"}` and `{value:"b",label:"Beta"}`. Select Beta and verify the stored value is `b`. Reopen with an unavailable saved ID, observe its diagnostic and verify opening alone does not erase it. |
| `dynamicPropertySet` | Require a nonempty provider `source`; optional `groupLabel` and `emptyMessage` are nonempty text. Reject missing/empty source. | Provider returns distinct field descriptors and normal schema controls; edit one field. Refresh with an empty or failed provider and verify previously stored values are not silently deleted. |
| `relatedFields` | Require nonempty `siblings`; each item requires a nonempty string-array `path` and may have a nonempty `label`. Reject an empty path or missing siblings. | Bind two distinct sibling paths; edit one through the composed control and verify its exact path and untouched sibling. Observe the configured behavior when an optional sibling is absent. |

## Collections, scans and trees

| Widget | Level 1: declaration and invalid case | Level 2: input, action, expected effect |
| --- | --- | --- |
| `repeatableChoiceTable` | Require `choiceSource` with scope and nonempty path. Configure `uniqueBy`, optional generated identity and sibling mirror. Reject a missing source path or unsupported scope. | Provide choices A/B and an empty row list. Add both, attempt a duplicate, reorder and remove one. Verify permitted choices, stable existing IDs, configured mirror order and minimum/maximum behavior. |
| `keyedChoiceMatrix` | Configure choice source, key property, value-map property, omitted value and any conditional choice sets according to its schema. Reject invalid source/settings types and invalid declared limits. | Provide distinct source keys A/B and a row map. Assign a non-omitted value to A, represent B with the omitted choice, then reorder sources. Verify A retains its mapping and B's omitted entry stays absent. |
| `scan` | Require `choiceSource`, `choiceValueProperty`, `rowChoiceProperty` and `rowValuesProperty`. If any range start/end/count property is declared, require all three. Reject a partial range binding. | Provide one choice and test linear and explicit-value rows. Convert three explicit quantities to linear: verify first/last become endpoints, the count follows the target rules, and the middle entry is absent from the replacement payload. Convert back and verify the resulting explicit list, rather than expecting the original middle entry to return. Check each endpoint's unit and Save/reopen. |
| `scanTable` | Bind an array with a supported item schema selecting `scan`; validate its label settings. Reject malformed label/settings values. | Add two distinct scan rows, change one, reorder, then remove one. Verify array order, row-specific labels and preserved surviving row; check empty state. |
| `tabularSliceSelector` | Require `dataSource` with scope and path plus `selectionMode` (`slice` or `fixed`). `slice` additionally requires `varyingColumnProperty`; reject a slice declaration without it. | Supply two independent columns with distinguishable values and an identified owner. In slice mode choose the varying column and one fixed value; in fixed mode select fixed values. Verify declared owner fields and unchanged raw data. A missing saved choice must be observable without silently rewriting the task on open. |
| `tree` | Define tree children, roles, paths and applicable menu targets/actions. Reject an unknown role or malformed path under the tree schema. | Open a task with two identifiable entries. Expand/select, add and reorder through declared actions, then test a protected or stale target. Verify canonical target, stable IDs and full saved task. |

## Primitive value focused replay

| Case | Level 1: declaration | Level 2: expected replay |
| --- | --- | --- |
| VC-01 Typed choices | Declare an enum with 1, "1", false, "false" and null; provide distinct labels only where the label representation can distinguish them. | Select each option in turn, Apply and Save/reopen. The stored JSON value and type match the selected option exactly. An unavailable saved value is observable and is not changed by an untouched Save. |
| VC-02 Repairable numbers | Declare integer bounds 0–10 and an optional field. | Open an absent field and Save without activating it; it remains absent. Activate and enter an invalid partial value, a decimal and an out-of-range integer. Each remains repairable or reports an error without committing invalid data. Enter 4, Apply, Save/reopen and verify a JSON number and unchanged siblings. |
| VC-03 Identity policy | Declare one ordinary editable string property named id and one explicitly generated, readonly identity. | Edit the ordinary id and verify it changes at its bound path. The generated identity cannot be changed through the control. Record any automatic readonly treatment of the ordinary id as a gap. |
| VC-04 Primitive arrays | Declare an array admitting string, number, boolean and null, and another array of strings. | Round-trip [1,"1",false,null] and strings ["a,b","", " x "] through the supported editor, checking exact types, order and characters. If no unambiguous editor is available, show that limitation and leave the values unchanged rather than silently converting them. |

## Tabular slice focused replay

Use a normalized table for owner id a with parameter columns x (unit m,
displayScale 1000) and y (unit s), and sparse rows (x,y) = (1000,1), (2000,1),
(2000,2). Retain the raw numeric values in the task.

| Case | Level 1: declaration | Level 2: expected replay |
| --- | --- | --- |
| TS-01 Slice and scaling | Declare slice mode, source and owner/table identity, varying-column, fixed-values and unit properties. Reject missing varying-column binding. | Open owner {"id":"a","axis":"x","filters":{"y":1},"unit":"m"}. Display x values using the scale, while the stored filter stays raw. Change y to 2; verify only the declared owner fields change and Save/reopen retains numeric 2 and unrelated data. |
| TS-02 Axis switch | Use TS-01 fixture. | Switch the varying axis to y. Remove y from fixed filters, choose an observed compatible x filter, and set unit to s. Verify the complete owner and that opening or changing selection does not modify source table rows. |
| TS-03 Missing selection | Start with a saved unavailable axis or filter, and a separate valid selection. | Opening shows an adjustment or error and untouched Save preserves the saved value. Attempt another edit that would also reset a saved value: disclose all additional changes, cancel, and verify no draft change. Confirm on a fresh copy and check the exact resulting filters. Record any missing disclosure as a current gap. |
| TS-04 Fixed, readonly and provider failure | Declare fixed mode and a readonly variant. | Fixed mode shows selectors for both parameter columns and writes no varying-column property. Reject a value absent from samples and readonly edits. An empty, failed or mismatched table provider gives a recoverable state and leaves the owner and task unchanged. |

## Scan table focused replay

| Case | Level 1: declaration | Level 2: expected replay |
| --- | --- | --- |
| ST-01 Add and limits | Bind a scanTable array to item scan settings with two source records a and b, one explicit value mode, and minimum 1 / maximum 2. | Begin with row a at the minimum. Add chooses b and initializes its first explicit value from b's expression and unit; a is unchanged. Add at maximum and remove at minimum are unavailable or rejected with a reason. Save/reopen the complete array. |
| ST-02 Reorder and row isolation | Use two identified rows with different choices and units. | Edit the second row, move it before the first, then remove it. Check the action's target and exact surviving row after each step. Attempt a stale action captured before reorder and verify that it cannot change a different row. |
| ST-03 Modes and typed choices | Declare a row with a non-type discriminator key and source values number 1 and text "1" where permitted by the field schema. | Exercise each mode and choice without confusing discriminator keys or typed identities. If the host does not support those valid combinations, report a gap and preserve the draft. Check conversion loss warning and cancel as in SC-01–03. |

## Scan conversion focused replay

| Case | Level 1: declaration | Level 2: expected replay |
| --- | --- | --- |
| SC-01 Loss warning and cancel | Declare one scan with explicit ordered quantities and linear range alternatives, source choice and units. Save/reopen the schema. | Start with explicit values 1 m, 3 m and 9 m. Select linear. Before the draft changes, identify the scan and warn that the middle value will be discarded. Cancel: the complete original payload, unrelated fields, saved file and dirty state remain unchanged. |
| SC-02 Confirm conversion | Use SC-01's original task. | Select linear and confirm after reviewing the warning. The range uses 1 m and 9 m as endpoints and count 3 under the declared minimum. The middle value is no longer in the range payload; other scan rows and unrelated fields remain unchanged. Apply, Save/reopen and verify the exact result. Changing back must not suggest the original middle value was restored. |
| SC-03 Stale confirmation and empty input | Declare a second independently identified scan row and a valid empty or minimally populated explicit mode. | Open the warning for row A, then change selection or document before confirming. Reject the old confirmation without editing either target. Separately convert a permitted empty input using the declared fallback; report and preserve invalid or unconvertible input rather than inventing unrelated values. |

## Tree focused replay

| Case | Level 1: declaration and projection | Level 2: expected replay |
| --- | --- | --- |
| TR-01 Lazy selection | Declare a collection tree with an expandable heading and stable item IDs a and b. Save/reopen; reject an unknown role or malformed path. | Open a task with rows a,b. The collapsed group has no populated child projection; expand and select b. Confirm the emitted toggle and select commands contain their actual node IDs and paths; no model value changes. Collapse/reopen the branch and verify selection remains associated with b. |
| TR-02 Reorder and duplicate IDs | Use the collection declaration with ordering enabled. | Move b before a through the host and reproject: b remains selected by identity and now has the first source path. On a separate copy use duplicate IDs; surface the duplicate diagnostic and prevent a stale command from editing the wrong item. Save/reopen and compare all row contents. |
| TR-03 Keyboard and rename | Declare editable rows plus a read-only source row. | Exercise Up/Down, Home/End and Left/Right among visible controls. Begin rename, type a new title and cancel with Escape; the model is unchanged. Repeat and commit with Enter; only the allowed title changes. An invalid name keeps the draft available with an error. Read-only rows cannot edit. |
| TR-04 Host boundaries | Declare a presentation heading and a collection action with a protected target. | Select/expand the heading and invoke the allowed action on a valid item; verify command target and expected task diff. Attempt the protected and stale targets; verify an accessible reason and unchanged task. Check the public widget command route as well as any host-provided callback. |

## References and composed fields focused replay

| Case | Level 1: declaration | Level 2: expected replay |
| --- | --- | --- |
| RF-01 Scalar and array reference | Declare scalar and array reference fields using the same deterministic source; configure a visible-options maximum and empty message. Reject an out-of-range maximum. | Supply a = Alpha, b = Beta and an empty option. Select b in the scalar and a/b in the array; verify exact string and ordered array values, unrelated fields, Save/reopen. The multi-select omits the empty option and obeys the visible-row bound. |
| RF-02 Refresh and unavailable selection | Use RF-01 declarations and a saved value b. | Remove b from provider results and reopen. Show b or its accessible unavailable diagnostic; opening and untouched Save retain b. Restore b, then select a explicitly and verify only the selected field changes. Repeat with a failed provider, readonly control and duplicate provider IDs; record actual host diagnostics and any gaps. |
| RF-03 Dynamic descriptors | Declare dynamicPropertySet with source and group label. Provider supplies descriptors a and b, where b has default hint 5, alongside a normal non-dynamic field c. | Start with {"a":1,"c":"keep"} and b absent. Render a, b and c once; Save untouched keeps b absent. Edit a to 2; only a changes. Explicitly edit b to 6; only then is b created. Reorder descriptors and verify values stay associated with their keys. Empty, malformed, duplicate or failed descriptor responses never delete saved fields; surface invalid responses. |
| RF-04 Related paths | Bind an object at left, with declared siblings ["right"] and ["nested","other"]. Reject an empty sibling path. | Start with left and right present, nested.other absent. Open and Save untouched: other remains absent. Edit right's field through the composed view and verify only right changes. Exercise a missing schema path and readonly sibling; verify a diagnostic or blocked edit and no accidental left/nested changes. |

## Keyed matrix focused replay

Use source records A and B with keys `a` and `b`; declare the map value enum
["off","on"] and omittedValue "off". Start with a mutable rows array. Unless a
case states otherwise, use a search limit covering all four combinations and no
initial choice. Record full schema and task, visible state, commands, draft,
saved file and reopen.

| Case | Level 1: declaration | Level 2: expected replay |
| --- | --- | --- |
| KM-01 Enumeration | Configure source, key and map properties and the enum; save/reopen the declaration. | Add four rows to an empty array. Their maps are {}, {"a":"on"}, {"b":"on"}, and {"a":"on","b":"on"}, in that order. A fifth Add is unavailable or produces the configured no-unique-combination error; the four rows remain unchanged. Save/reopen. |
| KM-02 Initial choice and bounded search | Declare initialChoiceValue "on", and separately declare candidateLimit 1. | With the initial choice, the first row is {"a":"on"}. On a fresh candidate-limit-1 fixture already containing {}, Add reports no candidate within the limit and makes no change; do not claim all mathematical combinations are exhausted. |
| KM-03 Selection and missing keys | Configure conditional sets and labels for off/on. | Change a to on then back to off; the a member is removed, not stored as "off". Add a saved map key "gone" absent from the source; opening and untouched Save preserve it and show its missing status. Reorder source records B,A and verify assignments still belong to their keys. |
| KM-04 Limits and invalid input | Declare schema maximum 1, UI minimum 1, and a readonly variant. Reject malformed source or a nonpositive candidateLimit. | At maximum, Add is unavailable or rejected and leaves data unchanged; at minimum, Remove is unavailable or rejected. Readonly prevents all writes. Attempt a choice outside the active enum and, when uniqueness is declared, a duplicate map; reject without changing the draft. Record missing current UI/host enforcement as a gap. |

## Quantity and vector focused replay

| Case | Level 1: declaration and configuration | Level 2: task interaction and expected result |
| --- | --- | --- |
| QV-01 Quantity defaults | Declare an optional quantity with default unit m, a compatible unit source, and an expression/unit object schema. Reject a nonboolean unitReadOnly or malformed companion list. | Open `{"other":7}`: the quantity remains absent after untouched Save. Activate it, enter expression "2" and unit m, then change the expression to "3" and unit to cm. Each command changes only its own member. Apply, Save/reopen, and compare the entire task. |
| QV-02 Companion preservation | Declare `createWithProperties: ["note","flag"]` and `clearWithProperties: ["note"]`, with distinguishable schema defaults. | Start absent quantity with an existing nondefault note and absent flag. Activate: preserve the note, initialize flag, and change no unrelated member. Clear: remove the quantity and note, retain flag. Save/reopen. Repeat with no clear list and verify the create list supplies the clear fallback. |
| QV-03 Labels and vector isolation | Declare one vector with componentLabels ["X","Y"] and another using a deterministic provider of two descriptors with labels and units. Declare unitReadOnly on one variant. | Start with entries ("1",m), ("2",s). Observe the declared labels and units; edit only the second expression to "4" and verify the first entry, unit and unrelated data remain unchanged. Unit controls are non-editable when readonly. Save/reopen. |
| QV-04 Activation and provider failure | Declare one optional source-backed vector with a schema default and one without. | Activate both with two provider descriptors: the explicit default wins in the first; the second receives two empty expressions with descriptor units, using "1" for a missing unit. Separately open a saved vector when the provider is empty or fails; preserve the complete saved value, diagnose the state and do not silently replace it. |
| QV-05 Unavailable unit | Declare a unit enum or provider with m and cm, then use a saved quantity whose unit is unavailable. | Opening, validation and untouched Save preserve the stored unit and expose its unavailability. Select an allowed replacement explicitly and verify only the unit changes. Record any current host gap. |

## Repeatable choice focused replay

These cases make FW-07a observable. Use disposable schema and task copies;
compare the entire draft and saved task at each boundary, not just the text
shown in the table. The deterministic provider returns, in order,
`[{"id":"a","name":"Alpha"},{"id":"b","name":"Beta"},{"id":"c","name":"Gamma"}]`.

| Case | Level 1: schema and configuration | Level 2: task interaction and expected result |
| --- | --- | --- |
| RC-01 Object row creation | Declare object rows with `choiceValueProperty: "id"`, `uniqueBy: "choice"`, `choiceAssignments: {"choice":"id","label":"name"}`, `rowDefaults: {"note":"keep"}`, `generatedIdProperty: "rowId"`, and `siblingMirrors: {"selected":"choice"}`. Declare minimum 0 and maximum 2. Save/reopen the declaration. | Start with `{"rows":[],"selected":[],"other":17}`. Add twice. Rows contain (choice,label) of (a,Alpha) and (b,Beta), each has a distinct stable rowId and note "keep"; selected is ["a","b"] and other stays 17. A third Add is unavailable and leaves both arrays unchanged. Apply, Save and reopen; compare the complete task. |
| RC-02 Change and ordering | Use RC-01's saved schema and two-row task. | Change the first row to c. Its choice and label become c and Gamma, its row ID and note remain, and selected becomes ["c","b"]. Attempt to select b; reject it and preserve both arrays. Move the second row up; rows and mirror become b,c in that order without changing row IDs. Remove b; only the c row and mirror entry remain. Save/reopen. |
| RC-03 Primitive rows | Declare an array of strings with the same source and a uniqueness constraint, without object assignments or mirrors; set `choiceLabelTemplate: "{name}"`. | Start with `{"rows":[]}`. Add twice and observe selectors showing Alpha and Beta backed by ["a","b"]. Change a to c, reorder and remove, verifying the displayed options and exact primitive array after each action. Save/reopen. Record failures in the current presentation as implementation gaps. |
| RC-04 Unavailable choice and limits | Declare a minimum of one and a readonly variant. | Open a task containing a saved identity absent from the provider. Its identity and unavailable status are visible and opening or saving untouched preserves it. Replace it with an available choice. At minimum, Remove is unavailable with an accessible explanation; readonly forbids every mutation. Verify draft, mirror and saved data stay unchanged after blocked actions. |
| RC-05 Identity types and invalid declaration | Declare source identities 1 and "1" for an appropriately typed field. Attempt an invalid empty source path and unsupported source scope on separate drafts. | For the supported union, show and select both typed identities independently and retain their JSON types. If the host cannot represent that union, report the limitation instead of merging identities. Invalid declarations produce diagnostics and leave the schema unchanged. |

## Completion and evidence

Record widget and settings-schema identities, valid and invalid declarations,
the complete initial task, host/provider inputs, actions, expected and actual
visible state, draft and saved document, and reopen result. Exercise all
documented optional settings and edge conditions relevant to a widget's public
contract, including keyboard and provider-failure cases from WID-01–11. The
examples above are minimum focused cases; unsupported or unobserved settings
remain pending rather than being counted as covered by the row's existence.

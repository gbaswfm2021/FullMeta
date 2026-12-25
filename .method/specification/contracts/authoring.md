# Schema authoring contract

This contract specifies the supported schema-document authoring workflow. Paths
below address the open schema document. The interpreter's declared resource and
tool inventory is listed in [function inventory](function-inventory.md). A
declaration is not proof that its runtime action works; acceptance observes the
actual dialog, draft and saved schema.

## Candidate and document state

**AUTH-01.** Authoring tools open against the selected document revision and
target. They show the target and maintain staged input separately from the
document draft. Preview builds and validates a complete candidate and displays
its proposed changes. Apply is available only for a current valid Preview and
applies that candidate as one draft transaction. Save persists the draft; it is
not part of Preview or Apply. Close without Apply discards staged changes.

**AUTH-02.** A changed input invalidates its earlier Preview. If the document,
selected target or relevant source changes after opening or previewing, Apply
must reject the stale candidate. A malformed late row, failed validation or
unsupported target rejects the entire batch without applying earlier rows.
Report the actionable row, path or reason. Retain invalid raw input for correction
while the dialog remains open. A target switch with unloaded or staged input
must warn or block according to the dialog rather than silently losing it.

**AUTH-03.** A targeted edit preserves unrelated declarations, unknown supported
metadata, explicit false, empty collections, absent optional members and array
order. Distinguish JSON Pointer escaping (`~0`, `~1`), numeric object keys and
array indices. Do not treat schema declaration pointers, model-data pointers and
dotted annotation reference paths as interchangeable. A dotted reference that
cannot represent a literal key must not be presented as an equivalent path.

## Structure and constraints

**AUTH-04.** **Bulk schema authoring…** combines Structure and Constraints
staging and previews their combined result. A structure batch can add an object
property, array item or map value and update required membership. A constraints
batch edits supported field constraints, including bounds and enum values.
Check relationships and constraints against the final combined candidate.
Reject an impossible bound, missing parent, incompatible relationship or
unauthorized generated field without changing the draft.

**AUTH-05.** The combined import accepts JSON operations and tab-separated
`Operation`, `Path`, `Value JSON`, `Required` rows. Paths are schema JSON
Pointers. Parents must precede children when adding nested declarations. Load
stages input; Replace resets the target's staged batch before loading; Clear
discards the staged batch. Invalid JSON or a bad row must not partially load or
apply. Nested field structure and bulk field constraints remain reachable from
the combined tool.

## Annotations, widgets and references

**AUTH-06.** **Other UI annotations…** targets a selected object declaration and
edits supported visibility, choice, default, description and reference facts.
Its TSV import accepts field key, fact and value. Load overlays staged facts;
Replace resets staged facts for that target before loading; Clear discards the
batch. Preserve existing widget settings and unedited annotation payloads,
including explicit false and complex reference filters. Widget assignments and
widget-specific settings are edited in **Bulk widget settings…**, using the
registered field-widget catalog and the applicable authoring profile. Preserve
presentation and other unrelated envelope properties.

**AUTH-06a. Other UI annotations controls.** The target selector lists object
schema declarations with properties. Each row identifies its field and offers
Hidden, choice-source sibling, Default JSON, reference scope/path/label and
simple filter property/value. Expand a row to edit its description and inspect
existing extension annotations. Widget and quantity-unit-group columns are not
editable here; use Widget settings. A generated field can expose supported
annotation edits in this table. A quantity-compatible field may offer its
quantity-validation editor; a saved quantity validation needs a nonempty unit.

The TSV worksheet accepts an optional field/fact/value header and at most 1,000
nonblank lines. Each data line has exactly three tab-separated cells. The field
must exist in the selected object; the same field/fact pair cannot occur twice.
Supported facts are hidden, choiceSource, defaultJson, referenceScope,
referencePath, referenceLabel, filterProperty, filterValue and description.
Hidden accepts exactly true or false; scope accepts blank (component), model
(document) or root; a nonblank default must parse as JSON. Widget and unitGroup
facts are rejected with a direction to Widget settings. An invalid later line
leaves the previously staged table intact. Load overlays current staged values;
Replace resets this target's staged values to their original values first. Clear
and target changes follow the dialog's pending-text and discard guards.

Only changed facts are written. A changed checked Hidden writes true; changing
it to unchecked removes the hidden member. An untouched explicit false remains
false. Blank changed choice source, default or description removes that fact;
a nonblank default is parsed as JSON and a description is trimmed. A new or
changed reference path uses dotted property keys with each segment beginning
with a letter or underscore and containing only letters, numbers, underscores or
hyphens. Blank path removes the reference only when scope, label and filter are
also blank; otherwise it is an error. Filter property and value must both be
present or both blank. A simple filter edits the one required property/constant;
a compound filter cannot be edited in these two cells and remains intact when
other reference facts change. Unedited metadata and widget settings survive.

**AUTH-07.** Bulk field references and collection actions edit their selected
declaration only. Existing complex reference targets and filters remain intact
until explicitly replaced. Invalid uniqueness settings or a malformed action
batch are rejected atomically. Referenced target paths and available choices are
resolved by the host and declaration, not inferred from a method domain.

## Root declarations and definitions

**AUTH-08.** Root contracts selects an existing extension or creates a new `x-`
key. Nested structured editing and typed path rows target the selected extension.
Typed TSV rows contain path, type and value. Reject a path explicitly targeting
a different extension, an existing key presented as a new extension, invalid
types or unloaded batch text at Preview. Replacing staged rows restores the
saved target before overlaying the new batch. Preserve other extensions and
unmentioned siblings.

**AUTH-08a. Root contract views and matrix.** Root extension keys match
`x-[A-Za-z0-9_.-]+`. The dialog initially selects the contextual extension
when available, otherwise the first extension other than the generated registry,
then the first extension. With no extension it proposes a new key `x-example`.
Nested structured fields and typed path rows are alternate views of the selected
extension. Unloaded batch text blocks switching view and Preview. Switching the
selected extension with staged or unloaded work asks whether to discard it;
cancel retains the target and work.

A typed row contains a relative path, type and value. Paths use slash-separated
segments and JSON Pointer escapes. Types are text, escaped text, reference text,
finite number, boolean, null, object and array. Duplicate paths, incompatible
parent values or container types, sparse array positions and malformed typed
values reject reconstruction. Loaded path rows overlay staged rows by path;
Replace discards prior staged rows and overlays the new rows on the original
extension. Clear batch text discards only unloaded text; Clear staged extension
changes restores the selected extension's initial staged value. An explicit
`#/x-...` or `/x-...` import must identify the selected extension and a
child, not the extension root or a different extension.

The sibling-object matrix applies typed scalar cells to a chosen object or array
branch. Its header begins `item`, followed by `relative/path:type` columns;
accepted types are string, reference, number, boolean and null. Each row names
one object key or array index, with at most 2,000 data rows. A blank cell means
no edit; `\e` represents an explicit empty string. Backslash, tab, carriage
return and newline use `\\`, `\t`, `\r` and `\n` escapes.
A null cell contains `null`. Duplicate item rows, duplicate typed columns,
two nonblank types for the same path in one row, wrong column counts, unsupported
escapes and invalid typed values reject the matrix. Unmentioned fields and
siblings remain as they were in the selected source extension.

**AUTH-09.** Root constraints, object rules, conditional definitions, local
definitions, reusable definition worksheets and patches, reference factoring,
definition copying, generated overlays, tree annotations and runtime API routes
use the same candidate and preservation rules. A generated-owned target cannot
be edited through an unauthorized route. Factoring or copying a definition must
leave its references resolvable and preserve unrelated definitions. Native
operation declarations select registered operation/version metadata; an unknown
version or conflicting inferred metadata rejects the candidate before mutation.
The detailed controls and supported row shapes of each of these tools require
individual contracts before complete behavior acceptance can be claimed.

## Validation authoring

**AUTH-10.** **Validation requirements…** authors declarative obligations whose
record format and compilation are governed by the [validation language](../../../docs/declarative-validation-language.md).
Preserve authored and unrelated program metadata. Do not silently replace stale
generated executable output or convert a legacy program; explicit regeneration
or conversion is required. Report invalid scopes, missing bindings, cycles,
invalid operand types and diagnostic paths before applying a candidate.

**AUTH-11.** A field's validation badge navigates to assertions that read that
field or a descendant; the rule remains in its root program. Editable expression
text must round-trip its original expression tree. Apply rule changes checks the
captured source and context, parses changed expressions and commits the complete
edit together. Reject stale rules, malformed syntax, unknown or unavailable
variables, and pending incompatible drafts without changing the document. When a
read target changes, require the associated selector or diagnostic-path update,
or the explicit supported root-diagnostic choice. Save remains separate.

## Required focused cases

1. Start with an empty object schema carrying an unrelated extension. Stage an
   object property and its integer child, mark the child required and set its
   minimum to zero. Preview, Apply, Save and reopen. Compare the whole document
   to the expected structure and unchanged extension. Repeat with an invalid
   final row and confirm no earlier operation applies.
2. Stage a valid candidate, then change input or the selected source before
   Apply. Verify stale rejection, unchanged document and a fresh Preview before
   successful Apply. Repeat with an escaped key and a numeric object key.
3. Edit an annotation on one field with `hidden: false` and a complex reference
   filter. Verify only the requested fact changes; switching to widget settings
   cannot silently discard staged text. Import a malformed later row and confirm
   atomic rejection.
4. Edit one root extension through typed rows, preserving a sibling extension.
   Attempt an explicitly different extension target and an existing new key;
   both reject before mutation. Save/reopen a successful edit.
5. Edit one validation obligation and one expression in separate cases. Exercise
   valid, malformed and stale source, then verify authored source, generated
   rules and unrelated metadata after Save/reopen. A schema validation pass
   alone does not prove that a task predicate produces the right diagnostic.


## Root contract focused acceptance

| Case | Level 1 schema authoring | Level 2 interpreted task |
| --- | --- | --- |
| RA-01 Typed paths and targeting | Begin with `{"x-demo":{"a":{"label":"A","enabled":true},"b":{"label":"B","enabled":false}},"x-other":{"keep":1}}`. Select x-demo, import `#/x-demo/a/label` as text `New`, Preview, Apply, Save/reopen; only that label changes. Explicitly targeting x-other or the extension root, malformed later rows, and unloaded text at Preview reject without mutation. | For a declared consumer of x-demo in a neutral fixture, observe the updated label and unchanged b and x-other. Record the consumer and binding; a generic extension without a consumer has no task effect and is N/A for this step. |
| RA-02 Matrix blanks and escapes | On the same initial extension select its root matrix branch. Import rows with a blank label for a and `\e` for b. Preview shows a.label still "A", b.label "", and both boolean values preserved. Save/reopen. Invalid boolean, repeated item and conflicting typed cells reject the full import. | Where the fixture consumes those labels, verify that the first remains "A" and the second is the explicit empty string; do not manufacture an absent value or write the task merely by rendering. |
| RA-03 Replacement and target guard | Stage changes to both a and b, then Replace with a single a change: Preview is based on the original extension plus that change, with b restored. Begin changing target with unloaded text; cancel the discard and verify target and text remain. | Reopen the saved neutral schema and exercise the relevant consumer; verify unrelated task data stays unchanged. |


| RA-04 Annotation facts | Select an object with fields a and b. Import a hidden true, a defaultJson 0 and a description for a; set b's simple reference scope/path/label and filter property/value. Preview and Apply together; Save/reopen and compare all fields and unrelated widget metadata. Change hidden from true to false and verify the member is removed; a separate untouched explicit false remains present. | Open a neutral task through the saved schema. Confirm the hidden field is not shown, a displayed default does not materialize on untouched Save, and the reference selector shows only fixture records satisfying the filter. Change the declaration to make the field visible, reopen, and verify its target and preserved task value. |
| RA-05 Invalid import and complex reference | Start with a compound target filter and previously staged valid rows. Try a duplicate field/fact pair, malformed JSON default, unsupported widget fact, missing filter half and malformed dotted path. Each reports the relevant error and leaves prior staged work and the schema unchanged. Change only the complex reference label; Apply/Save/reopen with its complete filter unchanged. | Open a neutral task using the reference and verify filtering follows the preserved compound declaration. Record the provider and visible choices; authoring the annotation alone is not proof that a provider implements it. |

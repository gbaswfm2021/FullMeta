# Declaration authoring tools

This contract specifies the named tool controls and candidate effects below.
All tools use the transaction, revision and preservation rules in
[authoring](authoring.md). Paths identify declarations in the open schema; a
title is presentation and does not implicitly rename a property key.

## Combined structure and constraints

**DT-01.** **Bulk schema authoring** opens with a schema batch target and a mode
selector containing **Structure** and **Constraints**. The initial mode is
Structure. Show the target, total staged rows, separate structure/constraint
counts and whether batch text has been loaded or a Preview is pending. Changing
mode preserves the staged rows. An explicit **Stage row** adds the form's
operation to the common batch; editing a form alone does not add an operation.

**DT-02.** Structure rows select an operation, declaration path and, for an add,
relation, property key where applicable, type, optional title and required
membership. A missing property key is an error. Constraint rows select the
declaration path, keyword, set/remove operation and a typed value for set.
The path picker presents schema pointers separately from model-data pointers
and reference representations; Use chooses a schema pointer for the current form.
Show staged rows and allow removal or clearing of the batch.

**DT-03.** The batch importer accepts JSON or TSV, appends or replaces staged
rows as selected, and accepts a workspace file. Edited but unloaded text blocks
Preview until loaded or cleared. If a file returns after its target or document
changed, reject it and request a fresh selection. A failed import preserves the
previous staged rows. Changing target or opening a separate detailed structure
or constraint tool with pending work requires an explicit discard decision.

The combined path parser accepts root `#` or JSON Pointers, including URI
decoding after `#` and `~0`/`~1` escapes. It rejects invalid escapes and paths
outside supported schema relations. Supported schema maps are `properties`,
`patternProperties`, `$defs` and `dependentSchemas`; sequence relations are
`allOf`, `anyOf`, `oneOf` and `prefixItems`; single-child relations include
`items`, `additionalProperties`, `contains`, `propertyNames`, `if`, `then`,
`else`, `not` and `contentSchema`. Required membership applies to object
properties. Supported edited keywords include type/title/description/ref,
default/const/enum/required, numeric, string, array and object bounds,
`additionalProperties`, and readonly/writeonly/deprecated flags. Validate
keyword applicability and bounds against the candidate's declared types.

**DT-11 Detailed field constraints.** The detailed constraints editor discovers
object declarations with fields and initially selects the nearest declaration to
the current schema path. It supports a declaration view and a field-key view.
The field-key view groups equal field keys by compatible field and array-item
shape, lets the author select specific declarations and choose keep/set/remove
actions for applicable constraint facts. A candidate must include at least one
selected declaration and one changed constraint; an unchanged template is not
an edit. Validate array-item constraints against the active item type. Carry
explicit generated-subtree permissions for allowed edited fields and required
membership; other generated facts remain protected. Stage all selected edits
as one candidate and preserve unrelated declarations.

## Reference declarations

**DT-04.** **Bulk field references** offers all reference candidates across
declarations and individual object declarations. Each row identifies field and
schema path, annotation key, Use, scope, target path, target property, target
label and filter summary. Scope choices are Default component, Component,
Model and Root. Expand **More reference settings** for additional settings,
key-reference choice, entities by dimension and filter editor. An existing
annotation's key is fixed; generated-owned rows are read-only. Show the full
target filter without replacing complex source facts until explicitly edited.
Changes across rows are staged together and Preview/Apply as one candidate.

**DT-04a Reference slots and filters.** The all-candidates view includes
fields with an existing reference, a reference-selector widget, the recognized
Id/Ids/Ref/Refs/Reference/References suffixes, or the key membership. An object
with its own reference is also a slot. An individual declaration view includes
its field slots. A new slot can select `x-fullmeta-modelReference` or
`x-fullmeta-reference`; an existing annotation key is fixed. Turning Use off
removes that selected annotation; editing another field enables it. A reference
requires a nonempty targetPath. Dotted target and uniqueness paths split into
nonempty segments and cannot represent a literal dot in one segment. A single
uniqueness segment is stored as a string; multiple segments as an array.
Unique-within-collection and unique-property must both be supplied or both
absent. Explicit keyReference false is distinct from an absent value.

Additional controls include target property and label, on-delete behavior,
through-sibling reference, target subcollection, empty-choice label, choice-label
template and entities-by-dimension. The dimensions text consists of unique
semicolon-separated dimension:comma-separated entity lists; reject missing
entities or duplicate dimension keys. Unchanged reference keys and unknown
metadata are copied from the original. An unchanged target path is preserved
as originally stored, even when its dotted display cannot represent it exactly.
Generated-owned slots are read-only and a stale target or invalid changed row
rejects the entire candidate.

The filter editor supports no filter, a single required property with a typed
constant, and a oneOf list of such conditions. Each constant is text, finite
number, boolean or null, with optional role. Single mode requires exactly one
row; oneOf requires at least one. A complex unsupported filter is opaque and
preserved until the author explicitly replaces it. Editing supported rows
preserves their associated supported metadata. A oneOf filter follows JSON
Schema exactly-one semantics: a target matching two branches does not match the
filter. A label or scope change alone must not replace a complex filter.

## Object and root constraints

**DT-05.** **Object rules** selects an object declaration and shows separate
**Edit field conditions** and **Edit object-map value rule** toggles, initially
off. The conditions table contains When field, comparison (`present` or
`equals`), value type (`string`, `number`, `boolean`, `null`), value, effect
(`require` or `prohibit`) and Target field. The map section uses structured
map-rule and value options. Apply only the explicitly enabled sections and
preserve other object facts. Reject a schema with no object declarations.

**DT-06.** **Root schema constraints** offers **Edit root composition**, a local
definition selector, **Add definition reference**, ordered root composition,
**Edit root condition**, and a When / Then / Otherwise condition editor. Both
edit toggles start off. Adding a selected definition reference enables the
composition edit and appends the reference in order. The add action is disabled
when no local definition is selected. Only enabled sections change; unrelated
root facts and unsupported existing conditions remain intact.

**DT-05a Object rule output.** A guided condition with When field `mode`,
comparison equals and typed value `"on"`, effect require and target field
`detail` becomes an `allOf` entry with `if.required: ["mode"]`,
`if.properties.mode.const: "on"`, and `then.required: ["detail"]`.
Present omits the const test; prohibit uses `then.not.required` instead of
`then.required`. Conditions are ordered. When the conditions section is
explicitly edited, its submitted rows reconstruct the owner's entire allOf;
custom rows survive only while retained in the submitted list. A disabled
section is not rewritten. Rows require nonblank source/target keys and valid
scalar typed values. An invalid later row or generated-owned allOf rejects the
candidate. No-change candidates are rejected.

The separately enabled map section edits `additionalProperties`. Unspecified
removes it; allow/forbid writes true/false; schema mode writes one selected value
schema or wraps multiple options in `oneOf`. Supported guided values include
text, number, integer, boolean, null, a resolving local reference, or a simple
object with uniquely named fields and optional required/closed settings. Bounds
must be valid and ordered; regular expressions must compile. Unsupported custom
options are retained as source when kept. A generated-owned additionalProperties
cannot be changed through this tool. An enabled section does not authorize
changes to the other section or unrelated owner data.

**DT-06a Root condition output.** A guided When, Then or Otherwise row is a
property path and typed constant. Dotted paths split keys at dots; a slash path
uses JSON Pointer escapes for literal dots, slashes or tildes. The builder wraps
its constant in nested `properties` objects. It does **not** add `required`
at any level. Consequently, under JSON Schema semantics a missing property can
satisfy the generated When condition; authors who need presence must declare it
separately. An edited condition replaces root if/then/else, or removes all three
when cleared. Unedited composition or condition is preserved. Composition rows
are ordered schemas; a bare local reference must resolve. Protected generated
keywords and invalid rows reject the candidate before Apply.

## Reusable definitions

**DT-07.** **Conditional definitions** requires a reusable-definition container.
Rows show Update, definition owner path, definition key, When property path,
typed equality value, Require When and Then constraint rows. Load supported
existing conditional definitions as unmarked rows; apply only rows marked for
update. Preserve unsupported definitions and unmarked rows. Report a missing
container or invalid updated row before mutation.

**DT-07a Conditional definition rows.** A marked row names an existing
`$defs` owner and a valid definition key, a When property path, a typed
constant and Require When. The generated `if` is a nested properties/const
chain. Require When on adds required for every segment; off adds none. Then
must contain at least one constraint row. Supported kinds are local ref,
allOfRef, typed const, comma-separated text enum, minItems, maxItems, false and
conditionalRef. Target paths use dotted names or slash paths with JSON Pointer
escapes; a segment ending in [] addresses the items of that property. A ref may
use `@/` relative to the selected definition owner or an absolute local `#/`
reference, and must resolve. Constraints at the same path merge where compatible;
conflicting values reject the batch. A conditionalRef has its own nested When
and Then paths and reference; its nested When requires its path.

The factorized TSV format has two to seven columns: target path, kind, value,
optional value type, nested When path, nested When value and nested Then path.
Only conditionalRef uses the final three columns. Reject an unknown kind/type,
missing target or incomplete nested conditional. Unmarked and unsupported
existing definitions remain unchanged. For a marked supported definition the
builder reconstructs its if/then from the submitted rows; invalid or conflicting
rows and generated-owned definitions reject the complete candidate.

The loader represents Require When as one boolean: a partially required nested
When is loaded as false, and updating that row reconstructs all path segments
without required. The author must be able to inspect the candidate before
Apply; the contract does not claim that this update is a lossless no-op.

**DT-08.** **Reusable definition worksheet** starts with no rows. Its existing
definition selector and **Load definition rows** replace the staged rows with
supported facts from the selected definition. Loading an unsupported definition
reports its first unsupported location and leaves the staged rows and source
unchanged. The rows contain Definition key, Schema path, Fact and Value.

Preview requires at least one valid row. It reconstructs each definition named
by a staged row from that definition's rows, starting with an empty schema;
therefore deleting a loaded row removes that fact from the reconstructed
definition. Definitions not named by any row remain unchanged. To retain a fact
in a named definition, keep its row. Existing definitions containing unsupported
facts and definitions owned by another guided input are rejected, not partially
replaced. The ordinary candidate dialog validates the complete candidate and
keeps Preview, Apply and Save separate.

Definition keys begin with a letter or underscore and continue with letters,
numbers, underscores or hyphens; reserved prototype keys are rejected. The
optional schema path uses slash-separated JSON Pointer escaping (~0 and ~1).
Map relations are properties, $defs, patternProperties and dependentSchemas;
list relations are oneOf, anyOf, allOf and prefixItems with zero-based indices
at most 1000; direct relations are items, additionalProperties, contains, not,
if, then, else and propertyNames. List positions must be built in order.

The Fact choices are schema node, type, local reference, boolean schema,
required property, text enum choice, typed constant (text, number, boolean,
null or empty object), string length and pattern, number minimum/maximum, item
count and uniqueness, property count, title and description. Whole-number
bounds are nonnegative safe integers; number bounds are finite; a pattern must
compile; boolean text is true or false. A reference starts with #/ and must
resolve in the complete candidate. A boolean schema cannot also contain child
facts. Invalid rows or references reject the candidate without source mutation.

**DT-09. Definition patches.** The owner list includes the root (`#/`),
top-level containers, properties and discoverable reusable definitions; a
reusable definition is not required. Each row has Schema owner, operation
(`set` or `remove`), relative path, Value type and value. The initial row uses
set, an empty relative path and text value type; choose the current owner if it
is in the list, otherwise the first. Paths use slash-separated keys and JSON
Pointer ~0/~1 escaping. A set needs a nonempty relative path and a valid typed
value. Remove requires blank type and value; an empty relative path removes the
selected owner, except the root. Before removing an owner, reject any string
elsewhere in the document equal to that owner's pointer or starting with that
pointer plus a slash. This is a broad pointer-string check, not only a `$ref`
check. A nested member removal does not perform that owner-removal check.

Rows are processed in order on one candidate copy. Intermediate objects or
arrays may be created for set; a numeric next path segment infers an array.
Array indices must be contiguous: set can append at length, while remove must
address an existing item and shifts following items. Reject reserved object keys,
missing remove targets, non-container parents and paths overlapping generated
ownership. Invalid later rows reject the whole candidate; preserve unrelated
content and keep Preview, Apply and Save distinct.

**DT-10. Factor schema reference.** The dialog has Source schema pointer,
Mode (extract, link or replace) and Reusable definition key. It starts in extract
mode, with the current path as source and a blank key. The pointer must start
with `#/`, use valid JSON Pointer escapes and resolve through supported schema
relations to an object or boolean schema below the root. An annotation, missing
branch, already referenced declaration, unsafe key or declaration containing an
ID or dynamic/recursive anchor/reference is rejected. The destination is the
root `$defs/<key>`; neither source nor destination may contain the other.

* Extract requires a new key. Copy the source to the new root definition and
  replace the source with its local reference. Move applicable generated-field
  ownership and owner paths to the new location; reject a malformed registry,
  duplicate/missing ownership or a generated-owned source.
* Link requires an existing definition structurally equal to the source,
  ignoring object member order but retaining array order. Replace the source
  with a reference to that definition. Reject a source owning generated data.
* Replace requires an existing definition but does not require equality. Replace
  the source with a reference to that existing definition; the destination is
  not overwritten. Retire generated ownership entries under the replaced source.

All modes remap document strings equal to the old source pointer or beginning
with that pointer followed by a slash to the destination pointer, apart from the
separately handled generated registry. Reject an existing destination that
points back into the source, or an extract whose source already points into the
proposed destination. The complete candidate is validated before Apply; Save is
separate. Because replace can deliberately change validation behavior, Preview
must let the author inspect the effect before applying it.

## Focused acceptance

For each case capture initial schema, chosen target, exact inputs, Preview,
draft before Save and reopened schema. Compare the full expected document.

| Case | Action and required result |
| --- | --- |
| DT-A1 | Stage a property in Structure and its bound in Constraints; switching modes retains both rows. Preview and Apply the combined result. Change target with a pending batch and cancel the discard; rows and target remain. |
| DT-A2 | Start a file import, change the target before it completes, and verify rejection with no staged or document mutation. Import a malformed second row and retain the earlier staged batch. |
| DT-A3 | Open a reference containing a compound filter and explicit false; change only its label. Save/reopen and compare the filter and false value exactly. A generated-owned reference is read-only. |
| DT-A4 | For an object with two existing rules, enable and edit one supported field condition; verify the second rule and map rule remain. Attempt a malformed row and verify atomic rejection. |
| DT-A5 | In root constraints append one local definition reference; verify its order and that the condition and unrelated root facts remain unchanged. With no selected definition the add control is disabled. |
| DT-A6 | Load a supported conditional definition and an unsupported sibling, mark only the supported row for update, and compare both after Save/reopen. |
| DT-A7 | Apply one typed definition patch and include a second invalid row; verify no mutation. Remove the invalid row, Preview, Apply and verify only the intended value changed. |
| DT-A8 | Extract an inline declaration with a valid key; verify the definition and reference after reopening. Repeat with a dynamic anchor and with an annotation path; both reject with the source intact. |
| DT-A9 | Create two object declarations with the same numeric field key and a third with the same key but incompatible string type. In field-key view select only the compatible numeric declarations and set a lower bound. Verify the two selected declarations change, the string declaration and other constraints remain untouched, and Save/reopen preserves the result. No selected declaration, no changed constraint and a template already matching all selections reject Preview without mutation. |
| DT-A10 | Begin with definitions A = {"type":"object","properties":{"name":{"type":"string","minLength":2}}} and B = {"type":"boolean"}. Load A, change its minLength row to 3, Preview and Apply, then Save/reopen: A has the new bound and B is identical. Reload A, remove the minLength row and verify the resulting A no longer contains it. A malformed path, unresolved local reference, generated-owned definition or unsupported existing keyword blocks Preview and preserves the complete source. Loading a different definition replaces the staged rows. |
| DT-A11 | In the schema saved from DT-A10 with minLength 3, bind a neutral task field to A. Validate a task with name "ab" and observe a length failure; repair it to "abc" and validate successfully. Save/reopen and verify the task and unrelated data. |

| DT-A12 | On equivalent disposable schemas, exercise all three modes. Extract a string field with minLength 2 to a new definition and verify the local reference and remapped pointer; link the same field to an equivalent existing definition whose object keys are in a different order; replace it with an existing number definition and confirm the destination stays intact while the source points to it. A link to a non-equivalent definition, extract to an existing key, replace to a missing key and a destination pointing into the source each reject without changing the source. |
| DT-A13 | For each saved DT-A12 schema, validate a neutral task through the factored field: extraction and linking retain the string length rule, while replacement uses the existing number definition. Check a valid value, an invalid value and a repaired value, then Save/reopen. |

| DT-A14 | On a disposable schema with no $defs, select the root owner and set description to "example". Preview, Apply, Save and reopen. Then remove an array item and verify later indices shift. Attempt to remove an owner referenced by a pointer string in another field, remove the root, patch a generated-owned path, or submit an invalid later row; each rejects without changing the complete source. |
| DT-A15 | Patch a neutral schema field's minimum from 1 to 3. Open a task with value 2 and observe schema validation fail; change it to 3 and validate successfully. Save/reopen while preserving unrelated task data. |

| DT-A16 | Author the DT-05a mode/detail condition and a separate map rule. Verify the exact allOf and additionalProperties candidate, retain a custom clause and unrelated metadata, and reject an invalid later row atomically. Remove a staged guided condition and verify it is absent from the reconstructed allOf. | On the saved neutral schema, validate {"mode":"on"} (missing detail fails), {"mode":"on","detail":"x"} (passes) and {"mode":"off"} (passes, subject to other rules). Repair the failing task and Save/reopen. Separately test valid and invalid additional property values. |
| DT-A17 | Author a root When path mode = "on" and Then path result = "ready". Verify the generated nested properties/const clauses and absence of required. Preserve an unrelated root extension and a separately unedited allOf. | With no separate required rules, validate {"mode":"on","result":"bad"} (fails) and {"mode":"off","result":"bad"} (passes if no Otherwise). Also validate a task with mode absent and result "bad": the generated if can match and the then constraint can fail. Add an explicit required constraint when presence is desired and verify the new behavior. |

| DT-A18 | Author a conditional definition for nested path settings.mode = "on" with Require When enabled. Add Then constraints using a local reference and a minimum item count on distinct paths; Preview the exact nested if/then, Save/reopen and preserve an unmarked sibling. Reject a missing local reference, conflicting constraints and malformed later TSV row without changing the schema. | Reference the saved definition from a neutral schema. Verify the Then constraints apply when the complete When path is present and equals "on", and test a nonmatching value and a missing segment. Repair a failing task and Save/reopen. |
| DT-A19 | Load an existing nested When where only some path segments are required. Inspect the Require When state and Preview an otherwise unchanged marked update. Record that the reconstructed When has no required members; cancel to preserve the original, then use a disposable copy to observe Apply/Save. | Compare validation of tasks missing each path segment before and after the reconstructed candidate. The result must reflect the actual saved schemas, not an assumption that the round trip is lossless. |

| DT-A20 | Start with a reference field containing explicit keyReference false, a compound filter and unknown metadata. Change only its label; Preview, Apply, Save/reopen and compare the complete reference. On a fresh copy explicitly replace the filter with two typed oneOf branches, and inspect the resulting required/const schemas. Reject a missing target, half-specified uniqueness, duplicate dimension or malformed later row without mutation. | Supply neutral provider targets matching only branch A, only B, both and neither. Verify oneOf eligibility includes the first two and excludes the latter two. Select an eligible ID, Save/reopen and check the bound value and unchanged task data. |
| DT-A21 | Author a new reference with a multi-segment uniqueness path, target property and deletion policy; verify the array path and annotation key after reopening. Disable it on a disposable copy and verify only that annotation is removed. | In a fixture host that implements the declared reference and deletion behavior, test two eligible IDs, an unavailable saved ID, a duplicate assignment and deletion of a referenced target. Check the declared policy and complete saved task; record the actual host/runtime route used. |

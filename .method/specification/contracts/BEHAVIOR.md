# Method Editor and shared UI behavior

These requirements apply to supported schema documents independently of the
method domain. The interpreting schema, shared host and widgets own the
general behavior; a method owns its declarations and any custom code.
Widget-specific options and value representations are defined by the relevant
shared widget contract. Unsupported declarations must produce an actionable
diagnostic rather than silently changing data.

## Schema authoring

- **SE-01 Open and task.** Open a schema through its declared interpreter.
  Show the projected tree, selected declaration and editable source consistently,
  including definitions, local references, nested collections and recursive
  structures. Recursive traversal terminates. A presentation group does not
  invent a task data property.
- **SE-02 Author.** Supported structure, constraint, annotation, validation and
  runtime binding controls target the selected declaration. A readable title,
  machine key, discriminator and instance ID have distinct roles; changing a
  title does not rename a machine key. Schema paths, data pointers and reference
  paths must identify their respective targets without ambiguity.
- **SE-03 Transactions.** Preview checks a candidate without applying it. Apply
  changes the open draft; Save persists applied changes; Validate reports the
  result for the checked state. Pending input, unsaved changes and validation
  freshness are distinguishable. Rejected or stale candidates do not partially
  apply. Cancellation leaves the prior draft intact.
- **SE-04 Preservation.** A no-op open and save and a targeted edit preserve
  unrelated supported declarations, unknown supported metadata, optional-member
  absence, references and array order. Save and reopen reproduce the intended
  document. Save conflicts must not silently overwrite changed content.
- **SE-05 Tree commands.** Context commands act on the selected editable schema
  declaration. Add, promote, move, duplicate, rename and delete are available
  only when their target and constraints permit them; unavailable actions give
  a reason. Rename changes the readable title while preserving the machine key.
  Protected declarations and referenced targets must not be removed improperly.
- **SE-06 Validation authoring.** Declarative requirements, generated rules and
  diagnostics obey the [validation language](../../../docs/declarative-validation-language.md).
  Reordering independent requirements preserves their meaning; missing or cyclic
  dependencies are diagnosed. Stale generated output is not silently overwritten.

## Interpreted tasks and shared widgets

- **SW-01 Binding.** A supported widget resolves its declared data path, options
  and context against the active task. It displays the effective value and
  writes the documented representation at the intended path. Selection changes
  must not redirect a pending edit to another target.
- **SW-02 State and interaction.** Each widget honors its contract for empty,
  populated, optional, disabled and invalid states, including meaningful labels,
  keyboard operation and actionable errors where applicable. An unavailable
  saved reference remains intact and is diagnosable. Defaults shown for absent
  data do not become stored values until the contract calls for a change.
- **SW-03 Persistence.** Valid edits update the correct draft, survive Save and
  reopen, and preserve unrelated values, identities and ordering. Rejected edits,
  cancellation and stale interactions leave the relevant data unchanged.
- **SW-04 Composition.** Tree selection, Settings, validation and dependent
  controls stay consistent when a declaration changes visibility or available
  choices. Shared behavior is exercised through normal host commands and visible
  controls. Method-specific bindings and custom widgets remain the owning
  method's responsibility.

## Regression ownership

For a defect found while authoring a method, record its input, actions,
expected and observed results, and owning component. When the cause is shared,
reduce it to a neutral schema and task, add the applicable requirement and a
regression case, and rerun affected acceptance. Retain method-specific
cases to verify the method's own declarations and integration.

## Source requirements consolidated here

The following general requirements apply while authoring any interpreting
schema and are stated independently of a method's domain:

- The Method Editor edits schema declarations, not task instances; its
  authoring menu is supplied by the shared interpreter and is not replaced by
  a method's task action menu.
- A declaration's title remains distinct from its machine key. Add and duplicate
  target editable declarations; rename preserves the key; move requires a valid
  adjacent sibling; child promotion requires valid projected bindings; delete
  respects protected nodes and live references. These rules are summarized by
  SE-02 and SE-05.
- Scalars do not accept child structure; external-only references are not local
  write targets. Delete protects the document root, presentation headings,
  a final union alternative and declarations with live references, and gives
  the applicable reason. Object and array Add opens the applicable item-kind
  or object-entry authoring choices.
- Preview, Apply, Save and Validate are distinct guarded actions. Candidate
  rejection, cancellation and stale targets cannot partially change the draft.
  Save/reopen checks compare the complete document and the intended edit. These
  rules are summarized by SE-03 and SE-04.
- Task replay must use the actual registered widget and host with disposable
  schema-derived inputs. Check the rendered control, bound path, transaction,
  saved JSON, and reopened value. Exercise unavailable references, changed
  conditions and empty/populated collections where the declaration permits
  them. These rules are summarized by SW-01 through SW-04.

Method-specific paths, domain variants, geometry kinds, action catalogs,
labels and profile exclusions belong to that method's own specification.
They provide integration coverage, but do not define the neutral editor contract.

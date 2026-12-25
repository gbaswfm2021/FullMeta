# Schema and task data

A schema document is JSON with its JSON Schema dialect, identifier and FullMeta
interpreter reference as required by the supported document profile. It contains
schema declarations and may contain UI annotations, validation programs,
editor selection, method integration and runtime declarations. The
[schema editing guide](../docs/schema-document-editing.md) and the linked
versioned contracts describe those representations.

The edited schema has an absolute `$id`. Its `x-fullmeta-schema` interpreter
reference is a relative `.json` path without a scheme, query, fragment,
backslash or leading slash. The interpreter's own reference graph is separate
from the graph of the authored schema.

A `$ref` can target the same document or another schema in FullMeta. Resolve
each relative path from its declaring file, following dependencies recursively.
An optional JSON Pointer selects a definition. The editor inspects referenced
definitions read-only. It keeps a single editable root, rechecks external
targets on Validate and Save, and serializes only the original draft. A
reference in an example or default is instance data and does not load a file.
Method inheritance continues to use `x-fullmeta-extends` independently.

A task is a separate JSON document interpreted by its method definition.
Field types, constraints, required members and defaults come from that schema;
widget settings and presentation do not become extra task data. Document
paths, schema declaration pointers, model data pointers and reference paths have
different meanings and must be resolved using their own contracts.

Open, no-op Save and targeted edits preserve supported unknown metadata,
unrelated values, explicit null/false, absent optional members, identifiers,
references and meaningful array order. Candidate changes are atomic; failed,
canceled or stale actions do not partially change a document. Save/reopen and
conflict cases compare the complete document, not just the edited field. See
[authoring](contracts/authoring.md), [field widget bindings](contracts/field-widget-bindings.md)
and the [replay protocol](contracts/behavior-replay-protocol.md).

## Reference boundary acceptance

At Level 1, open a schema with local and external references. Confirm the
read-only preview of both a whole document and a definition within it. Save
and reopen a disposable local edit, preserving the references and the source
files. Break a target and verify that Validate reports it and Save is blocked.
Separately reject an absolute or fragment-bearing `x-fullmeta-schema`
interpreter path and accept a valid relative `.json` path.
At Level 2, use a task interpreted by the saved local-reference schema and
verify that its field constraints and widget bindings resolve as declared.

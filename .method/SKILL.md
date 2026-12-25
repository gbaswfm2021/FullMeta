---
name: method
description: Author or review FullMeta Method definitions with Method Editor. Use for schema fields, UI annotations, validation rules, editor bindings and inheritance.
---

# Author a FullMeta Method

Resolve the selected definition and its parent chain in the target checkout. Read `.method/docs/schema-document-editing.md` for the editing workflow. Open the definition through the method interpreter. Confirm which level owns the property before editing.

Keep data constraints, presentation and operation bindings distinct. In an extension, store only the intended overrides. Check the registered interfaces of referenced widgets and tools. Preserve unknown fields used by other interpreters.

For a requested change, validate the definition and open a representative Task through the resulting Method. Check both inherited and overridden behavior where applicable. Report any validation or execution that could not be verified.

Before authoring new UI, check x-fullmeta-widgets in Declaration focus and run Check factorization. Compose existing public controls first. Keep Method-specific commands in the Method and avoid duplicating shared presentation behavior.

# FullMeta UI Annotation Design and Language

**Status:** Current implementation, `fullmeta-ui-behavior/1`  
**Last updated:** 2026-10-28

This document describes how FullMeta stores and consumes UI annotations on JSON Schema documents. It covers both project-field annotations and reusable widget authoring profiles. The completed migration record is archived under `backup/`.

## 1. Design goals

- Keep UI metadata beside the schema declaration or interpreter setting that owns it.
- Write field presentation and widget settings directly on the declaration.
- Keep a versioned runtime interface for methods and a separate contract for widget authoring profiles.
- Keep UI behavior separate from task data shape and JSON Schema data validation.
- Keep reusable widget authoring behavior generic; method-specific choices and data providers remain with the method package.

## 2. Two annotation scopes

| Scope | Target and context | Stored at | Consumed by | Purpose |
| --- | --- | --- | --- | --- |
| Field behavior | `field` / `projectEditing` | Inline on a method JSON Schema declaration | Task editor/runtime form | Presents one field, selects its widget, and supplies settings for that field |
| Widget authoring profile | `widget` / `schemaAuthoring` | Under `x-fullmeta-ui-schemaAuthoring.profiles` in the schema interpreter (`method.method`) | Method editor | Describes how schema authors edit a widget's field annotation |

An interpreting schema is the UI contract for the JSON file being opened. Field-based annotations describe the behavior of particular fields when that schema interprets a task JSON document. Global widget-based profiles describe the authoring UI used when a schema JSON document is being edited. The target and context identify which behavior FullMeta should consume.

For example, field annotations in `collections/research/fem.method` shape controls shown for a FEM task model. When that schema file itself is opened for editing, the widget authoring profiles in its interpreter, `method.method`, shape the controls for editing those annotations. The two scopes share the `fullmeta-ui-behavior/1` language and may coexist in an interpreting schema. A widget authoring profile is reusable across fields; it does not automatically apply runtime settings to every use of that widget.

Other root-level extensions, such as tree composition and graphics-console declarations, configure whole-document surfaces. They remain separate from the field annotation envelope described here.

Tree composition is recursive at every level. A bound node takes its visible name from the JSON Schema declaration's `title`; an unbound grouping node has its own `title` and `children`. This keeps the tree caption in one place rather than repeating it as a tree label. Task items still use their instance `name`, with `id` generated for internal references.

Tree presentation uses one optional `presentation.icon` SVG string on the visible node's source declaration or, for an unbound group, on its recursive tree node. The same key serves ordinary items, sections, recursive groups, and the root. Reference wrappers do not carry a second icon for a declaration that is edited elsewhere. Schema tree navigation follows visible parents even when a shared declaration is stored under `$defs`.

## 3. Source and runtime

The field key is `x-fullmeta-ui-behavior`. Write only the presentation and widget options the field needs. The shared reader supplies the `fullmeta-ui-behavior/1` format, field target and `projectEditing` context in memory. The runtime field body is available under `payload`. The editor keeps the original source separate.

The interpreter stores widget authoring profiles under `x-fullmeta-ui-schemaAuthoring.profiles`. Each profile declares a named widget target, a `schemaAuthoring` context and a profile payload.

## 4. Field behavior

Place the annotation on the field, array item or tree heading it describes. Both properties are optional. Omit `widget.settings` when the widget has no options. The runtime supplies an empty settings object.

```json
{
  "type": "number",
  "x-fullmeta-ui-behavior": {
    "presentation": { "showDefault": true },
    "widget": { "type": "quantity" }
  }
}
```

A string field with `x-fullmeta-modelReference` can omit the selector when it specifies `targetPath`, `targetProperty` and `choiceLabelTemplate`. Explicit field settings take precedence. Clearing an inferred selector writes `"x-fullmeta-ui-behavior": {}`. A keyed object does not infer a scalar selector.

A widget can also provide its own settings.

```json
{
  "type": "string",
  "title": "Coordinate filter (equals zero)",
  "x-fullmeta-ui-behavior": {
    "widget": {
      "type": "valueControl",
      "settings": {
        "hiddenWhenSiblingPropertyEquals": { "property": "entity", "value": "domain" },
        "optionalToggleLabel": "Restrict by coordinate"
      }
    }
  }
}
```

The JSON property key is the exact key stored in task JSON. The declaration's standard JSON Schema `title` is the readable caption shown beside that field in both schema view and task settings. Authors edit this one caption in the **Title** control. When `title` is absent, the editor derives a caption from the property key. `presentation` holds general field presentation annotations, and optional `widget` selects a specialized control and supplies its behavior settings. Field captions are not duplicated as `label` in either annotation branch. Labels for separate controls, choices, actions, and tree groups remain in their own settings. The relevant widget contract and method package validate supported values.

At runtime, the schema-driven form resolves the schema declaration, reads its `projectEditing` field annotation, selects the requested renderer, and passes presentation/widget settings to it. The value being rendered still comes from the task JSON. UI annotations do not get copied into that JSON and do not change its validation rules or Rust data model.

For example, `properties.incidentField` is the task key, while `title: "Incident factor"` is its caption. The widget annotation can still specify `quantity` and its unit behavior. A task item separately has a generated instance `id` and an editable instance `name`; neither is another caption for the `incidentField` schema declaration.

## 5. Widget authoring profiles

The interpreter owns reusable authoring profiles in a distinct root extension, outside its schema declaration tree:

```json
{
  "x-fullmeta-ui-schemaAuthoring": {
    "schema": "fullmeta-ui-schema-authoring/1",
    "format": "fullmeta-ui-behavior/1",
    "context": "schemaAuthoring",
    "presentation": {},
    "profiles": {
      "valueControl": {
        "format": "fullmeta-ui-behavior/1",
        "target": { "kind": "widget", "name": "valueControl" },
        "context": "schemaAuthoring",
        "payload": {
          "annotationKey": "x-fullmeta-ui-valueControl",
          "authoring": { "mode": "schemaValueForm" }
        }
      }
    }
  }
}
```

This is a minimal structural example; production profiles also declare the controls, labels, layout, visibility, and validation behavior needed by the schema editor. The profile map key and `target.name` must match. The supported authoring modes are currently `tree`, `configuredArray`, `schemaValueForm`, and `annotationForm`.

The profile describes how the schema editor presents and edits a field's widget annotation. It can identify the annotation key and a settings validation contract, and can select a built-in authoring mode or registered editor behavior. It is metadata, not executable code. Specialized behavior continues to be implemented by registered JavaScript editors/renderers where declarative controls are insufficient.

## 6. Resolution and validation

- The task editor consumes field-targeted `projectEditing` envelopes. The schema editor consumes widget-targeted `schemaAuthoring` profiles from the interpreter.
- Invalid envelope versions, targets, contexts, or payload structures are rejected by the language validators. Widget settings are also checked against their applicable widget contracts.
- Schema declaration resolution continues to support linked/imported and composed declarations. Annotation edits are made against the source declaration rather than writing metadata into task data.
- JSON Schema remains the authority for model data shape and validation. The UI language only describes presentation and editing behavior.
- The annotation catalog (`.module/annotations/annotation-catalog.json`) supplies common presentation fields and widget mappings to authoring/routing code. The language schema (`platform/ui/schemas/fullmeta-ui-behavior-1.schema.json`) describes the versioned envelope; `platform/ui/annotation-language.js` validates that envelope and tasks it into the in-memory view used by existing renderers.

## 7. Compatibility

New declarations use the direct field form. Readers still accept the earlier object containing only `payload` and the full versioned field envelope. The editor retains the format of existing declarations during edits. Partly specified envelopes are invalid. Widget profiles continue to use their own full envelope in the interpreter.

New field annotations belong under `x-fullmeta-ui-behavior`. New reusable authoring profiles belong in `x-fullmeta-ui-schemaAuthoring.profiles` on the interpreter. Do not add a per-application pointer to a widget profile file.

## 8. Runtime widget defaults as a future extension

The current language does **not** support a global widget profile that automatically applies runtime settings to every field using that widget. The current `widget` / `schemaAuthoring` profile configures the schema editor only. A task that needs a widget on a particular field should put the widget selection and settings in that field's `projectEditing` envelope; the task JSON itself can remain unchanged.

If reusable runtime defaults are needed later, add an explicitly runtime-scoped profile and define precedence, for example: widget defaults first, then field-specific settings override them. That requires a runtime resolver and validation rules. It should not reinterpret current schema-authoring profiles as runtime defaults. A language version change or an explicitly specified new branch should establish this combination before it is used.

## 9. Source map

- [Language schema](../../.module/annotations/fullmeta-ui-behavior-1.schema.json)
- [Annotation catalog](../../.module/annotations/annotation-catalog.json)
- [Language helpers and renderer projection](../../.module/annotations/annotation-language.js)
- [Schema interpreter and authoring profiles](../../method.method)
- [Task form resolver](../../.module/model-editor/schema-form.js)
- Archived migration record

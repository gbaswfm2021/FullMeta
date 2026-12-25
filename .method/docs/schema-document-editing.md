# Editing schema documents

`loader.html` starts the shared editor host. The host reads `x-fullmeta-schema`, resolves the appropriate interpreter, and mounts the editor widget selected by that interpreter. Both task files and method definitions normally use `modelEditor`.

## Open a schema

- In the workspace, right-click a method card and choose **Edit app**.
- To open a particular schema directly, use `loader.html?model=collections/research/fem.method`, replacing the model path with a workspace-relative JSON Schema file. This generic document host mounts the editor selected by the interpreting schema.
- In Model Editor, use **File → Open** to choose a schema document from the workspace.

The document must declare `$schema`, `$id`, and a relative `x-fullmeta-schema` path. That interpreter supplies schema-document validation and the editing controls.

### External references

Choose **External references** above the tree to inspect a referenced schema or a definition within it. Select a row to see its source path, the original `$ref`, the destination file and the read-only JSON. To edit a definition, open its own schema file separately.

Relative file paths start in the directory of the file declaring each reference, including references inside imported files and inherited method definitions. Use a file name for the whole document or append a JSON Pointer such as `#/$defs/binding`. Target documents need their own distinct absolute HTTP(S) `$id`. FullMeta reads files inside the workspace and does not download schemas from the web.

**Validate** and **Save** check the current draft against the referenced files again. Fix a missing file or definition before saving. **Save** writes only the opened file and preserves the original spelling of each `$ref`.

For task files, FullMeta looks up the method in the task folder, then searches each parent folder up to the global methods. The task package uses the resulting method definition, including any inherited definitions. Schema files use the schema document package, which adds tools for editing field definitions and annotations.

`method.method` defines the schema authoring tools. The widget catalog supplies standard authoring profiles, tree settings and presentation defaults. Add an override only for a setting that needs to differ from the catalog.

## Start a new method

Select a folder in the workspace and choose **New** beside **Methods**. FullMeta creates the method in that folder's `.applications/<id>/` directory, including when you select `projects`. The new schema uses the shared Model Editor. Its `model` object starts empty and its `x-fullmeta-ui-tree` declaration sets `infer` and `inferActions` to `true`. The first task includes the model object, required values and declared defaults. Set a default or provide an initializer for each required value that cannot be inferred.

Choose the schema root to see five groups of tools.

- **Data structure** defines fields, defaults, descriptions, constraints and reusable definitions. Start with **Fields and constraints**. In an inferred tree, right-click an object or array to open the same editor at that declaration.
- **Field settings** groups **Presentation**, **Widgets** and **References**. Presentation controls visibility, default display, placeholder text, toggle labels, icons and ordering. References sets the target and its filters.
- **Validation** opens **Validation requirements** for rules involving task data.
- **Runtime** offers independent settings for **Storage**, **External programs**, **API routes** and **Capabilities**. Add only the parts the method uses.
- **Graphics** creates or opens the console and its interfaces.

**Advanced** contains specialized controls such as collection actions, composition rules and root contracts. Explicit tree controls appear for schemas with existing tree bindings. Generated field tools appear when the schema declares generated fields. Existing schema documents keep their own declarations when opened.

**File → New…** while editing a schema uses the same `empty.schema.json` starter, then gives the new copy its own path, method ID, and interpreting-schema reference. It does not register another method. For a complete method workflow, see [Create a FullMeta method](../../.development/docs/application-development.md).

## Document-wide widgets

The interpreting schema registers document widgets in `x-fullmeta-ui-schemaAuthoring.presentation.documentWidgets`. Each entry names a widget type and the path to its data in the opened schema. The schema tree shows declarations; document-wide resources are opened from the schema root Settings panel instead of appearing as extra tree branches.

The Graphics console widget edits the opened schema's `x-fullmeta-ui-graphicsConsole` declaration in Settings. Its related Graphics interfaces resource opens the same schema's `x-fullmeta-ui-graphicsInterfaces` declaration, including renderers, actions, and external interfaces. The collapsed Schema source widget at the root exposes the remaining source fields. These widgets apply only while editing a schema; task model JSON keeps its existing tree and Graphics behavior.

## Item names

For a field, schema view shows the readable JSON Schema `title` above the smaller property key. The property key is the exact key stored in JSON. For example, `incidentField` can have `title: "Incident factor"`. The schema editor's **Title** control edits the caption. Gray placeholder text is a generated suggestion and is not stored until the designer enters a title. Widget annotations configure behavior and do not hold another field caption. Labels for choices and buttons name those separate controls.

The editor takes a declaration's readable title from JSON Schema and derives a label from the property key when needed. A reusable definition has a stable key under `$defs`. Its visible title can change without renaming the key or updating references.

Tree items can supply an icon through `x-fullmeta-ui-behavior.presentation.icon`. An inferred tree follows the data structure. Existing explicit trees may also contain unbound groups with their own titles and icons.

A variant can also constrain a model field with `properties.type.const`, for example `"impedance"`. This is the value required in task JSON to identify that item kind; it is not a caption source. `$defs.shared.impedanceBoundary` is the schema reference symbol for that declaration, while `title: "Impedance"` is its editable caption. The task instance's `id` has a different job: it identifies one added item.

Each task item keeps its own stable `id` and user-editable `name`. For example, a material assignment may have `id: "material_2"` and `name: "Copper"`. The instance name is the label shown for that task tree item. Right-click Add commands are actions declared by the interpreting schema and can include the type name in their wording.

## Batch authoring

Choose **Fields and constraints** and add fields under `#/properties/model`. Use **Structure** for properties, definitions, array items and required status. Use **Constraints** for bounds, choices, object conditions and other supported keywords. The two modes share one draft. To combine a root definition and model fields, choose **Schema root** (`#`) as the batch target.

For example, the following batch defines a reusable item, a collection and a scalar with a minimum.

```json
[
  {"op":"add","path":"#/$defs/Peak","value":{"type":"object","title":"Peak","properties":{"name":{"type":"string"},"width":{"type":"number","default":1,"exclusiveMinimum":0}},"required":["name","width"]}},
  {"op":"add","path":"#/properties/model/properties/peaks","value":{"type":"array","items":{"$ref":"#/$defs/Peak"},"default":[]},"required":true},
  {"op":"add","path":"#/properties/model/properties/gain","value":{"type":"number","default":1},"required":true},
  {"op":"set","path":"#/properties/model/properties/gain/minimum","value":0}
]
```

Enter parents before their children and use absolute schema JSON Pointers. The combined import also accepts TSV with `Operation`, `Path`, `Value JSON` and `Required` columns. Preview checks every row. Apply changes the open draft together. Validate checks the current document and Save persists it. The task tree, insertion template and collection menu are inferred from the saved declarations.

Agents can inspect `summary.authoringTools` for the primary tools and `commands.advancedAuthoringTools` for specialized ones. Each tool's `sections` lists its related commands. Pass the rows above as `rows` to `schema.batch.preview`, inspect the result and call `schema.batch.apply` on a successful preview. Use the current `expectedRevision` for each command, then `document.validate` and `document.save`. For specialized edits use `schema.openTool` with the tool or section ID. A missing graphics resource requires an explicit `create: true`.

**Reusable definitions** lets you edit, patch, extract or copy definitions. Use **Fields and constraints** for batch edits to `$defs` and task properties together. The **Advanced** group includes special collection behavior and a read-only schema branch audit.

## Runtime setup

With a method ID declared under `properties.application.const`, choose `runtime-storage` to set task file and directory names. Use `runtime-programs` to register an executable or script, such as `bin/solver` or `export.py`, and its allowed entry names. A relative program path starts in the method directory that declares it. The `runtime-routes` tool binds API actions and `runtime-capabilities` defines facts and compatibility checks. Each tool previews its own changes. Storage alone can be configured before an engine or graphics console exists.

## Validation requirements

Use standard JSON Schema constraints for a single field. For conditions across fields, open **Validation requirements**, add a rule and choose its scope, predicate and diagnostic. Preview checks the generated rules. Apply saves the requirements in the open draft. New programs use `fullmeta-declarative-rules/2` in `x-fullmeta-rules.declarative`. The compiler produces executable rules in memory. Existing programs retain their format, and schemas with several validation targets offer a selector.

The interpreter uses the same `validation-program.schema.json` for the default program and named `x-fullmeta-…Validation` programs. When changing the language in `declarative-schema.js`, run `node platform/ui/widgets/validation-program/generate-validation-schema.mjs` from the FullMeta root. Append `--check` to verify the generated file without writing it.

### Existing assertion programs

A violet **Validation N** badge beside a schema field shows assertion rules that read that field or a descendant. The badge is a navigation aid: the rule itself remains in a top-level FullMeta validation program such as `x-fullmeta-rules`. The dialog shows the rule message and expanded logic; its conditions, selectors, and diagnostic path are available in a collapsible section.

Edit the highlighted assertion text and choose **Apply rule changes**. For example, `not(contains(values($address · "/membership"), "boundary"))` is an editable spelling of the underlying JSON `op`/`args` expression. The editor suggests available variables and operation names. The text editor is offered when the expression can round-trip to the same JSON; use the structured editor for other expressions. Apply changes the open schema document; use **Save** afterward. Closing the dialog without applying discards textbox edits.

Expand **Conditions, selectors, and diagnostic path** to edit the `if` and `when` conditions, collection selectors, and error location together with the assertion. A changed read target requires a diagnostic-path or collection-selector edit in the same apply, unless the rule intentionally keeps a root diagnostic location. The editor checks the source rule and its context for intervening changes, then refreshes the field badges. The structured rule editor remains available for the full program tree. Task model JSON continues to use the same validation programs and editing behavior.

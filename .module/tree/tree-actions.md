# Tree actions from method definitions

## Explicit collection menus

Put the item template or factory on the menu entry that creates it. The
collection supplies the destination. The same visibility conditions control
the menu and the insertion.

```json
{
  "when": {"scope": "collection", "path": ["model", "samples"]},
  "entries": [
    {
      "action": "add-sample",
      "label": "Add sample",
      "template": {"id": {"$generate": "id", "base": "sample"}, "value": 1}
    }
  ]
}
```

A menu entry can also select `"factory": "schemaItemTemplate"` with a
`variant`, or a catalog with a registered factory. The platform still reads
legacy `insertions` and gives matching explicit records precedence. Use them
for special destinations such as copying a selected row or adding a nested
settings object. Template values are method data.

## Inferred menus

A method can opt in with `inferActions` on its root `x-fullmeta-ui-tree`. The independent `infer` switch controls how FullMeta finds the tree nodes. Existing methods can keep explicit menus and insertion records.

```json
{
  "x-fullmeta-ui-tree": { "infer": true, "inferActions": true },
  "properties": {
    "model": {
      "type": "object",
      "properties": {
        "samples": {
          "type": "array",
          "items": {
            "type": "object",
            "title": "Sample",
            "required": ["type", "id", "name", "weight"],
            "properties": {
              "type": { "const": "sample" },
              "id": { "type": "string" },
              "name": { "type": "string" },
              "weight": { "type": "number", "default": 1 }
            }
          }
        }
      }
    }
  }
}
```

The Samples collection offers **Add Sample**. The shared item factory creates a new ID and name and reads the default weight from the field. A named row offers Rename, Duplicate and Delete. A duplicate uses the editor's cloning helper. A collection at its minimum length cannot use the inferred Delete command.

## Choosing a destination

- An ordinary collection appends to its own array. A collection with `items.oneOf` offers a choice per supported object kind. Prefer distinct `type.const` values. FullMeta turns `samplePoint` into `add-sample-point`.
- When a collection uses `x-fullmeta-tree: "transparent"`, its parent receives the Add menu. Use one transparent collection per parent or supply an explicit target. Selecting a leaf offers insertion after it. A group whose child array refers to the same item union offers insertion inside it.
- A definition table with one visible creation command uses that command for a new row. Multiple choices require an explicit selection.
- Shared code compiles the rules in memory for the loaded schema. It evaluates visibility, permissions, IDs, and defaults for each request. The generated rules are never saved to a task.

## When a command needs extra information

Keep exceptions close to the data. A collection's `x-fullmeta-actions` can disable inference with `false`. The options `add: false`, `duplicate: false`, `duplicateLabel` and `order` cover more specific cases. The order is a list of kind IDs and leaves the underlying schema branch order intact.

An item kind can use `x-fullmeta-actions.name` for an initial name different from its title and `label` for the menu wording. Use normal field defaults first. If creation depends on document state, `defaultsWhen` is a list of patches. Each has a tree condition in `when`, a map of replacement values in `set`, and an optional list of keys to `omit`. These patches affect new items only.

An explicit menu for the same scope and path takes precedence. Use a registered factory directly on a menu entry when creation needs method logic. The entry's `visibleWhen` also gates insertion. For example, a collection entry can be written as follows.

```json
{
  "action": "add-measurement",
  "label": "Add measurement",
  "factory": "newMeasurement",
  "variant": { "unit": "m" }
}
```

The default destination is the target array. Use an explicit `destination` for another array or optional settings object. A method with guarded row commands can use `"inferActions": { "duplicate": "app.copy", "delete": "app.remove" }` and implement those commands in its package. Methods with custom tree plans pass the loaded schema and the shared `schemaItemTemplate` factory to `createSchemaTreeActionPlans`.


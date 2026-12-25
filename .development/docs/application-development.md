# Create a FullMeta Method

FullMeta uses three kinds of document. All are JSON files with role-specific extensions `.module`, `.method` and `.task`.

| Kind | Interpreter | Purpose |
| --- | --- | --- |
| Module | `module` | Share code, widgets or services. |
| Method | `method` | Define the inputs, controls and operations available to a Task. |
| Task | A Method name, or a list of interpreters | Hold concrete inputs and references to any results. A Task may have no saved output. |

The two root definitions interpret themselves. The shared editor lives in `.module/`. The Method Editor uses it to edit definitions. A Method can use any number of Modules. A Task can have more than one interpreter, such as Workspace and Knowledge Graph for `.metadata.task`.

## Resolution

Use one stem per folder across the three extensions. A document can have a sibling resource folder named with a leading dot and its stem. For example, graphics.module pairs with .graphics/.

A Module defaults to the interpreter named module and a Method defaults to method. Tasks declare their interpreter explicitly. Resolve a component name at the current folder and then at successive ancestors. An extension looks above its own folder for its parent.

Use a bare name such as "graphics" or a reference such as {"name":"graphics","id":"…","version":1} for schema, extends and uses. The optional id and version constrain the nearest match. A mismatch stops resolution. A dependency in uses can also supply an alias with "as". Exports map public names to relative files.


- `x-fullmeta-schema` names the interpreter. For a list, the first is the default. Click another badge in Folder contents to use that interpreter.
- `x-fullmeta-uses` lists dependencies. The nearest matching filename wins, starting in the document's folder and walking up through its ancestors.
- `x-fullmeta-extends` names a parent definition. A same-name extension starts the search one folder higher. Keep only the changes in the extension.
- `x-fullmeta-exports` names entry files relative to the paired resource folder. The default JavaScript export can be imported using the Module name, for example `@fullmeta/geometry`.

## Example

Choose **New** in Workspace under **Methods and Modules**. A Method named Weather creates `weather.method` and `.weather/` in the selected folder. Click its title to open the Method Editor. Choose **Create Task** to start a Task. Methods used only as interpreters can open an existing document through its badge.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://example.org/weather",
  "x-fullmeta-version": 1,
  "title": "Weather",
  "description": "Record a temperature.",
  "type": "object",
  "properties": {
    "application": {"const": "weather", "title": "Method"},
    "model": {"type": "object", "properties": {"temperature": {"type": "number", "default": 20}}}
  },
  "required": ["application", "model"],
  "x-fullmeta-ui-editor": {"widget": "modelEditor"},
  "x-fullmeta-ui-tree": {"infer": true, "inferActions": true}
}
```

The filename supplies the discovery ID. The `application` field is a data contract used by model creation and native tools. The title and description supply the card text. Use `x-fullmeta-release` for a package release string and `x-fullmeta-version` for the integer schema version.

## Optional implementation

Place implementation files in `.weather/` and examples in `.weather/examples/`. A runtime Method can declare `"x-fullmeta-exports": {"package":"package.js","schemaLoader":"schema-documents.js"}`. A scoped package uses `./package.js` and `./schema-documents.js`. Extensions can inherit a loader. A JavaScript Module can declare `"x-fullmeta-exports":{"default":"index.js"}`. Keep runtime declarations in `x-fullmeta-runtime`. Review code before authorizing it. Executable packages and JavaScript entry files require matching installation pins in `.core/`.

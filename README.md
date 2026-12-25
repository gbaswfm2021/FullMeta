# FullMeta documentation

## Modules, Methods and Tasks

FullMeta stores all three kinds of document as JSON with role-specific extensions `.module`, `.method` and `.task`. Modules and Methods are reusable **components**. A Task is a specific instance of a Method.

| Aspect | Module | Method | Task |
| --- | --- | --- | --- |
| Role | Provides reusable functionality | Defines how to do a kind of work | Specifies the work to do |
| Programming analogy | Library | Class or callable function | Instance or invocation |
| Evaluation | Supplies operations used by a function | Defines the function `f` | Supplies input `x` and may record a result `r = f(x)` |
| Contents | Code, widgets, services or binaries | Input schema, UI annotations, operations and validation rules | Input values, settings and references to results |
| Interpreted by | `module.module` | `method.method` | A Method such as `plotstudio.method` |
| Code reuse | Exposes shared functions and controls | Can extend another Method and provide specialized code | Usually supplies data only |
| User interface | Provides controls | Assembles controls and defines their behavior | Supplies the values displayed and edited |
| Results | Provides operations that other components call | Defines how results are produced | Can reference saved results or have no saved output |
| Examples | Graphics, Geometry, Core | FEM, RCWA, PlotStudio | `example-a.task`, `example-b.task` |
| Workspace color | Cyan | Cyan | Light purple |

For example, PlotStudio uses the Graphics and Geometry Modules. Both `example-a.task` and `example-b.task` use the PlotStudio Method, each with its own data and layout.

The root definitions `module.module` and `method.method` interpret themselves. The shared editor lives in `.module/`. The Method Editor uses it to edit definitions. A Task can have multiple interpreters. For example, Workspace and Knowledge Graph provide different views of the same `.metadata.task` file.

## Resolution

Use one stem per folder across the three extensions. A document can have a sibling resource folder named with a leading dot and its stem. For example, graphics.module pairs with .graphics/.

A Module defaults to the interpreter named module and a Method defaults to method. Tasks declare their interpreter explicitly. Resolve a component name at the current folder and then at successive ancestors. An extension looks above its own folder for its parent.

Use a bare name such as "graphics" or a reference such as {"name":"graphics","id":"…","version":1} for schema, extends and uses. The optional id and version constrain the nearest match. A mismatch stops resolution. A dependency in uses can also supply an alias with "as". Exports map public names to relative files.


- `x-fullmeta-schema` names the interpreter. For a list, the first is the default. Click another badge in Folder contents to use that interpreter.
- `x-fullmeta-uses` lists dependencies. The nearest matching filename wins, starting in the document's folder and walking up through its ancestors.
- `x-fullmeta-extends` names a parent definition. A same-name extension starts the search one folder higher. Keep only the changes in the extension.
- `x-fullmeta-exports` names entry files relative to the paired resource folder. The default JavaScript export can be imported using the Module name, for example `@fullmeta/geometry`.

## Using FullMeta

- [Workspace and menus](.workspace/docs/workspace.md): open documents, navigate tasks, use layouts and find contextual Help.
- [Method Editor](.method/docs/README.md): create and edit interpreting schemas.

## Building methods

- [Create a FullMeta method](.development/docs/application-development.md)
- [Platform architecture](architecture.md)
- [Method platform contract](.core/docs/application-platform-contract.md)
- [Method specification convention](.development/docs/application-specifications.md)
- [Workspace method contract](.workspace/docs/workspace-application-contract.md)
- [Frontend provider contract](.module/docs/frontend-provider-contract.md)
- [Native operation contract](.core/docs/native-operation-contract.md)
- [HTTP API and executable registries](.core/docs/api-and-executable-registries.md)
- [Document Kernels and interpreting schemas](.kernel/docs/kernel-contexts-and-interpreting-schemas.md)
- [Declarative validation language](.core/docs/declarative-validation-language.md)
- [Native DLLs and the Rust SDK](.core/docs/native-sdk.md)

Methods own their domain-specific guides. When a method document is open, Help > Documentation opens the guide beside its interpreting schema.

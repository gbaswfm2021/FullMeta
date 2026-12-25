# Architecture and ownership

The Method Editor interpreter is `platform/method/method.schema.json`.
An opened schema names its interpreter through `x-fullmeta-schema`; the shared
document host resolves that interpreter and mounts its declared editor. The same
host can open the interpreter itself and can open a task through a method
schema authored with it.

| Concern | Owner and boundary |
| --- | --- |
| Schema declarations, metadata, UI bindings and validation program source | Open schema document and its interpreter |
| Active document, canonical path, selection, draft, guarded commands and Save | Shared editor host and document services |
| Schema projection, candidate building and authoring dialogs | Method Editor authoring interfaces, using the shared host transaction |
| Field, tree, component and graphics presentation | Registered shared widget and its public contract; method-owned widgets remain method-owned |
| Eligibility, model data, normalized graphics, method actions and native requests | Method definition, package and providers |
| Structural validation and executable rule evaluation | Shared model runtime with supplied schema, model, documents and context |
| Operation-specific checks, numerical processing and artifacts | Selected application/runtime provider at its declared boundary |

Human controls and WebMCP commands use the same controller and guarded state.
Preview creates a candidate; Apply updates the open draft; Save writes it;
Validate invokes the applicable validation route. The interpreter's own
validation program count does not describe the programs a method definition
can author. See [workspace](contracts/workspace.md), [WebMCP](contracts/webmcp.md)
and [validation](VALIDATION.md).

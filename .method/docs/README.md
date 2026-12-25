# Schema authoring guide

This is the local Help entry for documents interpreted by [method.method](../../method.method), including method definitions and the Method Editor's own schema. The dedicated `platform/method/` folder owns this interpreting schema and its user guide. A model interpreted by a method definition uses that schema's sibling `docs/README.md` instead.

This guide describes the Method Editor and the capabilities available to method authors.

## Author and review a schema

Follow [Schema document editing](schema-document-editing.md) for the tree, field declarations, definitions, structure/constraint batches and authoring dialogs. Select a declaration to edit its ordinary schema fields in Settings. Keep document structure, UI annotations, validation requirements and runtime bindings as separate declarations.

The [authoring tool guide](authoring-tools.md) lists the available tool groups,
their purposes and the main input and transaction boundaries.

Preview creates a checked candidate. Apply changes the open draft; Save persists it. Validate reports the current candidate's checks. Pending raw input, applied edits, saved state and validation freshness remain separate. A rejected batch or stale candidate must not partially apply. Use File > Open and the in-application import pickers for files inside FullMeta.

## Declarative interfaces

- [Validation rules for a method](validation-rules.md) explains how authored requirements become executable rules and how to check them against task models.
- [UI annotation language](ui-annotation-language.md) explains shared UI declarations and their scope.
- [Declarative validation obligations](../../.core/docs/declarative-validation-language.md) specifies `fullmeta-declarative-rules/1`, neutral predicates, scopes, diagnostics and generated executable rules. **Validation requirements** authors obligations; native bulk and dedicated native editing controls have been retired. Existing programs are not converted automatically, and mismatched generated rules require explicit regeneration.
- Widget packages and catalog interfaces and shared UI contracts describe registered widgets, checked options, public exports and reuse.
- [Using shared UI widgets](shared-widgets.md) explains their roles in the editor and in method task models.
- [API, executable and compact native bindings](../../.core/docs/api-and-executable-registries.md) describes registry ownership and versioned operation bindings. The [platform registry](../../.core/contracts/native-operations.json) is an empty generic registry; methods supply their own operation descriptors. These bindings select existing declared capabilities; adding a declaration alone does not implement a method operation.
- [Method development](../../.development/docs/application-development.md) distinguishes schema-only methods from method-owned runtime packages.

Schema authors write declarations, not JSX. Method-owned visual components use the supplied framework only when shared widgets do not cover the required behavior.

The Method Editor uses some shared widgets to edit schema documents. An
method definition can also select other registered widgets for its own task
models. Choose a widget from the catalog, configure its supported settings and
data binding on the method definition, then open a representative task to
check the resulting control and saved value. The widgets available to an
method are not limited to those visible when the editor opens its own
interpreter.

## Files, layouts and development tools

The [workspace/file/layout guide](../../.workspace/docs/workspace.md) covers canonical paths, nested pickers, the two pane arrangements, ordinary menus and contextual Help. Help normally resolves beside the active interpreting schema, not beside whichever JSON document happens to be open.

For platform or method component work, use the [shared method contract](../../.core/docs/application-platform-contract.md), frontend build/watch guide and visible debugging guide. JSX sources compile to public JavaScript entries. Human editing and WebMCP use the same guarded commands; watch/replay is optional development tooling.

In a browser that supports WebMCP, the open editor exposes discoverable tools to
inspect its current document and invoke supported semantic commands. Discover
the available descriptors and their arguments in that session. These tools use
the same draft, Preview, Apply, Save, validation and target guards as the visible
editor. The debugging guide
describes registration status, commands and the separate optional debug bridge.

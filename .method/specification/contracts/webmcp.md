# WebMCP editor interface contract

WebMCP exposes the active editor's public controller to a capable browser. It
is another entry point to the same current document, draft, selection, validation
and guarded commands used by visible controls. The shared
[frontend provider contract](../../../docs/frontend-provider-contract.md) and
[editor debugging guide](../../../ui/editor-debugging.md) define the platform
registration and tooling details. Debug/bridge/fixture capabilities are separate
from the ordinary native WebMCP tools and do not establish a live result.

## Discovery and lifecycle

**WM-01.** When the browser exposes a supported producer API, register the
ordinary editor inspection, state, command and checkpoint capabilities with
their current discoverable names, descriptions, JSON input schemas and
annotations. An external caller discovers the descriptors before invocation;
it must not assume a fixed suffix or a fixed number of method tools.
Unsupported, pending, partial and failed registration are reported truthfully.
Successful producer registration alone does not prove external discovery.

**WM-02.** Prefer `document.modelContext` when available; use the documented
legacy navigator adapter only when the current interface is absent. A current
API registration rejection must not trigger silent legacy fallback. Validate
the descriptor set before registration. Cleanup releases only this page's
registrations. Registration abort or tool removal must not silently cancel an
already-running operation; an explicit operation Stop is a separate command.

## Commands and document ownership

**WM-03.** Inspect and checkpoint report the active canonical document,
selection, resolved paths and current state without mutation. Command discovery
reports argument shapes and availability. A semantic field, tree, schema-tool,
validation or document command uses the same method handler, draft,
availability checks, candidate validation, revision guards and Save path as
the equivalent visible control. Invalid input or a stale document/target must
return an actionable error and leave the relevant documents unchanged.

When a validation result exists, inspection includes `validation.current`. It is
true only when the validated model still matches the current model and there is
no pending Settings draft, JSON draft or tree rename. A previous result remains
available with `current: false` until the current state is validated again.

**WM-04.** Commands operate on the current session and its actual service mode;
they do not silently switch to fixture or live mode. Preview, Apply, Save and
Validate remain distinct. A command does not get permission to overwrite a file
or bypass a method action's normal checks merely because it was invoked
through WebMCP. Input and results are serializable JSON; malformed input,
handler failure, cancellation and unserializable output produce structured
errors. Invocation cancellation, registration cleanup and method operation
cancellation have distinct lifecycles.

## Ordinary tool shapes

The current editor publishes these base capabilities; the browser may expose
session-specific name suffixes. The discovered descriptor is authoritative for
the candidate's complete input schema and available command enumeration.

| Capability | Current input and purpose |
| --- | --- |
| `fullmeta_editor_inspect` | Optional `section`: `summary`, `commands`, `tree`, `settings`, `surface`, `dialogs`, `files` or `all`. Return the selected current view, including command argument schemas and availability where requested. |
| `fullmeta_editor_state` | Empty object. Export serializable editor state and raw drafts without restoring or writing them. |
| `fullmeta_editor_checkpoint` | Optional `name` and `panel` (`settings`, `tree`, `dialog`, `canvas`). Settle and inspect the specified visible panel; canvas checkpoints can include pixels. |
| `fullmeta_editor_command` | Required `command` and optional object `args`. Invoke a discoverable normal editor command, including schema authoring, field/tree actions, validation and Save. Revision and target guards belong in the command's current argument contract. |

The command tool's current enumeration includes `schema.openTool`,
`schema.tool.state`, `schema.tool.update`, `schema.tool.preview`,
`schema.tool.apply`, `schema.batch.preview`, `schema.batch.apply`,
`selection.select`, `tree.toggle`, `field.change`, `widget.action`,
`document.validate` and `document.save`, alongside workspace, editing,
dialog and method operations. A caller must inspect the live command schema
and supply the expected revision when supported; the list above does not grant
permission to perform an action or bypass its normal UI guards.

The per-command schemas exposed by inspection describe the handler's public
arguments, including required arguments and the shared `expectedRevision` guard.
Context-dependent constraints still run in the normal handler. In particular,
`field.optional` requires both a field path and a boolean `present`: omitting
`present` or providing a non-boolean must fail without changing the draft.
Validation-rule authoring describes the accepted obligation fields, and tree
rename commands describe the active rename rather than accepting an unrelated
tree target.

For a lossy scan mode change, `widget.action` first returns `confirmationRequired`,
the loss message and `confirmationRevision` without changing the draft. To
confirm, repeat the same widget, path, action, row and value with
`args.confirmed: true` and `expectedRevision` equal to that revision. A missing,
reused or stale confirmation is rejected; changing selection, document or draft
invalidates it. Apply and Save remain separate commands.

## Acceptance scope

The former WM-A1–A7 acceptance matrix was removed from the active specification run by user direction on 2026-11-12. Its previous results are retained in [`webmcp-acceptance-archive-2026-11-12.md`](../../evidence/webmcp-acceptance-archive-2026-11-12.md) as historical evidence, outside the current acceptance scope.
# Method Editor requirements

The target is the shared method for authoring interpreting schemas and
declaring task UI and validation, including its ability to interpret its own
schema. These requirements apply independently of method domain. The
contracts linked below define detailed behavior; the acceptance protocols define
how to assess an identified candidate.

| ID | Required capability | Contract and evidence |
| --- | --- | --- |
| REQ-01 | Open, display, edit, validate, Save and reopen a schema document through its declared interpreter. | [Workspace](contracts/workspace.md); L1-01, L1-04, L2-08 |
| REQ-02 | Task schema declarations into an editable tree and Settings while retaining their source paths, keys, references and unrelated content. | [Behavior](contracts/BEHAVIOR.md), [declaration tools](contracts/declaration-tools.md); DT-A1–A9 |
| REQ-03 | Author structure, constraints, reusable definitions, annotations, tree actions and runtime bindings through supported controls with guarded candidate transactions. | [Authoring](contracts/authoring.md), [integration tools](contracts/integration-tools.md); AUTH, DT and IT cases |
| REQ-04 | Author and preserve validation programs that can be executed against method task models by the applicable caller. | [Validation](VALIDATION.md); VA, VP and EV cases |
| REQ-05 | Declare and use shared widgets in the editor and in method definitions without method-specific assumptions in shared components. | [Widget contract](contracts/shared-ui-widgets.md), [widget matrix](contracts/widget-acceptance.md); WA, SWC, GW and CW cases |
| REQ-06 | Expose supported visible and WebMCP operations through the same current-document commands and guards. | [WebMCP](contracts/webmcp.md); excluded from this acceptance run by scope decision. |
| REQ-07 | Keep schema document validation, task validation, draft state, persistence and operation execution distinct and observable. | [Data model](DATA_MODEL.md), [validation](VALIDATION.md), [runtime](RUNTIME.md) |

Full acceptance requires both levels and every applicable contract case on the
same identified candidate. A named capability or a passing structural validator
alone is not evidence for an unobserved UI or runtime behavior.

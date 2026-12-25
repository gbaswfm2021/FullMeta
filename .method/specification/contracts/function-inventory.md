# Method Editor function inventory

This inventory identifies the current interpreter's authoring surfaces and
maps each one to a detailed behavior contract and acceptance cases. It records
the present implementation inventory; case execution is reported separately.
Source: `platform/method/method.schema.json`,
`x-fullmeta-ui-schemaAuthoring.presentation`, and the self-hosted editor.
An entry in the schema may be composed into another visible control rather than
shown as a separate button. Its actual entry point is included in the controlling
tool contract and must be checked during Level 1 acceptance.

## Workspace and self-hosted document

The current root view presents File, Edit, View and Help; saved/unsaved and
validation status; the canonical file path; the document tree and Validate;
Graphics Console with structure counters and branch audit; and Settings. Root
Settings displays the schema identifier, JSON Schema dialect, author,
description, title, interpreter reference and UI annotation catalog when
present. It also shows task readiness, grouped authoring tools, validation
program creation and registered document resources. The visible self-hosted
document is a schema interpreted by itself; this observation does not establish
that its every operation passes acceptance.

## Document resources

| Resource label | Schema path | Host presentation |
| --- | --- | --- |
| Graphics console | `x-fullmeta-ui-graphicsConsole` | Root Settings; links to Graphics interfaces |
| Graphics interfaces | `x-fullmeta-ui-graphicsInterfaces` | Root Settings |
| Model Editor UI | `x-fullmeta-ui-modelEditor` | Structured editor |
| Program UI | `x-fullmeta-ui-program` | Structured editor; Create when absent |
| Tree UI | `x-fullmeta-ui-tree` | Structured editor |
| UI behavior | `x-fullmeta-ui-behavior` | Structured editor |
| Schema authoring UI | `x-fullmeta-ui-schemaAuthoring` | Structured editor |
| UI annotation catalog | `x-fullmeta-ui-annotationCatalog` | Structured editor |
| Schema source | Document root | Source editor |

## Authoring tool inventory

| ID | Declared label | Group |
| --- | --- | --- |
| bulk-schema-authoring | Bulk schema authoring | Field authoring |
| bulk-annotations | Other UI annotations | Field authoring |
| bulk-widgets | Bulk widget settings | Field authoring |
| bulk-constraints | Bulk field constraints | Field authoring |
| nested-structure | Nested field structure | Field authoring |
| bulk-edit-actions | Bulk collection actions | Field authoring |
| bulk-references | Bulk field references | Field authoring |
| object-rules | Object rules | Field authoring |
| generated-overlays | Generated field overlays | Field authoring |
| bulk-validation | Validation requirements | Validation rules |
| bulk-contracts | Root contracts | Root contracts |
| branch-audit | Schema branch audit | Root contracts |
| tree-annotations | Tree annotations | Root contracts |
| runtime-routes | Runtime API routes | Root contracts |
| root-constraints | Root schema constraints | Root contracts |
| conditional-definitions | Conditional definitions | Root contracts |
| local-definitions | Local definitions | Root contracts |
| definition-patches | Patch reusable definitions | Root contracts |
| definition-worksheet | Reusable definition worksheet | Root contracts |
| definition-refactor | Factor schema reference | Root contracts |
| copy-definitions | Copy reusable definitions | Root contracts |
| editor-widget | Editor widget | Integration |

## Coverage rule

For every resource, tool, tree action and menu command, its controlling
specification identifies its entry point, applicability, source and target
paths, fields and choices, initial and disabled states, input formats, validation,
Preview/Apply/Cancel/Save effects, error and stale-target behavior, preservation
rules and expected visible outcomes. The detailed cases link to focused schema
acceptance and task replay where applicable. A written case is an expected
result, not evidence it has passed; record an unobserved case as pending in the
acceptance evidence.

## Contract and acceptance map

The mapping identifies the controlling contract and initial focused case. It is
not evidence that every control or state has already been observed or passed.
The saved interpreter and visible UI determine whether a tool is directly shown
or reached through a parent dialog.

| Tool IDs | Contract and initial case |
| --- | --- |
| bulk-schema-authoring, bulk-constraints, nested-structure | [DT-01–03, DT-11 and DT-A1–A2/A9](declaration-tools.md); [IT-07 and IT-A7](integration-tools.md) |
| bulk-annotations | [AUTH-06/06a and RA-04–05](authoring.md) |
| bulk-widgets | [IT-01/IT-01a and IT-A1/A18–A20](integration-tools.md); [widget acceptance](widget-acceptance.md) |
| bulk-edit-actions | [IT-02/02a and IT-A2/A21–A23](integration-tools.md) |
| bulk-references | [DT-04/04a and DT-A3/A20–A21](declaration-tools.md) |
| object-rules | [DT-05/05a and DT-A4/A16](declaration-tools.md) |
| generated-overlays | [IT-05 and IT-A5/A16–A17](integration-tools.md) |
| bulk-validation | [validation specification](../VALIDATION.md) and [validation acceptance](validation-acceptance.md) |
| bulk-contracts | [AUTH-08/08a and RA-01–03](authoring.md) |
| branch-audit | [IT-10/10a and IT-A10/A27](integration-tools.md) |
| tree-annotations | [IT-06/06a and IT-A6/A24–A25](integration-tools.md) |
| runtime-routes | [IT-08/08a and IT-A8/A28–A29](integration-tools.md) |
| root-constraints | [DT-06/06a and DT-A5/A17](declaration-tools.md) |
| conditional-definitions | [DT-07/07a and DT-A6/A18–A19](declaration-tools.md) |
| local-definitions | [IT-03 and IT-A3/A14–A15](integration-tools.md) |
| definition-patches | [DT-09 and DT-A7/A14–A15](declaration-tools.md) |
| definition-worksheet | [DT-08 and DT-A10–A11](declaration-tools.md) |
| definition-refactor | [DT-10 and DT-A8/A12–A13](declaration-tools.md) |
| copy-definitions | [IT-04 and IT-A4/A12–A13](integration-tools.md) |
| editor-widget | [IT-09 and IT-A9](integration-tools.md); [modelEditor acceptance](widget-acceptance.md). Task integration is separately specified by IT-11/IT-A11. |

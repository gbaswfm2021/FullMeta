# Method Editor behavior replay protocol

This protocol turns the editor and shared-widget contracts into two-level
acceptance. This protocol excludes WebMCP discovery, parity, and lifecycle
acceptance cases; those operations remain specified in `webmcp.md` but are
outside this acceptance run. All checks use one identified interpreter, editor host and widget
catalog. The saved interpreter and all resolved references are the Level 1
candidate; Level 2 authors neutral schemas with that candidate and opens neutral
tasks through those schemas. A helper-only result is supporting evidence,
not a visible replay result.

## Candidate and fixtures

Record the exact saved interpreter path and content digest, resolved references,
frontend build and shared catalog identities, host surface, specification
revision, and case starting documents. Recheck identities before completion.
If any changes, record the new candidate and rerun affected cases. Use disposable
copies and separate writable documents for cases that would interfere. Define
expected outcomes from the contracts before executing each case.

## Frozen scope and monitor detail

Use [acceptance matrix v1](widget-acceptance.md#fixed-scope-and-acceptance-monitor-presentation)
as the complete replay scope. Expand each case exactly once before starting:
where a legacy case has no checklist or shows `0/0`, derive its fixed
requirements from the applicable contract and catalog entry, assign stable
IDs, and record them in the matrix. Freeze that set for the matrix version.
Each WA has its stable L1 and L2 requirement IDs and only the focused cases
named in its matrix row. The WID/SWC cross-cutting suite is fixed separately.
Do not add open-ended "reconcile" or "verify" steps, or change counts as
findings appear. Record new findings against an existing requirement in the
follow-up list. A scope change requires a new matrix version and an explicit
impact review. Keep completed requirements complete; rerun only after a
documented candidate-impact review.

The monitor's **28 WA + 8 Level 1 rows (36 total)** are a completed subtotal,
not the entire acceptance run. Report the nine fixed Level 2 rows separately.
Expand each Level 2 row once into a small, evidence-oriented checklist before
replay; freeze its item IDs and denominator in the evidence crosswalk. The
monitor shows that fixed `i/N` checklist for the active row. A newly observed
bug is recorded against an existing item or in follow-up; it never adds more
steps to the current row.
Before row evidence is reconciled, show the matrix as partial or unreconciled
rather than assigning a guessed `0/N` or `N/N` count. Once reconciled, derive
the `PASS/N`, `PARTIAL`, and `UNVERIFIED` counts from the fixed nine-row status
table in the evidence crosswalk and identify the first non-PASS row in protocol
order. Do not grow the table while working a row. Report the fixed SWC-01–08
composite cases and the bounded WID follow-up list in separate counters because
their requirements overlap. A 36/36 subtotal must never by itself set the
overall assessment to complete. Mark acceptance complete only after every
applicable protocol scope and residual normative gap is closed.

The acceptance monitor labels the 36-row WA + Level 1 subtotal explicitly and
shows other fixed scopes and their status beside it. The acceptance monitor
detail presents, for each WA, its ID, widget, ledger
status, concise evidence summary, and fixed-requirement progress as a count
(for example, `2/3 requirements complete`). Expanding a WA shows each fixed
requirement ID (`WA-nn-L1`, `WA-nn-L2`, and its assigned focused cases), an
explicit COMPLETE or OPEN state, and dated supporting evidence. Show follow-up
notes in a separate section outside the fixed-requirement count. Keep completed
evidence visibly distinct from open requirements. Totals count the fixed WA
cases and separately scoped Level 1 observations; supporting notes do not
affect the denominator. Never render a `0/0` task counter: a legacy empty case
must receive its one-time fixed scope before replay, and an empty historical
note list should be described as having no notes recorded. The compact
dashboard follows the same scope and status rules.

During active replay, use the dynamic
[`acceptance-monitor-live.html`](../../evidence/acceptance-monitor-live.html) as the live
progress view. It refreshes the ledger, crosswalk, matrix, protocol and
requirement trace every 60 seconds without cache, and checks the recorded
historical WA-20/WA-21 fixture paths. Start the local server from the repository
root with `powershell -ExecutionPolicy Bypass -File scripts/start-server.ps1`
when it is not already running. `acceptance-monitor.html` and
`acceptance-dashboard.html` are static history pages with no runtime scripts or
fetches. Treat `acceptance-monitor.html` as the frozen visual/content reference
for developing `acceptance-monitor-live.html`. Keep the live page's sections,
counts and fixed checklists aligned with the reference; compare both against the
same source revision. Do not hand-edit or overwrite the frozen snapshots while
changing the live implementation. If a new archive is requested, run the
snapshot scripts from the repository root with a new `--output=` filename in
the evidence directory. Each generator refuses to overwrite an existing file.
For example:

```powershell
node scripts/embed-schema-editor-acceptance-monitor.mjs --output=platform/method/evidence/acceptance-monitor-history-<unique-name>.html
node scripts/embed-schema-editor-acceptance-dashboard.mjs --output=platform/method/evidence/acceptance-dashboard-history-<unique-name>.html
```

Do not use either static snapshot as live status.

The live monitor must validate the complete fetched source set before replacing
the displayed progress. On a refresh error, keep the last fully rendered view,
show the last successful update time and a direct link to the static monitor
snapshot.
On a fresh load that cannot reconcile its sources, show the error and fallback
link clearly. A matrix-version or source-format change requires a corresponding
parser update and evidence that the monitor reads the new version correctly.

The cross-cutting WID follow-up remains a fixed three-item list; expand WID-08
once into the four provider-response checks recorded in the evidence crosswalk.
Track the REQ-04 residual separately from its L1-06 mapping row: expand its
three named residual categories exactly once into REQ-04-R01–R03. Show both
active checklists as fixed `i/N` progress on the monitor. Findings stay against
these existing rows and never increase their denominators; a scope revision
requires a versioned matrix change and impact review.

## Incremental replay rule

Execute the matrix incrementally. A case with recorded **PASS** evidence stays
passed for the identified candidate and fixture; do not replay it merely because
another case is still open, a new work session has started, or a dashboard needs
fresh counts. Resume with **PENDING**, **BLOCKED** or **FAIL** cases.

Reopen a passed case only after an impact assessment identifies a change that
could affect its contract or evidence, such as a change to the relevant editor
behavior, shared widget/host/runtime dependency, fixture, expected result, or
normative requirement. Record the change, its dependency path to each selected
case, and the reason for rerun. Run focused automated regression checks for the
changed code and replay only the affected cases; a shared change may affect
multiple cases, but each must be named in the impact set. Preserve the prior
result in the evidence history and report the new candidate result separately.
Repairs and remaining work in unrelated areas do not invalidate existing PASS
results. If a pass's candidate identity or required artifacts cannot be verified,
mark that case **PENDING** with the missing evidence instead of assuming it passed.

Work WA cases in ascending numeric order. Select the lowest-numbered case that
is not already **PASS**, finish its fixed requirements, then proceed to the next
number. Do not leapfrog an earlier open WA because a later widget appears easier
or has newer evidence. Reconcile recorded evidence against the fixed requirements
before replaying; preserve verified PASS cases without rerunning them.

Create at least two independent neutral interpreting schemas through the editor.
One must contain nested objects, arrays, reusable and recursive definitions,
optional members, validation and a reference selector. The other must use
different names and paths, and include a repeatable collection and a quantity
or vector widget. Include a literal key containing `/` or `~`, a numeric object
key, unknown supported metadata and ordered rows. Build valid, invalid and
repaired task values for each. Configure providers with deterministic fixture
data, including an unavailable saved reference. The fixture is responsible for
provider data; a shared widget is responsible for its documented interaction.

## Level 1: interpreter schema acceptance

| Case | Required evidence |
| --- | --- |
| L1-01 Interpreter | Open the saved interpreter through itself. Confirm its interpreter reference resolves, inspect root Settings and the declaration tree, and run structural validation. For a clean document, verify Save is unavailable with its reason as required by WS-09; reload/reopen and compare the complete document. |
| L1-01a Task readiness | Inspect the generic project-readiness statuses for the self-hosting schema. Its nested `objectProperties` view under an `objectRoot` must not be reported as a duplicate binding. A real same-path duplicate sibling remains an error. Missing method identity may keep task creation unavailable; record that separately from edit readiness. |
| L1-02 Inventory | Resolve every document resource, authoring tool and tree command listed in [function inventory](function-inventory.md) to its declaration, visible entry point or parent tool, and detailed contract. Check labels, order, target and availability. An undocumented or unobserved entry is pending. |
| L1-03 Widget authoring | Compare catalog field-widget IDs with authoring profiles and available controls. Check each applicable profile's target, context, settings and validation contract. Record unsupported configurations and diagnostics rather than silently replacing them. |
| L1-03a Editor widget use | Map each shared widget used by the interpreter or an editor authoring surface to its declaration or host integration and exercise its schema-document behavior, including editing and Save/reopen where applicable. |
| L1-04 Schema authoring | Execute the focused authoring, declaration-tool and workspace cases on disposable copies. Verify candidate, applied draft, saved schema and reopen at each specified boundary. |
| L1-05 Validation | Verify declarative program source, generated representation, stale-output and legacy guards. Use one valid, one independently invalid and one repaired schema or rule input and record exact diagnostics. |
| L1-06 Coverage | Map every normative editor requirement and applicable widget case to a case ID, expected outcome and observed evidence. A count of declarations, tests or widgets alone does not close the gate. |

### Fixed Level 1 observation checklist v1

These are one-time finite decompositions of the eight protocol observations,
not additional acceptance rows. Keep the eight parent observations as the
Level 1 denominator. The monitor shows each expanded parent's fixed `i/N`
progress. Do not add child requirements during replay; record discoveries as
evidence or follow-up notes. Full schema-authoring transactions remain under
L1-04 and do not expand L1-02 inventory. L1-03a is expanded exactly once from
the 19-use WID-09 inventory frozen in widget-acceptance matrix v1 (12
interpreter profiles and 7 schema-document bindings); its denominator cannot
grow during replay. L1-04 is expanded exactly once into 28 fixed items: one for
each of the 22 authoring tools in the function inventory, plus Preview/Cancel,
invalid candidate rejection, stale candidate invalidation, external-change
conflict handling, the seven-command tree matrix, and a disposable workspace
round trip. Its denominator cannot grow during replay. L1-05 is expanded exactly
once into eight fixed items from its named authoring guards and validation
acceptance cases VA-01–04. Its denominator cannot grow during replay; broader
predicate and operand coverage remains in the separate normative coverage
trace.

L1-06 is expanded exactly once into six fixed mapping items, one for each
in-scope normative requirement REQ-01 through REQ-05 and REQ-07 in
`REQUIREMENTS.md`. REQ-06 is excluded by the acceptance scope decision. A
checked L1-06 item means its requirement, case IDs, expected outcome, recorded
evidence and any remaining acceptance gap are reconciled in the normative
coverage trace; it does not turn a linked PARTIAL requirement into PASS. Do not
add child items during replay.

| Parent | Fixed requirement ID | Requirement |
| --- | --- | --- |
| L1-01 | L1-01-R1 | Open the canonical interpreter path and confirm its interpreter reference resolves. |
| L1-01 | L1-01-R2 | Inspect root Settings and the self-hosting declaration tree. |
| L1-01 | L1-01-R3 | Run visible structural validation and confirm it passes. |
| L1-01 | L1-01-R4 | On a clean document, confirm Save is disabled with the WS-09 reason. |
| L1-01 | L1-01-R5 | Reload/reopen, confirm the interpreter remains usable, and compare its complete saved document digest. |
| L1-01a | L1-01a-R1 | Confirm nested `objectProperties` beneath `objectRoot` is not reported as a duplicate binding. |
| L1-01a | L1-01a-R2 | Confirm a real same-path duplicate sibling is rejected. |
| L1-01a | L1-01a-R3 | Record edit readiness separately from project-creation/runtime readiness and its missing-identity reason. |
| L1-02 | L1-02-R1 | Resolve all 9 document-resource entries to their declaration, visible route and present/absent/source state. |
| L1-02 | L1-02-R2 | Map all 22 authoring tools to their declaration, visible entry point or parent, and detailed contract. |
| L1-02 | L1-02-R3 | Check all 7 tree commands for label, order, target, availability and disabled reason. |
| L1-02 | L1-02-R4 | Inventory File, Edit, View and Help commands for label, order and availability, including the clean Save reason. |
| L1-03 | L1-03-R1 | Reconcile all 12 catalog field-widget IDs with exactly 12 interpreter authoring profiles. |
| L1-03 | L1-03-R2 | Resolve target, context, settings controls and validation contract for all 12 profiles, including the tree-specific validator. |
| L1-03 | L1-03-R3 | Exercise focused valid/invalid authoring validation for quantity, quantityVector, referenceSelector, scan and tree; verify complete scan/tree settings are accepted. |
| L1-03 | L1-03-R4 | Exercise the visible self-hosted authoring profile workflow, including its invalid-setting diagnostic and repair/preview response. Full transactions are covered by L1-04. |
| L1-03a | L1-03a-R01 | Reconcile the dynamicPropertySet interpreter profile, catalog declaration, schema-authoring use and WA-05 replay to its contract and recorded draft/save effects. |
| L1-03a | L1-03a-R02 | Reconcile the keyedChoiceMatrix interpreter profile, catalog declaration, schema-authoring use and WA-06 replay to its contract and recorded draft/save effects. |
| L1-03a | L1-03a-R03 | Reconcile the quantity interpreter profile, catalog declaration, schema-authoring use and WA-02 replay to its contract and recorded draft/save effects. |
| L1-03a | L1-03a-R04 | Reconcile the quantityVector interpreter profile, catalog declaration, schema-authoring use and WA-03 replay to its contract and recorded draft/save effects. |
| L1-03a | L1-03a-R05 | Reconcile the referenceSelector interpreter profile, catalog declaration, schema-authoring use and WA-04 replay to its contract and recorded draft/save effects. |
| L1-03a | L1-03a-R06 | Reconcile the relatedFields interpreter profile, catalog declaration, schema-authoring use and WA-10 replay to its contract and recorded draft/save effects. |
| L1-03a | L1-03a-R07 | Reconcile the repeatableChoiceTable interpreter profile, catalog declaration, schema-authoring use and WA-07 replay to its contract and recorded draft/save effects. |
| L1-03a | L1-03a-R08 | Reconcile the scan interpreter profile, catalog declaration, schema-authoring use and WA-08 replay to its contract and recorded draft/save effects. |
| L1-03a | L1-03a-R09 | Reconcile the scanTable interpreter profile, catalog declaration, schema-authoring use and WA-09 replay to its contract and recorded draft/save effects. |
| L1-03a | L1-03a-R10 | Reconcile the tabularSliceSelector interpreter profile, catalog declaration, schema-authoring use and WA-11 replay to its contract and recorded draft/save effects. |
| L1-03a | L1-03a-R11 | Reconcile the tree interpreter profile, catalog declaration, schema-authoring use and WA-12 replay to its contract and recorded draft/save effects. |
| L1-03a | L1-03a-R12 | Reconcile the valueControl interpreter profile, catalog declaration, schema-authoring use and WA-01 replay to its contract and recorded draft/save effects. |
| L1-03a | L1-03a-R13 | Reconcile the graphicsConsole schema-document binding, catalog declaration, authoring path and WA-16 evidence to its contract and recorded draft/save effects. |
| L1-03a | L1-03a-R14 | Reconcile the graphicsConsoleOverview schema-document binding, interface declaration, graphics host route and recorded draft/render effects. |
| L1-03a | L1-03a-R15 | Reconcile the graphicsInterfaces schema-document binding, resource declaration, structured host route and recorded draft/save effects. |
| L1-03a | L1-03a-R16 | Reconcile the modelEditor self-interpreter binding, catalog declaration, mount route and L1-01 evidence to its contract and recorded document effects. |
| L1-03a | L1-03a-R17 | Reconcile the source schema-document binding, editor entry point, edit/save route and recorded draft effects. |
| L1-03a | L1-03a-R18 | Reconcile the structured schema-document binding, resource declaration, WA-15 host replay and recorded draft/save/reopen effects. |
| L1-03a | L1-03a-R19 | Reconcile the validationProgram schema-document binding, authoring declaration, WA-24 evidence and recorded draft/save effects. |
| L1-04 | L1-04-R01 | Verify bulk-schema-authoring through its declared entry and focused contract case; compare the candidate, applied draft, saved schema and fresh reopen to the expected artifact. |
| L1-04 | L1-04-R02 | Verify bulk-annotations through its declared entry and focused contract case; compare the candidate, applied draft, saved schema and fresh reopen to the expected artifact. |
| L1-04 | L1-04-R03 | Verify bulk-widgets through its declared entry and focused contract case; compare the candidate, applied draft, saved schema and fresh reopen to the expected artifact. |
| L1-04 | L1-04-R04 | Verify bulk-constraints through its declared entry and focused contract case; compare the candidate, applied draft, saved schema and fresh reopen to the expected artifact. |
| L1-04 | L1-04-R05 | Verify nested-structure through its declared entry and focused contract case; compare the candidate, applied draft, saved schema and fresh reopen to the expected artifact. |
| L1-04 | L1-04-R06 | Verify bulk-edit-actions through its declared entry and focused contract case; compare the candidate, applied draft, saved schema and fresh reopen to the expected artifact. |
| L1-04 | L1-04-R07 | Verify bulk-references through its declared entry and focused contract case; compare the candidate, applied draft, saved schema and fresh reopen to the expected artifact. |
| L1-04 | L1-04-R08 | Verify object-rules through its declared entry and focused contract case; compare the candidate, applied draft, saved schema and fresh reopen to the expected artifact. |
| L1-04 | L1-04-R09 | Verify generated-overlays through its declared entry and focused contract case; compare the candidate, applied draft, saved schema and fresh reopen to the expected artifact. |
| L1-04 | L1-04-R10 | Verify bulk-validation through its declared entry and focused contract case; compare the candidate, applied draft, saved schema and fresh reopen to the expected artifact. |
| L1-04 | L1-04-R11 | Verify bulk-contracts through its declared entry and focused contract case; compare the candidate, applied draft, saved schema and fresh reopen to the expected artifact. |
| L1-04 | L1-04-R12 | Verify branch-audit through its declared entry and focused contract case; compare its read-only report with expected output and confirm no document mutation. |
| L1-04 | L1-04-R13 | Verify tree-annotations through its declared entry and focused contract case; compare the candidate, applied draft, saved schema and fresh reopen to the expected artifact. |
| L1-04 | L1-04-R14 | Verify runtime-routes through its declared entry and focused contract case; compare the candidate, applied draft, saved schema and fresh reopen to the expected artifact. |
| L1-04 | L1-04-R15 | Verify root-constraints through its declared entry and focused contract case; compare the candidate, applied draft, saved schema and fresh reopen to the expected artifact. |
| L1-04 | L1-04-R16 | Verify conditional-definitions through its declared entry and focused contract case; compare the candidate, applied draft, saved schema and fresh reopen to the expected artifact. |
| L1-04 | L1-04-R17 | Verify local-definitions through its declared entry and focused contract case; compare the candidate, applied draft, saved schema and fresh reopen to the expected artifact. |
| L1-04 | L1-04-R18 | Verify definition-patches through its declared entry and focused contract case; compare the candidate, applied draft, saved schema and fresh reopen to the expected artifact. |
| L1-04 | L1-04-R19 | Verify definition-worksheet through its declared entry and focused contract case; compare the candidate, applied draft, saved schema and fresh reopen to the expected artifact. |
| L1-04 | L1-04-R20 | Verify definition-refactor through its declared entry against DT-A12/DT-A13: exercise Extract (including reference and pointer remapping), Link to an equivalent definition with reordered keys, and Replace with an existing number definition while preserving the destination; reject the four declared invalid operations without source mutation. For each accepted mode, compare candidate, applied draft, saved schema and fresh reopen to its expected artifact, then validate a valid task, an invalid task and its repaired saved/reopened value through the factored field. |
| L1-04 | L1-04-R21 | Verify copy-definitions through its declared entry and focused contract case; compare the candidate, applied draft, saved schema and fresh reopen to the expected artifact. |
| L1-04 | L1-04-R22 | Verify editor-widget through its declared entry and focused contract case; compare the candidate, applied draft, saved schema and fresh reopen to the expected artifact. |
| L1-04 | L1-04-R23 | Preview a valid authoring candidate, Cancel before Apply, and confirm the saved schema and artifact remain unchanged. |
| L1-04 | L1-04-R24 | Submit one invalid candidate and confirm an exact field/path diagnostic, atomic rejection and unchanged applied/saved state. |
| L1-04 | L1-04-R25 | Change the draft after Preview and confirm the stale candidate cannot be Applied or Saved. |
| L1-04 | L1-04-R26 | Change the disposable source externally after load and confirm conflict detection prevents an overwrite of the newer source. |
| L1-04 | L1-04-R27 | Exercise the fixed seven tree commands and confirm declaration order, targets, availability, disabled reasons and expected dispatch results. |
| L1-04 | L1-04-R28 | On a disposable workspace copy, open a schema, make and save one supported edit, reopen it, and compare the complete expected artifact and canonical path. |
| L1-05 | L1-05-R1 | Through Validation requirements, author a rule; Preview, Apply, Save and reopen; compare the authored source and generated rules with the expected compiler output. |
| L1-05 | L1-05-R2 | Change the draft after Preview and attempt Apply; verify the stale candidate is rejected. Submit one invalid path or operand and verify the complete candidate is rejected without partial changes. |
| L1-05 | L1-05-R3 | Open a disposable stale-generated-output program; verify opening and no-op authoring do not rewrite it, and regeneration occurs only after explicit intent. |
| L1-05 | L1-05-R4 | Open disposable unsupported-format and native-only legacy programs; verify no implicit migration, conversion or loss and require explicit replacement where supported. |
| L1-05 | L1-05-R5 | VA-01: Validate the structurally valid task with `gridSize: 64`; the authored rule passes. |
| L1-05 | L1-05-R6 | VA-02: Validate `gridSize: 96`; structure passes and the rule reports the authored path and exact message. |
| L1-05 | L1-05-R7 | VA-03: Repair VA-02 to `gridSize: 128`; Save, reopen and confirm validation passes. |
| L1-05 | L1-05-R8 | VA-04: Validate `gridSize: "96"`; structural integer validation rejects it before semantic validation. |
| L1-06 | L1-06-R01 | Map REQ-01 to L1-01, L1-04, L2-08 and WA-19; expected outcome is open, display, edit, validate, Save and reopen through the declared interpreter. Record observed evidence and residual gaps in the normative trace. |
| L1-06 | L1-06-R02 | Map REQ-02 to DT-A1–A21, WID-01–09 and applicable WA cases; expected outcome is editable project-schema projection that preserves declared source paths, keys, references and unrelated content. Record observed evidence and residual gaps in the normative trace. |
| L1-06 | L1-06-R03 | Map REQ-03 to AUTH, DT, IT and L1-02–04 cases; expected outcome is supported authoring of structure, constraints, reusable definitions, annotations, tree actions and runtime bindings through guarded candidate transactions. Record observed evidence and residual gaps in the normative trace. |
| L1-06 | L1-06-R04 | Map REQ-04 to VA, VP, EV, L1-05 and WA-24 cases; expected outcome is an authored and preserved validation program executable against method task models by its caller. Record observed evidence and residual gaps in the normative trace. |
| L1-06 | L1-06-R05 | Map REQ-05 to WID-01–09, SWC-01–08, WA-01–28 and L1-03a; expected outcome is that shared widgets work in the editor and method definitions without method-specific assumptions in shared components. Record observed evidence and residual gaps in the normative trace. |
| L1-06 | L1-06-R06 | Map REQ-07 to L1-01, L1-04, L1-05, validation/session/workflow and WA-24 cases; expected outcome is separately observable schema validation, task validation, draft state, persistence and operation execution. Record observed evidence and residual gaps in the normative trace. |

## Level 2: neutral task and UI replay

| Case | Required evidence |
| --- | --- |
| L2-01 Open and select | Open each saved neutral task. Confirm interpreter resolution, tree order, selected Settings, declared labels and paths. Selecting and expanding rows leaves saved and draft data unchanged. |
| L2-02 Round trip | Expand once into an applicability crosswalk for the exact 28 catalog entries frozen in matrix v1. For every stored-value editor, record initial value/control, edit a valid value through the actual host, observe the draft, Save and reopen, then compare the full expected document including unrelated metadata and array order. For view, navigation, presentation or host interfaces that do not persist a bound task value, record N/A with its reason and link the corresponding WA evidence. Freeze the crosswalk; evidence findings do not add rows. |
| L2-03 Optional and invalid | Open absent optional data with any declared displayed default, Save without editing, and confirm absence. Activate and edit, then explicitly clear where supported. Enter an invalid value and verify the diagnostic and unchanged stored data; repair and reopen. |
| L2-04 References and collections | Reorder source and repeatable rows, select an eligible reference and exercise an unavailable saved ID. Verify stable identities, choice labels, bound paths and preserved unavailable values. |
| L2-05 Selection and stale draft | Begin an edit on one item, switch to another item or document with the same path, then attempt to complete the old action. Verify it is canceled or rejected and neither document receives the wrong edit. |
| L2-06 Validation | Validate a valid task, change one value to violate one declared predicate, and confirm the expected field/path and diagnostic. Repair and validate again; confirm persistence and validation freshness are independent. |
| L2-07 Composite widget cases | Execute applicable SWC-01 through SWC-08 in the [widget contract](shared-ui-widgets.md), including keyboard, conditional visibility and repeated lifecycle. Exercise normalized Graphics inputs and selection changes where the fixture declares them. |
| L2-07a Catalog coverage | Map every shared catalog widget and public interface to its contract and a neutral fixture or a documented non-applicable reason. Include widgets absent from the self-interpreting schema. Author or inspect the binding, then replay it through the supported task or component host. |
| L2-08 Self-hosting | On a disposable interpreter copy, author a small targeted change using the editor, Save and reopen through the interpreter. Verify the change and all unrelated declarations and authoring tools remain present. Do not edit the frozen candidate during replay. |

### Fixed L2-07a catalog checklist v1 — FROZEN 28 ITEMS

Expand L2-07a once at the matrix-v1 catalog freeze, with one item for each
catalog widget in WA matrix order. The fixed ID-to-widget mapping is:

| Fixed item | WA cross-reference | Catalog widget ID |
| --- | --- | --- |
| L2-07a-R01 | WA-01 | `valueControl` |
| L2-07a-R02 | WA-02 | `quantity` |
| L2-07a-R03 | WA-03 | `quantityVector` |
| L2-07a-R04 | WA-04 | `referenceSelector` |
| L2-07a-R05 | WA-05 | `dynamicPropertySet` |
| L2-07a-R06 | WA-06 | `keyedChoiceMatrix` |
| L2-07a-R07 | WA-07 | `repeatableChoiceTable` |
| L2-07a-R08 | WA-08 | `scan` |
| L2-07a-R09 | WA-09 | `scanTable` |
| L2-07a-R10 | WA-10 | `relatedFields` |
| L2-07a-R11 | WA-11 | `tabularSliceSelector` |
| L2-07a-R12 | WA-12 | `tree` |
| L2-07a-R13 | WA-13 | `workspaceEditor` |
| L2-07a-R14 | WA-14 | `colorbar` |
| L2-07a-R15 | WA-15 | `documentResources` |
| L2-07a-R16 | WA-16 | `graphicsConsole` |
| L2-07a-R17 | WA-17 | `jsonChoiceTable` |
| L2-07a-R18 | WA-18 | `modelEditorBehavior` |
| L2-07a-R19 | WA-19 | `modelEditor` |
| L2-07a-R20 | WA-20 | `plotTable` |
| L2-07a-R21 | WA-21 | `resultView` |
| L2-07a-R22 | WA-22 | `sceneView` |
| L2-07a-R23 | WA-23 | `selectionHighlight` |
| L2-07a-R24 | WA-24 | `validationProgram` |
| L2-07a-R25 | WA-25 | `plot1d` |
| L2-07a-R26 | WA-26 | `plot2d` |
| L2-07a-R27 | WA-27 | `plot3d` |
| L2-07a-R28 | WA-28 | `table` |

For its single catalog entry, each item reconciles the full declared public
interface and registration (including exported interface names, category,
binding/profile and editor mount where declared) to its contract, fixture or
documented N/A, focused checks, and accepted normal project/component-host
replay. The frozen declarations are snapshotted in
`../../evidence/l2-07a-catalog-inventory-v1.json` against the matrix-v1 catalog
digest. Existing accepted WA evidence may be reused; completed WA cases must
not be rerun. WebMCP interface tests remain explicitly outside this run's scope
as recorded in the ledger. Findings map to these 28 items and do not add steps
or change the denominator. A new catalog requires an explicitly versioned
matrix revision.

## Evidence and completion

For every applicable row record case ID, requirement IDs, candidate identities,
fixture path and starting digest, declared binding and target, steps, expected
and actual visible state, diagnostics, draft and saved differences, and
reopened result. Record PASS, FAIL, BLOCKED, PENDING or N/A with a reason. A
blocked or unobserved row is not a pass. Include focused negative cases and
interactions required by each widget's own contract. A full acceptance claim
requires both levels and all applicable per-tool and widget rows; the current
automated gate and historical method replays alone do not establish it.

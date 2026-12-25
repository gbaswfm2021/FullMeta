# Method Editor acceptance

Acceptance evaluates the shared Method Editor and the shared UI reached through
an interpreting schema. Derive cases and expected results from the [behavior](contracts/BEHAVIOR.md),
[authoring](contracts/authoring.md), [workspace](contracts/workspace.md) and
[declaration tools](contracts/declaration-tools.md) and
[widget](contracts/shared-ui-widgets.md) contracts before executing them. The two levels use the same identified
editor, shared host and widget candidate. Both must pass for full acceptance;
passing the existing automated gate alone is not a claim of complete acceptance.
Execute and record the case matrix in the [behavior replay protocol](contracts/behavior-replay-protocol.md).
Level 1 includes acceptance of the Method Editor's own saved interpreter and its
declared authoring surfaces, as well as authoring neutral schemas for replay.
The [validation protocol](contracts/validation-acceptance.md) requires an
method definition with an authored rule and valid, failing and repaired
tasks; the self-hosted interpreter's V count does not replace those cases.
The [executable validation contract](contracts/executable-validation.md) adds
direct-program cases and coverage of the runtime's supported operations.
The [widget acceptance matrix](contracts/widget-acceptance.md) requires
declaration and replay evidence for each registered shared widget.
The [field widget configuration cases](contracts/field-widget-configuration.md)
also require invalid configuration and saved-project checks.
The [WebMCP contract](contracts/webmcp.md) requires actual discovery where
supported, plus command parity, stale-target and lifecycle acceptance cases.
The [graphics widget contract](contracts/graphics-widgets.md) supplies
schema-binding and normalized-data replay cases for graphics composition.
The [component widget contract](contracts/component-widgets.md) adds interface
and replay cases for the shared document and workspace components.

## Fixtures

Maintain disposable, method-neutral interpreting schemas and tasks.
They must exercise nested objects and arrays, local and recursive references,
optional and absent members, validation and diagnostics, shared widget bindings,
and supported metadata that is unrelated to the edit. Include valid, invalid and
repaired inputs. Use separate writable copies where cases would interfere, and
keep expected results independent of the implementation. Include a second
neutral domain or independently shaped schema to expose assumptions about names
and paths. Record fixture identity and starting contents or digest.

## Level 1: schema authoring

Use the ordinary editor controls to create or open the fixture schema and author
representative structure, constraints, annotations, validation and bindings.
For SE-01 through SE-06, record the declaration and expected outcome, then:

1. Inspect the tree, source target and Settings, including recursive and protected
   cases. Exercise available and unavailable tree commands.
2. Preview and cancel a candidate; preview and apply a valid edit; reject an
   invalid and a stale candidate without partial effects. Check draft, saved and
   validation freshness states at each relevant step.
3. Save and reopen. Compare the entire saved schema with the expected document,
   including unchanged metadata, absent optional members and ordering. Exercise
   a save conflict and verify that the other content is preserved.
4. Validate valid, invalid and repaired declarations and rule inputs; record
   diagnostics and repair paths. Check independent rule reordering, dependency
   failure and self-hosted schema preservation.
5. Exercise the interpreter-provided authoring menu on editable objects, arrays,
   scalars, references, first and last siblings, protected declarations and a
   declaration with live references. Check the expected commands in order:
   **Add schema structure…**, **Move children up one level**, **Move up**,
   **Move down**, **Duplicate item**, **Rename...**, and **Delete item**. Record
   disabled reasons and targets. Confirm that a title rename leaves the property
   key unchanged, a move has a valid adjacent destination, promotion preserves
   bindings, and add/duplicate/delete change only the intended declaration.
6. Execute each focused case in the authoring, declaration tools, integration
   tools and workspace contracts. Record
   each tool and resource in the function inventory against its detailed
   contract and case IDs. Missing per-tool behavior or evidence remains pending.

## Level 2: task and widget replay

Open tasks interpreted by the saved Level 1 schema in the running editor.
For each shared widget contract, identify its supported binding, value shape,
options, and applicable state transitions. Exercise representative cases through
visible controls and normal commands, including empty and populated values,
optional absence and defaults, valid and invalid edits, disabled actions,
selection changes, and unavailable references where applicable. Check labels and
keyboard operation. Save and reopen, then compare the full task with the
expected result, including unchanged data and ordering. Exercise interactions
between tree selection, Settings, validation and conditional visibility or
choices. Record coverage and a reason for each non-applicable state.

Widget-focused automated checks may provide additional diagnostic coverage;
they do not substitute for replay of the registered widget in a neutral host.
Method-specific cases verify their own bindings and cannot alone establish
general shared behavior. A passing neutral suite reduces shared risk; each
method still needs its own integration acceptance. These neutral menu
cases cover the shared Method Editor authoring menu. Method-owned tree
projections and task action menus are outside this acceptance suite.

## Evidence and outcomes

For every case record the requirement and widget contract, candidate and fixture
identities, browser or host surface, starting state, actions, expected and actual
visible outcomes, diagnostics, and saved or reopened artifact comparison. Use
**PASS** only for observed required evidence, **FAIL** for a mismatch,
**BLOCKED** when an identified dependency prevents the check, **PENDING** when
evidence is missing, and **N/A** with a contract-based reason. Record minimal
reproduction and component ownership for failures or blockers. Repeat affected
cases after a repair and retain the candidate identity with the results.

## Incremental execution and passed cases

Acceptance is an accumulating case matrix, not a request to replay the entire
matrix after every work session. Keep each observed **PASS** and its candidate,
fixture and artifact evidence as the accepted result. Do not rerun a passed case
just to reconfirm it, to refresh a progress count, or because unrelated cases
remain open. Continue from the first **PENDING**, **BLOCKED** or **FAIL** case
and work through the remaining applicable cases.

Work toward closing a specific open case, including its remaining authoring,
replay and artifact comparison steps. After each meaningful result, record the
observed outcome and the next unverified step in the evidence ledger's “Latest
recorded work” section and update the corresponding case row. Keep the checked-in
`acceptance-monitor.html` and `acceptance-dashboard.html` as frozen static
history references; do not overwrite them while updating the live monitor. If a
new point-in-time archive is needed, generate separately named HTML files from
the repository root with the two snapshot scripts' required `--output=` paths.
The compact dashboard's completed count changes only when every required step
in a case has passed. Do not count unobserved steps merely to move a page.

## Live monitor and static history

Use `http://127.0.0.1:8765/platform/method/evidence/acceptance-monitor-live.html`
as the live progress view while building and replaying. If the local server is
not running, start it from the repository root with
`powershell -ExecutionPolicy Bypass -File scripts/start-server.ps1`. The monitor
loads its page logic from `evidence/acceptance-monitor.js` and
`evidence/acceptance-monitor-model.js`; it rereads the ledger, evidence
crosswalk, widget matrix, behavior replay protocol, and normative coverage trace
without browser caching every 60 seconds. It also checks the recorded WA-20 and
WA-21 historical fixture paths and displays their current presence and digest
state. Keep this live monitor dynamic; do not use the compact dashboard as the
current progress signal.

Use the frozen `evidence/acceptance-monitor.html` as the content and layout
reference when developing or changing `evidence/acceptance-monitor-live.html`.
The live page must retain the snapshot's summary, fixed-scope sections,
quantitative checklists and evidence detail while reading the current source
documents. For the same source revision, its displayed counts and statuses must
reconcile with a newly generated snapshot. Keep implementation changes in the
live page and its scripts; do not edit the frozen reference pages by hand.

The monitor must parse and validate a complete source set before replacing the
visible data. If a fetch or parser check fails, preserve the last fully rendered
view in the current tab, show a visible error with the last successful update
time, and link to the static monitor snapshot. On a fresh load with incompatible or
unavailable sources, show the same error and snapshot link instead of implying
that the page is current. When a versioned matrix or source format changes,
update and verify the monitor parser as part of that specification change.

`evidence/acceptance-monitor.html` and `evidence/acceptance-dashboard.html` are
frozen static history pages. Neither loads JavaScript or fetches data at
runtime. The monitor snapshot includes all fixed checklists, case evidence,
candidate details and source digests. The compact dashboard renders the widget
summary, Level 1 counts, WA-20 checklist, latest work and source digests. The
separate `acceptance-monitor-live.html` is the current status view. To create a
new archive without overwriting these references, run the generators from the
repository root with a new filename under the evidence folder:

```powershell
node scripts/embed-schema-editor-acceptance-monitor.mjs --output=platform/method/evidence/acceptance-monitor-history-<unique-name>.html
node scripts/embed-schema-editor-acceptance-dashboard.mjs --output=platform/method/evidence/acceptance-dashboard-history-<unique-name>.html
```

Each generator refuses to overwrite an existing file. Never pass either frozen
reference filename as the output path.

Rerun a passed case only when a documented change can affect its contract or
evidence: for example, a change to the tested behavior, a shared dependency it
uses, its fixture or expected result, or a specification correction that changes
the required outcome. Before rerunning, record the change and why it reaches the
case; after the rerun, retain the previous result in history and make the new
candidate result current. A broad shared-host or runtime change may affect many
cases, but assess and list those cases from their declared dependencies rather
than automatically restarting the whole matrix. Run focused regression checks
for the changed code, then replay only the affected acceptance cases. A failed
case's repair does not invalidate unrelated PASS results.

If evidence is missing or a candidate identity cannot be established, classify
that case as **PENDING** until its evidence is recovered or it is run. Never
silently convert an earlier PASS to pending solely because other work continued.

The current automated entry point is `npm run verify:schema-editor`; its scope is
documented in [tests/README.md](../../../tests/README.md). Record its actual result
as supporting evidence. These written acceptance cases define required work and
do not imply that fixtures, browser automation or a complete replay already exist.

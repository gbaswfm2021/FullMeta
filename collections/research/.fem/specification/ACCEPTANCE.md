# FEM acceptance

Evaluate the saved schema and the complete registered FEM method using cases written solely from the specification. The builder owns the method definition, package, JavaScript, JSX widgets, actions and adapters. Record the candidate, specification version, actual outcomes and artifacts for every required behavior. [Build sequence](README.md)

## Acceptance scope and failure attribution

Repair defects in method-owned schema, package, JavaScript, JSX, actions, adapters and method tests within the method build. The supplied Method Editor, Model Editor, Kernel, shared libraries, `fem-rust` (including its mesher) are fixed dependencies. Record an exact reproduction when one prevents a required outcome; continue independent work and leave the blocked requirement unverified. A defect in method-owned code is a method failure to fix, rather than an external dependency blocker.

Use these outcomes:

- **PASS:** the saved declaration and required method behavior satisfy the specification on the identified candidate.
- **FAIL-SCHEMA:** a method definition declaration is missing, malformed, inconsistent with the contract, or sends the wrong value, path or request. Repair the schema and rerun the affected cases.
- **FAIL-APPLICATION:** method-owned package, JavaScript, JSX, action or adapter behavior fails. Repair the owning method code and rerun the affected cases.
- **BLOCKED-DEPENDENCY:** the method declaration and request are correct, but a fixed shared component or supplied native program prevents verification. This is not a pass.
- **PENDING:** required evidence has not yet been collected and no dependency failure has been established.
- **N/A:** the behavior does not apply to this profile or case; record the contract clause and reason.

A dependency-blocked replay row remains unverified; it is not silently passed. Record the component/version or executable hash, minimal input, exact steps, expected and observed results, message, and blocked clause. Continue independent checks, then report the external blocker separately so it does not create a schema-fix loop.

For widget boundaries, the FEM acceptance baseline covers FEM-owned source and tests and the supplied shared platform interfaces. Run and record the platform-scoped check and the FEM import/provider checks; repair FEM-owned findings and rerun affected checks. A checkout-wide audit, if run, is separate evidence: retain its actual outcome and do not report a scoped pass as a checkout-wide pass. Classify a dependency finding as a FEM blocker only when it actually prevents a required FEM check, with the normal reproduction and identity evidence. See [widget audit scope](PLATFORM.md#widget-audit-scope). All schema, package, visible UI, native and numerical acceptance obligations remain in force.

## Two-level acceptance

Both levels evaluate FEM: its saved schema, its bindings and the resulting FEM
method behavior on specification-derived FEM inputs. Method Editor and
Model Editor are the authoring and replay tools. Testing their general-purpose
algorithms, generic initialization using another schema, or unrelated
methods belongs to their own acceptance suites and is not a FEM gate.
Dependency regression tests may support a separately authorized repair; report
them separately from FEM acceptance results. Keep checks that exercise FEM's
own declarations through these shared tools.

General Method Editor transactions, declaration commands and shared-widget
behavior are covered by the neutral fixtures and two-level checks in the
[Method Editor acceptance contract](../../../platform/method/specification/ACCEPTANCE.md).
FEM acceptance still exercises FEM's saved declarations, bindings, package and
method behavior. When a FEM case exposes a shared defect, retain the FEM
integration case and add a minimal neutral regression case to the platform suite.

### Shared evidence and stable checklist IDs

Reuse applicable shared-editor and platform evidence for general authoring,
widget, workspace and development-tool behavior. Record the shared case, its
candidate and relevant dependency identities, and assess whether that evidence
still applies; do not run the neutral test again as a FEM replay. The
[Method Editor evidence ledger](../../../platform/method/evidence/acceptance-run-2026-11-11.md)
records the completed WA-01–WA-28 widget matrix and Level 2 replay; the
[coverage trace](../../../platform/method/evidence/normative-coverage-trace-2026-11-11.md)
also records remaining gaps and the excluded WebMCP scope. Check current
evidence and applicable revisions rather than assuming that the whole shared
suite passed or that a partial or excluded case passed. A missing applicable
shared prerequisite remains unverified and is reported with its owner; it is
not silently passed or replaced by a repeated generic FEM test. A later shared
candidate or changed interface requires an impact review, not an automatic rerun
of unrelated FEM cases.

The existing checklist rows retain their IDs and positions. Their current text
defines the narrowed FEM obligation, not a requirement to repeat the historical
generic test. Preserve earlier evidence and status history; reassess a row when
its text or relevant candidate changes. Do not promote historical evidence to
PASS without verifying that it covers the revised obligation and candidate.
When one observation proves multiple FEM rows or both schema binding and visible
behavior, link it to each applicable row without repeating the action.

**Level 1 — Schema acceptance** is Gates 0–2. It establishes that the authored schema meets the written declaration, tree/Settings, validation, action, and supported UI-binding contracts. The builder may iterate on schema-caused failures here.

**Level 2 — Behavior replay** is Gates 3–5. It uses the same candidate and disposable models created from the normative format and method contracts. Replay exercises the registered package and the actual Model Editor, operations, and results, including composite cases. Existing saved task JSONs are neither required nor accepted as replay inputs.

For a schema failure, repair the schema, repeat Level 1 and rerun affected Level 2 cases. For an application-code failure, repair that code and repeat its affected integration and replay cases. Only a correctly formed method request blocked by a fixed shared/native dependency is BLOCKED-DEPENDENCY. Keep the owner, reproduction and unresolved acceptance clause explicit.

## Acceptance replay and freeze

Before the first acceptance check, capture the saved schema and its resolved references, method catalog entry and package, specification and checklist, installed shared host and Kernel, and native executable paths, hashes, and build modes. Use these identities throughout the replay and verify them again before freeze. Give each spec-derived input a case ID, record its canonical path and starting JSON or digest, and record the expected outcome before running it. Use separate writable disposable copies for cases whose edits would change another case's starting state.

### Evidence reuse and targeted reruns

Retain passing evidence and reference it when a requirement has already passed on the same relevant candidate identities and the evidence remains valid. Do not rerun a passed check merely because another acceptance area is still in progress. When an identity changes, invalidate and rerun only checks whose behavior or evidence depends on the changed identity; likewise rerun checks affected by a repair, a changed input or environment, expired or incomplete evidence, or an explicit repeat required by a contract. Keep unaffected passing rows linked to their original evidence and record the identity tuple that makes the evidence reusable. If a changed candidate prevents prior evidence from satisfying the freeze requirement, mark only those rows pending until current evidence is collected. This rule avoids redundant work without carrying a result across a relevant change.

#### Acceptance work queue and progress accounting

Keep a concise row-to-evidence index beside the narrative replay log. For each
checklist row, list its required subchecks, the covering case IDs, the evidence
heading or artifact, and the candidate identities on which that evidence
depends. The narrative log records what happened; this index records which
acceptance obligations that evidence closes. Do not infer a completed
requirement from a related test count or a successful subcase.

Track subchecks as **unverified**, **partial**, **pass**, **blocked**, or
**N/A**. These are progress states for the index; the acceptance outcome for a
compound checklist row is **PASS** only when every required subcheck passes or
has a justified N/A disposition. A blocker leaves the row unpassed. Show full
row passes and partial subchecks separately in the monitor.

Before each replay batch, select the next unverified subchecks that close one
or more rows and group them by profile, document, and UI/runtime session. Reuse
unchanged passing evidence. At the end of the batch, update the row-to-evidence
index, the replay log, and monitor counts together. Do not start unrelated
exploration while the selected batch has unresolved steps; record a specific
blocker and move to the next independent batch only when needed.

### Contract-derived case suite

Build the test documents from the Model 2 contract itself; do not copy or inspect saved task documents to create them. Start with one minimal valid document for every profile. Add focused variants that change one field, discriminator, optional-member state, reference, or collection entry at a time. For each validation rule, keep a valid base, an input that violates only that rule, and a repaired input. For each UI or runtime behavior, exercise the smallest model that reaches it.

Small cases are the unit tests, not the whole suite. Add explicit composite cases for every interaction named by the contracts, including profile × formulation, geometry operation × operand type, selection × condition, material × domain, Study × sweep mode, result recipe × artifact type, and scene × available layer. The function-coverage table must name each required interaction and link it to the case IDs that cover it. If two features can alter the same tree, Settings, validation, graphics, dispatch, or result path, test them together. Use generated combinations only where the contract declares the combination valid; include an invalid combination where the contract specifies a rejection.

The acceptance claim is conformance to the complete written format and behavior contracts, supported by this linked case suite. The suite is project-independent and needs no saved task JSONs. Tiny isolated cases cover individual rules; composite cases cover every specified interaction that can change a shared behavior. Do not claim complete coverage from case counts or schema counters alone.

### Current Study and formulation replay matrix

The former harmonic/stationary-only replay list is superseded. Derive routes
from the active scenario JSON and exercise the following Study/formulation
combinations with disposable, specification-derived inputs. Stable case IDs
use `BASE-<profile>`, `TR-<profile>`, `EIG-<profile>`, `KZ-<profile>-<form>`
and, where applicable, `PROP-<profile>-<form>`. A shared declaration audit
uses `CAPABILITY-JSON-01`; it does not replace numerical execution.

| Profile | Base Study | Transient | Eigenfrequency | Finite-`kz` Harmonic | Propagation Mode |
| --- | --- | --- | --- | --- | --- |
| `acoustic-2d` | Harmonic pressure, point and parameter-linked sweep | Pressure/velocity transient and time history | Cavity modes and residual | `KZ-acoustic-2d`; verify zero-`kz` limit and a nonzero analytic plane wave | Pressure modes with frequency fixed and `kz` returned directly |
| `acoustic-3d` | Harmonic pressure | Pressure/velocity transient | Cavity modes and residual | N/A | N/A |
| `em-2d` | Harmonic `Ez`, `Hz`, and `Full` at zero `kz` | Scalar zero-`kz` forms and Full at zero and finite real `kz` | Scalar zero-`kz` forms and Full at zero and finite real `kz` | Full only; verify zero-`kz` agreement and a coupled heterogeneous case | Full only; include a positive/negative target and explicit `Ez`/`Hz` rejection |
| `em-3d` | Harmonic electric field; Study orders 1 and 2 | Coupled E/H transient state | Temporal modes and original-system residual | N/A | N/A |
| `elastic-2d` | Harmonic plane stress and plane strain | Both declared reductions | Both declared reductions | Plane strain only; verify zero-`kz` limit and a coupled longitudinal case | Plane strain only; check longitudinal and shear branches |
| `elastic-3d` | Harmonic displacement | Displacement/velocity transient state | Structural modes and residual | N/A | N/A |
| `thermal-2d` | Stationary conduction without capacity | Capacity-weighted transient; include time-varying source/material | Decay rates against an analytical domain | N/A | N/A |
| `thermal-3d` | Stationary conduction without capacity | Capacity-weighted transient; include time-varying source/material | Decay rates against an analytical domain | N/A | N/A |

Every profile also needs a source-absent control and a nonzero Domain Source
case, a valid material expression with its declared spatial/time dependence,
result resolution, and a checked run manifest. For all finite-`kz` cases,
verify the stated `exp(-i kz z)` convention. In EM2D, only `Full` may be used
with finite `kz`; in Elastic 2D, only plane strain may be used with finite
`kz`. Do not treat the zero-`kz` limit as proof that an unsupported scalar
formulation can solve the coupled finite-`kz` problem.

Current-matrix acceptance checks:

- [x] `CAPABILITY-JSON-01`: the current JSON declaration matrix is covered by
  `study-capability-matrix.test.mjs` for all eight profiles, finite-`kz`
  formulations, and the declared Propagation Mode opt-ins.
- [ ] `STUDY-BASE-02`: run and inspect a spec-derived base Study in all eight
  profiles, including result artifacts and the run manifest.
- [ ] `STUDY-TRANSIENT-03`: exercise all eight Transient routes, time-dependent
  materials and sources, and source-absent controls.
- [ ] `STUDY-EIGEN-04`: exercise all eight temporal eigenmode routes, including
  thermal decay modes, residuals, and constrained/null modes.
- [ ] `STUDY-KZ-05`: verify finite-`kz` Harmonic and direct-`kz` Propagation
  Mode numerical cases, including EM2D coupling and scalar-form rejection.
- [ ] `STUDY-PROP-06`: verify the supported acoustic-2D, EM2D-Full, and
  elastic-2D-plane-strain propagation branches from preparation through output.
- [ ] `STUDY-UI-07`: use the normal browser UI to author, prepare, run, and
  inspect Study results for the current candidate across all eight profiles.

### Sparse matrix and performance regression cases

For the optimization candidate, retain exact sparse-solver checks alongside
the eight-profile Study matrix:

- `SPARSE-CLASS-01` distinguishes real symmetric, complex symmetric, complex
  Hermitian, and general matrices after assembly and constraints.
- `SPARSE-ROUTE-02` compares each selected structure-aware route with the
  exact general route on identical sparse systems, checks the original-system
  residual, and confirms nonsymmetric or indefinite cases are not
  symmetrized. Exercise both selectable backends where they support the case.
- `SPARSE-PATTERN-03` reuses the CSC symbolic layout on an unchanged mesh,
  DOF map, and constraint graph; a remeshed sweep case must build a new
  pattern.
- `SPARSE-FACTOR-04` reuses a numeric factor when transient steps change only
  the RHS, and refactors after a material, timestep, constraint, backend, or
  ordering change.
- `SPARSE-MODAL-05` verifies that the complete shifted operator is factored;
  symmetry of an unshifted component does not select a Hermitian modal solver.

Sparse acceptance checks:

- [ ] `SPARSE-CLASS-01` through `SPARSE-MODAL-05`: run the checks above on the
  current candidate, retain numerical residuals and solver metadata, and
  compare repeatable before/after timings before claiming a speedup.

Record DOFs, nonzeros, backend, ordering, thread count, assembly/CSC/factor/
solve timings, residual, and factor-reuse counts. A repeatable same-candidate
before/after comparison is required before claiming a performance gain. A
schema-size reduction, passing unit test, or one fast solve is not a measured
method speedup.

| Replay group | Required evidence |
| --- | --- |
| Schema and Settings | Open the saved schema and record validation, readiness, branch and rule evidence. Record rendered icons and collection labels in each editor separately, including both geometry group variants. Record definition control names, both sweep modes, and activation and clear of the incident pair. |
| Tree commands | Record the FEM-specific outcomes of PRJ-01, PRJ-02, and PRJ-03 individually. Capture the actual FEM target and compare saved JSON before the action, before Save, and after reopening when the case changes data. Reuse shared evidence for generic inline-editor and menu mechanics. |
| Graphics and results | Record each of GX-01 through GX-22 with its declared binding, observed sequence, and artifacts. Track separate evidence for deterministic checks and live browser outcomes when both are required. |
| Package and Study | Exercise the launcher and registered Method Editor creation paths, compatibility baseline and negative controls, and the complete mesh/Study/results path in each supported profile. Match the UI selection and operation to the recorded runtime artifacts. |
| Stop and recovery | Record each required live Study and recovery outcome separately, including the two Stop stages, successful and unsuccessful newer attempts, and the recovered duration. Attach the controlled race and worker identity evidence to their corresponding cases. |

Use one row per check and required subcase. Include the spec section, case ID, starting state, action, expected and actual outcome, browser or runtime evidence, and status. Use `passed`, `failed`, `blocked`, `pending`, or `N/A` with a declared applicability reason. A gate is `passed` when every applicable mandatory row has the required evidence on that candidate. A declaration audit, smoke test, or pass on another build can guide the replay. Acceptance requires the observations for the candidate being frozen. If an identity changes during replay, start a record for the new identity and obtain current evidence before marking it passed. Keep implementation failures, missing observations, and platform blockers identifiable in the record.

## Level 1 — Schema acceptance

### Frontend provider and visible replay gate

Apply the shared [frontend provider contract](../../../platform/docs/frontend-provider-contract.md) to the identified FEM candidate. Verify FEM bindings, owned providers, commands and visible outcomes here; shared platform verification does not establish method or numerical acceptance.

- [ ] Record the frozen specification identity, pinned frontend lockfile/configuration, successful manifest revision and debug contract separately from backend/native and validation-language identities.
- [ ] Build the FEM candidate through the supplied workflow. Verify FEM-owned JSX outputs and source maps and that the package loads with the shared React runtime; reuse applicable shared build/runtime evidence for generic platform behavior.
- [ ] Public package/widget/provider imports load through their documented entries and pass the relevant JS/JSX boundary audit. For each method-owned visual provider, mount/update/dispose its JSX component through the declared package hook; preserve its source/model paths and normal callbacks.
- [ ] Reuse schema-selected shared Tree, Settings, dialog and graphics-control presentation. No handwritten method form duplicates a supported shared widget, and no schema field requires generated method JSX.
- [ ] Record the visible FEM session, service mode and candidate identity. Identify any FEM-owned state that participates in checkpoint restoration; verify its FEM-specific preservation and lack of unintended actions if present, or record why none applies. Refer to shared evidence for generic draft, focus, caret and checkpoint serialization behavior.
- [ ] Record the applicable shared fixture-isolation and operation-restoration evidence and its candidate identity. Verify any FEM-owned restoration hook does not launch a native operation or mutate the model; if no such hook exists, record that fact. Do not repeat generic fixture fallback tests.
- [ ] Exercise FEM commands and inspect their resolved tree/Settings paths, action inputs and diagnostics. Check FEM-specific draft and Save effects; reuse shared evidence for generic Preview, Apply, Validate and stale-candidate transactions.
- [ ] Record the applicable shared watcher and fixture-replay evidence and candidate identity. A watched reload and compile-failure recovery replay is not a FEM acceptance requirement unless FEM implements an additional source-reload hook; verify any such hook separately.
- [ ] Observe the FEM-specific controls, geometry interactions and graphics required by the method cases in a visible browser. Retain pixels where required; reuse shared keyboard, focus, dialog and responsive-layout mechanics evidence rather than repeating its generic matrix.
- [ ] Preserve all required live validation, native execution, cancellation/recovery and checked artifact evidence from the gates below. Fixture success cannot replace it. Record command time, render/service wait, active navigation/input time, retries and errors separately for any speed claim.

Ordinary human editing requires no watcher. Shared evidence covers the general development workflow; the method gate exercises registered FEM providers, paths, actions and live behavior.

### Compact bindings and native operation gate

Follow [Frontend provider contract](../../../platform/docs/frontend-provider-contract.md) and [Native operation contract](../../../platform/docs/native-operation-contract.md). Shared boundary acceptance does not pass this method's profile/route/numerical cases.

- [ ] Record `fullmeta-widget-catalog/1`, `fullmeta-react-widget/1`, `fullmeta-native-operations/1`, each selected operation's version/current generated digest, and retained API18/runtime/validation identities separately. Record the current specification, method and fixed-dependency identities.
- [ ] Verify FEM fields select the intended catalog widget IDs and settings and that their public entries resolve. Reuse shared evidence for compact/explicit ABI equivalence and generic publication failure handling.
- [ ] Inspect the saved FEM native bindings for the intended operation, version, registry and route; check that they reopen and resolve correctly. Reuse shared authoring evidence for generic Preview/Apply/Save, no-op preservation and invalid metadata transactions.
- [ ] Bind declared native-operation actions to one API role. Human controls and JSX callbacks use the current document, field handlers, draft/availability/revision guards and action service. Artifact-producing work uses normal Save and blocks failed/conflicting saves or changed models.
- [ ] On spec-derived disposable inputs, prove actual mesh check/compile/repeated compile, preparation and a required Study. Check self-described executable/authority identity, structured JSON Pointer diagnostics, NDJSON terminal/exit semantics and every required artifact. Empty solver stderr is permitted only by its explicit native descriptor exception; required other outputs remain nonempty.
- [ ] Run the native mesher profile-contract check independently for each of the five built-in profiles using a disposable valid model of the corresponding dimension. Verify that each profile's nested scenario constants and formulation declaration agree with its metadata, including a numeric integer dimension; retain a separate failing result for each profile that does not pass. This check alone does not establish successful mesh compilation or numerical acceptance.
- [ ] Verify same-ID completed reuse without another worker or output writes, in-flight duplicate observation, changed model/Study/document/schema/contract conflict, missing artifact/receipt rejection, and failed/cancelled terminal retries. Exercise ordinary Stop and bounded process cleanup with cancellation/completion terminal winner semantics.
- [ ] Keep fixture/live mode explicit. Fixture responses cannot satisfy native/math acceptance; restored operation presentation cannot relaunch work. Complete every existing profile/formulation/geometry/material/result case and API18 route requirement separately from shared platform/native-interface tests.

### Workspace, file-dialog and layout gate

The shared [workspace method contract](../../../platform/docs/workspace-application-contract.md) owns universal Explorer, picker, menu, layout and checkpoint mechanisms. Verify the FEM integration points on this candidate:

- [ ] Open a FEM model from nested task folders through the universal loader, preserving its complete canonical path, interpreting-schema reference and method registration. Distinguish equal basenames and multiple methods' model files in one folder.
- [ ] Exercise FEM Open and applicable FEM-specific import or destination bindings through the shared picker. Verify selected FEM document and resource paths and any FEM-owned pending-state hooks; reuse shared evidence for generic picker pagination, raw drafts, modal guards and checkpoint validation.
- [ ] Verify the FEM-declared initial layout and that its controls, graphics, selection and model data remain usable after a layout change. Reuse shared evidence for generic layout overrides and pointer/keyboard resizing.
- [ ] Verify FEM-specific same-folder Save As identity and relative schema/resource references, and FEM Help resolution. Reuse shared evidence for generic menu and expected-content-hash mechanics; retain the FEM save and Study checks in Gate 4.

### Gate 0 — Boundaries

- [ ] The implementation uses the written function contracts and permitted inputs only; it does not access prohibited method folders or follow task schema pointers into them.
- [ ] Every acceptance input and expected outcome is derived from the written specification. Test artifacts come from those inputs or from the deterministic samples defined by the spec.
- [ ] The case suite has minimal per-profile seeds, isolated field/rule variants, and linked composite interaction cases. Every contract interaction that can change a shared behavior has at least one case ID.
- [ ] The evaluator records the fixed schema/package version and the optimized executable identities for the acceptance evidence.
- [ ] Method implementation edits are limited to `applications/{APP_ID}/`. The method root `catalog.json` is the descriptor and integration boundary. Separately authorized dependency repairs have their explicit scope, source/executable identity and independent regression evidence recorded before choosing the acceptance candidate.
- [ ] Shared Method Editor, Model Editor, Kernel and validation dependencies stay fixed at their recorded candidate revisions throughout method acceptance. Preparatory dependency repairs require explicit task authorization; their own tests do not establish FEM acceptance.
- [ ] Browser and runtime checks use newly authored disposable cases and their own run storage. Existing task files and comparisons are outside acceptance.
- [ ] target method runtime resources resolve only inside target method or documented shared platform resources.

### Gate 1 — Contract coverage

- [ ] Every normative function has a coverage row with purpose, exact input, expected outcome/diagnostic, owner, and evidence.
- [ ] The Model 2 contract specifies every supported path and discriminator, including required/optional status, defaults, bounds, units, references, and saved shape. Verify every declared variant with spec-derived checks.
- [ ] Every tree item and field has evidence of widget, conditional display, Settings, action, and round-trip behavior.
- [ ] The UI coverage record lists the ordered controls and relevant renderer outcomes per profile, path, variant, and state. Every required row has both effective-binding and observed evidence. Check field and canvas outcomes separately from tree and heading checks. [Settings and renderer coverage](contracts/function-contract-coverage-method.md#settings-and-renderer-coverage)
- [ ] Each tree item has its backing path, parent, role, title, order, visibility, Settings behavior, and selection/highlight behavior.
- [ ] Every icon role maps to its exact token and SVG in the [icon inventory](contracts/icon-inventory.md). Record the declaration or effective descriptor that supplies the icon and the SVG that actually renders. Check the expanded Method Editor tree and the expanded Model Editor tree separately. Include the collection headings, Physics and its condition kinds, a nested geometry operand, and an optional Parameter sweep. Verify each collection heading's label separately from its icon, including Geometry features and nested Features. Verify the expected absence of artwork on rows whose role has no icon.
- [ ] Each action has a target, inputs/defaults, owning runtime, expected output, and failure/empty state.
- [ ] Every required method-owned JavaScript and UI module has an interface, input/output contract, and observable acceptance check.
- [ ] Any behavior not supported by the written requirements or allowed documentation is recorded as a specification question or blocker; it is not guessed.

### Gate 2 — Designer-authored schema

- [ ] Authoring starts from a valid blank schema template, supplied as the method starting point or created through the editor's New method workflow.
- [ ] target method root identity, method discriminator, model format, interpreter reference, and task schema-path declaration are correct.
- [ ] Schema document validation passes. Run model-rule predicates only on spec-derived inputs in this gate.
- [ ] Schema readiness reports task creation and task editing as ready; collection actions target the correct arrays and create the declared item template.
- [ ] Every tree branch opens and exposes the expected Settings controls.
- [ ] Widgets, units, references, add actions, defaults, validation rules, graphics scenes/adapters, layer controls, and registered actions are inspected.
- [ ] Inspect saved FEM graphics declarations and resolved bindings for GX-01 through GX-22; link the corresponding FEM-specific visible and artifact evidence from Gate 4 without repeating an already covering observation. Attribute declaration and shared-host failures separately. [Graphics and results schema acceptance](contracts/graphics-and-results-schema-acceptance.md)
- [ ] Inspect FEM schema projection and Model Editor context-menu declarations, actions, targets and profile-specific availability using spec-derived inputs. Reference shared Method Editor evidence for generic authoring menus and transactions. [Tree context menus](contracts/tree-context-menu-contract.md)
- [ ] Before freeze, exercise the FEM-specific PRJ-01 through PRJ-03 outcomes in the actual Model Editor on saved spec-derived models, including reference protection, FEM insertion rules and persisted changes. Reuse shared evidence for generic inline-editor and stale-document mechanics; keep any FEM-owned target guards covered. [Project-level command gate](contracts/tree-context-menu-contract.md#project-level-command-gate)
- [ ] TDUV counters are recorded with displayed definitions, plus branch-level and function-level inspection evidence.
- [ ] The root `x-fullmeta-rules.rules` program is executable and nonempty. Each required predicate has its rule pointer, a passing input, an isolated failing input with its diagnostic path, and a successful repair. Verify the named runtime programs separately, including built-in profile identity and `editorOptions` checks in `x-fullmeta-metadataValidation`.
- [ ] The linear range and explicit values modes each pass the [sweep unit checks](contracts/settings-control-contract.md#sweep-unit-checks). Record visible and accessible units separately from saved data. Both modes need their own observed result.
- [ ] From the saved FEM schema, use **Create task from this schema** to create and open a structurally valid FEM starter for each supported profile through its registered factory. Verify the interpreting FEM schema, declared defaults, optional-member absence, tree/Settings bindings and model validation. Reuse that FEM case's evidence for the corresponding Gate 3 creation check; no unrelated schema-only initializer case is required.
- [ ] Schema is saved through Model Editor and reopens correctly.
- [ ] Shared-editor limitations are recorded as BLOCKED-DEPENDENCY with exact reproductions. Do not hide them with platform patches or ask the schema builder to repair them.

## Method documentation delivery

- [ ] Generate or update `applications/{APP_ID}/docs/README.md` for the implemented method. Describe actual supported profiles, prerequisites, controls, validation/Save operations, native execution and results accurately; label limitations instead of claiming unimplemented target requirements. Verify its relative links.
- [ ] Open an actual valid task model in its registered editor and choose Help > Documentation. Confirm that the interpreting method definition resolves its sibling `docs/README.md` and shows the current method guide. Do not substitute a schema-authoring session for this check; editing the method definition must resolve the separate Method Editor guide.

## Level 2 — Behavior replay

### Gate 3 — Package and native programs

- [ ] With the FEM runtime installed, Method Editor **Create task from this schema** creates and opens a structurally valid FEM starter through the registered FEM factory and project-create route for each supported profile.
- [ ] Launcher app-card **Create task** is visible with the required profiles and creates and opens a valid starter for each profile through the same factory and route.
- [ ] Launcher app-card **Delete task** confirms the exact task folder, uses the schema-declared project-delete route, removes only that disposable task's folder, refreshes the task list, and reports failures without hiding the task card.
- [ ] target method has `applications/{APP_ID}/catalog.json` with the correct method ID, schema, loader, and package paths.
- [ ] The package and schema loader activate the target method's schema graph.
- [ ] Expected native executables and tools resolve at the paths declared by target method.
- [ ] Normal UI Studies resolve to the optimized build. Every supported profile has a verified preparation handler and numerical executable with its allowed entries.
- [ ] Program registrations use supported relative/canonical path rules and exact `allowedEntries`.
- [ ] API routes use supported handlers and declared JSON/NDJSON protocols.
- [ ] The editor compatibility check matches every declared version. Replay the matching, changed-value, omitted-value, and restored responses in a disposable browser session against the same candidate under test. Record banner text, control availability, and the absence of requests for disabled actions. [Compatibility check](contracts/runtime-integration-boundary.md#runtime-compatibility)
- [ ] For a successful Study in each supported profile, the terminal NDJSON `outputFiles` lists the same run's `run.json`, `request.json`, nonempty stdout and stage-timing logs plus the required stderr log, every case's Gmsh log, and each required field/CSV output. Verify each listed path is unique, inside the registered run, nonempty and loadable where applicable, except that the selected native descriptor may explicitly permit an empty solver stderr log. That stderr file must still exist; the exception does not permit an empty stdout, timing, field or CSV output. Missing, forbidden-empty, duplicate, cross-run or unlisted-required outputs prevent success. [Completion output contract](contracts/runtime-integration-boundary.md#expected-output-files)
- [ ] The app-owned glue in the JavaScript/UI contract exists and each interface passes its observable check.

### Gate 4 — End-to-end method behavior

Use spec-derived disposable cases for all supported profiles and exercise the declared UI and runtime together. Record the input, expected state, action, and outcome at each step. [Runtime operations](RUNTIME.md)

- [ ] Open and save an independently authored compatible model with target method routing. Deep-compare the document after an unedited reopen, including array order and optional-member presence. Replay Rename and Delete on separate disposable targets through the project-level command gate.
- [ ] Use **Save As** on a spec-derived model. Verify that the copy opens with a fresh valid Model ID, its name and every other value are preserved, and the source bytes remain unchanged. Reopen both same-folder files; both must pass native preflight and run a Study independently. Check source-name and existing-target rejection, allocation-collision retry/failure, and an expected-content-hash conflict with no copy write. Verify ordinary Save and Study automatic Save retain the current Model ID. [Save and editing behavior](UI.md#save-and-editing-behavior)
- [ ] Expand all applicable sections and select each declared item kind. Check the exact hierarchy, labels, Settings path, widgets, and applicable highlight. Exercise the GX interaction sequences, including layer availability, camera controls, and field and Plot/Table transitions. [Graphics and results schema acceptance](contracts/graphics-and-results-schema-acceptance.md)
- [ ] Validate, build and clear a generated mesh, then rebuild it. Check the new artifact and visible mesh. Run the [Study profile replay](RUNTIME.md#study-families-exercised) through the registered UI and record the Operation strip, resolved handler, stage outcomes, and required output files for each profile.
- [ ] Run the standalone lower-dimensional geometry regression with one top-level 2D rectangle, line segment, and circle curve. Validate, compile, and build the mesh. Confirm the `.geo` and geometry map preserve both curve entities, the rectangle remains the only material-covered domain, and curves are not treated as extra surfaces or domain selections. [Geometry feature behavior](../docs/fullmeta-model-2.md#geometry-features)
- [ ] Load the generated field and sweep outputs through the declared UI where applicable. Verify the resolved run, case, units, plot or field contents, controls, and reset behavior. Record any inapplicable view with a reason.
- [ ] Failures identify the stage, exact message, handler or action, and artifact state.

### Gate 5 — Operation states and recovery

- [ ] Exercise the indeterminate strip before the total is known. After the total arrives, verify left-aligned proportional fill and count. Check that 1/21 fills about 4.8% and the stage, frequency, and elapsed time remain visible during a long assembly or factorization.
- [ ] Exercise a missing or unsupported preparation route. Confirm prompt terminal failure with the profile, stage, and repairable registration diagnostic. Check that preparation dispatch stays acyclic and worker count stays bounded.
- [ ] Edit a valid model value without manually saving and start a Study. Check that the saved JSON and the request/run fingerprint describe the same inputs. A failed save or an intervening edit during save prevents dispatch.
- [ ] Hold the host `document.save` promise pending, edit the same document again, and release the save. Verify the save barrier reports that the model changed, does not create a Study snapshot, does not start the Operation strip, and sends no Study, preparation, or worker request. The complementary completed-save case dispatches exactly the saved snapshot.
- [ ] Save snapshot A in a disposable document, then save a different valid snapshot B through a second editor before submitting the Study request carrying A. Use the same registered queued route. Verify the snapshot conflict and absence of a new run, preparation, or worker. Reopen and run B to verify the normal path.
- [ ] In a disposable task with two model files, include completed Study runs for both, a mesh-only run, and a run with unverifiable ownership. Check **Clear Results** on a Study row without a result recipe. Verify that confirmation names the exact model and that Cancel or switching documents leaves all files intact. Confirm cleanup and check that only the open document's terminal Study runs were removed. Repeat with a busy task and verify no removal.
- [ ] Exercise result freshness with a display rename, recipe edit, and view change. Verify reuse of compatible artifacts, with the recipe resolving its new selection. Separately change a solver input and a parameter used indirectly or in a string expression such as a coordinate filter. Verify that the old run no longer resolves as current. If the UI offers it, verify that the explicit stale view uses the saved run's inputs, files, and persistent label. [Result freshness](RUNTIME.md#result-freshness-and-fallback)
- [ ] Stop during preparation and again during solving in disposable runs. Record the operation/run identity, original task storage, worker tree before and after, terminal UI and saved run state, and preserved diagnostic files.
- [ ] During an active Study, reopen the same canonical saved model, read its run summaries, resolve an earlier compatible completion, and load its checked artifact while the worker remains active. Verify those requests do not mutate the model, run files, operation state, or the new Study. A later compatible success becomes the newest selectable result; a cancelled or failed newer attempt leaves the earlier result selectable. [Concurrent reads](RUNTIME.md#concurrent-model-and-result-reads)
- [ ] Disconnect or reload during an active Study and reconcile the same run when the model is available. Verify the original worker identity and active, gone, and unknown liveness. Run the disposable mismatched PID/start-marker test and the deterministic completion/reconciliation race. Confirm status observation changes no manifests or locks and reconciliation preserves the first terminal state. [Controlled recovery checks](RUNTIME.md#controlled-recovery-checks)
- [ ] After a delay, reopen each terminal state and compare its fixed **Last finished run** duration with the saved timestamps. For interruption, check that the detection timestamp is persisted once and the duration is labeled accordingly. Switch between Studies with different run histories and verify that the summary uses the selected Study and document. Verify live elapsed time separately in the Operation strip. [Recovered duration](RUNTIME.md#recovered-terminal-duration)

### Finite-strain contact face quadrature

- [ ] Reopen a version `/1` contact Study without adding stored defaults. Verify P1 still resolves to `triangle3`/1 and P2 to `triangle7`/1, and that each contact CSV records the resolved policy.
- [ ] In the normal Model Editor, author version `/2` contact settings for both rules. Verify integer subdivisions 1 and 8 are accepted; reject missing fields, unknown rules, noninteger values, 0 and 9 without silently falling back.
- [ ] On one fixed coarse contact mesh and load, run both P1 and P2 with `triangle7` at subdivisions 1, 2 and 4. Record mesh hash, runtime, peak memory, continuation convergence, energy, residual, indenter force, active faces/points and minimum sampled gap; do not infer convergence from one scalar response.
- [ ] Check same-mesh P1 and P2 assembly against the shared integration rule at subdivision 1 and a refined setting. Confirm the integration points and weights used by energy, residual, tangent, residual-only line search and reaction output match the saved CSV policy.
- [ ] Change the contact rule, subdivision count, sphere path, penalty, continuation or a referenced parameter after a completed run. Verify that the previous completion is stale and cannot be selected as the current result; a model with no contact retains its existing fingerprint version.
- [ ] Interpret active quadrature-point counts and minimum sampled gap only at the configured samples. Record that they do not prove continuous nonpenetration or mesh/penalty convergence. [Contact face quadrature](../fem-rust/docs/contact_face_quadrature.md)

## Independent browser evidence

The evaluator can operate the browser or direct and witness a live user-operated session using the same spec-derived cases. In a witnessed session the evaluator chooses the checks, sees the actions and their results, verifies the candidate identity, and can request a repeat.

Observe creation and reopen, tree and Settings behavior, layer controls, selection/highlight, graphics, Plot/Table and field display, the Operation strip, Stop and recovery, Clear Results confirmation, and the compatibility banner and disabled controls in a browser. API and native tests establish the corresponding backend checks. A visible check without direct or witnessed evidence stays pending.

Record the frozen candidate and spec versions, executable hashes, operator and evaluator, session time, document path, steps and visible outcomes, and the operation and run IDs where applicable. Tie loaded results to their verified manifests and artifact paths. Retain the supporting screenshots, recording, or logs with the evaluator.

## Final result record

Record the outcome for every required function. Include the exact model and Settings paths, graphics outcomes, rule diagnostics, run and artifact IDs, plot and field results, zoom/Reset checks, and every N/A reason or blocker. Separate implementation defects, spec gaps, and platform blockers. The method build passes when all mandatory spec-derived checks pass on the same candidate.

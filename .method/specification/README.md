# Method Editor specification

This document states the design requirements for the shared Method Editor.
The [authoring guide](../docs/README.md) describes currently available behavior;
the [declarative validation language](../../docs/declarative-validation-language.md)
defines its current record format.

## Normative behavior and implementation baseline

This specification states the behavior the Method Editor and its shared UI
widgets are required to provide. Its contracts define observable inputs,
outputs, state transitions, preservation and failure behavior precisely enough
to guide implementation and derive acceptance cases. They describe required
functionality and do not prescribe internal implementation choices unless
those choices affect a public interface or observable behavior.

Use the current implementation, interpreter and public interfaces as evidence
for the Method Editor's present behavior and baseline. Resolve conflicts between
sources explicitly. Shared-widget contracts may require stronger reusable
behavior, including behavior needed by methods that the editor does not
itself exercise. Record differences between a requirement and the current
implementation in [future work](FUTURE_EXTENSIONS.md) and implementation
evidence; do not describe the requirement as already passing. Acceptance cases
state expected behavior and pass only when observed on the identified candidate.

## Design principles

- **Method-neutral mechanisms.** The Method Editor, its schema, widgets,
  validation language and runtime must not depend on a method's field
  names, domain concepts or file locations. Methods supply their own paths,
  data, rules and semantics through the documented interfaces. Method cases
  may be used as evidence of general capability.
- **Declarative-first authoring.** Authors should express what must hold through
  independent requirements, explicit scopes, reusable predicates and data
  bindings. The editor generates traversal and executable representation; it
  should not require authors to write procedural control flow for routine rules.
- **Order-independent requirements.** Where checks are independent, changing
  their authoring order must not change their predicates or create hidden dataflow.
  Diagnostic ordering and the program's error limit may affect which messages
  are displayed. Dependencies must be explicit and cycles must be diagnosed.
  A reusable derived result must have a stable name; consumers declare that
  name and the required value path. The editor resolves dependency order and
  must not run a dependent check using a missing or failed result.
- **One authored source.** Declarative records are the source of truth when
  present. Generated executable rules must remain consistent with them; stale
  output must never be silently overwritten. Retain unrelated schema and program
  metadata and preserve normal Preview, Apply, Save and Validate boundaries.
- **Safe transition.** Retire legacy rule input only after the declarative form
  covers the needed reusable checks and existing programs have a verified
  migration or remain safely editable. Removing an authoring surface must not
  silently alter or invalidate saved programs. The evaluator's executable
  representation is a separate compatibility contract from the input UI.

## Acceptance intent

Exercise neutral examples from more than one domain, including nested and
recursive collections, keyed members, expression and quantity semantics,
dependencies and cycles. Check valid and invalid inputs, precise diagnostics,
reordered independent requirements, lossless reopen and preservation of unknown
metadata. Verify the self-hosted schema through the ordinary editor workflow and
test existing native programs before retiring an authoring path. Passing a small
set of simple obligations alone does not establish language parity.

## Reading order

| Document | Purpose |
| --- | --- |
| [Requirements](REQUIREMENTS.md) | Required capabilities and traceability to cases. |
| [Architecture](ARCHITECTURE.md) | Shared editor, host, runtime, widget and method ownership. |
| [Data model](DATA_MODEL.md) | Schema/project representations and preservation. |
| [UI](UI.md) | Workspace, authoring and shared-widget surfaces. |
| [Validation](VALIDATION.md) | Application-rule authoring and execution. |
| [Runtime](RUNTIME.md) | Host, validation, operation and WebMCP boundaries. |
| [Platform](PLATFORM.md) | Selected shared interfaces and dependencies. |
| [Acceptance](ACCEPTANCE.md) | Two levels, fixtures and required evidence. |

## Specification and acceptance

The [`contracts/`](contracts/) directory contains normative contracts for
method-neutral editor and shared-widget behavior. The [Method Editor and
shared UI behavior contract](contracts/BEHAVIOR.md) defines general editor
requirements; the [shared UI widget contract](contracts/shared-ui-widgets.md)
defines concrete robustness expectations and widget-level acceptance cases.
The [function inventory](contracts/function-inventory.md) maps the current
interpreter's resources and tools to their detailed contracts and acceptance
cases. The [workspace contract](contracts/workspace.md) specifies the root
workspace, menus, document state and resource controls. The [writing completion
audit](../evidence/writing-completion-audit.md) records the inventoried coverage
and distinguishes completed writing from acceptance execution.
The [authoring contract](contracts/authoring.md) specifies shared transactions,
structure, annotations, root declarations and validation authoring.
The [declaration tools contract](contracts/declaration-tools.md) specifies
controls and focused cases for structure, references, constraints and reusable
definitions.
The [integration tools contract](contracts/integration-tools.md) covers widget,
collection, definition, tree, route, integration and audit tools.
The [behavior replay protocol](contracts/behavior-replay-protocol.md) defines
the interpreter-schema gate, neutral task cases and evidence for both levels.
The [validation specification](VALIDATION.md) defines application-rule
authoring, execution, compatibility and project-based acceptance.
The [executable expression contract](contracts/expression-operations.md)
defines operation inputs, outcomes and evaluator/project cases.
The [widget acceptance matrix](contracts/widget-acceptance.md) maps each shared
catalog widget to declaration and replay cases.
The [field widget binding contract](contracts/field-widget-bindings.md) and
[widget interface index](contracts/widget-reference-index.md) link field
settings and public widget interfaces to the acceptance cases.
The [field widget configuration contract](contracts/field-widget-configuration.md)
records required configuration and concrete valid/invalid cases for the current
field widget catalog.
[Future extensions and implementation gaps](FUTURE_EXTENSIONS.md) tracks
known follow-up work and distinguishes source observations from unverified host outcomes.
The [implementation comparison](../evidence/implementation-comparison.md) records observed
differences and scoped evidence separately from the requirements.
The [WebMCP contract](contracts/webmcp.md) specifies discovery, guarded commands
and two-level acceptance for the editor's programmatic interface.
The [graphics widget contract](contracts/graphics-widgets.md) specifies
normalized scene, selection, plot, table and console composition cases.
The [component widget contract](contracts/component-widgets.md) specifies
workspace, document resource, choice table, colorbar and result composition
interfaces and their acceptance cases.
[Acceptance](ACCEPTANCE.md) defines the two levels of evidence, neutral fixtures
and failure handling. These are targets; the existence of a requirement is not
evidence that it has passed. The declarative validation language and each
widget's schema remain authoritative for their respective formats and settings.

Method specifications retain their own declarations, bindings and domain
acceptance. Their use of the Method Editor can reveal missing shared behavior;
reduce such findings to a neutral case and add the general requirement and
regression coverage here when appropriate.

# Validation requirements

Method Editor must let a method author specify validation that has an
effect when an appropriately bound task or operation is validated. Its own
interpreter's rule count is independent of the programs authored for another
method. The [validation language reference](../../docs/declarative-validation-language.md)
defines the current `fullmeta-declarative-rules/1` records, predicates, operands,
scope, dependencies, diagnostics and compiler behavior; it is the format
reference for compatibility with existing authored programs. The
[executable program contract](contracts/executable-validation.md) specifies the
separate runtime representation and acceptance boundaries.

## Required behavior

**VAL-01 Structural validation.** An interpreting method definition declares
the task's supported JSON structure and constraints. Validate the task
against those constraints and report failures before applying the model program
when the model-validation route uses structural-first validation. Validating a
schema document is a distinct operation from validating one of its tasks.

**VAL-02 Authoring.** The validation requirements UI lets an author choose a
target program, maximum error count, rule identifier/name, stage, subject source
and path, optional scope/filter, constraint, operands, applicability, diagnostic
path and message as supported by the language. Nested scope and recursive
traversal are explicit. It displays and permits review of generated executable
rules. Preview validates a candidate; Apply updates the open schema draft; Save
persists the program. Invalid records and stale source/output must not be
silently applied or rewritten.

**VAL-03 Execution.** A model validation action resolves the active task and
its interpreting schema, checks structure and executes the applicable saved
`rules` program. An operation-specific program takes effect when its declared
caller selects it for that boundary. An executable rule failure returns a
diagnostic to the caller and, where the method contract requires valid
input, prevents the operation. A declaration alone does not install a caller.

**VAL-04 Compatibility.** Preserve existing native-only executable programs and
unknown supported program metadata through no-op and unrelated edits. For a
declarative program, source and generated executable rules must agree; stale
output and unsupported versions are diagnosed. Regeneration or replacing an
existing native program requires an explicit author action. This contract
specifies the current declarative capability and compatibility; it does not decide
that it must be the only authoring interface in future.

**VAL-05 Expression editing.** The expression editing view represents supported
rule-expression JSON reversibly. It must not evaluate arbitrary JavaScript.
Apply changed expressions atomically against the captured rule and context;
reject malformed syntax, unavailable variables, invalid types or stale targets.
When a read target changes, require the supported diagnostic-path or selector
coordination described in [authoring](contracts/authoring.md). Unsupported
expression forms remain preserved and accessible through supported source views.

**VAL-06 Diagnostics and state.** Diagnostics identify the selected subject or
repairable field and preserve the authored message. Record whether validation
was performed on the current draft; editing after validation makes the result
out of date. Validation, Apply and Save have independent states. A failed
validation must not mutate the task or method definition.

## Acceptance

Execute [validation acceptance](contracts/validation-acceptance.md) as part of
both the interpreter-schema gate and neutral task replay. It specifies input
documents, rule semantics, expected results, negative cases and evidence. Other
predicates, scopes, dependencies and semantic checks in the language reference
need their own valid, single-failure and repaired cases before full language
coverage can be claimed. Method-specific validation and operation behavior
remain subject to each method's acceptance.

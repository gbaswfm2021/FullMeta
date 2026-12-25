# Authoring validation for a method

Use Method Editor to declare validation for task models interpreted by an
method definition. Structural constraints such as types, required members,
bounds and enumerated values belong in JSON Schema. FullMeta validation programs
can express additional checks involving model data, references, collections,
expressions or quantities. Method runtime code may perform additional
checks at the point where it consumes the model.

## Finding a rule

In **Document settings**, open **Validation requirements…**. Choose a
program and select a requirement. Its scope, comparison and diagnostic
are editable. Expand **Generated executable rules** to inspect the read-only
output. The overview's V count is the number of top-level executable rules
in `x-fullmeta-rules`. One requirement may generate several rules. Other
programs and scenario-specific additions are counted separately.

## Author and run a rule

1. Open the method definition in Method Editor and choose **Validation
   requirements…**. Select the program to edit or add another program for the
   appropriate validation boundary.
2. Add a requirement. Give it an identifier and name, select its stage and
   subject scope, and choose a constraint and its operands. Set the diagnostic
   path and message. Optional scope filters and applicability conditions restrict
   when it applies. Use the path picker to select the correct model-data path.
3. Preview the complete candidate, review its generated executable rules, then
   Apply. Save persists the method definition. Validate the schema document to
   check the declaration; this is separate from validating a task model.
4. Open a task that references that method definition. Validate a valid
   task, a task that violates the rule and the repaired task. Observe
   the diagnostic and its path. The method must invoke the relevant program
   for a particular action or runtime boundary; merely saving a declaration does
   not make every possible method operation call it.

For example, a requirement can select the model root, use `memberOf` for the
field `/gridSize`, compare it to the literal array `[64, 128, 256]`, and report
`Choose a supported grid size.` at `/gridSize`. A task with `gridSize: 64`
passes this rule; one with `gridSize: 96` fails it. Give the task schema
compatible structural constraints so the semantic rule is reached.

New declarative programs use `fullmeta-declarative-rules/2`. A simple
scope such as `"/model/items/*"` selects each item relative to the document
root. The program key supplies the default stage. The editor presents the
expanded fields and preserves explicit choices. The JSON file
contains the editable `declarative.obligations` and metadata such as
`maximumErrors`. The shared browser and native loaders generate executable
rules in memory. To change a rule, edit its requirement and diagnostic in
**Validation requirements…**, preview it, apply it and save. Reopen the
method to load the change. The executable preview is read only.

Existing `fullmeta-declarative-rules/1` programs retain their generated `rules`
array. If the array disagrees with the requirements, review the difference and
explicitly regenerate it. Existing programs containing only native rules
remain intact until you explicitly replace them.

An unchanged Save skips the file write. Save As creates a separately formatted
copy of the authored JSON. For an extension this keeps the parent reference and
the local declarations. FullMeta resolves method references from the copy's
location, so moving a copy to another directory may change which parent is found.
See the [validation language reference](../../.core/docs/declarative-validation-language.md).

The model runtime reference
describes the executable rule forms and data selectors consumed by the runtime.

The current requirement selector includes presence (`required`, `forbidden`,
`nonblank`), equality and ordering (`equals`, `notEquals`, `lessThan`,
`lessOrEqual`, `greaterThan`, `greaterOrEqual`, `minimum`, `maximum`, `range`),
membership and set relations (`memberOf`, `notMemberOf`, `memberOfDifference`,
`subset`, `setEqual`, `disjoint`), collection uniqueness (`unique`, `uniqueBy`,
`uniqueCanonicalMapBy`), collection counts (`minCount`, `maxCount`,
`countRange`, `countAtMost`, `productAtMost`), `keyMatchesField`, and
`semanticCheck`. The controls use readable labels for those stored type tokens.
Use the language reference and widget contract for each predicate's supported
operands, type rules and diagnostics; a choice in the selector does not install
a method runtime action.

The validation badge beside a schema field is a navigation and expression-editing
view of an assertion in a root program. Its editable text maps to the existing
expression representation; it is not a separate runtime language. See
[editing schema documents](schema-document-editing.md#editing-validation-expressions)
and the [expression editing record](validation-expression-language-plan.md).

The Method Editor's own schema may display **V · rules 0** while still offering
validation authoring. That counter describes top-level executable rules in the
open schema document; it does not count the validation rules that authors may
create in other method definitions or the interpreter's validation-program
declarations.

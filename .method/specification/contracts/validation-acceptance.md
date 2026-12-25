# Validation acceptance protocol

Run both levels on the same identified editor/interpreter/runtime candidate.
Record the exact saved schema, task starting values, program source and
generated rules, expected result and observed diagnostic. Use disposable files.
The interpreter's own V count is an observation about that document and does not
stand in for the application-schema and task cases below.

## Level 1: author a rule in a method definition

Construct a neutral method definition whose root is an object with a required
integer `gridSize`, structurally allowed from 64 through 256. Add unrelated
metadata to detect accidental changes. Through **Validation requirements…**,
author a `model`-stage requirement with root scope, empty scope path,
`memberOf` subject `{"field":"/gridSize"}`, other operand
`{"literal":[64,128,256]}`, diagnostic path `/gridSize` and message
`Choose a supported grid size.` Give it a stable unique ID and name.

1. Preview and inspect the requirement and generated executable program. Apply,
   Save and reopen. Verify both authored source and executable rules are present,
   consistent and attached to the intended program; unrelated metadata remains.
2. Change a field after Preview and attempt Apply without a fresh Preview. Verify
   the old candidate cannot apply. Enter an invalid path or operand and verify
   the entire candidate is rejected with a diagnostic and no partial edit.
3. In disposable copies exercise stale generated output, an unsupported source
   format and a native-only program. Verify no silent regeneration, conversion
   or loss. Exercise explicit regeneration or replacement only when supported;
   record the resulting document and do not infer semantic equivalence.
4. Check interpreter schema declarations and UI bindings for the supported
   obligation fields and program types. The interpreter's own zero executable
   rules does not make this authoring case pass or fail.

## Level 2: execute against task models

Open tasks interpreted by the saved method definition from Level 1 and use
the normal task Validate control or an explicitly declared equivalent model
validation route. Record separately the structural and rule results.

| Case | Task input | Expected result |
| --- | --- | --- |
| VA-01 | `{"gridSize":64}` | Structure and the authored membership rule pass. |
| VA-02 | `{"gridSize":96}` | Structure passes; the rule fails at `gridSize` with the authored message. |
| VA-03 | Change VA-02 to `{"gridSize":128}` | Validation passes after repair; Save and reopen preserve 128. |
| VA-04 | `{"gridSize":"96"}` | Structural type validation fails; do not report a semantic pass as proof of validity. |

Keep all schema-required task envelope and method fields valid in the
actual fixture; the table shows the varied model property. Check that validation
does not change either file. After a passing validation, edit the value and
verify that the displayed result becomes out of date. Where the fixture defines
an action requiring valid input, attempt it with VA-02 and verify its declared
caller rejects the operation before effects; repeat with VA-03 and observe the
normal action. Record the selected program and actual caller. Do not infer that
an unrelated method action invokes the program.

## Coverage beyond the example

For each supported predicate and operand in the language reference, derive
valid, independently invalid, wrong-type and repaired cases where applicable.
For each row below, L1 authors and saves the indicated requirement; L2 runs its
pass and fail inputs with other requirements held valid, checks the authored
diagnostic and path on failure, then repairs the value and validates again. Use
distinct program/case IDs and record the complete source and generated rules.

| Case / predicate | Pass input → failing input |
| --- | --- |
| VP-01 `required` | `0` → missing or null; also verify `false` and empty text are present. |
| VP-02 `forbidden` | missing or null → `0`. |
| VP-03 `nonblank` | `"x"` → `"  "`. |
| VP-04 `equals`, `notEquals` | For other `2`: `2` → `3` for equals; `3` → `2` for notEquals. |
| VP-05 `unique`, `uniqueBy` | `[1,2]` → `[1,1]`; for item path `/id`, `[{"id":"a"},{"id":"b"}]` → two `a` IDs. |
| VP-06 `memberOf`, `notMemberOf` | For `["a","b"]`: `"a"` → `"c"` for memberOf; `"c"` → `"a"` for notMemberOf. |
| VP-07 `memberOfDifference` | For allowed `["a","b"]`, excluded `["b"]`: `"a"` → `"b"`, and separately `"c"`. |
| VP-08 `subset`, `setEqual`, `disjoint` | With other `[1,2]`: subset `[1]` → `[3]`; setEqual `[2,1]` → `[1]`; disjoint `[3]` → `[2]`. |
| VP-09 `minimum`, `maximum`, `range` | For minimum 2, maximum 4: boundaries `2` and `4` pass their applicable constraints; `1` fails minimum/range and `5` fails maximum/range. |
| VP-10 `minCount`, `maxCount`, `countRange` | For count bounds 1 and 2: `["a"]` passes; `[]` fails minimum/range and three entries fail maximum/range. Check null and wrong type per contract. |
| VP-11 `lessThan`, `lessOrEqual` | Against 2: `1` passes both; `2` fails strict less-than but passes less-or-equal; `3` fails both. |
| VP-12 `greaterThan`, `greaterOrEqual` | Against 2: `3` passes both; `2` fails strict greater-than but passes greater-or-equal; `1` fails both. |
| VP-13 `countAtMost`, `productAtMost` | With limit 4: a four-item array passes count and a five-item array fails; counts `[2,2]` pass product and `[2,3]` fail. Check empty and zero count and invalid count separately. |
| VP-14 `keyMatchesField` | A map `{"a":{"id":"a"}}` passes; change the member ID to `b` and verify the diagnostic retains key `a`. |
| VP-15 `uniqueCanonicalMapBy` | Compare two distinct maps after omitting the declared default; make them equal by changing one non-default value and verify duplicate failure without changing stored maps. |
| VP-16 `semanticCheck` | Use each supported semantic check with its documented input contract. Run a valid input, an isolated semantic violation and wrong-type input; record the checker's diagnostic and selected path. |

Include nested and recursive scopes, optional and absent values, keyed members,
collection relations, expression and unit-aware checks, named dependencies,
missing dependencies and cycles. Record diagnostic path/message, error-limit
and rule-order effects, source/output consistency, and saved/reopened JSON.
Use composite tasks when rules interact. Repeat affected cases after a
change; mark missing observations pending. A single membership example does not
establish full language or method acceptance.

For operands, author and replay at least a subject field, another root/schema/
context path, literal JSON, assembled object and array, selected collection,
vector norm, canonical map and named check result. Check that AST-looking JSON
inside a literal stays literal. For conditions, exercise all/any/not and a
scope filter with both applicable and skipped subjects. For recursive scopes,
include a matching descendant under a nonmatching parent. For dependencies,
verify that a producer failure skips its consumer while an unrelated rule still
runs, and that cycles and missing names are rejected before Apply. Each case
must check expected saved source and generated executable output as well as the
task result.

## Semantic-check fixtures

These cases give VP-16 concrete independent inputs. For each, Level 1 authors
the specified check, input names and diagnostic through the schema editor; Level
2 executes the saved generated program on the given task values. Keep the
fixture's other obligations valid so the reported failure belongs to the case.

| Case | Authored check and inputs | Task values and expected outcome |
| --- | --- | --- |
| VS-01 Quantity | `semanticCheck` `quantity`, subject `/size`, subject input `value`, expected unit `m`, dimension tolerance `1e-10`, diagnostic `/size` / `Invalid length`. | `{"size":{"expression":"2","unit":"mm"}}` passes; changing unit to `s` fails with a diagnostic at size beginning `Invalid length`; restore `mm` and pass. |
| VS-02 Optional quantity | Quantity input `optional: true`, expected unit `Hz`, tolerance `1e-10`. | An absent value passes; `{"expression":"1","unit":"Hz"}` passes; `{"expression":"missing","unit":"Hz"}` fails rather than being treated as absent. |
| VS-03 Vector quantity | Quantity input `kind: "vector"`, expected unit `m`, reference vector and tolerance; expose a named result and compare its `/difference/maximum` to `1e-14`. | Vectors `[0 m,0 m]` and `[1 mm,0 m]` pass the greater-than check; `[1 mm,0 m]` and `[0.001 m,0 m]` fail it. Three-dimensional orthogonal vectors produce nonzero cross norm. |
| VS-04 Expression symbols | Expression check with `kind: "symbols"`, subject input `collections`, diagnostic `/collections` / `Invalid symbols`. | Two collections containing distinct symbols `alpha` and `beta` pass; renaming `beta` to `alpha` fails at collections with a duplicate-symbol diagnostic. |
| VS-05 Collection relations | Collection check with projected `/id` and `/name` values. Separately use `subset` and `disjoint` with a reference collection. | Rows with distinct IDs/names pass; two rows projecting `a` fail and identify the conflicting value and both row indexes. `['a']` is a subset of `['a','b']`; `['missing']` is not. A disjoint check against an object reference projecting the same `a` fails. |
| VS-06 Nested program | `semanticCheck` `rules` takes an explicit value and validation declaration; the child program checks that its numeric `value` field is nonnegative with a known diagnostic. | Child `{"value":1}` passes; `{"value":-1}` reports the diagnostic relative to the selected parent subject. A missing declaration or wrong input produces an error rather than a pass. |
| VS-07 Unique IDs | `semanticCheck` `uniqueIds` takes the declared `value` input. | A fixture with distinct IDs passes; change one to a duplicate and verify the relevant duplicate-ID diagnostic. |
| VS-08 Dependency | Expose the result of a root-scoped expression check as `parameters`; a quantity check consumes its `/symbols`. Add an unrelated required-name rule. | A valid parameter and dependent quantity pass in either authoring order. An invalid producer reports its own failure, skips the dependent quantity and still reports a missing name. Missing, duplicate or cyclic bindings reject the candidate before Apply. |

For each semantic checker, also record its exact checker input object, evaluator
version, result and diagnostic; the example descriptions do not replace its
documented detailed input contract. A fixture must not substitute a method
solver check for the shared validation-program execution.

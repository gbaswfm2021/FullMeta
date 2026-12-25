# Executable validation program contract

The Method Editor preserves executable FullMeta validation programs, including
native-only programs. The declarative authoring source compiles to the `rules`
array; the runtime executes that array. The [model runtime reference](../../../model-rust/README.md#declarative-validation)
describes rule and expression machinery. The [declarative language reference](../../../docs/declarative-validation-language.md)
defines the separate authoring source and compiler.

**EV-01 Program and caller.** A program supplies positive `maximumErrors` and a
`rules` array, with optional schema entrypoints. Model validation invokes the
active schema's `x-fullmeta-rules`; operation callers can explicitly select other
program declarations and supply model, schema, documents and context. A saved
declaration alone does not install a caller or a method action.

**EV-02 Statements.** Executable statements support `let` and `value`,
`forEach` or `forEachTree` with bindings and nested rules, `if` with `then` and
`else`, boolean `assert` and message, and `check` with input and optional result
binding. A `when` guard may gate a statement. Supported checks include `schema`,
`uniqueIds`, `expression`, `quantity`, `options` and nested `rules`. Unknown
statement or check forms are errors. Nested rule execution has separate bindings
and a bounded depth.

**EV-03 Evaluation.** Execute in program order. Iteration supplies the selected
item and diagnostic path; assertions and checks collect errors up to the program
limit. `haltOnErrors` follows the evaluator's documented stopping behavior.
Predicates must evaluate to booleans. An expression or checker failure is not a
passing validation. Structural validation and the selected semantic program
are separately identifiable in the result.

**EV-04 Expressions.** Expressions support JSON scalars/arrays, literal data,
object and array constructors, model/schema/context/variable selectors and
operations. `literal` retains data even if it resembles executable JSON;
constructors evaluate their children. Missing scalar selection yields null;
wildcard and explicit queries produce collections unless first-selection is
specified. Paths and diagnostics are method data, not hard-coded domain
names.

**EV-05 Operations.** Current operations include `choose`, `coalesce`, `all`,
`any`, `not`, `eq`, `ne`, `lt`, `lte`, `gt`, `gte`, `isNull`, `abs`, `product`,
`productAtMost`, `has`, `get`, `descendants`, `map`, `filter`, `lookup`,
`contains`, `subset`, `setEqual`, `unique`, `distinct`, `keys`, `values`,
`entries`, `length`, `trim`, `text`, `format`, `pathString`, `norm`, `flatten`,
`concat`, `merge`, `fromEntries`, `canonicalMap`, `matches`, `schemaAt` and
`path`. Each operation's argument shape, accepted types, boundary behavior and
error result needs an individual acceptance case; this list is not proof of
semantic coverage.
The [operation contract and cases](expression-operations.md) specifies the
current argument, boundary and error behavior for these operations.

## Two-level acceptance

| Case | Level 1: program/schema | Level 2: task or operation |
| --- | --- | --- |
| EV-A1 | Save a native-only program with `maximumErrors: 2` and `rules: [{"assert":{"literal":false},"message":"Example failure"}]`; inspect without converting. | Invoke it on a structurally valid neutral model and verify `Example failure`. Replace the assertion with literal true on a disposable copy and verify no error. |
| EV-A2 | Declare iteration over two rows with an assertion and item-relative diagnostic; inspect source and bindings after reopening. | Make only row two invalid; verify its path is reported, then repair and confirm a pass without unrelated mutation. |
| EV-A3 | Declare a conditional and independent rule, including a guard and error limit. | Run each branch and a skipped guard; verify applicable messages, order and limit. |
| EV-A4 | Declare one semantic check and one nested rules check with their inputs. | Exercise valid and failing inputs; verify returned errors, dependent behavior and selected operation boundary. Unknown checks and wrong types are errors. |
| EV-A5 | Save expressions containing literal AST-looking data, a constructor, a variable and a wildcard selector. | Verify intended values and shapes; check missing/wrong-type paths without mutating either source document. |
| EV-A6 | Preserve a native-only program and separately author declarative source with matching compiled rules. | Validate equivalent fixture cases, verify preserved native source and reject mismatched generated rules until explicit resolution. |

The full evaluator suite must enumerate each supported operation and check valid,
boundary, wrong-type and failure behavior, nested scopes, paths and limits.
These representative cases alone do not establish complete language equivalence.

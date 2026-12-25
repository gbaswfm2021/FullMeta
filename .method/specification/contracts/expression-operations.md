# Executable rule expression operations

These operations are evaluated in the context of a task model, logical
schema, runtime context and local rule bindings. Unless a row names properties,
operands are expressions in the ordered `args` array. Required missing arguments,
unknown operations and invalid operand types are errors, not successful
predicates. Numeric operands must be finite. Collection operands accept an array
or null; null acts as an empty array unless a row states otherwise. Equality
compares numbers numerically, arrays in order and objects by keys/values rather
than property order. Expressions are data, not JavaScript.

Each example states an evaluator result, not a complete method definition.
Level 1 acceptance embeds the expression in a saved executable program and
checks the program's declaration and any authored-source/generated-output
consistency. Level 2 invokes that program on a neutral task or explicit
operation input and verifies the result or diagnostic. Include a wrong-type and
missing-argument case for each applicable operation, and verify no source or
task mutation.

## Boolean and numeric operations

| Operation | Inputs and result | Required example/boundary |
| --- | --- | --- |
| `choose` | Boolean `when` or first argument chooses `then`/second or `else`/third; only the chosen expression is evaluated. | `true, 1, 2` → `1`; false → `2`; missing chosen alternative or non-boolean condition errors. |
| `coalesce` | Return the first non-null evaluated argument, or null. | `[null,0,1]` → `0`; no arguments → null. |
| `all`, `any` | Evaluate boolean arguments or arrays of booleans with short circuit. | Empty `all` → true; empty `any` → false; a non-boolean encountered errors. |
| `not` | Negate one boolean. | `true` → false; a number errors. |
| `eq`, `ne` | Compare two JSON values using the equality above. | Objects with the same keys in another order compare equal; arrays with reversed elements do not. |
| `lt`, `lte`, `gt`, `gte` | Compare two finite numbers. | Compare `2` with `2`: `lte` and `gte` true; `lt` and `gt` false; text errors. |
| `isNull` | Test one value for null. | null → true; false → false. |
| `abs` | Absolute value of one finite number. | `-3` → `3`; text errors. |
| `product` | Multiply an array of nonnegative integers using checked unsigned arithmetic. | `[2,3]` → `6`; empty → `1`; negative or overflow errors. |
| `productAtMost` | Compare nonnegative integer factors with a nonnegative integer maximum without overflowing. | `[2,3],5` → false; `[2,3],6` → true; a zero factor yields true; empty product is one. |
| `norm` | Euclidean norm of an array of finite numeric components. | `[3,4]` → `5`; empty → `0`; a non-number or nonfinite result errors. |

## Collections, maps and traversal

| Operation | Inputs and result | Required example/boundary |
| --- | --- | --- |
| `has`, `get` | Read an object string key or nonnegative index; numeric indexes also address object keys written as numbers. `has` returns presence; `get` returns the value or null. `get` also accepts named `value` and `key`. | For `{"0":"a"}`, key `0`: `has` true and `get` → `"a"`; absent key → null for get; a negative key errors. |
| `contains` | Test an array for an equal value or an object for a string key; null is empty. | `[1,2],2` → true; `{"a":1},"a"` → true; null → false; scalar collection errors. |
| `subset`, `setEqual` | Compare collection membership, disregarding duplicate multiplicity. | `[1]` subset `[1,2]` → true; `[1,2]` setEqual `[2,1]` → true; null behaves as empty. |
| `unique`, `distinct` | `unique` returns false at a duplicate; `distinct` returns first occurrences in order. | `[1,2,1]` → false for unique and `[1,2]` for distinct. |
| `keys`, `values`, `entries` | Return the keys, values, or `{key,value}` entries of an object; null → empty array. | For a one-key object check each corresponding result; a non-null scalar errors. Do not infer method ordering beyond the supplied runtime contract. |
| `length` | Count array elements, object members or Unicode scalar values in text; null → zero. | `"ab"` → `2`; null → `0`; number errors. |
| `flatten` | Flatten one level of an array, omit null items and retain other scalar items. | `[[1,2],null,3]` → `[1,2,3]`. |
| `concat` | Concatenate array arguments; null arguments contribute no items. | `[1],null,[2]` → `[1,2]`; a scalar argument errors. |
| `merge` | Merge object arguments left to right; later keys win; null is ignored. | `{"x":1},{"x":2}` → `{"x":2}`; array errors. |
| `fromEntries` | Convert `[key,value]` pairs or `{key,value}` entries to an object; keys must be strings; later duplicates win. | `[["a",1],["a",2]]` → `{"a":2}`; non-string key errors. |
| `canonicalMap` | Evaluate named `value`; null stays null. For an object optionally omit values equal to `omitValue` and retain only `allowedKeys`. | Value `{"a":0,"b":1}`, omitted `0` → `{"b":1}`; non-object non-null value errors. |
| `map`, `filter`, `lookup` | Evaluate named `items` and per-item `value` for map or boolean `where` for filter/lookup; `as` supplies a binding, default `item`; `item` and `index` are also available. Lookup returns the first matching item or null. | Map two inputs to two ordered values; filter preserves matching order; lookup without a match → null; non-boolean filter errors. |
| `descendants` | Visit supplied `items` and recursively follow nonempty `childrenPath`, returning preorder including the initial items. | Parent with one child → `[parent, child]`; empty child path or exceeded depth/value limits errors. |

## Text, paths and schema

| Operation | Inputs and result | Required example/boundary |
| --- | --- | --- |
| `trim` | Strip surrounding whitespace from a string. | `" a "` → `"a"`; number errors. |
| `text` | Concatenate argument text, converting non-strings to their JSON text. | `"n=",2` → `"n=2"`; no arguments → empty text. |
| `format` | First argument is a template; later arguments replace `{0}`, `{1}`, etc. | `"{0}:{1}","a",2` → `"a:2"`; non-string template errors. |
| `pathString` | Convert an array of string keys/nonnegative numeric indices into a `$`-prefixed display path. | `["items",1,"name"]` → `"$.items[1].name"`; invalid path entry errors. |
| `path` | Parse a JSON Pointer or supported path array into its parts. | `"/a~1b/0"` preserves the escaped slash as a key; reject a non-pointer string. |
| `schemaAt` | Resolve the effective schema at a model path; wildcard is not accepted. | Resolve a known field and a missing field; a wildcard path errors. |
| `matches` | Evaluate named `value` against named object/boolean `schema` within the current schema root. | A number matches a numeric schema and text does not; non-schema input errors. |

For collection traversal and projection, include a case near the configured
depth/value limits and verify that exceeding a limit produces an error. For
every operation, preserve the source program on failure. Test each expression
as part of an actual rule and record the selected program, task input,
expected result, diagnostic and saved schema identity; a direct helper result
is supporting evidence and does not substitute for task replay.

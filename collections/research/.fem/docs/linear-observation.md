# Linear system observations and checked corrections

The interface operates on an assembled square system A x = b. It requires
no mesh, scenario name, physical variable, units or design parameters.
It covers calls through `solver_common::solve_field_system` and its
`solve_linear_system` wrapper, including
Rivrs, Faer and GMRES. Separate eigensolvers and paths that bypass this
function are outside its scope. The Study editor currently offers GMRES
for stationary 2D thermal solves.

## Capture

Capture is disabled by default. Set an absolute path in the environment
of the process launching FEM, before starting the solver.

```powershell
$env:FULLMETA_FEM_OBSERVE_DIR = Join-Path $env:TEMP 'fullmeta-linear'
```

Unset the variable for subsequent launches with
`Remove-Item Env:FULLMETA_FEM_OBSERVE_DIR`. Use private storage outside
the web root. Files contain the numerical problem and solution and can
be large. No automatic upload occurs. File errors produce diagnostics
and leave the numerical solve running.

Each solve creates its own JSON Lines file. The first record, `system`,
uses format `fullmeta-linear-system/1`. Its `size` is the number of complex
unknowns. Zero-based compressed sparse rows use `rowOffsets`, `columns`
and `values`. Values, right-hand side (`rhs`), iterates (`x`) and residuals
are pairs of arrays `[real, imaginary]`. Real systems have zero imaginary
parts. The header includes the backend and tolerance.

`fieldComponents` is the number of scalar components of the primary
unknown field before constraints and real/imaginary splitting. Nodal
assembly supplies 1 for scalars or its actual vector component count.
Full 2D H(curl) × H¹ and 3D Nédélec report 3 even though their degrees of
freedom include oriented edge moments. Mixed harmonic assembly sums
the component counts of the primary fields. The value is independent
of incident-wave polarisation and need not divide the matrix dimension.
Unlabelled algebraic calls emit null. Older traces may omit the key.
The count is also available as `System.field_components` to in-process
observers. See the [conditioned initial-field study](../../surrogate/conditioned.md).

GMRES emits `checkpoint` with explicit x and b − A x at the start and
after each cycle. Inner `estimate` records are scalar estimates only.
A proposed correction produces a `trial` with the decision and, on
acceptance, a `corrected` state. Only a terminal `solution` or `failure`
marks a complete trace. Direct solves have no Krylov events. Elapsed
microseconds include instrumentation after header output.

## In-process policy

Set `cache.experiment.policy = Some(Box::new(policy))` before solving.
Implement `solver_common::experiment::Policy` and `gmres::Monitor`.
Use `begin` to read the matrix and load and refresh any dimension-dependent
state. Receive events in `observe` and the result in `finish`. The policy
may persist across different sizes and sparsity patterns.

At each unconverged checkpoint with iterations remaining, `propose` can
return `None` or a direction d in solver order (all real entries followed
by all imaginary entries). GMRES chooses the scalar α minimising
‖r − α A d‖₂, allowing complex α for split-complex systems. It explicitly
recomputes b − A(x + α d) and accepts only a finite strict reduction.
Rejected trials leave x unchanged. All products, including A d and the
candidate check, count toward `matvecs`. The convergence test remains
‖b − A x‖₂ / max(1, ‖b‖₂) ≤ tolerance. A smaller residual at a checkpoint
does not guarantee fewer total iterations or a small field error.

## Paired replay

From the repository root, supply a trace and a separate JSON direction
file containing two length-n arrays `[real, imaginary]`. Only the system
header is read. Keep solution records out of prediction inputs.

```powershell
cargo +stable-x86_64-pc-windows-gnu run --locked --manifest-path applications/surrogate/reference/Cargo.toml -- --compare system.jsonl direction.json
```

Both runs start at zero with the captured tolerance, restart 40, a limit
of 2,000 iterations and no preconditioner. Only the assisted run offers
the direction once at iteration zero. The JSON report includes convergence
errors, scaled residuals, iterations, products and solve times. Timings
exclude reading data and generating the proposal. Use repeated measurements
including inference before claiming end-to-end speedup. See the
[Surrogate test](../../surrogate/README.md#generic-correction-experiments)
for a held-out example.

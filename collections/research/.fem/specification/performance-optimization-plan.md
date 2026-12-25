# FEM performance optimization implementation plan

## Purpose

Improve task opening and tree responsiveness, sparse harmonic-sweep solves,
and transient time stepping without changing FEM Model 2 semantics or numerical
results. Keep the sparse master matrix, the scenario-neutral assembler, and the
eight scenario JSON contracts as the source of scenario-specific physics.

This is a staged implementation plan, not evidence that the optimizations are
already implemented. Profile each stage before and after its changes. Keep each
optimization independently revertible and retain a correct general solver path.

## Confirmed starting point

- `applications/fem/schema-documents.js` checks the import boundary and then
  loads the schema graph again so the shared loader can normalize and resolve
  it. Each call also reads and composes all eight scenario packages.
- `platform/js/application/packages.js` loads the task's schema graph before
  invoking the FEM schema loader. The FEM package factory then calls activation
  again. With the current runtime-package route, a normal task opening can
  therefore traverse the graph about five times and load the eight scenario
  JSON files twice. The shared loader uses `cache: 'no-store'`, so these calls
  repeat reads and JSON parsing.
- `fem.schema.json` is about 2.1 MB as authored JSON. The eight scenario files
  together are about 15.6 MB as authored JSON, although their compact JSON is
  about 2.9 MB. The rendered tree inspected so far is small and lazy; raw DOM
  size is not the leading explanation for its delay.
- `renderTree` creates a path-to-schema cache for one render only. Scenario
  projections for Study, material, and result items may clone schema nodes.
- The sparse assembly workspace caches the master sparsity pattern and element
  slots. The linear solver also reuses symbolic ordering for a matching pattern,
  but rebuilds numeric factors for each matrix with changed values.
- `rivrs` is the current default backend. Its sparse symmetric-indefinite LDLT
  path checks complex transpose symmetry, `A^T = A`, but does not separately
  detect Hermitian symmetry, `A^H = A`. Complex Hermitian matrices with a
  nonzero imaginary part can take a larger real augmented path than necessary.
  The `faer` path currently uses general sparse LU. The installed Faer version
  also provides sparse complex Cholesky (`LL^H`) for positive-definite inputs.
- Transient backward-Euler integration assembles the next step matrix and calls
  the full linear solve at each step. It has symbolic reuse, but no numeric
  factor reuse when the constrained matrix is unchanged.

These findings describe code paths and existing saved profiles. They do not
establish a measured speedup for every scenario or for the currently open
task. Record fresh baselines before changing the implementation.

## Scope and invariants

The work may change FEM-owned loader, package, tree, assembler, and solver code
within `applications/fem/`. Do not change the shared platform as part of this
plan. Its one preliminary schema-graph load remains unless a separate platform
change is authorized. Do not add scenario-ID branches to Rust, tree, or solver
code, and do not put numerical matrix-class decisions in the eight scenario
JSON files.

Keep these invariants:

1. Preserve all Model 2 values, units, optional-member behavior, IDs, array
   order, boundary/source interpretation, and result metadata.
2. Preserve the current general sparse route for non-Hermitian,
   non-symmetric, singular, or unsupported systems. Never force symmetry by
   averaging matrix entries or dropping an operator term.
3. Make structure decisions on the assembled, constrained master matrix. A
   property of a PDE coefficient alone does not prove a property of the final
   matrix after boundary conditions, periodic reduction, losses, or a complex
   shift.
4. Keep the existing selected `faer` or `rivrs` backend choice meaningful.
   Structure-aware factorization selects a compatible algorithm within the
   chosen backend; it does not silently substitute another backend.
5. Cache only when schema identity or matrix values are known to match. A cache
   miss must use the existing safe path and must never reuse stale schema,
   coefficients, or factors.
6. Keep sparse storage sparse. Do not introduce a dense global matrix or a
   scenario-specific assembler.

## Phase 0 — Establish comparable baselines

Add or use stage-level timings without changing the numerical path. Capture
wall time and peak memory for:

- Cold task open, reopening the same task, switching between tasks,
  expanding Study, and selecting an item in the tree.
- One representative harmonic run with a mesh large enough for factorization
  costs to be visible, including the SRR EM3D frequency sweep when it can be
  run successfully.
- One fixed-coefficient transient run, one source-only time-varying run, and
  one time-varying-material run.
- Small representative cases for each of the eight profiles: acoustic2d,
  acoustic3d, em2d, em3d, elastic2d, elastic3d, thermal2d, and thermal3d.

Record schema fetch count and bytes, JSON parse/contract-composition time,
schema configuration time, tree projection time, assembly time, sparse-format
conversion time, symbolic analysis time, numeric factorization time, triangular
solve time, residual/refinement time, output time, DOF count, nonzero count,
number of sweep points or time steps, selected backend, and solver ordering.
Separate first-case setup from reused-pattern cases. Keep the input model,
mesh, binary, backend, and thread count fixed when comparing measurements.

## Phase 1 — Remove duplicate FEM schema activation

### Changes

1. Record the active canonical schema URL and a schema-load identity in the
   FEM schema-loader state. Let `createApplicationPackage` detect that the
   package loader has already activated the same schema for this model and
   reuse it. Keep direct package-factory invocation working by activating only
   when no matching schema is active.
2. Deduplicate concurrent activation with a shared in-flight promise. Clear a
   rejected promise so a later retry can recover. Rebuild the active schema
   when the canonical schema identity or package registry/content identity
   changes; do not let a cache mask an explicit module retry or page reload.
3. Load, validate, and compose the eight scenario contracts once per
   activation.
   Keep their authored JSON readable. If profiling still identifies transfer
   and parsing as material after deduplication, consider generating minified
   runtime JSON artifacts from those source contracts during packaging; never
   hand-maintain a second contract copy.

### Platform boundary

The generic loader's preliminary graph traversal is platform-owned. Leave it
untouched in this plan. FEM's boundary scan must remain before any imported
document is followed: the shared graph loader only guarantees that imports
stay inside the workspace, while FEM additionally restricts them to FEM and
platform. The current shared API does not expose a pre-fetch allow-list hook or
accept the documents already loaded by the boundary scan, so this plan keeps
the boundary scan and the normalized graph load as separate FEM passes.

After the duplicate package-factory activation is removed, the expected
successful project-open path is three graph traversals: one shared-platform
preflight plus the FEM boundary scan and FEM normalization/composition load.
One set of eight scenario contracts is loaded and composed. Reducing the
remaining two FEM passes to one requires a safe graph-loader interface that
checks each resolved target before fetching and returns the normalized
documents. That platform API change is a separate, explicitly scoped follow-up;
do not weaken the FEM import boundary to reduce a fetch.

### Acceptance

- One task open runs FEM activation once, configures the model schema once,
  and reads each of the eight scenario packages once.
- Task opening, direct FEM package creation, switching tasks, and
  recovering from a failed load preserve their current behavior. On the
  existing shared-platform API, a successful open performs one platform graph
  preflight and two FEM graph passes; the FEM package factory must not repeat
  either pass.
- A changed schema or scenario package is not served from a stale cache.
- Schema and model validation diagnostics remain unchanged.

## Phase 2 — Reduce repeated tree projection work

### Changes

1. Measure tree projection and per-path `modelEditorSchemaForPath` costs after
   Phase 1; do not optimize by increasing the rendered DOM or eagerly expanding
   tree branches.
2. Reuse immutable schema-path resolutions and projected tree metadata across
   redraws. Cache keys must include the active schema/load identity and every
   context value that changes the projection, such as profile, formulation,
   Study type, and element order.
3. Invalidate only affected entries after model edits, profile changes, schema
   activation, or scenario-package changes. Keep model values and editor drafts
   out of the cache. Continue cloning only values that the editor will mutate.
4. Keep the current per-render cache as a safe fallback during rollout.

### Acceptance

- Tree rows, titles, icons, availability, selection, expansion, context menus,
  and repairable invalid drafts match existing behavior.
- Opening or expanding Study does not load scenario files or reconfigure the
  full schema.
- Repeated expand/collapse and selection do not accumulate stale cache entries
  or make the tree use settings from a different task.

## Phase 3 — Preserve sparse master structure through solver conversion

### Changes

1. Trace conversion from `SparseAssemblyWorkspace` through weighted/periodic
   master reduction to the solver's CSC representation.
2. Introduce a sparse matrix value type that carries its immutable symbolic
   pattern and current numeric values. Convert the pattern to CSC once per
   pattern and update only numeric values for subsequent sweep cases.
3. Avoid rebuilding `Vec<Vec<usize>>` patterns, triplet arrays, and a second
   sparse index structure on each case when the master pattern is unchanged.
4. Retain the current `BTreeMap` boundary adapter until every assembler and
   solver consumer has been moved and profiled. Do not trade correctness or
   maintainability for a small conversion-time reduction.

### Acceptance

- Weighted periodic reduction, essential constraints, zero-valued structural
  entries, and all currently supported element spaces produce the same sparse
  master operator and RHS as before.
- The pattern and ordering are reused on same-mesh frequency sweeps and rebuilt
  when mesh topology, constraints, or periodic representatives change.
- Peak memory does not grow by retaining duplicate full sparse structures.

## Phase 4 — Dispatch sparse factorization by verified matrix structure

All classification and dispatch lives in shared `solver_common.rs`. No
scenario-specific branches or JSON matrix-class declarations are added.

### Classification

Compute scale-aware checks for:

- Real-valued entries and real symmetry, `A^T = A`.
- Complex transpose symmetry, `A^T = A`.
- Complex Hermitian symmetry, `A^H = A`.
- General nonsymmetry.

Use tolerances only to choose a compatible factorization after checking the
actual assembled matrix. Do not modify values to make a matrix fit a class.
The factors must still satisfy the existing residual tolerance; otherwise use
the existing general factorization route and report both outcomes if it too
fails.

### Candidate routes

| Verified structure | Candidate route |
| --- | --- |
| Real symmetric | For `rivrs`, factor the original-size real matrix once with LDLᵀ and solve real and imaginary RHS separately when needed. For `faer`, use sparse LLᵀ only when positive definite; otherwise retain general LU. |
| Complex Hermitian positive definite | For `faer`, sparse complex `LL^H` Cholesky. If factorization reports non-positive-definiteness, fall back to general complex LU. For `rivrs`, use its symmetric-indefinite LDLᵀ through the 2× real representation. |
| Complex Hermitian indefinite | For `rivrs`, form the standard symmetric real representation `[[Re(A), -Im(A)], [Im(A), Re(A)]]` and use symmetric-indefinite LDLᵀ at twice the complex dimension. For `faer`, retain general complex LU unless that selected backend gains a compatible Hermitian-indefinite solver. |
| Complex transpose-symmetric but not Hermitian | Keep the current exact 2× real LDLᵀ route where supported. |
| General complex nonsymmetric | Keep `faer` complex sparse LU or the current exact `rivrs` symmetric augmented formulation. |

The factorization selected must also match the active study operation and
selected backend. A matrix
that is Hermitian at a real harmonic frequency may cease to be Hermitian after
a complex eigenvalue shift. Classify the shifted operator, not its unshifted
parts.

### Eight-profile coverage

Exercise structure detection using the actual common assembly routes for all
eight profiles, without requiring every profile to use every solver branch:

- **Acoustic 2D and 3D:** real lossless scalar operators; complex material or
  impedance cases; fixed-`kz` and propagation pencils where applicable.
- **EM 2D:** `Ez`, `Hz`, and full-polarization matrices at zero and finite `kz`,
  including material interfaces and periodic constraints. Do not assume the
  full-polarization coupling block is decoupled.
- **EM 3D:** lossless reciprocal Hermitian cases, lossy or impedance cases,
  and any supported non-reciprocal tensor cases. Preserve the general route
  where the operator is nonsymmetric.
- **Elastic 2D and 3D:** real stiffness, harmonic inertia, loss/damping, and
  boundary-constrained matrices. Treat symmetry as an assembled-matrix result,
  not an assumption from the word “elastic.”
- **Thermal 2D and 3D:** stationary positive-conductivity cases and transient
  capacity/conductivity matrices, including time-dependent material values.

### Acceptance

- Unit cases distinguish `A^T = A` from `A^H = A`, including complex symmetric,
  complex Hermitian, real symmetric, and genuinely nonsymmetric matrices.
- Compare each optimized route with the legacy route on identical sparse
  systems. Solutions, residuals, mode eigenvalues, and mode ordering remain
  within the existing tolerances.
- Include singular, nearly singular, indefinite, complex-periodic, damped,
  impedance, and non-reciprocal cases so an optimization cannot silently
  regularize or symmetrize them.
- Keep the legacy path selectable through one temporary shared diagnostic
  switch during rollout. The switch is not scenario-specific or persisted in
  task files; retain it until all backend comparisons pass.

## Phase 5 — Reuse numeric factors for invariant transient steps

### Changes

1. After backward-Euler matrix assembly and essential-constraint method,
   compare the current sparse pattern and numeric values with the most recent
   factorized system in `SolverCache`.
2. If the full matrix and solver options match, reuse the numeric factor and
   solve only for the new RHS. Time-dependent sources that change only the RHS
   must not trigger refactorization.
3. Refactor whenever the matrix changes, including time-dependent materials,
   time-dependent matrix-valued boundaries, a changed timestep, changed
   essential-DOF set, periodic map, backend, ordering, or solver options.
4. Retain one recent numeric factor initially. Measure memory before retaining
   factors for multiple timesteps or parameter-sweep cases.

### Acceptance

- Fixed-coefficient transient and source-only time variation reuse a factor
  when their constrained matrices are identical.
- Time-varying materials, changed time step, and time-varying matrix boundary
  terms refactor as required.
- Final shortened steps, output-time alignment, initial projection,
  constraints, cancellation, and residual checks behave as before.

## Phase 6 — Eigenmode algorithm scope

Keep the current shift-invert Arnoldi solver as the required general method.
Do not route all eigenfrequency or propagation-mode studies to a Hermitian
solver merely because one submatrix is symmetric. A separate future change may
add a Hermitian Lanczos or generalized Hermitian solver only when the complete
shifted pencil, mass/operator properties, constraints, and boundary terms meet
its mathematical preconditions. Preserve direct complex `kz` eigenvalues and
general nonsymmetric pencils for non-reciprocal media and unpaired forward and
backward modes.

## Rollout order and completion criteria

1. Record the baseline and verify the current run can produce stage profiles.
2. Remove duplicate FEM activation and confirm cold/warm project-open timings.
3. Reduce tree projection overhead, then confirm UI behavior and timing.
4. Add sparse structure-aware factorization behind the temporary legacy
   comparison switch; compare all relevant matrix classes and both selectable
   backends.
5. Add exact-matrix transient numeric-factor reuse.
6. Optimize sparse CSC value updates only if profiles show conversion is still
   material after solver dispatch improvements.
7. Repeat the representative eight-profile, harmonic, eigenmode, and transient
   acceptance cases on one identified executable and mesh. Remove the temporary
   legacy switch only after the comparisons show equivalent results and a
   repeatable improvement in the targeted stage.

The optimization is complete only when task activation no longer repeats
FEM-owned schema composition, tree behavior remains correct with caching, all
eight scenarios still use the same generic assembly/solver dispatch, cached
factors are invalidated on every matrix change, and the before/after timing
report identifies which stages improved. No speedup claim should be made from
schema-size reduction alone.

## Implementation record — 2026-11-24

This record distinguishes code completed in this change from acceptance work
that still needs an observable method session or a shared unit catalog.

### Implemented

- FEM schema activation records the canonical active schema URL and shares an
  in-flight load for concurrent requests. The package factory reuses the
  schema already activated for that model instead of loading and composing the
  eight contracts again. The FEM import-boundary scan remains before graph
  loading; the two FEM graph passes and shared-platform preflight remain as
  described above.
- The FEM package caches projected path schemas by immutable model identity,
  path, and schema options. A model edit replaces the model object, so the
  next render obtains a new cache; each package instance owns its cache.
- Sparse CSC construction reuses the stored symbolic pattern and argsort on
  matching sparse layouts. Numeric values are rebuilt from the master
  BTreeMap rows without recreating the sparse index pattern.
- The shared solver classifies the assembled matrix as real symmetric,
  complex transpose-symmetric, complex Hermitian, or general. The Rivrs routes
  use an n-unknown real LDLᵀ system for real symmetric matrices, the exact
  2n real representation for complex-symmetric or Hermitian matrices, and
  the exact 4n symmetric saddle representation for general complex matrices.
  It does not symmetrize matrix values. A structured Rivrs route that cannot
  factor or pass the original-system residual check retries through the exact
  general representation.
- Faer tries sparse complex LLᴴ only for matrices classified Hermitian or real
  symmetric with a positive real diagonal. A failed LLᴴ factorization or
  residual check uses sparse LU. Matrices with a nonpositive diagonal skip the
  LLᴴ attempt and use LU directly.
- The exact constrained matrix values are retained with the solver cache.
  Faer factors are reused for equal pattern and values; Rivrs additionally
  keys its cache by encoding, ordering, and thread count. Therefore source-only
  time variation reuses the factor, while a changed material, timestep, or
  constrained matrix refactors.
- The temporary legacy comparison route is selected through the process
  environment with
  FULLMETA_FEM_FORCE_GENERAL_SOLVER=1. It is not a model or persisted setting.
- The generic Arnoldi eigenmode algorithm remains in place. It factors the
  complete shifted operator; the optimization does not infer a Hermitian
  eigenproblem from one of its component matrices.

### Verification captured

- GNU-target Rust cargo check passed.
- Focused solver tests (10/10) cover the four matrix classifications, Faer LLᴴ
  and LU fallback, real-symmetric/Hermitian/complex-symmetric/general Rivrs
  solves, optimized-versus-legacy solution agreement, and exact numeric factor
  reuse.
- The backward-Euler cache test (1/1) confirms one numeric factorization across
  four source-only steps and four factorizations when the material matrix
  changes at each step.
- Rust checks passed with default features and with `--no-default-features`.
- The full Rust suite ran 389 tests: 359 passed, 27 failed, and 3 were ignored.
  The 27 failures report the existing fixed shared quantity-service gaps for
  N/m³, W/m³, or W*s/(m³*K); no failure was reported by the focused
  sparse-solver tests. This change leaves the shared platform and its unit
  service untouched.
- The FEM frontend build passed for 104 JSX sources. The FEM package import,
  scenario composition, and registry tests passed 6/6.

### Still to verify

- A clean before/after timing comparison was not captured before editing, so no
  end-user speedup is claimed. Compare the same task, mesh, executable,
  backend, and thread count for task open, tree expansion, CSC conversion,
  factorization, and transient stepping.
- The in-app browser UI check could not be completed in this session: the
  in-app browser control returned “GetCursorPos failed: Access is denied”.
  Verify opening the elastic plate task and expanding Study through the
  visible browser once that control is available.
- Repeat the full suite after the shared unit service recognizes the three
  units above, then run visible harmonic, eigenmode, and transient checks for
  representative cases across all eight scenario packages.

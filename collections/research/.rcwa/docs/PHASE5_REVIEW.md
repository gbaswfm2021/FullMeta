# Generalized RCWA for FullMeta 3.0.2

## Review scope

This candidate targets FullMeta 3.0.2. The two new profiles are opt-in. The four original profiles remain available and Optical 1D is still the default. All integration changes reside in `collections/research/rcwa.method` and its sibling `.rcwa/`. Keep the pair together.

The result addresses the original engineering question within a defined scope. A compatible scalar field can be installed through one JSON file. Shared studies consume solver outputs without a new implementation for every wave and study combination. A new governing system, constitutive operator or boundary condition can still require an adapter. The two-dimensional profile currently exposes Maxwell and fluid adapters only.

## Architecture and review order

| Responsibility | Files relative to this method | Review focus |
| --- | --- | --- |
| Registration and routing | ../rcwa.method, package.js, js/profiles.js, rcwa-rust/src/scenarios/ | Six profiles and per-document projections. Existing 1D wave tasks keep the scalar-1d ID. |
| Physics definitions | scalar/scenarios/, scalar/discovery.js, scalar/model.js | Data-only expressions and SI conversion. Invalid entries are isolated during discovery. The planar projection adds a second period and optional exit medium. |
| Study planning | scalar/study.js | Spectrum, convergence, one- and multi-variable search, signed orders and polarization metrics. |
| Numerical adapters | scalar/engine.mjs, scalar/lattice.mjs, scalar/maxwell.mjs, scalar/nvf.mjs, scalar/dispersion.mjs | Outgoing ports, harmonic coverage, Fourier factorization and channel normalization. |
| Shared propagation | scalar/propagation.mjs, acoustic/2d/js/slab.js, acoustic/2d/js/solver.js | One stack recurrence for generalized waves and the original 2D acoustic contour solver. The contour solver explicitly uses Hermitian symmetry and supports an internal section. Centred lossy cells use complex symmetry. |
| Interface and reporting | scalar/editor.js, scalar/worker.js, scalar/view.js | Worker cancellation, immutable study evaluations, order inspection and CSV. |

The original optical Rust solver remains an independent reference. The acoustic contour comparison shares the propagation code and independently tests the geometry assembly. Neither comparison proves convergence of a particular device.

## Findings addressed in Phase 5

1. At oblique incidence a mixed order can enter the propagation cone even if every omitted axis order is closed. For normalized offsets (0, 0.8), steps (0.9, 0.8), and truncation (0, 2), the former check missed orders (-1, 1) and (1, 1). The truncated lossless calculation gave R + T within 2e-14 of unity. Coverage now checks the closest lattice point in each omitted strip before solving. Tests cover both axes and both incidence signs.
2. Two copies of the stack recurrence had diverging interfaces. The shared implementation now solves multiple right-hand sides, optionally reconstructs pressure at a section, and exposes progress. Eight pre/post contour runs agreed exactly after JSON serialization across four section positions and two port types.
3. Discovery revalidated all earlier scenarios for each newly encountered file. It now validates each candidate once per catalog, commits names only after successful validation, and reports invalid planar overlays separately. A broken extension cannot displace a valid scenario simply by failing validation first.

## Evidence

The release check uses the same Node.js 24 test selection as the portable build workflow. Run it with the native engine and matching platform libraries installed. The independent suite is included in the full count. On Windows x64 the isolated candidate based on upstream c6000e9 passed 130 Node tests with zero skips and 14 Rust tests. The RCWA engine was rebuilt from source with the locked dependencies. The host kernel, shared libraries and WebAssembly modules came from the existing 3.0.2 runtime. Both packaged Maxwell examples opened in the browser and reproduced their fixed-order values. Eleven pre-existing local tasks ran without migration. Private tasks are excluded from the patch.

Linux packaging and the complete portable platform build remain unverified. The following checks describe the scope of numerical validation.

| Check | Observed result | Interpretation |
| --- | --- | --- |
| First Born variation at zero contrast | Maximum absolute error 3.07e-10 across 100 complex derivatives | Independent Green function integral for 2D rectangular and circular features. Both Maxwell input and output polarizations, fluid pressure, reflection and transmission. Central contrast step 1e-5. |
| Quarter-wave mirrors | Peak absolute discrepancy 2.89e-15 | Exact alternating-admittance formula, 1, 4 and 9 pairs for s, p and SH. |
| Archived acoustic FEM comparison | Maximum power error 5.65e-5 and maximum real or imaginary component error 3.92e-4 | Six open orders of the dual-lattice contour case. Reference from acoustic/2d/validation/fem.csv. No new FEM solve. |
| Native 2D optical comparison | Per-channel power and complex field checks passed at 1e-9 tolerance | Rectangles and disks, Full, Li and NVF, both input polarizations at the same truncation. |
| JSON-only extension | SH reload and shallow-water analytic checks passed | Includes old tasks, depth-step and shelf solutions, sweeps, convergence, optimization and export. |

The Born check uses the zero-contrast derivative, not a finite-contrast accuracy bound. The separate quarter-wave and finite-contrast comparisons cover different error mechanisms.

## Reproduction

Run from the FullMeta checkout root in PowerShell with the installed release runtime and its RCWA executable available.

~~~powershell
Set-Location -LiteralPath .\collections\research\.rcwa
$tests = Get-ChildItem tests/*.test.mjs, acoustic/*/numerics.test.mjs
node --import ./tests/resolve.mjs --test $tests.FullName
node --test tests/independent.test.mjs
node scalar/run.mjs scalar/scenarios/maxwell.json scalar/examples/planar-optics.json
~~~

For UI review create an RCWA task using **Scalar and Vector Waves 1D** or **Vector Waves 2D**. Verify the wave menu, switch between models, apply, save and reopen. For a planar task try Order T with m = 0 and n = 1. Inspect a Jones matrix and export the evaluation grid. [Wave documentation](../scalar/README.md) describes units and sign conventions.

## Remaining limits and integration checks

- Uniform films or one centred rectangle or disk per layer on a rectangular lattice. No general elastic mode conversion, anisotropic Maxwell media or arbitrary shapes in the new profiles.
- The shared planar worker allows 961 Maxwell harmonics at normal incidence, 225 at oblique incidence and 121 for fluids. The native optical engine has its own 625-harmonic cap. Multi-evaluation studies budget at most 2048 frequency solves. Searches perform grid sampling and local refinement with no guarantee of a global optimum.
- Check the quantity of interest at increasing truncation. Total power conservation alone cannot establish completeness. High contrast, metals and resonant structures may need a larger basis or a separate FEM check.
- The [metal benchmark](../scalar/README.md#experimental-metal-benchmark) remains experimental. Never infer phase accuracy from total power alone.
- Verify the extracted Windows and Linux packages via the upstream portable workflow before publishing binaries. The method patch excludes executables, platform libraries and local research tasks.

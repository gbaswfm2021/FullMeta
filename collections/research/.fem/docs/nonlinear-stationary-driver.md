# Development-only nonlinear stationary displacement driver

`fem-rust/src/nonlinear_stationary_displacement.rs` is a shared numerical
primitive under development. The development checkout also declares an
experimental `finite-strain-3d` stationary scenario and shared execution route.
The live FullMeta installation has not been updated or run with this scenario.

For each tetrahedron it uses the total-Lagrangian Saint Venant–Kirchhoff
material of `finite_strain_tetra.rs`. Given displacement `u`, deformation
gradient `F = I + grad(u)`, Green strain `E = (FᵀF − I)/2`, Lamé constants
`lambda = E_young nu / ((1 + nu)(1 − 2 nu))` and
`mu = E_young / (2(1 + nu))`, the strain energy density is

`W = lambda (tr E)² / 2 + mu (E:E)`.

The global element assembly supplies `r_int = dU/du` and the consistent
tangent `K = d r_int / du`. External forces are zero. At a prescribed degree
of freedom `i`, the driver replaces the internal force equation with
`u_i − s u_i,target = 0`; free degrees satisfy `r_int,i = 0`. Continuation
increases `s` to one and each converged state initializes the next. The Newton
step uses separately supplied force and displacement scales for these two
types of equation; backtracking rejects trial tetrahedra with nonpositive
`det F`. The unreduced internal force at a constrained degree is the support
force on the body; the body exerts the opposite force on the support.

The inputs assume a stress-free reference configuration, prescribed values
that all ramp from zero together, and one real isotropic material per
element. They do not include contact, shells, external loads, initial stress,
arc-length control, adaptive continuation, or stability/bifurcation checks.
Results are not evidence of a converged mesh, a stable equilibrium, or a
validated large-deflection reproduction of the manuscript. Saint Venant–
Kirchhoff material behavior may be inaccurate at large strain. Coarse linear
tetrahedra can be excessively stiff in bending and near incompressibility.

The implementation replaces constrained Jacobian rows but retains their
columns, and it scales force and displacement equations separately. The
resulting matrix is generally nonsymmetric even though the unconstrained
elastic tangent is symmetric. In FullMeta's current `rivrs` adapter, a matrix
classified as general is encoded as an augmented real system of dimension
`4n`, where `n` is the original displacement-DOF count; a real symmetric
matrix uses `n`. The factorization log reports the encoding multiplier.
Sparse factor memory also depends on fill-in and ordering, so that multiplier
does not predict peak memory by itself. Measure the selected encoding and
actual peak memory on the intended coarse model before increasing mesh or
array size; the seven-patch linear solve does not establish that a nonlinear
full-array calculation will fit.

On the reconciled development checkout, a one-tetrahedron continuation test
ran with `rivrs` using both AMD and METIS orderings. Its displacements, energy
and reactions agreed with `faer` and the analytical uniaxial reaction; the
factorization log reported the `4×` general encoding. This is a small numerical
check, not a measurement of memory for the seven-patch or full-array model.
Five additional `rivrs` linear-backend tests passed for matrix encodings,
ordering and factor reuse.

The development tests include a single-tetrahedron uniaxial deformation with
analytical nonlinear displacement and reactions over three continuation
steps, a small-strain linear reaction limit, constraint and free-force
residuals, and rejection of inverted targets and duplicate constraints. These
three tests passed with the GNU Windows toolchain and the faer sparse LU
backend in an isolated copy of the development crate. They do not validate the
driver on the full plate.

`nonlinear_solid_model.rs` binds a tagged 3D mesh and existing declared
material and essential-boundary inputs. It rejects unsupported enabled Physics
features, periodicity, global/pointwise variables, non-real constraints and
position- or time/frequency-dependent material properties; compatible
constraints at shared nodes are merged. `nonlinear_solid_pipeline.rs` joins
this binding, the continuation solver, and the stationary displacement field
projection in memory. The experimental route has a declared scenario and
explicit package-level numerical settings. A synthetic one-tetrahedron file
lifecycle test exercised the scenario's ten continuation steps, wrote its
stationary field and CSV, and verified that a rejected source creates no output
directory. That test injected a preflight stub; a separate native dispatcher
preflight accepted a disposable model generated through the task factory.
A separate coordinator unit test exercised field registration without invoking
the full mesh/build/solve coordinator. End-to-end coordinator and UI
validation, bending mesh convergence, model-scale rivrs memory, and a
nonlinear full-array comparison to the manuscript remain outstanding.

Development tests on Windows used the GNU Rust toolchain with `faer`. Native
preflight also loaded the existing FullMeta model, core, and operation-contracts
DLLs read-only from the running installation. The development checkout was its
FullMeta root and no files in the live installation were modified. No actual
FullMeta task Study was started during these tests.

## Reconciliation with the existing nonlinear route

The development checkout now includes the newer live nonlinear triangle and
RANS infrastructure alongside the experimental 3D solid capability. The
scenario registry retains both `rans-axisymmetric-2d` and `finite-strain-3d`.
On the reconciled checkout, the `nonlinear_` Rust filter passed 52 tests,
including manufactured RANS cases and the solid continuation/file lifecycle;
the finite-strain kernel/scenario filter passed 9, generic routing passed 4,
coordinator routing and artifact checks passed 6, and field-output checks
passed 2. These checks used GNU Windows Rust and `faer` without default Cargo
features. The combined scenario/index/preflight JavaScript suite passed 6
tests with both profiles; viewer checks passed separately.

After reconciliation, both GNU debug and optimized release dispatchers built
with default features and their native preflight accepted the disposable
finite-strain model. The default features include `rivrs`; the small driver and
linear-backend tests above passed with that build. A later live RANS change
added a manufactured logarithmic-RANS Newton test; it was merged into dev and
passed separately. Full coordinator
mesh-to-result execution and live UI verification remain outstanding. Rebuild
and stage the candidate in isolation;
immediately before any later integration into the live workspace, compare the
current live source hashes to the recorded snapshot and merge intervening
changes instead of replacing the live directory. Re-run the affected checks on
the exact integrated candidate before considering deployment.

# Finite-strain P1 tetrahedron kernel (development only)

`src/finite_strain_tetra.rs` computes the element contribution for an isotropic
St Venant–Kirchhoff material in total-Lagrangian coordinates. It is a shared
local kernel used by a development-only stationary route; **it is not installed
in the live FullMeta workspace**. It does not reproduce the manuscript's
LS-DYNA shell and indenter simulation. See the
task's `model/NONLINEAR_FEM_PLAN.md` for the larger plan and limitations.

For each tetrahedron, P1 shape functions have constant reference gradients
\(\nabla_X N_a\), reference volume \(V_0\), and nodal displacements \(u_a\).
The deformation gradient and Green strain are

\[
F_{iJ}=\delta_{iJ}+\sum_a u_{ai}N_{a,J},\qquad
E=\tfrac12(F^TF-I).
\]

For Young's modulus \(Y>0\) and Poisson ratio \(-1<\nu<1/2\),

\[
\mu=Y/[2(1+\nu)],\quad \lambda=Y\nu/[(1+\nu)(1-2\nu)],\quad
W=\tfrac12\lambda(\operatorname{tr}E)^2+\mu E:E,
\]
\[
S=\lambda\operatorname{tr}(E)I+2\mu E,\quad P=FS,\quad
U_e=V_0W,\quad R_{ai}=V_0P_{iJ}N_{a,J}.
\]

The returned tangent is \(K_{ai,bk}=\partial R_{ai}/\partial u_{bk}\):

\[
K_{ai,bk}=V_0N_{a,J}A_{iJkL}N_{b,L},\quad
A_{iJkL}=\delta_{ik}S_{LJ}+\lambda F_{iJ}F_{kL}
 +\mu F_{iL}F_{kJ}+\mu\delta_{JL}(FF^T)_{ik}.
\]

Repeated indices are summed; residuals are *internal* forces, so global
balance must also include external and contact forces with consistent signs.
The implementation rejects invalid reference geometry, material parameters,
nonfinite values, and \(\det F\le0\). It accepts either reference vertex
orientation, with basis gradients following that orientation. Finite rigid
rotations produce zero strain, unlike a small-strain element.

Unit tests cover finite rotations and translation, energy/residual and
residual/tangent finite differences, tangent symmetry and total force balance,
the independent infinitesimal-elasticity tangent at the undeformed state, and
invalid/inverted inputs. These checks establish the local formulas, not a
converged whole-structure simulation or a material match to the paper.
Constant-strain tetrahedra can lock and are poor for thin bending; the material
itself can behave poorly at extreme compressions. Refinement and an appropriate
shell or other bending-capable formulation are necessary for meaningful thin
plate comparisons. Inputs must use one consistent unit system.

## Multi-element assembly

`src/finite_strain_assembly.rs` adds a reusable global assembly primitive. For
element-to-global nodal map \(n_e(a)\), its interleaved degree of freedom is
\(d_e(a,i)=3n_e(a)+i\), for zero-based components \(i=0,1,2\). It computes

\[
U=\sum_e U_e,\qquad r_{d_e(a,i)}\mathrel{+}=R^e_{ai},\qquad
K_{d_e(a,i),d_e(b,k)}\mathrel{+}=K^e_{ai,bk}.
\]

Each element receives its own material. The returned `Sample` uses the shared
`nonlinear_step` sparse row representation: one `BTreeMap` of column indices
to entries per global row. The output includes the minimum \(\det F\); entries
are constructed locally and no partial assembly is returned on failure. Invalid
indices, duplicate tetrahedra, invalid materials and inverted elements are
rejected. Disconnected or unused nodes are not forbidden, but can make a solve
singular. Tests use two face-sharing elements with different materials, compare
the full global Jacobian and energy gradient against centered finite differences,
check force balance, sparse non-neighbor coupling, rigid motion, and bad inputs.

The existing Newton solver calls its `admissible` predicate before assembling a
trial; **an assembly error aborts the solve rather than causing backtracking**.
An integration must first validate mesh, material, constraints
and initial assembly, then use the geometry-only `orientation_preserving` check
in the admissibility predicate so a trial with \(\det F\le0\) is rejected and
the line search can shorten the step. The predicate may conservatively reject a
nonfinite trial. This check is not an assembled equilibrium solve, and does not
ensure a well-conditioned positive determinant, contact admissibility or branch
stability. The assembler itself supplies internal forces only; the development
stationary driver handles prescribed values, reactions and continuation.
Applied loads and contact are not provided by this driver, and the complete
Study lifecycle still needs independent validation.

## Development scenario contract

The development-copy package `src/scenarios/finitestrain3d.json` declares the
`finite-strain-3d` scenario using the shared `nonlinearSolidTetraP1` execution
kind and a stationary displacement Study. It is intended for validating the
shared request and solve lifecycle, and has not been installed in the live
workspace. It declares first-order tetrahedra; real, spatially constant
isotropic Young's modulus and Poisson ratio per selected material; and complete
three-component real prescribed displacement conditions. It does not declare
domain forces, traction, impedance, periodicity, contact, dynamic analysis,
global variables, sweeps or stress recovery. Nonlinear stresses are not inferred
from the linear elasticity result schema.

The package explicitly declares ten continuation factors from 0.1 to 1, a
1 N force-equation scale and a 0.001 m displacement-equation scale, plus Newton
and linear-solver tolerances under `preparedNonlinearSolid.displacement`.
These numerical scales are provisional generic defaults, not parameters fitted
to this manuscript; meaningful force, constraint and refinement checks remain
necessary. The declared output schema is
`fullmeta-stationary-displacement-field/1` with physical displacement fields
`ux`, `uy`, `uz`. The `weakForms.displacement` declaration contains the
infinitesimal reference tangent needed by existing formulation and element
metadata compilation; it is **not** the finite-strain residual. The nonlinear
route must execute the total-Lagrangian kernel and assembly above, rather than
that linear metadata form. A scenario declaration and isolated test results do
not establish that the complete editor, preflight and result lifecycle is ready.

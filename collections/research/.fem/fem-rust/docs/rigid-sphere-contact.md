# Rigid sphere and hemispherical contact element

This describes `src/rigid_sphere_contact.rs`, a standalone development kernel
for one triangular solid surface face. It is not registered in FullMeta, is
not assembled over a mesh, and is not part of an installed Study. It does not
reproduce the manuscript's shell, rigid indenter motion or contact simulation.

## Geometry and energy

The undeformed vertices are \(X_a\), the nodal displacements are \(u_a\),
and \(N_a\) are the three linear barycentric shape functions. For a fixed
rigid sphere center \(c\), radius \(R>0\), and reference face \(A_0\), define

\[
x=\sum_{a=1}^{3} N_a(X_a+u_a),\qquad
d=\|x-c\|,\quad n=\frac{x-c}{d},\quad g=d-R.
\]

The sign convention is positive gap outside the sphere. With a penalty
coefficient \(k_c>0\),

\[
\Pi_c=\frac12\int_{A_0} k_c\min(g,0)^2\,dA_0.
\]

SI units are metres, newtons and joules; \(k_c\) has units N/m³. The penalty
is a force per *reference* area per penetration depth. It is a numerical
approximation, not a measured TPU material parameter; penetration and
force sensitivity must be checked when choosing it. The indenter center is
an input to this kernel. Advancing the center along a prescribed path requires
a separate loading and continuation driver.

For an active contact sample \(g<0\), the internal contact residual and its
consistent derivative are

\[
r_{ai}=\int_{A_0} k_c g N_a n_i\,dA_0,\qquad
K_{ai,bj}=\int_{A_0} k_c N_aN_b
\left[n_i n_j+\frac{g}{d}(\delta_{ij}-n_i n_j)\right]dA_0.
\]

At an inactive sample \(g\ge0\), energy, residual and tangent are zero. At
exactly \(g=0\) the residual is continuous but its derivative has a kink; the
implementation selects the inactive tangent. The force on the deformable
face is \(-r\), and the equal and opposite physical force on the rigid body is
\(\sum_a r_a=-\partial\Pi_c/\partial c\). This sign distinction matters when
assembling force balance and reporting a reaction. `ResidualOnly` skips the
tangent; `Full` returns it in `[node][component][node][component]` order.

## Surface and numerical limits

The full-sphere option treats the inside of the sphere as excluded. The
hemisphere option identifies the spherical cap using a supplied pole-axis
direction. All three *current* face vertices must lie strictly on the pole
side of the equatorial plane and beyond the specified nonnegative equator
tolerance. The axial coordinate is affine on the P1 face, so this excludes
every face touching or crossing the equator. Faces on the opposite side are
also rejected. The option does not model the rim or flat base, and it is not
a full finite-cap contact search.

The code uses three equal-weight points on the undeformed triangle. Fixed
reference-area weights make the equations above consistent with the returned
tangent; they do not integrate current-area traction. The sphere gap and
active-contact boundary are nonlinear, so three-point quadrature is an
approximation and can miss penetration between sample points. Invalid or
near-degenerate reference faces and sample distances at or within \(10^{-12}R\)
of the sphere center are rejected. The distance exclusion applies to sampled
points; it is not a proof that the entire continuous face avoids the center.

The kernel performs no broad-phase or deformable-surface search, no patch
self-contact, no contact friction, and no global assembly. The caller must
select eligible boundary faces and assemble forces/tangents consistently with
the solid residual and essential constraints. A whole-model contact method
needs penetration, step-size, quadrature and mesh refinement checks and must
handle unsupported equator crossings explicitly. A failed or untested active
state must not be published as an equilibrium result.

## Sparse contact-surface assembly

`src/rigid_sphere_contact_assembly.rs` is a separate, unregistered surface
primitive. It accepts a caller-selected list of P1 triangular faces, a global
interleaved displacement vector and one indenter. For each face, it validates
reference geometry and computes the axis-aligned bounding box of the current
triangle. If \(d_{\rm box}\) is the minimum distance from the indenter center
to that box, the triangle lies entirely outside the sphere whenever
\(d_{\rm box}>R\). The implementation only culls when
\(d_{\rm box}-R>10^{-12}R\), keeping borderline faces for evaluation.

This test happens before the hemisphere equator check, so a far-away face on
the opposite side of the equatorial plane contributes zero instead of failing
the restricted cap contract. A face whose bounding box might intersect the
sphere is passed to the local kernel: a face that touches, crosses or lies
behind the cap's equator then fails explicitly. The bounding box can overlap
the sphere even when the triangle does not, so this intentionally conservative
policy can reject some physically inactive faces. It does not implement cap
rim or base contact, a spatial acceleration tree, or whole-surface collision
resolution.

Local residuals and tangents are scattered at index `3*node + component`.
Full assembly returns sparse sorted Jacobian rows, while residual-only mode
returns no Jacobian. The result records indenter force, culled/evaluated/active
face counts, active quadrature count and the minimum *sampled* gap. If all
faces are culled, no sample gap is reported. Neither the reported minimum nor
the three-point rule guarantees absence of penetration between samples. Face
selection, exterior-face ownership and double-sided surface policy remain the
caller's responsibility; duplicate connectivity is rejected.

Standalone surface tests cover finite-difference energy and sparse tangent on
two faces sharing nodes, the indenter force from a center-energy perturbation,
residual-only versus full evaluation, winding invariance of the radial sphere
normal, a far face behind the hemisphere, a possibly contacting equator
crossing, and invalid geometry/material even when a face would be culled.

## Local checks

Standalone Rust tests cover inactive and partially active faces, active energy
gradients and all 81 tangent entries against centered finite differences,
indenter force against the center-energy derivative, residual-only/full
agreement, equator and wrong-pole rejection, invalid radius/penalty, degenerate
reference triangles, and an undefined sampled sphere normal. Run from
`applications/fem/fem-rust` using an available GNU Rust toolchain:

```powershell
rustc +stable-x86_64-pc-windows-gnu --edition 2024 --test src/rigid_sphere_contact.rs -o target/rigid_sphere_contact_test.exe
target/rigid_sphere_contact_test.exe
```

To include both the kernel and surface-assembly tests without registering
either module in the method, create a temporary harness under `target/`:

```powershell
@'
#[path = "../src/rigid_sphere_contact.rs"] mod rigid_sphere_contact;
#[path = "../src/rigid_sphere_contact_assembly.rs"] mod rigid_sphere_contact_assembly;
'@ | Set-Content -Encoding utf8 target/rigid_sphere_contact_all_test.rs
rustc +stable-x86_64-pc-windows-gnu --edition 2024 --test target/rigid_sphere_contact_all_test.rs -o target/rigid_sphere_contact_all_test.exe
target/rigid_sphere_contact_all_test.exe
```

These are local formula checks. They do not establish global convergence,
finite-thickness contact accuracy, the original LS-DYNA contact settings, or
agreement with the paper.

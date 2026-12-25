# Shared contact face quadrature

## Contact law

For current face position `x`, sphere center `c`, radius `R`, and signed gap

\[
g(x)=\lVert x-c\rVert-R,
\]

the frictionless penalty potential on the reference face `\Gamma_0` is

\[
\Pi_c=\frac{k}{2}\int_{\Gamma_0}\min(g,0)^2\,dA_0.
\]

On the active branch `g<0`, define `r=\lVert x-c\rVert` and
`n=(x-c)/r`. With the parent-element shape functions `N_a`, the displacement
residual and consistent tangent are

\[
R_{ai}=\int_{\Gamma_0} k g N_a n_i\,dA_0,
\]

\[
K_{ai,bj}=\int_{\Gamma_0} kN_aN_b
\left[n_in_j+\frac{g}{r}(\delta_{ij}-n_in_j)\right]dA_0.
\]

The same reference-area integration points and weights are used for potential,
residual, tangent, residual-only line-search assemblies, indenter reaction and
sampled contact diagnostics. The original P1 or P2 face nodes remain the only
contact degrees of freedom; subdivision changes integration points, not the
mesh or approximation space.

## Stored policy and defaults

An existing `fullmeta-rigid-sphere-contact-authoring/1` object keeps its exact
legacy rule: P1 faces use three points (`triangle3`, one subdivision) and P2
faces use seven points (`triangle7`, one subdivision). The runtime does not
write those defaults back into the model.

An explicit policy uses the versioned `/2` authoring object and supplies both
values. The Settings editor initializes it with the familiar order-specific
rule (`triangle3` for P1 or `triangle7` for P2) and one subdivision. These
visible fields remain editable before the task is saved.

```json
{
  "schema": "fullmeta-rigid-sphere-contact-authoring/2",
  "integration": {
    "rule": "triangle7",
    "subdivisions": 4
  }
}
```

The actual object also includes the existing selection, surface, sphere path,
radius, penalty and continuation fields. `rule` is `triangle3` or `triangle7`;
`subdivisions` is an integer from 1 through 8. Partial policy objects, unknown
rules, and out-of-range or noninteger counts are rejected. The setting controls
boundary contact only; it does not alter tetrahedral constitutive quadrature.

Both rules use barycentric coordinates and normalized weights that sum to one.
`triangle3` is the three-point rule with each weight `1/3`. `triangle7` is the
seven-point degree-five rule used by the prior P2 contact kernel. Split each
parent reference triangle into `n^2` equal-area lattice triangles. For local
rule point `\mu_q` in a lattice triangle with parent barycentric vertices
`\lambda^{(a)}`, map the point to

\[
\lambda_q=\sum_{a=1}^{3}\mu_{qa}\lambda^{(a)}.
\]

If `A_0` is the parent reference-face area and `w_q` the normalized base-rule
weight, use

\[
\Delta A_q=A_0\frac{w_q}{n^2}.
\]

Evaluate the original parent P1 or P2 shape functions at `\lambda_q`. The same
construction covers the upright and inverted lattice triangles, whose count
sums to `n^2`.

## Interpretation and limits

The maximum of 8 bounds quadrature work per face; it is not an accuracy target
or a guarantee that a complete nonlinear solve fits a particular machine.
For example, 1,512 candidate faces with `triangle7` at `n=8` require up to
677,376 point evaluations per assembly before broad-phase culling. Measure
runtime and memory before increasing work. Keep mesh refinement, quadrature
refinement, penalty sensitivity and constitutive checks separate.

`active_quadrature_points` and `minimum_sample_gap_m` describe the configured
integration samples only. A nonnegative sampled minimum does not prove that
the surface is nonpenetrating between samples. Every contact CSV row records
the resolved `contact_triangle_rule_id` (`3` means `triangle3`; `7` means
`triangle7`) and `contact_triangle_subdivisions`, including the order-dependent
legacy defaults. These columns stay numeric for normal CSV result readers.

Finite-strain contact is included in Study-input freshness. Its contact
authoring object and expression parameter dependencies participate in the
fingerprint. Contact completions written before this projection use an older
fingerprint version and cannot be presented as current without re-running.

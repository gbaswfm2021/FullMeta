# Stationary displacement field output (development only)

`src/stationary_displacement_output.rs` prepares a field artifact for an
already converged, displacement-controlled 3D solid. It is a reusable helper,
not a registered Study route. The caller must verify convergence, reference
mesh quality, boundary conditions and the actual minimum deformation determinant.

For zero-based node index `a`, the input has reference coordinate `X[a]` and
`u[a,i] = state[3*a+i]`. Coordinates and displacement are in metres. The
artifact stores the unchanged reference coordinates and nodal components
`ux`, `uy`, `uz`, each with real SI values, zero imaginary values and source
`solved`. Thus the viewer's deformation scale `s` displays `X + s*u`, with
`s = 1` showing the physical displacement. It does not change the solution.

The schema is `fullmeta-stationary-displacement-field/1`, with dimension 3,
study ID, reference nodes, zero-based tetrahedra, and field components in model
coordinates. Diagnostic values include final internal strain energy in joules,
maximum absolute free residual in newtons, maximum prescribed displacement
error in metres, minimum `det(F)`, and the completed increasing continuation
factors and Newton update counts. No stress, reaction force or frequency is
invented. For a future reaction output, document whether the reported force
acts on the deformable solid or on its supports.

`prepare` checks sizes, finite coordinates, displacements and diagnostics,
element indices and repeated vertices, and completion of the continuation
sequence at factor one. Its positive determinant check checks the supplied
diagnostic; the solver must itself compute and enforce orientation preservation.
It constructs the JSON document and serialized bytes before `PreparedField::write`
is called. The caller coordinates CSV/field publication and run status; this
helper does not make a multi-artifact publication atomic.

# Deformed FEM result view

The domain field plot has an optional **Deformation scale**. A value of `0`
(the default) shows the original geometry. A positive value displays the
exterior surface of the saved field mesh at

\[
\mathbf{x}_{\mathrm{display},i}=\mathbf{x}_i+s\,\operatorname{Re}(\mathbf{u}_i).
\]

Here `s` is the dimensionless display scale. At `s=1` the displayed shape
uses the actual saved real displacement; values above 1 magnify motion for
visibility. The viewport labels the scale and the real-part convention. This
is a presentation transform: it does not modify geometry, displacement values,
the solver result, stresses, or any measured numerical quantities. For a
harmonic complex field, it represents the real component at zero phase, not
the magnitude of each component or a time animation.

The view requires nodal `ux` and `uy` samples, plus `uz` for a 3D mesh; units
must be lengths and are converted to SI before moving coordinates. This is
based on available field data, not on a named physics scenario. A field without
the required displacement components remains usable in the ordinary
undeformed view, and an attempted deformed view reports the missing component.

In 3D, the colored result is drawn on exterior triangular faces reconstructed
from the field's tetrahedra. In 2D, the field triangles are displaced. The
mesh overlay uses the same field topology and nodal displacement. The original
CAD outline and selection overlay are hidden while deformation is enabled so
they cannot be mistaken for the displaced surface. Cut planes apply in the
ordinary field view and are hidden while displaying the deformed exterior.
Face colors show the selected field quantity in its original physical units.

A displayed deformation may be exaggerated; it does not turn a linear solve
into a geometrically nonlinear analysis. The large lifting and contact studied
in the Hex-CB manuscript require an appropriate nonlinear solver even if a
linear result can be visually magnified.

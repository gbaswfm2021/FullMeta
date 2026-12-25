# Convex polygon and prism geometry

The `polygon` domain is two-dimensional; `polygonPrism` is a three-dimensional
extrusion in the positive z direction. They can be used in geometry unions and
intersections, including unions of patches and ligaments. Each vertex is a pair
of Model 2 length quantities, and the prism additionally has length quantities
`z` and positive `height`. Vertices are an open ring: the last vertex is joined
to the first automatically and must not repeat it.

For example, with `Q(x) = {"expression": "x", "unit": "mm"}`, a hexagon
has `vertices: [[Q(1),Q(0)], [Q(0.5),Q(0.866)], [Q(-0.5),Q(0.866)],
[Q(-1),Q(0)], [Q(-0.5),Q(-0.866)], [Q(0.5),Q(-0.866)]]`. This is
mathematical shorthand: actual JSON must expand each `Q(...)` to a quantity.
Prisms use the same coordinates with, for instance, `z: Q(0)` and
`height: Q(0.3)`.

The current editor's inserted default is a hexagon and exposes its existing
coordinates as quantity fields. It does not yet offer an add/remove-vertex
control. A different-length vertex array can be supplied as an array through
the editor's `field.change` or `field.set` command, and then edited coordinate
by coordinate. Save and validate the model after changing the ring.

Let `v_i=(x_i,y_i)`, `e_i=v_(i+1)-v_i`, with indices modulo the vertex count,
and `cross(a,b)=a_x b_y-a_y b_x`. An admissible ring contains at least three
finite vertices, has no zero-length edges, and is strictly convex: each vertex
not on an edge lies strictly on the same side of that edge. Clockwise and
counterclockwise order are both accepted. Concave, collinear, self-intersecting,
and repeated-vertex rings are rejected; holes are not supported. Small geometric
tolerances are used in the checks.

If `s` is the sign of the ring orientation, the interior is the intersection
`s * cross(e_i, p-v_i) >= 0` over every edge, up to the membership tolerance.
The prism adds `z0 <= p_z <= z0 + height`. Boundary selection also tests the
corresponding edge or cap and clips it to the other inequalities. These tests
are used by the native selection-address code, so materials and boundary
conditions act on the same domain as the mesher.

The native geometry compiler creates Gmsh points and lines, closes a curve loop,
and makes a plane surface. A prism extrudes that surface by `(0, 0, height)`.
Bounds are the coordinate-wise extrema and, for a prism, `[z0,z0+height]`.
The editor constructs matching planar caps and side faces for visualization.
This describes geometry only: available element types, physics, and deformation
assumptions are determined by the selected FEM profile. In particular, these
shapes do not add geometric nonlinearity, shell elements, or contact.

Polygon geometry is implemented in the common FEM schema, native geometry
compiler and selection code, and shared editor scene; it is not part of an
elasticity-specific solver. The polygon editor regression test tasks and
selects both 2D and 3D geometry across every scenario in the registered FEM
scenario catalog. That cross-scenario test covers shared geometry and selection,
not an end-to-end numerical solve for every physics profile. The native
`polygon-physics-native.test.cjs` additionally validates and compiles a 2D
polygon for the thermal scenario and a 3D prism for acoustics with the installed
method runtime. It does not perform thermal or acoustic solves.

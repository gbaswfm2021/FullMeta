# Acoustic 2D RCWA

FullMeta RCWA 3.0.3

In **collections → research → RCWA → Create Task**, choose **Acoustic 2D**. The [stepped cell with two materials](../../../examples/dual-lattice/rcwa.json) reproduces the 3D FEM comparison. The [slanted opening and triangle](../../../examples/oblique-ring/rcwa.json) demonstrates a five-point sweep.

## Build the model

1. Set rectangular periods Px and Py under **Unit cell**. The entrance is at z = 0. Layers stack along +z. Measure the polar angle from +z and the azimuth from +x toward +y. Both ports use the same ambient fluid.
2. Right-click **Layers** to add an acoustic layer. Each layer has a thickness and a separate material table. First define each material by name, density (kg/m³) and sound speed (m/s). Then enter its name and at least three x,y vertices in metres. Try these lines for a 0.16 m × 0.14 m cell.

~~~text
A 1.6 275
B 1.05 390
A 0.005,0.07 0.065,0.01 0.125,0.07 0.065,0.13
air 0.04,0.07 0.065,0.04 0.09,0.07 0.065,0.1
B 0.1,0.01 0.15,0.01 0.15,0.09
~~~

The origin is at the lower left. Contours close automatically. Use simple polygons, including concave ones. Reuse a material for separate regions. Later shapes override earlier ones. Use `air` to restore the ambient fluid. An empty layer contains ambient fluid. Split shapes that cross periodic boundaries between the two edges. Approximate curves with polygons and changes along z with up to 64 layers. Direct 3D CAD import is unavailable.

An isolated cylinder can occupy its own layer. After declaring Cu, enter `Cu circle 0.25 0.25 0.1`. The values give the centre x, centre y and radius in metres. Layer thickness sets the cylinder height. The preview draws line segments, while the solver uses the analytic Fourier transform of a disk. Use polygons for combined contours.

3. Under **Sweep and results**, set frequency, M, N and relative slice depth. A single point uses the start frequency. The solver retains orders −M to +M and −N to +N, normally up to 225 harmonics including zero. At normal incidence, square cells containing only centred circles or ambient layers can use square symmetry with M = N ≤ 19. Shift frequencies away from exact open-port cutoffs. Refine both directions and the geometry slices, comparing complex amplitudes of the target orders. Power conservation alone does not establish convergence.
4. The left plot shows the selected layer or the layer at the slice depth. At an interface it shows the upstream layer. The centre plot displays total pressure magnitude at that depth with colours scaled to the slice range. The right plot uses square-root power scaling for propagating orders or sweep totals. Use the frequency selector to change samples.
5. Table angles refer to the outward normal on each side. **Export CSV** includes every frequency and evanescent order. The phases of r and t refer to entrance and exit. The values p are complex order coefficients at the selected slice. **Export slice CSV** gives 64 × 64 spatial samples at the current frequency, including the lower and left boundaries and excluding duplicate upper and right endpoints.

The solver uses exp(+iωt) and an incident pressure of 1 Pa. Materials obey linear, isotropic, lossless pressure acoustics. Dense materials contribute only density and sound speed. The model excludes shear waves, elastic coupling and thermoviscous losses. Validate high contrasts and narrow gaps separately.

## Port conditions

**Open** uses open half-spaces by default. **Impedance** matches local FullMeta FEM ports at normal incidence with Z = ρc. Include the air gaps on both sides as explicit layers. Port waves are (p ± Z v_z)/2. Use total pressure minus incident pressure for entrance reflection and total pressure at the exit. Port power is the integral of squared pressure magnitude divided by the incident integral. Totals include all Fourier components, so the propagating orders in the table may sum to less than the total. These boundary conditions generally differ for nonzero transverse wavenumbers.

[FEM reference](../validation/fem.csv) · [Solver notes](../specification/README.md)

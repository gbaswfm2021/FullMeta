# Acoustic 1D RCWA · Acoustic metasurfaces

In FullMeta, open **collections → research → RCWA → Create Task** and choose **Acoustic 1D**. Start with the default strip array or use the [strip spectrum example](../../../examples/strip-spectrum/rcwa.json). Under **Sweep and results**, scroll down to select a frequency and export the CSV. The solver runs automatically after you apply changes. Use **Stop** to interrupt it. Choose **Validate** to check your inputs before exporting. **File → Save** saves the inputs. Reopening a task recalculates the results.

## Scope

The model uses linear, lossless pressure acoustics in two dimensions. Waves travel along +x, the structure repeats along y and nothing varies along z. The phasor convention is exp(+iωt). Both half-spaces and the background around the strips contain the same fluid. List layers from entrance to exit. Right-click **Layers** to add a layer or right-click a layer to delete it. Strips and cylinders are centred. Polygon layers can contain several materials at arbitrary positions.

Specify positive real density and sound speed for every material. The model excludes shear waves, elastic coupling, absorption and finite-array edge effects.

## Multiple materials and arbitrary contours

Open the [asymmetric U-shape example](../../../examples/multi-region/rcwa.json) and select **Two-material contour**. To build it yourself, choose **Sliced**, set the cross-section to **Polygon** and enable **Polygon materials and vertices (m)** (`contours`). Set the period to 0.30 m, the thickness to 0.12 m and the slice count to 96. Paste the following lines.

~~~text
A 1.6 260
B 1.05 440
A 0.02,-0.125 0.10,-0.125 0.10,-0.10 0.04,-0.10 0.04,-0.05 0.10,-0.05 0.10,-0.025 0.02,-0.025
B 0.02,0.025 0.10,0.05 0.10,0.125 0.02,0.10
~~~

- The first two lines define the material name, density (kg/m³) and sound speed (m/s). Names are local to the layer and cannot contain spaces. Polygon layers ignore the layer-wide `density`, `speed` and `fill`.
- Each remaining line gives a material and space-separated x,y vertices in metres. The solver closes the polygon. Measure x from 0 at the layer entrance to `depth` at the exit. The y axis points up and spans −Ly/2 to +Ly/2. Split shapes at periodic boundaries. Approximate curves with straight segments and avoid self-intersections.
- Reuse names for multiple regions. Later contours override earlier ones. The reserved name `air` restores the ambient fluid. Append `air 0.03,0.05 0.05,0.05 0.04,0.08` to cut a triangular hole in B.
- Slice boundaries include every vertex x coordinate. The solver allocates remaining slices by length and intersects each slice at its midpoint. Refine narrow gaps, overlaps and corners. The preview colours regions by material and lists their properties below. Validate and save after editing.
- The example starts at M = 32. For a finer comparison use M = 64 and 256 slices. See the [polygon RCWA data](../validation/polygon.csv) and [FEM data](../validation/polygon-fem.csv).

## Inputs

The unified task uses `fullmeta-rcwa/1`, application `rcwa` and scenario `acoustic-1d`. The `x-fullmeta-schema` reference identifies RCWA. Metadata supplies the ID, name and description. Older standalone `acoustic-rcwa/1` documents require migration.

| Model field | Meaning |
|---|---|
| cell.period | Period along y in metres |
| source.density, speed | Ambient density in kg/m³ and sound speed in m/s |
| source.kind, angle | Plane or periodic Gaussian beam. Positive angles run from +x toward +y in degrees. |
| source.width, distance | Width σ of exp(−y²/2σ²) and distance from the source plane to the first layer, both in metres. Plane waves ignore width. |
| layers[] | Each layer has a unique ID, name, density and speed. For Strip, depth is the thickness and fill is width divided by period. A fill of 1 gives a uniform slab. For Cylinder, depth is the diameter. Sliced uses axial slices, denser near the ends, with the chord evaluated at each midpoint. The total limit is 2048 slices. Lengths are in metres. Inactive shape parameters are retained when switching shapes. |
| study.startHz, stopHz, points | Uniform spacing including both endpoints. A single point uses the start frequency. Shift frequencies slightly away from exact cutoffs. |
| study.method | Sliced (default) and Circular use open half-spaces. Circular supports one row of cylinders. SlicedImpedance matches the local impedance boundaries in FullMeta FEM. |
| study.order | Sliced supports M up to 96 and retains orders −M through +M. Include all propagating orders. Higher orders and more slices increase runtime. |

## Results and convergence

Sliced expands pressure and normal velocity. It derives axial and transverse inverse-density convolution matrices from the weak pressure formulation and combines thin slices by scattering-matrix doubling and layer recursion. Order m has transverse wavenumber k sinθ + 2πm/Ly. Angles on each side are measured from the outward normal toward +y. A plane wave excites order zero. Gaussian incidence multiplies the repeated unit-peak envelope by a tilted phase, retains propagating incident components and sums the orders coherently.

Each CSV row represents one frequency and order. The complex pressures r and t at the first entrance and last exit refer to unit excitation at the source plane and include propagation from the source. Phases are principal values in degrees, blank for negligible amplitudes. With Gaussian incidence, the outgoing amplitudes combine contributions from multiple incident orders. R and T divide each order’s normal power by the total incident normal power. Evanescent orders have blank angles and zero power in open half-spaces. R_total and T_total sum the orders. The balance_error column gives |1−R−T|.

Power balance alone does not establish convergence. Increase slices at fixed M, then increase M at a fine slice count, then refine both together. Increasing M alone solves the current staircase approximation. Slice and truncation errors can cancel. Compare complex pressure, phase and power for each order of interest.

## FullMeta FEM local impedance ports

Choose **SlicedImpedance** at normal incidence. On each side the solver adds ambient fluid of length `source.distance` terminated by Z = ρc. Normal velocity is (p − 2p_inc)/Z at the entrance and p/Z at the exit. The Gaussian source is projected directly over the finite period, including nonpropagating components. The coefficients r and t represent p − p_inc at the entrance and p at the exit. Both refer to the computational end planes.

R and T are ratios of integrated squared pressure magnitudes to the incident value. Every Fourier component sees a real admittance, so orders without propagation angles can carry port power in the CSV. The chart and table show propagating orders only. Totals include every order. Oblique waves can reflect at these boundaries, so air gap length affects results. Sliced and Circular use normal wavenumber weighting for open half-spaces.

## Copper cylinder comparison

The 2D FEM reference uses 3 kHz, air at 1.225 kg/m³ and 343 m/s, copper at 8960 kg/m³ and 4760 m/s, radius 0.1 m, σ = 0.2 m and a 0.4 m source-to-cylinder gap. The top and bottom FEM boundaries use impedance with mesh pairing only. This example instead repeats every 1.5 m and uses open uniform half-spaces on the left and right. Copper acts as an equivalent fluid. Different boundaries preclude a direct numerical comparison.

The [sliced copper array](../../../examples/copper-sliced/rcwa.json) uses M = 64 and 1024 slices. Reference totals are 38.29006% reflection and 61.70994% transmission. For older tasks, adjust slices in **Layers** and choose Sliced and M under **Sweep and results**. Compare with the [Circular example](../../../examples/air-copper-array/rcwa.json) and [periodic validation data](../validation/comparison.csv).

Circular applies to one row of cylinders. For radius a, period P and ambient wavenumber k, require 0.2 ≤ ka ≤ 10, internal wavenumber times radius ≤ 10, kP ≥ 32, diameter ≤ 0.55P and M ≤ 32. The same M truncates cylindrical harmonics and output orders. Shift frequencies near cutoff and recheck convergence when changing parameters.

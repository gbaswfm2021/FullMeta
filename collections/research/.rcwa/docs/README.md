# RCWA

The left tree groups **Definitions**, **Geometry**, **Materials**, **Input**, **Study**, and **Results**. Click the RCWA root for the project overview.

In **Definitions → Parameters**, add a symbol, its expression and its unit. For example, define `pitch` with expression `1063.8` and unit `nm`. Enter `pitch` in the grating period field, which displays the value in µm. In **Definitions → Global variables**, define a scalar such as `half_pitch` with expression `pitch/2` and unit `um`. Parameters can reference other parameters. Global variables can also reference parameters and other global variables. These definitions can be used in scalar geometry, index, illumination and Study fields. Enter angle expressions as numerical values in degrees, and keep Fourier orders and slice counts integral.

In the workspace, choose **RCWA → Create Task → RCWA 1D** to start from an empty stack with periodicity along x. In the task tree, right-click **Geometry → Layers** to add a uniform film, rectangular grating or tapered grating. Drag sibling layers to reorder them from the incident side toward the exit. Edit the thickness and shape in each layer's Settings. Patterned layers share the period in **Geometry** and have centered ridges. A linearly tapered layer uses its entrance and exit fill fractions and the number of axial slices. Set the incidence angle and polarization in **Input → Illumination**.

### 2D-periodic patterns

Choose **RCWA → Create Task → RCWA 2D** to start with a rectangular pillar on an x/y lattice. In **Geometry**, set the x and y lattice periods. The **Layers** menu adds uniform films, centered rectangles and centered circles. Set a rectangle's two fill fractions using its widths divided by their corresponding periods. Set a circle's physical radius to at most half the shorter period. The geometry preview shows one xy unit cell of the selected layer. Assign air to the circular region and a dielectric to the background to make a through hole. Reverse these assignments to make a pillar in air.

In **Input → Illumination**, set the angle from +z and the azimuth from +x toward +y. At normal incidence the azimuth defines the transverse TE/TM axes. In **Study**, set both Fourier truncation orders and the reported order `(m, n)`. Each incident polarization excites a full vector field. **Results** shows the reflected and transmitted power in each pair of diffraction orders, including polarization conversion in the total powers. The full JSON includes the complex tangential fields as `reflectedElectricXy` and `transmittedElectricXy`. Each entry is `[[Re Ex, Im Ex], [Re Ey, Im Ey]]` relative to a unit input electric field. The order convention is \(k_x/k_0=n_{\rm in}\sin\theta\cos\phi-m\lambda/P_x\) and \(k_y/k_0=n_{\rm in}\sin\theta\sin\phi-n\lambda/P_y\).

The 2D-periodic solver supports direct convolution, Li and NVF factorization, up to 625 retained harmonics and up to 32 layers. The solver uses \(n-i k\) with forward propagation \(\exp(-i k_z z)\). Both exterior half-spaces require real indices. For high-contrast structures, check convergence by increasing both Fourier orders and inspecting the power in the orders of interest. At an exact diffraction cutoff, use wavelengths on either side of the threshold.

### 2D diffraction amplitudes and phase

Open **Results → s/p phase**, choose a diffraction order, the reflection or transmission side and the incident TE or TM solve. The plot shows the phases of the two outgoing electric-field components along the selected sweep axis. The selected point reports real part, imaginary part, magnitude and principal phase for each component. Phase curves break at wraps, at propagation-state boundaries and where the amplitude is at most \(10^{-12}\).

The normalization is a unit incident electric field at the entrance plane, \(z=0\). Reflected coefficients are evaluated there. Transmitted coefficients are evaluated at the exit plane, \(z=\sum_j d_j\), after all finite layers. The time convention is \(e^{+i\omega t}\). For a nonzero transverse wavevector, let \(\hat u=\mathbf k_\parallel/|\mathbf k_\parallel|\). The s basis is \(\hat z\times\hat u\), and the tangential part of the p basis is \((k_{z,\mathrm{out}}/n k_0)\hat u\), with \(k_{z,\mathrm{out}}\) measured along the outward normal on each side. At normal exit the incident azimuth determines \(\hat u\). Evanescent p coefficients use the complex continuation of this basis. At grazing cutoff the tangential p projection vanishes and its coefficient is unavailable. New vector runs include the reference coordinates in `fieldReference` at each sample. Older vector runs can use their archived request and saved tangential fields.

### Materials and regions

Right-click **Materials** and choose **Add material**. Select a material to choose its **Optical model** and assigned **Regions**. Each region needs one material before a study can run. One material can cover multiple regions. To move a region, clear its checkbox on the previous material and check it on the new material. Use constant real indices (k = 0) for the incident and exit half-spaces. Finite films and custom 1D and 2D patterns support loss and dispersion. Legacy preset gratings require constant real indices. To model a semi-infinite substrate, assign the desired material to **Exit half-space**.

### Dispersive materials and metal spectra

1. Choose **constant** for fixed n and k, or **Au**, **Ag** or **Cu** for [Johnson–Christy data](../data/README.md) over 0.1879–1.937 µm. The solver interpolates n and k separately at each vacuum wavelength and forms ε = (n − ik)². This allows negative real permittivity with ordinary positive n. The constant fields remain in the document and should contain valid expressions.
2. For measured data choose **table** and enter rows of wavelength in µm, n, k. Separate rows with semicolons or newlines, e.g. `0.4,1.5,0.1; 0.8,1.4,0.2`. Use 2–10000 strictly increasing positive wavelengths, n > 0 and k ≥ 0. All tables use linear interpolation and reject extrapolation. Cover the full scan with each table.
3. In **Study → Wavelength sweep**, compare **Fourier factorization → li** and **nvf** for metal patterns. Existing projects default to **full**. In 1D, the normal electric component uses the inverse of the Fourier matrix of 1/ε. Tangential components use the direct matrix of ε. For [crossed gratings](https://doi.org/10.1364/JOSAA.14.002758), the solver applies the inverse rule on each x or y cut before transforming in the other direction. Rectangles use analytic intervals. Circles use numerical integration of chords in this Cartesian approximation. Curved interfaces may need extra convergence checks.
4. Run the study and open **Transmission spectrum**. Use the power selector for a single diffraction order or the sum of all orders. WDL refers to the order selected in Study. Check **Fourier convergence** near resonances for both polarizations.


**The Au and Ag nanobar spectra are demonstration cases.** At 750 nm, increasing both Li orders from 6 to 7 changes TM transmission by 6.83 percentage points for Au and 13.06 for Ag. The examples have not converged there. A passive power balance alone cannot establish accuracy. Verify resonant features with finer wavelength sampling and additional harmonics or an independent solver before using them for design.

### Normal-vector factorization and higher orders

For a 2D layer, (2Mx+1)(2My+1) ≤ 625 allows equal orders through 12. The limit per axis stays at 100. Dense matrix memory grows quadratically in harmonic count, and solve time approximately cubically. Under normal incidence the centered shapes allow independent x and y mirror sectors. The solver reconstructs the full complex fields after solving in these smaller bases.

Select `nvf` for an experimental passive variant of normal-vector factorization. For the normal/tangential decomposition see [Weismann, section 4.3](https://www.ee.ucl.ac.uk/~uceenp0/documents/Thesis_MWeismann_UCL_2016_Final.pdf#page=99). The disk uses physical radial normals. Rectangle normals follow each face and blend away from it. Midpoint quadrature gives the Fourier matrix P of the normal projector NNᵀ, including xy terms. In 1D the solver uses Li directly.

The finite-order closure here is specific to this implementation. For the binary indicator matrix X (duplicated for x and y), W = sqrt(X − X²), background permittivity b and contrast c, the transverse block is

```
bI + cX − c² W P [bI + c P (I − X) P]⁻¹ P W.
```

It eliminates an auxiliary normal field. The binary material weight before elimination is the compression of the projection with blocks X, W, W, I−X by diag(I, P). This keeps both material weights positive semidefinite and reduces to the inverse rule along a constant normal. The solver uses the ordinary permittivity convolution for the longitudinal component.


### Incident wave coordinates

**Input → Illumination** shows the incident wavevector and its angle to the normal, together with the field components for the selected polarization. In a 1D grating, the geometry repeats along x and is invariant along y. The +z direction goes from the incident medium into the first layer. The signed angle θ is measured from +z toward +x in the x–z plane.

| Vector | x | y | z |
|---|---:|---:|---:|
| Incident k/k₀ | nᵢₙ sin θ | 0 | nᵢₙ cos θ |
| TE electric direction Ê | 0 | 1 | 0 |
| TE magnetic direction Ĥ | −cos θ | 0 | sin θ |
| TM electric direction Ê | cos θ | 0 | −sin θ |
| TM magnetic direction Ĥ | 0 | 1 | 0 |

Here k₀ is the vacuum wavenumber, and Ê and Ĥ are unit directions. The physical amplitudes satisfy |E|/|H| = ηᵢₙ. The solver excites only the zeroth incident order. **TE and TM (two separate solves)** uses the same angle, medium and wavelength for two separate incident waves.

Set the wavelength range and Fourier orders in **Study** and choose **Run Study**. In **Results**, open **Transmission spectrum**, **Reflection spectrum**, **Diffraction angles** or **Power balance**. A 1D stack also has a **Transmission phase** node. The chosen order and sweep point carry over when moving between plots from the same run. The transmission plot for a 1D grating includes polarization-dependent loss (PDL) when both modes have positive power. Its summary reports WDL for the order originally selected in Study. Expand **Diffraction orders at selected point** in a spectrum or phase view for its per-order table. **Power balance** plots the all-order deficit (1-R-T), which measures absorption in lossy media and numerical residual for a lossless stack. Reopening a project loads its latest completed run. Earlier 1D runs with per-order power data remain readable. Run Study again to populate phase for those runs.

The **Diffraction angles** view plots reflection and transmission angles on the same axes and shows the wavevectors and outgoing s/p power at the selected point. Choose an order, sweep point and incident polarization. Polar angles use the outward normal of the corresponding half-space. Azimuth uses the global +x direction and is undefined along the normal. **Propagating** orders have real nonzero longitudinal wavevectors. **Grazing cutoff** has zero longitudinal wavevector and zero normal power at 90°. **Evanescent** orders have imaginary longitudinal wavevectors, no real exit angle and zero normal power. The efficiency tables report the state on their respective sides. Each efficiency uses the incident power of the selected polarization. At exact cutoff the homogeneous modal calculation uses a propagating-side numerical limit, while the reported state and flux use the requested wavevector.

### Fourier convergence

In **Study → Wavelength sweep → Fourier convergence**, set a fixed vacuum wavelength, a target order and an absolute tolerance in percentage points. Enter 2 to 16 truncations, one per line. Use `M` in 1D and `Mₓ, Mᵧ` in 2D. Keep each component unchanged or increase it from one row to the next, and retain the target order in every row. Only the numerical truncation changes between cases.

**Results → Fourier convergence** plots the target efficiency versus harmonic count and lists the absolute change from each previous case. Choose reflection or transmission and any incident polarization solved by the project. The joint verdict uses the largest max-minus-min range over the final three rows, in percentage points, across target-order and total reflection and transmission for every enabled input polarization. The last change in the selected curve is shown separately. The joint test requires at least one propagating target side. A total R + T above 1 + 10⁻⁷ in this window blocks a positive verdict.

Select **Stop when converged** to stop at the first passing three-row window in the supplied list (`convergence.autoStop: true`). The default runs all rows. The output includes `status`, `worstSpanPercentagePoints` and `stoppedEarly`. Two rows provide a comparison only. The test covers one wavelength and only the supplied refinement path. Increase both orders for general 2D patterns. Near a resonance repeat on both sides and verify with finer wavelength spacing. A small range does not bound the absolute error.

### Absorption per layer

Every study also reports the fraction of the incident power absorbed in each layer: **Results → Absorption per layer** plots it against the sweep for one polarization and lists the values at the selected point. Each value is the power flowing into the layer's top minus the power leaving its bottom, so the layers add up to 1 − R − T and a lossless layer shows zero (to about 10⁻¹⁵). Custom stacks use their layer names; the preset stack reports films f14 to f1, the substrate, the three grating regions and any exit layers.

### Field map

**Study → Field map** records the electric field over one period in an x–z plane at one wavelength: from the incident medium (z < 0) through every layer into the exit medium. Set the z range, the number of x and z points (at most 160 000 in all) and, in a 2D cell, the y position of the plane (y = 0 cuts through the centre of the inclusions, which sit at x = y = 0). With dispersive materials the indices are taken at the field-map wavelength.

**Results → Field map** shows |E|²/|E₀|² or the real part or magnitude of each component (Ey for 1D TE; Ex and Ez for 1D TM; Ex, Ey and Ez in 2D), with dashed lines at the layer boundaries, and the absorption per layer at that wavelength. E is normalized to a unit incident field and uses exp(+iωt), so Re E is the field at t = 0. Tangential E is continuous across boundaries; Ez jumps where the permittivity changes. A field map stores every layer's modes for one wavelength, so very deep stacks at high Fourier orders can exceed its memory limit; reduce the order or the number of slices.

### Parameter sweep

Reference a **Definitions → Parameters** symbol in a physical input. For example, the grating projects use `w_base` in Geometry. In **Study → Wavelength sweep**, expand **Parameter sweep**, select the symbol, and enter its endpoints and the number of points in its declared unit. RCWA re-evaluates all expressions for each point and includes both parameter endpoints. The run stores its configuration and leaves the project's parameter definition at its nominal value. Keep the Fourier truncation order and selected diffraction order fixed over the scan. An invalid point is reported with its parameter value.

Enter a **Fixed wavelength** in µm to plot against the scanned parameter. The default is the midpoint of the wavelength study. Check **Use wavelength range from Study** to evaluate the same wavelength grid at each parameter value. Combined runs allow up to 2,000 samples, counting the product of parameter points and wavelengths. In Results, select **Horizontal axis** and the fixed value of the other coordinate. The plot and diffraction table use the same slice. The **Study** menu shows the latest result of each run type.

For combined runs, the JSON field `parameterSweep.values` lists the parameter coordinates and `parameterSweep.wavelengthsUm` lists the shared wavelength coordinates. Samples are stored in parameter order with consecutive wavelengths within each parameter point.

### Two-parameter maps and line cuts

In **Study → Parameter sweep**, choose **Two parameters** and select different horizontal and vertical symbols. Set both ranges, both point counts and a fixed wavelength. For example, sweep pillar width `w` and depth `d` from 100 to 300 nm with 11 points each at 0.81 µm. This calculates 121 parameter pairs. The product of the point counts is limited to 2,000.

Open **Results** and choose **Two-parameter sweep** in the Study menu if needed. The horizontal and vertical axes of the map follow the first and second sweep parameters. Values increase to the right and up, even for descending sweeps. Hover to read a cell and click to select it. You can also select its coordinates from the menus. Choose **Line cut along** and switch **Power view** or **Phase view** to **Line cut**. Changing the cut direction preserves the selected pair.

- **Transmission spectrum** and **Reflection spectrum** show power as a percentage of incident power. Choose **Selected order** or **All orders**. The color scale follows the range of each map. Line cuts show both incident polarizations when both were solved.
- **s/p phase** starts with the s component for TE or the p component for TM. Choose a component for the map or view both components in a line cut. **Relative to no-column reference** subtracts the phase of the same component from a stack with each patterned layer replaced by its background at the same thickness. Undefined phase appears gray. Map values are in radians. **Unwrapped (x then y)** follows the stored sweep order, restarting after gaps. Line cuts and point details use wrapped degrees.
- **Mark T ≥ 90%** adds dots to the transmission or transmitted phase map for the current incident polarization or for cells where both TE and TM reach the threshold. Phase maps use the selected order's transmitted power summed over outgoing polarizations. A dot describes power and can appear on a cell with undefined phase.
- **T ≥ 90% cell count** shows the lower of the TE and TM transmissions when both were solved, or the available transmission for a single polarization. Dots identify passing cells. **Map power** switches between the two rows of the count table.

For a programmatic run, include the following field alongside `model` in the study input.

```json
{
  "parameterSweep": {
    "symbol": "w", "start": 100, "stop": 300, "points": 11, "wavelengthUm": 0.81,
    "secondParameter": { "symbol": "d", "start": 100, "stop": 300, "points": 11 }
  }
}
```

The saved result uses `parameterSweep.values` and `parameterSweep.secondAxis.values`. The sample at zero-based indices `i, j` is stored at `i * secondAxis.values.length + j`.

### Incidence angle sweep

Open **Input → Illumination → Incidence angle sweep**. Enter two distinct signed inclinations strictly between −90° and 90°, the sample count (2 to 2,000) and a fixed vacuum wavelength. A blank wavelength uses the midpoint of the wavelength study. The sweep uses the azimuth and polarization saved in Illumination. Choose **Incidence angle sweep** in the Results Study menu to plot diffraction efficiency, phase or diffraction angle against incident inclination.

### Unit cell library export

Open **Unit cell library export** in a regular **Results** view. CSV and NPZ contain all samples from the selected run. Each row includes the sweep coordinates, wavelength, available pitch and angle metadata, and the TE/TM zero-order absolute phase, co-polar power, total zero-order power, all-order transmission and reflection, and the residual 1−R−T (`te_oneMinusRT`, `tm_oneMinusRT`). Power values are fractions. Missing CSV values are blank and missing NPZ values are NaN. NPZ contains named one-dimensional arrays and a UTF-8 JSON metadata array stored as bytes. The metadata records axis names, units, grid shape and row order.

For **Export JAX JSON**, use a fixed-wavelength geometry parameter sweep at a common lattice pitch and illumination angle, with a square lattice for 2D. Choose TE or TM. The export uses the square root of zero-order co-polar power and absolute phase in radians. If more than 256 cells have usable coefficients, the export evenly samples 256 in scan order. Import the resulting `fullmeta-jax-unit-library/1` JSON into a discrete unit-cell layer in **jax_optimization** with matching wavelength and pixel pitch.

### FullMeta operation entry

With a Study panel selected, **Run Study**, **Run Parameter Sweep**, **Run Convergence Check** and **Run Field Map** use FullMeta's declared `rcwa.studyRun` operation, version 1, also available through `operation.execute` and the discovered WebMCP operation tools. Use `{ "model": project }` for the wavelength scan. Add `"angleSweep": { "startDeg": -20, "stopDeg": 60, "points": 17, "wavelengthUm": 0.81 }` for an incidence angle sweep. Add `"parameterSweep": { "symbol": "w_base", "start": 0.75, "stop": 0.79, "points": 3, "wavelengthUm": 1.55 }` for a fixed-wavelength parameter sweep, or replace its wavelength with `"wavelengthSweep": true` for a joint sweep. For convergence, add `"convergence": { "wavelengthUm": 0.73, "targetOrder": [0, 0], "truncations": [[4, 4], [5, 5]], "tolerancePercentagePoints": 0.1 }`. Use zero for the second index of each pair in 1D. For a field map, add `"fieldMap": { "wavelengthUm": 0.6, "xPoints": 101, "zPoints": 201, "zStartUm": -0.3, "zEndUm": 0.8, "yUm": 0 }` (`yUm` only in 2D); the field map is in `result.json` under `fieldMap`, with x and z in µm and row-major grids (z rows, x columns). Each completed operation writes `request.json`, `result.json`, `spectrum.json`, and `run.json` under the task's `rcwa_runs` directory. Convergence runs include the comparison and the full diffraction data of the highest truncation.

The defaults come from `RCWA/testcode5.m`: a 1.0638 µm period, 54.3° incidence, and a 1.529–1.567 µm wavelength sweep in 0.0002 µm steps. In **Geometry**, the film stack lists films f14 through f1 in the order seen by the incident wave, with their assigned materials and thicknesses. The graphics show the film thickness ratios and use a scale break for the substrate before the grating. **Exit layers** adds homogeneous layers after the grating.

The solver uses the MATLAB order convention \(k_{x,m}/k_0=n_{\mathrm{in}}\sin\theta-m\lambda/a\). The default reported order is \(m=+1\). Each order's efficiency uses the ratio of its real longitudinal flux to the incident flux. The full result records both total powers, their sum, and each retained order's reflection and transmission efficiencies. Evanescent exterior orders carry zero longitudinal power. PDL and WDL are empty when a required transmission value is zero.

The full result also stores per-order complex coefficients as `[real, imaginary]` pairs and marks the exterior orders that carry longitudinal power. Coefficients are relative to unit incident `Ey` for TE and unit incident `Hy` for TM at the entrance plane. Reflection is referenced to the entrance and transmission to the exit. In the solver convention, a forward wave through a uniform lossless layer of thickness `d` acquires the factor `exp(-i kz d)`. The phase plot shows the principal argument of the transmitted coefficient, wrapped to ±180°. It includes propagating orders with amplitude greater than 10⁻¹² and breaks the curve at phase wraps.

**Full** convolution fills the entire \((2M+1)\times(2M+1)\) permittivity matrix with Fourier coefficients through \(|h|=2M\). Choose **matlabLegacy** for the original script's zeroing of entries with \(|h|>M\). The solver preserves the script's TE and TM modal equations and decaying-wave layer recursion. A layer mode exactly at cutoff needs a nearby wavelength with this modal formulation.

## Run from the command line

From an extracted portable FullMeta directory, replace TASK_FILE with your RCWA task path.

Windows PowerShell

```powershell
& ./collections/research/.rcwa/rcwa-rust/rcwa-engine.exe --run-study TASK_FILE
```

Linux

```sh
./collections/research/.rcwa/rcwa-rust/rcwa-engine --run-study TASK_FILE
```

The command writes spectrum JSON to standard output. Omit the file argument to read the task from standard input.

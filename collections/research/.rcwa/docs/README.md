# RCWA

The left tree groups **Definitions**, **Geometry**, **Materials**, **Input**, **Study**, and **Results**. Click the RCWA root for the task overview.

In **Definitions → Parameters**, add a symbol, its expression and its unit. For example, define `pitch` with expression `1063.8` and unit `nm`. Enter `pitch` in the grating period field, which displays the value in µm. In **Definitions → Global variables**, define a scalar such as `half_pitch` with expression `pitch/2` and unit `um`. Parameters can reference other parameters. Global variables can also reference parameters and other global variables. These definitions can be used in scalar geometry, index, illumination and Study fields. Enter angle expressions as numerical values in degrees, and keep Fourier orders and slice counts integral.

In the workspace, choose **RCWA 1D → Create Task** to start from an empty stack with periodicity along x. In the task tree, right-click **Geometry → Layers** to add a uniform film, rectangular grating or tapered grating. Drag sibling layers to reorder them from the incident side toward the exit. Edit the thickness and shape in each layer's Settings. Patterned layers share the period in **Geometry** and have centered ridges. A linearly tapered layer uses its entrance and exit fill fractions and the number of axial slices. Set the incidence angle and polarization in **Input → Illumination**.

### 2D-periodic patterns

Choose **RCWA 2D → Create Task** to start with a rectangular pillar on an x/y lattice. In **Geometry**, set the x and y lattice periods. The **Layers** menu adds uniform films, centered rectangles and centered circles. Set a rectangle's two fill fractions using its widths divided by their corresponding periods. Set a circle's physical radius to at most half the shorter period. The geometry preview shows one xy unit cell of the selected layer. Assign air to the circular region and a dielectric to the background to make a through hole. Reverse these assignments to make a pillar in air.

In **Input → Illumination**, set the angle from +z and the azimuth from +x toward +y. At normal incidence the azimuth defines the transverse TE/TM axes. In **Study**, set both Fourier truncation orders and the reported order `(m, n)`. Each incident polarization excites a full vector field. **Results** shows the reflected and transmitted power in each pair of diffraction orders, including polarization conversion in the total powers. The full JSON includes the complex tangential fields as `reflectedElectricXy` and `transmittedElectricXy`. Each entry is `[[Re Ex, Im Ex], [Re Ey, Im Ey]]` relative to a unit input electric field. The order convention is \(k_x/k_0=n_{\rm in}\sin\theta\cos\phi-m\lambda/P_x\) and \(k_y/k_0=n_{\rm in}\sin\theta\sin\phi-n\lambda/P_y\).

The 2D-periodic solver uses direct Fourier convolution, up to 225 retained harmonics and up to 32 layers. Each material uses wavelength-independent real index \(n\) and nonnegative extinction coefficient \(k\). The solver uses \(n-i k\) with forward propagation \(\exp(-i k_z z)\). Both exterior half-spaces require real indices. For high-contrast structures, check convergence by increasing both Fourier orders and inspecting the power in the orders of interest. At an exact diffraction cutoff, use wavelengths on either side of the threshold.

### 2D diffraction amplitudes and phase

Open **Results → s/p phase**, choose a diffraction order, the reflection or transmission side and the incident TE or TM solve. The plot shows the phases of the two outgoing electric-field components along the selected sweep axis. The selected point reports real part, imaginary part, magnitude and principal phase for each component. Phase curves break at wraps, at propagation-state boundaries and where the amplitude is at most \(10^{-12}\).

The normalization is a unit incident electric field at the entrance plane, \(z=0\). Reflected coefficients are evaluated there. Transmitted coefficients are evaluated at the exit plane, \(z=\sum_j d_j\), after all finite layers. The time convention is \(e^{+i\omega t}\). For a nonzero transverse wavevector, let \(\hat u=\mathbf k_\parallel/|\mathbf k_\parallel|\). The s basis is \(\hat z\times\hat u\), and the tangential part of the p basis is \((k_{z,\mathrm{out}}/n k_0)\hat u\), with \(k_{z,\mathrm{out}}\) measured along the outward normal on each side. At normal exit the incident azimuth determines \(\hat u\). Evanescent p coefficients use the complex continuation of this basis. At grazing cutoff the tangential p projection vanishes and its coefficient is unavailable. New vector runs include the reference coordinates in `fieldReference` at each sample. Older vector runs can use their archived request and saved tangential fields.

### Materials and regions

Right-click **Materials** and choose **Add material**. Select a material to enter its wavelength-independent refractive index (n), extinction coefficient (k) and assigned **Regions**. Each region needs one material before a study can run. One material can cover multiple regions. To move a region, clear its checkbox on the previous material and check it on the new material. The incident and exit half-spaces and the patterned regions of 1D gratings require (k=0). Finite uniform layers and 2D-periodic patterned regions accept nonnegative (k). To model a semi-infinite substrate, assign the desired material to **Exit half-space**.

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

Set the wavelength range and Fourier orders in **Study** and choose **Run Study**. In **Results**, open **Transmission spectrum**, **Reflection spectrum**, **Diffraction angles** or **Power balance**. A 1D stack also has a **Transmission phase** node. The chosen order and sweep point carry over when moving between plots from the same run. The transmission plot for a 1D grating includes polarization-dependent loss (PDL) when both modes have positive power. Its summary reports WDL for the order originally selected in Study. Expand **Diffraction orders at selected point** in a spectrum or phase view for its per-order table. **Power balance** plots the all-order deficit (1-R-T), which measures absorption in lossy media and numerical residual for a lossless stack. Reopening a task loads its latest completed run. Earlier 1D runs with per-order power data remain readable. Run Study again to populate phase for those runs.

The **Diffraction angles** view plots reflection and transmission angles on the same axes and shows the wavevectors and outgoing s/p power at the selected point. Choose an order, sweep point and incident polarization. Polar angles use the outward normal of the corresponding half-space. Azimuth uses the global +x direction and is undefined along the normal. **Propagating** orders have real nonzero longitudinal wavevectors. **Grazing cutoff** has zero longitudinal wavevector and zero normal power at 90°. **Evanescent** orders have imaginary longitudinal wavevectors, no real exit angle and zero normal power. The efficiency tables report the state on their respective sides. Each efficiency uses the incident power of the selected polarization. At exact cutoff the homogeneous modal calculation uses a propagating-side numerical limit, while the reported state and flux use the requested wavevector.

### Fourier convergence

In **Study → Wavelength sweep → Fourier convergence**, set a fixed vacuum wavelength, a target order and an absolute tolerance in percentage points. Enter 2 to 8 truncations, one per line. Use `M` in 1D and `Mₓ, Mᵧ` in 2D. Keep each component unchanged or increase it from one row to the next, and retain the target order in every row. Only the numerical truncation changes between cases.

**Results → Fourier convergence** plots the target efficiency versus harmonic count and lists the absolute change from each previous case. Choose reflection or transmission and any incident polarization solved by the task. The tolerance applies to the last change at the chosen wavelength and order. Zero normal power in a grazing or evanescent order cannot assess convergence.

### Parameter sweep

Reference a **Definitions → Parameters** symbol in a physical input. For example, the grating tasks use `w_base` in Geometry. In **Study → Wavelength sweep**, expand **Parameter sweep**, select the symbol, and enter its endpoints and the number of points in its declared unit. RCWA re-evaluates all expressions for each point and includes both parameter endpoints. The run stores its configuration and leaves the task's parameter definition at its nominal value. Keep the Fourier truncation order and selected diffraction order fixed over the scan. An invalid point is reported with its parameter value.

Enter a **Fixed wavelength** in µm to plot against the scanned parameter. The default is the midpoint of the wavelength study. Check **Use wavelength range from Study** to evaluate the same wavelength grid at each parameter value. Combined runs allow up to 2,000 samples, counting the product of parameter points and wavelengths. In Results, select **Horizontal axis** and the fixed value of the other coordinate. The plot and diffraction table use the same slice. The **Study** menu shows the latest result of each run type.

For combined runs, the JSON field `parameterSweep.values` lists the parameter coordinates and `parameterSweep.wavelengthsUm` lists the shared wavelength coordinates. Samples are stored in parameter order with consecutive wavelengths within each parameter point.

### Incidence angle sweep

Open **Input → Illumination → Incidence angle sweep**. Enter two distinct signed inclinations strictly between −90° and 90°, the sample count (2 to 2,000) and a fixed vacuum wavelength. A blank wavelength uses the midpoint of the wavelength study. The sweep uses the azimuth and polarization saved in Illumination. Choose **Incidence angle sweep** in the Results Study menu to plot diffraction efficiency, phase or diffraction angle against incident inclination.

### Unit cell library export

Open **Unit cell library export** in a regular **Results** view. CSV and NPZ contain all samples from the selected run. Each row includes the sweep coordinates, wavelength, available pitch and angle metadata, and the TE/TM zero-order absolute phase, co-polar power, total zero-order power and all-order transmission. Power values are fractions. Missing CSV values are blank and missing NPZ values are NaN. NPZ contains named one-dimensional arrays and a UTF-8 JSON metadata array stored as bytes. The metadata records axis names, units, grid shape and row order.

For **Export JAX JSON**, use a fixed-wavelength geometry parameter sweep at a common lattice pitch and illumination angle, with a square lattice for 2D. Choose TE or TM. The export uses the square root of zero-order co-polar power and absolute phase in radians. If more than 256 cells have usable coefficients, the export evenly samples 256 in scan order. Import the resulting `fullmeta-jax-unit-library/1` JSON into a discrete unit-cell layer in **jax_optimization** with matching wavelength and pixel pitch.

### FullMeta operation entry

With a Study panel selected, **Run Study**, **Run Parameter Sweep** and **Run Convergence Check** use FullMeta's declared `rcwa.studyRun` operation, version 1, also available through `operation.execute` and the discovered WebMCP operation tools. Use `{ "model": project }` for the wavelength scan. Add `"angleSweep": { "startDeg": -20, "stopDeg": 60, "points": 17, "wavelengthUm": 0.81 }` for an incidence angle sweep. Add `"parameterSweep": { "symbol": "w_base", "start": 0.75, "stop": 0.79, "points": 3, "wavelengthUm": 1.55 }` for a fixed-wavelength parameter sweep, or replace its wavelength with `"wavelengthSweep": true` for a joint sweep. For convergence, add `"convergence": { "wavelengthUm": 0.73, "targetOrder": [0, 0], "truncations": [[4, 4], [5, 5]], "tolerancePercentagePoints": 0.1 }`. Use zero for the second index of each pair in 1D. Each completed operation writes `request.json`, `result.json`, `spectrum.json`, and `run.json` under the task's `rcwa_runs` directory. Convergence runs include the comparison and the full diffraction data of the highest truncation.

The defaults come from `RCWA/testcode5.m`: a 1.0638 µm period, 54.3° incidence, and a 1.529–1.567 µm wavelength sweep in 0.0002 µm steps. In **Geometry**, the film stack lists films f14 through f1 in the order seen by the incident wave, with their assigned materials and thicknesses. The graphics show the film thickness ratios and use a scale break for the substrate before the grating. **Exit layers** adds homogeneous layers after the grating.

The solver uses the MATLAB order convention \(k_{x,m}/k_0=n_{\mathrm{in}}\sin\theta-m\lambda/a\). The default reported order is \(m=+1\). Each order's efficiency uses the ratio of its real longitudinal flux to the incident flux. The full result records both total powers, their sum, and each retained order's reflection and transmission efficiencies. Evanescent exterior orders carry zero longitudinal power. PDL and WDL are empty when a required transmission value is zero.

The full result also stores per-order complex coefficients as `[real, imaginary]` pairs and marks the exterior orders that carry longitudinal power. Coefficients are relative to unit incident `Ey` for TE and unit incident `Hy` for TM at the entrance plane. Reflection is referenced to the entrance and transmission to the exit. In the solver convention, a forward wave through a uniform lossless layer of thickness `d` acquires the factor `exp(-i kz d)`. The phase plot shows the principal argument of the transmitted coefficient, wrapped to ±180°. It includes propagating orders with amplitude greater than 10⁻¹² and breaks the curve at phase wraps.

**Full** convolution fills the entire \((2M+1)\times(2M+1)\) permittivity matrix with Fourier coefficients through \(|h|=2M\). Choose **matlabLegacy** for the original script's zeroing of entries with \(|h|>M\). The solver preserves the script's TE and TM modal equations and decaying-wave layer recursion. A layer mode exactly at cutoff needs a nearby wavelength with this modal formulation.

## Build and run from the command line

From the FullMeta root on Windows:

```powershell
& ./applications/rcwa/rcwa-rust/build.ps1
& ./applications/rcwa/rcwa-rust/rcwa-engine.exe --run-study ./projects/<project>/rcwa.json
```

`--run-study` writes spectrum JSON to stdout and accepts the same task JSON on stdin if the path is omitted. In FullMeta, the native command saves the run under `projects/<project>/rcwa_runs/<run-id>/`. The directory contains the task snapshot (`request.json`), all retained-order efficiencies (`result.json`), the plot data (`spectrum.json`), and the completion manifest (`run.json`).

On an installation with the frontend tools in `platform/scripts`, run `node applications/rcwa/build-frontend.mjs` after editing RCWA JSX. This checks the method catalog, types and module graph before publishing the JavaScript and source maps for RCWA.

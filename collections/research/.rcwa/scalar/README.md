# Shared scalar and vector waves

[Vector operator interface and P-SV benchmark](../docs/VECTOR_PLUGINS.md)

## Results and export

Open **Results > Power and diffraction** in a shared wave task. **Study overview** retains the study plot and the total R and T readouts. Select a propagating order from the table or the order menu. For Maxwell, select output s or p. The incident polarization comes from **Excitation > Incident wave**. Changing the inspected output does not change the study objective.

- **Order power**, **Field magnitude**, **Phase** and **Polar angle** compare reflected (gold) and transmitted (teal) channels. With one frequency, the horizontal axis lists orders. With several frequencies, each curve follows one order within the selected evaluation. Optical spectra can use frequency or vacuum wavelength. The solver samples frequencies uniformly, so wavelengths are generally nonuniform.
- Angles use degrees. Each polar angle is measured from its port's outward normal using the transverse wave number divided by that medium's wave number. The common azimuth runs from +x toward +y. Normal incidence has no unique azimuth for the specular order. Closed channels have no propagation angle.
- The complex reflection and transmission coefficients refer to the entrance and exit planes with exp(+iωt). Maxwell Jones matrices use s,p output rows and s,p input columns. Toggle between Cartesian values and magnitude with principal phase. Cross-polarized power is the opposite output channel's outgoing flux divided by incident flux. It is a per-order efficiency, distinct from the fraction of transmitted power in that polarization.
- **Unwrap phase** follows increasing frequency, separately for each evaluation, order, side and polarization. Reversing the displayed axis keeps that reference. The unwrapped trace restarts at cutoffs and magnitudes below 1e-12. Refine sampling near resonances. Unwrapping cannot recover missed turns.
- **Export CSV** includes all evaluations, frequencies and retained orders, including evanescent complex coefficients. Power is fractional. Blank angle or phase cells denote undefined values. The original r and t columns are co-polarized for Maxwell. Additional s and p magnitudes and phases use the selected incident polarization. R_cross and T_cross are flux fractions. Jones complex coefficients include both input columns.
- **Export inputs JSON** captures the input model, selected evaluation and output, frequency, field, factorization and order sign. Keep it alongside the CSV and the original task. This snapshot is for provenance. Reopen the original task to continue editing.


The same module solves pressure acoustics, optical TE and TM, anti-plane shear (SH), vector Maxwell and pressure-velocity fluid waves. This is a research entry point inside the RCWA method. The Scalar and Vector Waves 1D profile adds a GUI alongside the existing four RCWA profiles. The JSON inputs below are standalone engine inputs, not FullMeta .task documents.

## Vector Waves 2D

Choose **RCWA → Create Task → Optics → 2D → Vector Maxwell**. This profile has ID `vector-2d`. It uses the same propagation, worker, Jones analysis and study code as the 1D vector models. Switch between **Vector Maxwell** and **Acoustic pressure and velocity** in **Physics**. Material settings are independent for each wave. Both models share the geometry ratios and use the active model's physical units.

- Set Px and Py in **Geometry > Periodicity** and vacuum wavelength in **Excitation > Wavelength**. In **Materials > Optical materials**, set real incident and exit indices and a shared solid index n and extinction k. Select Full, Li, NVF, Mapped Fourier or Auto under **Solver > Factorization**.
- For Vector Maxwell, assign **Solid material** and **Background material** independently on each layer. Choose **Default solid**, **Incident**, **Exit**, or **Custom** with local n > 0 and k >= 0. Old layers default to the shared solid in the incident medium. Select Au, Ag or Cu for measured Johnson-Christy dispersion. Custom values and the default solid remain fixed during frequency scans.
- Right-click **Layers** to add layers. Select **Uniform** for a continuous film and specify thickness and solid material. Width, background and fill scans do not apply. Drag layers to reorder them.
- For patterned layers use one centred pillar per rectangular cell. The top views follow entrance-to-exit order. Thickness is a fraction of Px. For Rectangle, Fill fraction and Y fill specify width/Px and length/Py. For Circle, Fill fraction specifies diameter/min(Px,Py). Y fill is ignored for circles and cannot be scanned for them. Add a second layer to change shape or section with depth.
- Mx and My are independent half widths. Full, Li and NVF allow 1225 spatial harmonics at normal incidence and 289 at oblique incidence. Mapped Fourier allows 2401 at normal incidence only. The fluid limit is 121. Count each (m,n) pair once, giving (2Mx+1)(2My+1). Include every open order and avoid exact cutoffs. During convergence the same increment is added to both half widths until the Mx limit. Reduce the limit if the final grid exceeds the applicable budget. Power only uses two increments. Joint criteria require three consecutive increments for power, phase and complex coefficient at every frequency. See [joint criteria](../docs/SOLVERS.md#joint-convergence).
- Set **Power metric** to Order T or Order R and specify both m and n. The Maxwell output selector also supports s or p. Apply pending edits before exporting. CSV includes m, n, Mx, My, kx and ky for every harmonic and evaluation. The Jones or velocity selector lists propagating channels. Optical orders subtract the reciprocal-lattice vector and fluid orders add it.
- The single-variable and multi-variable studies support independent rectangle fill fractions. The default two-variable search scans the x and y fills of layer 1. For a disk, choose thickness or another independent variable in place of Y fill.

Standalone 2D inputs extend the vector tasks with periodY in metres, orderY, and a shape on each layer. Use the existing order and period for x. See [lattice.mjs](lattice.mjs) and [planar tests](../tests/planar.test.mjs).

~~~powershell
node run.mjs scenarios/maxwell.json examples/planar-optics.json
node run.mjs scenarios/fluid.json examples/planar-fluid.json
~~~

The comparison cases use a 3 by 2 half-width truncation with 35 harmonics, 20 degree incidence and 35 degree azimuth. Matching reference implementations at fixed truncation checks the assembly and channel conventions. It does not establish convergence for a new geometry, particularly a metallic or high-contrast one.

## FullMeta editor for 1D tasks

Choose **collections → research → RCWA → Create Task → Optics → 1D → Scalar TE (Ey)**. Open **Physics** and use **Wave model** to switch between Pressure acoustics, Optical TE, Optical TM, Elastic SH, Vector Maxwell, Acoustic pressure and velocity and Shallow water waves. Edits preview automatically in a worker. Use **Apply item** when visible, then **File → Save**. Reopening the task recalculates from saved inputs.

Layers use a shared thickness-to-period ratio and strip fill fraction. Right-click Layers to add another strip. All layers use the active strip and ambient materials. The two ports and the groove share one medium. The pressure, optics and SH settings are saved separately. TE and TM use the same optical parameters. Enter optical lengths in micrometres and the SH shear modulus in GPa. The editor converts to SI before solving. TM Full uses inverse factorization and TM Li uses mixed factorization.

For a sweep choose more than one frequency point and a positive full frequency span. A 10% span covers 95% to 105% of the centre frequency, including for optics. The chart uses a linear frequency axis. Select a frequency in the results panel to inspect propagating orders. Export CSV includes all frequencies, evanescent orders and complex amplitudes.

## Shared propagation

Choose **Vector Maxwell** or **Acoustic pressure and velocity** in **Physics**. Set the incidence angle from +z, then set **Vector azimuth (deg)** from +x toward +y. The two new modes allow nonzero ky with a structure invariant in y. They share the existing optics and pressure material groups, respectively. A change to a shared group affects all models using it. The four scalar models ignore vector-only settings. Saved documents keep the scalar-1d profile ID for compatibility.

The [propagator](propagation.mjs) uses the block system d(field,flux)/dz = -ik (U flux,V field). Physics adapters construct U, V and the two port admittances. Each layer uses scattering doubling and the stack is terminated in the outgoing exit admittance. The entrance linear system solves all illumination columns together. For 1D tasks use centred rectangular strips periodic along x. Materials are isotropic and fixed across a spectrum.

### Maxwell

The [Maxwell adapter](maxwell.mjs) uses tangential (Ex,Ey) and incident-impedance-scaled (Hy,-Hx). It retains coupling between polarizations at conical incidence. The ports are lossless and permeability must be constant and positive throughout. Use Fourier order M up to 48. The Full and Li choices use the existing TM factorization selector. Li modifies only the constitutive block normal to the strip wall.

Both incident columns are solved at every frequency. **Maxwell input** selects the unit incident electric field used to report power. **Maxwell study output** selects both output polarizations or just s or p for the power metric in a sweep, convergence check or optimization. R and T in the main preview always include both output polarizations. For example, select input s, output p, Order T and m = 0 to optimize zeroth-order cross-polarized transmission.

Use the order selector to inspect the complex reflection and transmission Jones matrices. Rows are output s,p and columns are input s,p. For each nonzero order, the tangent of p points along its transverse wavevector on both sides. The s basis is z cross that tangent. At m = 0 the azimuth fixes the tangent, including at normal incidence. Thus the reflected p basis can have the opposite sign from conventions that reverse its tangential direction. Phases refer to the entrance and exit faces. CSV fields r and t are the co-polarized entries for the selected input. The matrix columns include all four complex channels for each direction. Rs, Rp, Ts and Tp include the outgoing to incident longitudinal flux ratio. Evanescent channels carry zero normal power.

### Fluid acoustics

The state is pressure and impedance-scaled normal particle velocity. The solver recovers all three velocity components at both ports from the pressure and the signed outgoing wavevector. Values use m/s for 1 Pa incident amplitude. The reflected normal component uses negative propagation direction. This is a compressional fluid model with positive real density and sound speed. It has no independent shear mode.

### Command line and checks

~~~powershell
node run.mjs scenarios/maxwell.json examples/conical-optics.json
node run.mjs scenarios/fluid.json examples/conical-fluid.json
~~~

Use solveWave from engine.mjs for built-in scenarios. For [external physics operators](../docs/SCALAR_PLUGINS.md), await bindOperator after dimension selection and before solving. The solveScalar alias remains available. New equation families need a physics adapter. JSON selects an implemented family and maps its parameters. See [vector tests](../tests/vector.test.mjs) for native vector RCWA comparisons, zero-azimuth TE and TM limits, Brewster incidence, the acoustic contour comparison and velocity checks. These comparisons check the same harmonic truncation. Increase M before interpreting a particular design.

## Shared study manager

Open **Study > Study settings** and choose **Study type**. Older tasks run a spectrum by default. To reveal new controls in a legacy task, change any study setting and use **Apply item**. Save to retain the settings. Only controls relevant to the selected study affect the calculation.

| Study type | Inputs | Result |
| --- | --- | --- |
| Spectrum | Frequency points, full span | One frequency or a linear frequency sweep |
| Parameter sweep | Variable, lower and upper bounds, grid points | Inclusive linear grid with a mean power curve |
| Convergence | Starting Fourier order M, step, limit, absolute tolerance | Successive changes in a chosen power metric |
| Optimization | Sweep controls, goal, refinement rounds | Best sampled point after local grid refinement |
| Multi-parameter sweep | Study variables, power metric | Cartesian grid and a two-axis heat map |
| Multi-variable optimization | Study variables, goal, refinement rounds | Best sampled combination and evaluation history |

Fill fraction and thickness / period use the one-based layer number. Angle uses degrees. Frequency scale multiplies every frequency in the spectrum. Bounds use the variable's own units. Select total transmitted or reflected power, or the fraction carried by a signed diffraction order m. Closed orders contribute zero power. Results use equal weights over frequency, including for optical studies. The default tolerance 0.001 means 0.1 percentage point. Convergence requires two consecutive increments with a maximum absolute change across frequencies at or below the tolerance. The last tested M may be below the limit if the step does not divide the range. Test other orders and phases separately.

Single-variable optimization evaluates the initial grid and adds midpoints next to the current best point each round. This is a bounded single-variable search without a global guarantee. The result leaves the original inputs unchanged. Inspect evaluations and frequencies in the results panel. Export CSV includes all evaluations and diffraction orders. Use Stop to interrupt the worker. Multi-evaluation studies allow up to 2048 frequency solves per run.

### Multiple variables

Select **Multi-parameter sweep** or **Multi-variable optimization** and apply the selection. Open **Study variables** to edit each axis. The single-variable bounds under **Study settings** do not apply here. New tasks start with fill fraction and thickness / period for layer 1. Older tasks initialize these entries when you select a multi-variable mode. Right-click **Study variables** to add a row, then replace **Disabled** with a variable. Right-click a row to delete it. Use two to eight active rows, with 2 to 101 grid points each. The same geometry parameter may be assigned to different layers. Angle and frequency scale apply to the entire stack.

The solver visits each combination once, with the last axis changing fastest. In the heat map, X and Y correspond to the first two active rows. The selected evaluation fixes the remaining coordinates and marks the displayed cell. Color limits follow the visible slice. Compare absolute scores using the evaluation selector or CSV.

For optimization, the best grid point seeds a bounded coordinate search. Each round halves the step in every dimension, probes both directions and keeps improvements before advancing to the next dimension. Previously visited combinations are skipped. The chart shows individual scores and the best score so far. Results depend on grid density and axis order. This local refinement does not guarantee a global optimum. Save the task to reproduce the search. To use a selected design as a fixed geometry, copy its values to the corresponding layers.

Budget the product of grid sizes plus up to two additional evaluations per active axis per refinement round, multiplied by the frequency count. A 5 by 5 grid with two active axes and three rounds requires at most 37 evaluations per frequency. The 2048-solve limit includes refinement. CSV rows contain all coordinates, the frequency, the diffraction order, its complex amplitudes and powers, and the mean objective. For optimization the best_tested column marks the best combination.

## Shallow water waves

The installed [shallow-water scenario](scenarios/shallow-water.json) maps surface elevation to the scalar field, local depth h to A and inverse gravitational acceleration to B. Use metres, seconds and m/s². The wave speed is sqrt(g h). The model assumes small amplitude, no mean flow, negligible dissipation and wavelengths long compared with depth. Interpret the stacking coordinate as the horizontal direction across the depth pattern. It does not model finite-depth dispersion or wave breaking.

## Install a scalar model using JSON

Copy [templates/membrane.json](templates/membrane.json) into the adjacent scenarios directory and reopen the task or reload the editor after saving any changes. Select **Membrane waves** under **Physics**, apply the selection, then edit **Membrane materials**. This example describes transverse displacement of a uniformly tensioned membrane with patterned surface mass density. At 1000 N/m and 0.1 kg/m2 the ambient speed is 100 m/s. The template is an extension example, without an independent experimental benchmark.

Use a filename containing letters, digits, underscores or hyphens followed by .json. No registry edit is needed. Keep ui.name and ui.group stable for saved projects. Choose a unique name and a numeric ui.position for menu order. A shared group requires identical ui.title and ui.fields. Each field specifies a title, type and default. Numeric fields accept minimum and maximum. String choices use enum. A new group is initialized on selection in an older task. Keep the scenario file with the installation when sharing a task.

Map ui.period to metres, ui.frequency to Hz and ui.materials.ambient and ui.materials.bar to the material properties used by A and B. Expressions accept numbers, numeric field names and nested arrays such as `["mul","periodUm",1e-6]`. Use add or mul with 2 to 16 real operands, sub or div with two operands, and pair for real and imaginary parts. See [tm.json](scenarios/tm.json) for optional factorization choices. The editor skips invalid definitions with a warning. Resolve duplicate names or conflicting groups before sharing the installation.

This mechanism covers the scalar equation and geometry described below. New boundary conditions, coupled fields and new study algorithms need separate implementation.

## Run

Use Node.js 24. No package installation is needed. Double-click **Run-Examples.cmd** on Windows, or run these commands from the scalar directory.

~~~powershell
node demo.mjs
node run.mjs scenarios/pressure.json examples/pressure.json
node run.mjs scenarios/te.json examples/optics.json
node run.mjs scenarios/tm.json examples/optics.json
node run.mjs scenarios/sh.json examples/sh.json
node --test ../tests/scalar.test.mjs
~~~

The CLI prints JSON on success and reports errors on stderr. To save an output in PowerShell, append `| Set-Content -Encoding utf8 result.json`. JavaScript callers import `solveScalar(scenario, task)` from [engine.mjs](engine.mjs). JSON-only scenarios and their tasks are plain data. A new compatible wave uses a new scenario and material data. Only the optional demo needs an entry in [examples/index.json](examples/index.json).

## Scalar scenario contract

The equation is div(A grad u) + omega² B u = 0. Both u and its normal flux are continuous. Use a plane wave of unit field amplitude at the entrance, isotropic materials, exp(+i omega t), x periodicity and stacking along +z. The four scalar modes have no y dependence. For SH waves, displacement is along y and interfaces are perfectly bonded.

| Scenario | Field | A | B | Material units |
|---|---|---|---|---|
| [Pressure](scenarios/pressure.json) | p | 1/rho | 1/(rho c²) | kg/m³ and m/s |
| [TE](scenarios/te.json) | Ey | 1/mu | epsilon | H/m and F/m |
| [TM](scenarios/tm.json) | Hy | 1/epsilon | mu | F/m and H/m |
| [SH](scenarios/sh.json) | uy | G | rho | Pa and kg/m³ |

A and B are products of material properties raised to integer powers from -4 to 4. For example `{"rho":-1,"c":-2}` means 1/(rho c²). An empty object gives 1. No code or arbitrary expressions are evaluated. The field name labels the output only. Material values are real numbers or [real, imaginary] pairs. Use absolute SI permittivity and permeability. For an optical index n − iκ in a nonmagnetic material, use epsilon = epsilon0 [(n² − κ²) − 2i n κ]. The incident and exit coefficients must be real and positive. Internal coefficients must be positive real or have Im(A) > 0 or Im(B) < 0 respectively. Lossless negative parameters and gain are outside this implementation.

## Geometry and study

See [optics.json](examples/optics.json). Use metres for period and layer thickness, degrees for angleDeg and Hz for frequenciesHz. Choose 0 to 96 for order M. Include every propagating order in both ports. Avoid exact port cutoffs. Supply up to 128 layers in entrance-to-exit order. Each contains a centred strip of width fill × period and a surrounding groove. Both material names are required even for uniform layers (fill 0 or 1). Use an empty stack for a single interface. Material parameters remain fixed across a sweep. For dispersion, evaluate material values separately at each frequency.

kx(m) = k0 sin(theta) + orderSign × 2πm/period, with k0 = omega sqrt(B_in/A_in). RCWA 3.0.3 uses +1 in acoustic 1D and -1 in optical 1D. Match kx, not the integer label alone, across conventions.

## Numerical method

Normalize a = A/A_in and b = B/B_in. Let F denote the truncated Fourier convolution matrix and X = diag(kx/k0). For state [u, i a du/d(k0 z)] the forward derivative with respect to k0 z has off-diagonal blocks -i U and -i V, where V = F(b) − X N X.

| factorization | U | N | Correspondence |
|---|---|---|---|
| direct | inv(F(a)) | F(a) | Pressure, SH and constant-mu TE |
| inverse | F(1/a) | inv(F(1/a)) | Optical TM full |
| mixed | inv(F(a)) | inv(F(1/a)) | Optical TM Li for centred strips |

The shared [slab propagator](../acoustic/2d/js/slab.js) uses a short-step series and scattering-matrix doubling. The scalar path uses a plain transpose for complex symmetric matrices, valid for centred strips. The existing acoustic path retains the adjoint. An exit-to-entrance recursion and forward substitution enforce outgoing ports. In the normalized variables port admittance is a sqrt(b/a − X²), with the decaying branch for evanescent orders.

## Results and limitations

Each frequency returns totals R, T, the signed residual 1−R−T and orders from −M to M. In passive lossy media the residual is absorbed power fraction. In lossless media it measures numerical imbalance. Each order carries kx in rad/m, complex r and t as [real, imaginary] referenced to entrance and exit, propagation flags and flux-normalized power fractions. Evanescent waves retain amplitudes but carry zero normal power in the ports. A near-zero residual alone does not establish convergence. Increase M and compare complex orders independently.

The tests cover complex acoustic and optical orders, SH slab and coefficient equivalence, different ports, split layers, passive films, metal gratings and input rejection. Native optical comparisons need the Windows RCWA engine. The SH grating has no independent full elastic FEM benchmark yet. This module does not model coupled elastic modes, shifted features, arbitrary contours, Gaussian beams or local impedance ports. It does not replace the production solvers.


## Vector Maxwell unit-cell checks

The two editor examples start at normal incidence with zero azimuth, s input, one frequency and Mx = My = 5. Change the incident polarization in **Excitation > Incident wave**. Inspect **Results > Power and diffraction**. The solver uses real, lossless exterior media.

| Example | Period, wavelength | Stack in propagation order | Preview, s and p |
| --- | --- | --- | --- |
| [TiO2 pillar](../examples/tio2-pillar/rcwa.json) | 500 nm square, 810 nm | Glass (n = 1.45), 300 x 200 x 1000 nm pillar (n = 2.178) in air, air exit | Full, T = 97.9469% and 91.2827% |
| [Gold nanobrick](../examples/gold-nanobrick/rcwa.json) | 240 nm square, 800 nm | Air, 60 x 100 x 50 nm gold brick in air, 50 nm spacer (n = 1.45), 120 nm gold film, air exit | NVF, R = 72.8819% and 87.1128% |

These fixed-order checks exercise the same model and study paths as the editor. They do not establish physical convergence. To compare the gold cell with Full or Li, keep both gold regions on the Au table and switch only **Solver > Factorization**.

## NVF and dispersion

Choose Vector Waves 2D and Vector Maxwell. Under Geometry > Layers choose Au, Ag or Cu for either patterned region or the solid in a uniform film. The data come from [Johnson and Christy](../data/README.md). At each sampled vacuum wavelength the worker interpolates n and k linearly between rows from 187.9 to 1937 nm. Outside this interval the solve stops. Real exterior indices remain constant. Results show the evaluated indices at the selected frequency.

Choose Solver > Factorization > NVF. The passive auxiliary-field correction uses a Fourier representation of the normal projector and a Schur complement. At exactly normal incidence, centred isotropic layers preserve two mirror sectors for the x and y inputs. The solver reconstructs the full Jones response from both sectors. Oblique incidence uses the full matrices. Start at low order before running a dense spectrum. Mx = My = 15 requires 961 harmonics and can take tens of seconds per frequency.

### Automatic recommendation

The results panel suggests a method and explains why. Select **Auto** to use the recommendation throughout one Vector Maxwell 2D study. Manual settings and default Full remain unchanged. Check the suggested harmonic budget before running and use joint convergence near resonances. See [Auto selection](../docs/SOLVERS.md#using-auto).

### Mapped Fourier

Use **Vector Maxwell** in Vector Waves 2D. Choose **Solver > Factorization > Mapped Fourier** for centred rectangles with matching footprints, normal incidence and zero azimuth. Uniform films are allowed. Both periods must be subwavelength in both ports. Use only order (0,0) for joint convergence and order objectives. Only that channel is exported. See [solver limits](../docs/SOLVERS.md#mapped-fourier).

For equal orders use 2 through 24. For unequal orders each axis must be between 2 and 48 and the product (2Mx+1)(2My+1) must not exceed 2401. The limit also applies to the last convergence evaluation. Start low for previews. High-order runs use dense matrices and can take minutes per sample. Use Stop to cancel. The [713 nm example](../examples/mapped-au-713/rcwa.json) uses M = 18 and leaves room for a Standard convergence study through M = 24.

### Experimental metal benchmark

For the gold cell, select **Study settings > Convergence**, Total R, step 1, limit 15 and tolerance 0.005. Repeat for both incident polarizations. The automatic decision concerns only the selected power. Export the complex reflection coefficient of order (0,0) and check wrapped phase increments as well. For a fixed comparison grid, run each order in Spectrum mode to avoid early stopping.

For this cell, none of Full, Li or NVF passed two consecutive changes within 0.5 percentage points in R and 1 degree in phase through M = 15. Li gave the smallest mean absolute reflectance difference from an independent refined 3D edge-element calculation over M = 11 to 15. This observation applies only to this geometry and operating point. Validate other devices independently.

# Scalar operator plugins

## Install or develop a wave

In the RCWA 3.0.3 method directory, copy these two files into `scalar/scenarios/` and reload the editor.

- [matter.json](../scalar/scenarios/matter.json) defines fields, units, geometry mappings and launcher entries.
- [matter.operator.mjs](../scalar/scenarios/matter.operator.mjs) supplies the energy-dependent material law.

Choose **Quantum / 1D / Electron matter waves** or **Quantum / 2D / Electron matter waves** in Create Task. The dimension counts periodic axes. Both use z as the stacking direction. Existing storage IDs are `scalar-1d` and `vector-2d`. Keep the installed pair with the method when transferring projects.

For a new wave, copy the pair under a new stem. Use a letter followed by up to 63 letters, digits, underscores or hyphens (ASCII). Match the JSON `operator`, file stem and module export `id`. Set `equation` to `scalar-operator/1`. Give the wave a unique stable `ui.name`, a dedicated `ui.group` and a menu position. Update field definitions, defaults, launcher labels and unit conversions. The editor uses `period`, `periodY` and `frequency` or `wavelength` as input keys. Map them to metres and Hz. Use `ui.sourceLabel` to label a converted frequency input. Omit `planar` for 1D only. Add `planar.fields` and a `planar.periodY` expression for 2D. The shared catalog projects this overlay before loading code.

Keep the [JSON-only route](../scalar/README.md) for simple products of material properties using `scalar-divergence/1`. It accepts the same planar overlay. No scenario registry, menu code, method declaration or platform change is needed for either route.

## Operator contract

The scalar engine propagates a field and its normal flux for div(A grad u) + omega^2 B u = 0. The time convention is exp(+i omega t).

- Export synchronous `coefficients(material, frequencyHz)` returning `{A:[real,imag], B:[real,imag]}` with finite components. The engine reevaluates the law at each sample. Incident and exit coefficients must be real and positive. External operators may use negative real interior B for evanescent barriers.
- Optionally export `assemble({layer,grid,k,frequencyHz,standard,materialMatrix})`. Call `standard()` for the reference pair [depth, B minus transverse terms]. The pair consists of two row-major interleaved complex Float64Array matrices, each with 2 N squared entries for N spatial harmonics. The layer's r and g contain coefficients normalized to the incident medium. Grid X and Y are transverse wave numbers divided by incident wave number k. Custom matrices must preserve the same scalar port and flux conventions.
- Shared scalar 2D uses direct factorization with at most 121 spatial harmonics. It supports rectangular and circular cross sections. Additional field components, different interface laws or arbitrary coupled vector systems need a solver adapter. Maxwell-specific NVF and Mapped Fourier do not apply here.
- Only install trusted modules. Discovery checks filenames and JSON without importing executable code. Missing companions are isolated. The worker imports the selected local module after message cloning. Invalid exports or numerical data fail at solve time. Tasks contain no module code. Programmatic callers should project the catalog first, then await `bindOperator(scenario)` from [operators.mjs](../scalar/operators.mjs) before calling the synchronous engine. The CLI binds the installed companion automatically.

## Electron benchmark

The stationary effective-mass example uses E = h f, A = m_e / m* and B = 2 m_e (E - V) / E^2 in SI. The field and its mass-weighted normal derivative are continuous. R and T measure probability-current fractions. Input energy and potential use meV, lengths use nm and the lead potential is zero. The default input is 50 meV. Shared spectral output stores Hz. This is an elastic single-particle model without spin or self-consistent electrostatics.

Run from the method folder with Node 24.

```sh
node --import ./tests/resolve.mjs --test tests/electron-waves.test.mjs
```

The [tests](../tests/electron-waves.test.mjs) compare a 1.6 nm uniform barrier of 45 meV with the independent analytic transmission at 35, 50 and 65 meV for two masses and both dimensions. For y = q / (mass ratio times lead wave number), use T = 1/(1+F^2). Above threshold F = sin(qd)(y-1/y)/2. Below threshold q is the positive decay constant and F = sinh(qd)(y+1/y)/2. The tolerance is 2e-8 absolute. A separate stripe test compares complex amplitudes order by order.

# RCWA physics plugin development guide

Run the commands in this guide from `collections/research/.rcwa` in a complete FullMeta development copy with RCWA 3.0.3. The command-line checks use Node.js 24. The browser runs independently of Node.js. Save plugin files as UTF-8 without a byte order mark.

## Choose a plugin interface

| Mathematical model | Interface | Template files |
| --- | --- | --- |
| Scalar divergence equation with A and B expressed as products of powers of material properties | `scalar-divergence/1` | [membrane.json](../scalar/templates/membrane.json) |
| Scalar divergence equation with frequency-dependent material laws or custom layer matrices | `scalar-operator/1` | [cutoff.json](../scalar/templates/cutoff.json) and [cutoff.operator.mjs](../scalar/templates/cutoff.operator.mjs) |
| Lossless coupled waves with even and odd state variables | `vector-operator/1` | [coupled.json](../scalar/templates/coupled.json) and [coupled.operator.mjs](../scalar/templates/coupled.operator.mjs) |

Dimension counts periodic axes. A 1D structure is periodic along x. A 2D structure is periodic along x and y. Both stack layers along z. The number of channels is independent of the number of periodic axes. Omit `planar` for a model that supports only one periodic axis, such as plane-strain P-SV.

## Install and test your first plugin

In PowerShell, start at the root of the development copy and run the unmodified template.

```powershell
Set-Location collections/research/.rcwa
node --import ./tests/resolve.mjs tests/check-plugin.mjs scalar/templates/coupled.json
```

An RCWA 3.0.3 installation with no additional extensions should report `"menu":[14,16,14]`. These counts correspond to the launcher before installation, with the plugin installed and after removal. The two entries in `results` each contain R, T, absorption and the CSV data row count. The default total transmittances are approximately 0.993085 for 1D and 0.997657 for 2D.

1. Copy the chosen template files to your development folder. Keep backups outside `scenarios` because discovery reads every JSON file there.
2. For a scalar operator, rename the files to `mywave.json` and `mywave.operator.mjs`. Set both the JSON `operator` and the exported module `id` to `mywave`. Start the name with an ASCII letter and use up to 64 characters in total. Subsequent characters may be ASCII letters, digits, underscores or hyphens.
3. Give `ui.name` a unique display name and `ui.group` a unique parameter group identifier such as `myWaveInputs`. The `ui.position` field controls sorting. You can keep 90 while developing. Keep published names and group identifiers stable so older tasks can locate their models and inputs.
4. Edit the parameters, units, operator and defaults. Run the command above with the path to your JSON file. The checker installs the files in a temporary copy and executes the operator. **Run only trusted code you have reviewed.** The temporary copy isolates the installation location. The module retains the system permissions of the process.
5. After the checks pass, place the files in `scalar/scenarios/`, reload the editor and create an RCWA task. Look under Waves or the family specified by `ui.launcher.family`. Discovery requires no changes to the registry or platform files.
6. Check material defaults, geometry, incidence conditions and Fourier orders. Run a calculation, export the CSV, save the task and reopen it. Include the same plugin version when sharing tasks across machines. Before uninstalling, back up dependent tasks. Move the plugin files out of the discovery directory and reload the editor.

## Translate equations into operators

The scalar kernel solves `div(A grad u) + ω² B u = 0` with the time convention `exp(+iωt)`. Both u and A times the normal derivative of u are continuous across an interface. If a model requires different jump conditions, first check whether the propagation interface supports them.

- In the JSON-only membrane example, A is tension and B is mass per unit area. Object keys are material property names. Values are integer exponents from −4 to 4. Use an empty object for the constant 1.
- In the cutoff example, `A = 1` and `B = [1 − (fc/f)²] / c²`. At each sampled frequency, `coefficients(material, frequencyHz)` returns A and B as two arrays in `[real, imaginary]` order. Both port coefficients must be positive real numbers. An interior layer may have negative B, allowing evanescent waves in a uniform layer.
- In the two-channel example, the sum of the fields propagates freely and their difference satisfies the cutoff equation. The `medium` function returns channel speeds. The `port` function returns port basis matrices F and G and the flux weights `flux`. The `assemble` function returns layer matrices U and V. The template requires uncoupled external ports with equal wave speeds. Derive the appropriate relations for other materials and ports.
- Both operator templates use `direct`. NVF and Mapped Fourier require Maxwell-specific formulations. Changing a configuration string alone cannot implement them.

Store matrices in channel-major order, with harmonics ordered within each channel. With N harmonics per channel and C channels, `d = C N`. Store a complex matrix in a `Float64Array` of length 2d². For zero-based indices (i, j), the real part starts at `2 * (i * d + j)` and the imaginary part occupies the next entry.

The even and odd states satisfy `∂z(e,o) = −ik(Uo,Ve)`. F must be invertible. Forward and backward port states are (F,G) and (F,−G), respectively. The template uses symmetric matrices. Open modes have nonnegative flux weights and closed modes have zero weight. The shared vector interface requires lossless media, flux-orthogonal port modes and the reversal symmetry above. The product of channels and harmonics cannot exceed 256. A 2D plugin also has a limit of 121 spatial harmonics.

## Configure JSON and editor fields

| Field | What to check |
| --- | --- |
| `ui.fields` | Supply `type`, `title` and `default` for each field. Numbers may specify `minimum` and `maximum`. Strings require `enum`. |
| `ui.period`, `ui.frequency` | Return metres and Hz, respectively. Convert nanometres with `["mul","period",1e-9]`. Retain `period` and either `frequency` or `wavelength` to reuse the editor controls. |
| `ui.materials` | Supply `ambient` and `bar`. The `exit` medium defaults to `ambient`. Expressions support `add`, `sub`, `mul`, `div` and `pair`. |
| `planar` | Supply `fields` and a `periodY` mapping. The 2D template defaults to rectangles. Normalize a circle's diameter to the smaller period. |
| `channels` | For vector plugins, the `inputMode` and `outputMode` enums must match the names and order in `channels` exactly. |
| `ui.launcher` | Optional fields include `family`, `label` and `hint`. With `demoOnly` set to true, the plugin appears only in the wave model selector. The automated launcher check does not cover this case. |

## Validate the physics

Compare against an independently solvable limit, then check convergence with increasing spatial order. For the two-channel template, use a fully filled layer of thickness L = 0.021 m, wave speed c = 100 m/s and cutoff frequency fc = 800 Hz. Illuminate at normal incidence in channel A. Test 600, 1000 and 1250 Hz. Define `k = 2πf/c` and `q² = k²[1 − (fc/f)²]`.

```text
t_free = exp(-i k L)
t_cut  = 1 / [cos(qL) + i (q/k + k/q) sin(qL)/2]
t_A    = (t_free + t_cut)/2
t_B    = (t_free - t_cut)/2
```

Use hyperbolic functions below cutoff. Check the real and imaginary parts of both t_A and t_B. Total T sums transmitted flux fractions over all propagating orders and channels. The T and phase for a single order refer to the selected output channel. The template tests also cover oblique incidence, patterned layers and swapping input channels. Supply an analytical solution or independent reference data for each new physical model.

## Troubleshooting

| Symptom | Checks |
| --- | --- |
| Missing launcher entry | Check filenames, the companion operator, duplicate `ui.name` values, conflicting `ui.group` identifiers, `demoOnly` and discovery warnings. |
| Only the 1D entry appears | Check `planar.periodY`, `planar.fields` and the 2D constraints on `direct`. |
| Task creation succeeds but the solver fails | Modules load at solve time. Check the exported `id`, function names, material keys, port basis invertibility and matrix lengths. |
| Existing menu entries change | Check for duplicate `ui.name` values and launcher labels. Sorting does not change the built-in default wave model. |
| Missing open channels | Increase the truncation order to include all propagating port orders. Handle grazing incidence separately. |
| Flux is conserved but phase is unstable | Increase Fourier orders, fix the phase reference plane and exclude phase comparisons at zero amplitude. |

See the [scalar interface](SCALAR_PLUGINS.md), [vector interface](VECTOR_PLUGINS.md) and [plugin regression tests](../tests/plugin-templates.test.mjs).

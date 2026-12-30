# FullMeta RCWA 3.0.3

Model optical and acoustic diffraction in one or two periodic directions. Use a dedicated optical or acoustic profile for existing tasks. Choose a shared wave profile to reuse spectral sweeps, convergence studies and optimization across wave models.

[User guide](docs/README.md) · [Shared waves](scalar/README.md) · [Solver selection and convergence](docs/SOLVERS.md) | [Physics plugins](docs/PLUGIN_GUIDE.md)

| Profile | Use it for |
| --- | --- |
| Optical 1D or Optical 2D | Native wavelength studies, material libraries and diffraction analysis. Optical 1D remains the default. |
| Acoustic 1D or Acoustic 2D | Dedicated acoustic cells and contour models. |
| Scalar and Vector Waves 1D | Pressure, optical TE/TM, conical Maxwell, fluid, electron or elastic P-SV waves on a one-dimensional lattice. |
| Vector Waves 2D | Maxwell, fluid and scalar plugins on a rectangular lattice. |

**Numerical scope.** The shared Maxwell solver supports Full, Li, normal-vector factorization (NVF) and Mapped Fourier for aligned subwavelength rectangular cells at normal incidence. Metallic, high-contrast and resonant cells require separate convergence checks. The [713 nm example](examples/mapped-au-713/rcwa.json) uses the shared Vector Maxwell 2D worker. A stable total power can coexist with changing phase or individual diffraction orders.

## RCWA profiles

Keep `rcwa.method` and its sibling `.rcwa/` together in `collections/research/` in the FullMeta installation. In **Research**, select the destination folder in Explorer before choosing **Create Task** on the RCWA card. For local work, select **projects / RCWA** if present. Check the folder path in the dialog before creating the task.

Choose the physics, number of periodic axes and formulation in **Model profile**. Use **Layer stack** or **Pillar array** for wavelength studies in the optical editor and **Layered cell** for the acoustic editor. Choose a wave formulation for shared sweeps, convergence checks and optimization under **Study > Study settings**. For polarization conversion and Jones matrices, choose **Vector Maxwell**.

### Research workflow

| Tree section | What to do |
| --- | --- |
| Physics | Check the profile. In a shared wave task, choose Wave model and apply the change. |
| Geometry | Set periods and edit layers. Right-click the layer collection to add geometry. |
| Materials | Set the active medium or assign library materials. In acoustic unit cells, edit layer properties under Geometry. |
| Excitation | Set the incident wave and, for shared models, the wavelength, frequency or incident energy. |
| Solver | Set harmonic truncation and the available numerical formulation. |
| Study | Choose a sweep or study and configure its sampling. Optical wavelength studies use the existing compute controls. |
| Results | Inspect optical plots or open Power and diffraction for live results and CSV export. |

### Physical dimensions and incidence

Open **Geometry > Periodicity** or select a layer. Use **Physical dimensions** to enter lengths in nm, µm, mm or m. Press Enter or Tab to commit a value. The unit selector changes the input display only. Use the original fields below for normalized values and symbolic expressions.

- For shared wave models, widths are fractions of their respective periods. The circular diameter is relative to the smaller period and the layer thickness is relative to the X period. Editing periods preserves these ratios, so set the periods first.
- The optical layer editor converts literal widths, radii and thicknesses where available. An expression linked to a parameter stays under the original editor's control. Acoustic strip widths are relative to the transverse period. Dedicated acoustic layer depths are absolute.
- For shared models, selecting a layer shows its top view and the central section of the entire stack. The gold arrow shows the incident propagation direction. Positive inclination is measured from +z toward the azimuth measured from +x to +y. The 1D acoustic cell editor uses +x as the normal and +y as the transverse axis.
- Geometry and excitation views show the study inputs. Use **Results > Power and diffraction** to inspect the calculated response for a specific evaluation.

Controls follow the current selection. A single frequency hides the span. Order metrics reveal the target order. Optimization adds the goal and refinement rounds. For multiple axes, apply the study type and open **Study variables**. If a circular pillar still has a saved Y fill axis, change that axis before starting a multi-variable study. Returning to a rectangle restores the previous Y fill.

The tree organizes views of existing JSON objects. A saved task still uses its original fields.

The launcher reads the wave catalog and uses optional UI labels and hints from each scenario. Entries with `ui.launcher.demoOnly` remain accessible in the wave editor. The shortcuts below map to six stored profiles.

| Model profile | Scenario ID | Declaration | Solver |
| --- | --- | --- | --- |
| Acoustic 1D | acoustic-1d | acoustic1d.json | Pressure worker, one periodic axis |
| Acoustic 2D | acoustic-2d | acoustic2d.json | Pressure worker, two periodic axes |
| Optical 1D | optical-1d | optical1d.json | Native optical RCWA, grating |
| Optical 2D | optical-2d | optical2d.json | Native optical RCWA, vector diffraction |
| Scalar and Vector Waves 1D | scalar-1d | scalar1d.json | Shared scalar and vector propagation |
| Vector Waves 2D | vector-2d | vector2d.json | Shared Maxwell, fluid and scalar propagation for pillar arrays |

The **Scalar and Vector Waves 1D** and **Vector Waves 2D** profiles use the shared [wave engine](scalar/README.md).

The registry in [rcwa-rust/src/scenarios](rcwa-rust/src/scenarios/registry.json) supplies the order and default profile. The dimension counts periodic axes. Each new task stores `application` as `rcwa` and identifies its scenario using `scenario.profileId`, `scenario.physics` and `scenario.dimension`. Legacy optical tasks are identified from their geometry. Existing standalone acoustic documents require migration to the RCWA identity and schema reference. Keep the original input as a backup.

The declaration contains the optical and acoustic model schemas. The two optical profiles share one model schema. The scenario files supply editor settings or optical starter parameters. The package selects a per-document schema without changing the shared editor. The pressure solvers run in browser workers. The optical solver uses the existing native operation registry.

Run the test suite from this folder with Node 24 on Windows using `node --import ./tests/resolve.mjs --test tests/*.test.mjs acoustic/*/numerics.test.mjs`. The Windows package includes the native solver. When working from source, build the runtime first. With a running local kernel, use `python tests/http_smoke.py 9876` and substitute your actual port.

## Optical models

RCWA calculates diffraction from one-dimensional gratings and two-dimensional periodic structures. See the [user guide](docs/README.md) for model settings and results.

## Reproducible examples

The [dielectric pillar](examples/tio2-pillar/rcwa.json) and [gold nanobrick](examples/gold-nanobrick/rcwa.json) are self-contained editor models. To open one, copy its JSON into a new project folder as `rcwa-document.task` and open that copy in Research. Leave the packaged originals unchanged. See the [unit-cell guide](scalar/README.md#vector-maxwell-unit-cell-checks) for parameters, reference values and limitations.

With Node.js 24 and the packaged native solver available, run these commands inside this directory.

~~~sh
node scalar/demo.mjs
node --import ./tests/resolve.mjs --test tests/planar.test.mjs
~~~

## Run the solver

Use a [portable FullMeta build](https://github.com/gbaswfm2021/FullMeta/releases) containing this revision of the method. Earlier releases may lack the shared wave profiles. Extract the whole archive and start FullMeta.exe on Windows or ./fullmeta on Linux. The solver uses shared libraries next to its executable. Keep these files together.

## Contribute

Work in a fork of the public FullMeta repository. The [RCWA method](../rcwa.method) and this folder belong together. See [contribution instructions](../../../CONTRIBUTING.md).

From the repository root with Rust installed, run the solver tests with

```sh
cargo test --locked --release --manifest-path collections/research/.rcwa/rcwa-rust/Cargo.toml
```

The [packaging workflow](../../../.github/workflows/rcwa.yml) builds both x64 distributions, places the shared libraries alongside the engine and checks operation discovery.

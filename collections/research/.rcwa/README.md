# FullMeta RCWA

## Four scenarios in one method

Keep `rcwa.method` and its sibling `.rcwa/` together in `collections/research/` on FullMeta 3.0.1. Select **collections → research → RCWA → Create Task**. The original workspace displays methods in their owning folder.

| Model profile | Scenario ID | Declaration | Solver |
| --- | --- | --- | --- |
| Acoustic 1D | acoustic-1d | acoustic1d.json | Pressure worker, one periodic axis |
| Acoustic 2D | acoustic-2d | acoustic2d.json | Pressure worker, two periodic axes |
| Optical 1D | optical-1d | optical1d.json | Native optical RCWA, grating |
| Optical 2D | optical-2d | optical2d.json | Native optical RCWA, vector diffraction |

The registry in [rcwa-rust/src/scenarios](rcwa-rust/src/scenarios/registry.json) supplies the order and default profile. The dimension counts periodic axes. Each new task stores `application` as `rcwa` and identifies its scenario using `scenario.profileId`, `scenario.physics` and `scenario.dimension`. Legacy optical tasks are identified from their geometry. Existing standalone acoustic documents require migration to the RCWA identity and schema reference. Keep the original input as a backup.

The declaration contains the optical and acoustic model schemas. The two optical profiles share one model schema. The scenario files supply editor settings or optical starter parameters. The package selects a per-document schema without changing the shared editor. The pressure solvers run in browser workers. The optical solver uses the existing native operation registry.

Run the test suite from this folder with Node 24 on Windows using `node --import ./tests/resolve.mjs --test tests/*.test.mjs acoustic/*/numerics.test.mjs`. Optical solver smoke tests use the bundled Windows executable.

## Optical models

RCWA calculates diffraction from one-dimensional gratings and two-dimensional periodic structures. See the [user guide](docs/README.md) for model settings and results.

## Run the solver

Download a [portable FullMeta release](https://github.com/gbaswfm2021/FullMeta/releases) that includes RCWA (3.0.1 or later). Extract the whole archive and start FullMeta.exe on Windows or ./fullmeta on Linux. The solver uses shared libraries next to its executable. Keep these files together.

## Contribute

Work in a fork of the public FullMeta repository. The [RCWA method](../rcwa.method) and this folder belong together. See [contribution instructions](../../../CONTRIBUTING.md).

From the repository root with Rust installed, run the solver tests with

```sh
cargo test --locked --release --manifest-path collections/research/.rcwa/rcwa-rust/Cargo.toml
```

The [packaging workflow](../../../.github/workflows/rcwa.yml) builds both x64 distributions, places the shared libraries alongside the engine and checks operation discovery.

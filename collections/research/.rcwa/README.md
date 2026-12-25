# FullMeta RCWA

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

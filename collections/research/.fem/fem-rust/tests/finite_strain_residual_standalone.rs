//! Isolated tests for the unregistered residual-only finite-strain primitive.
//! No FullMeta Study route is opened by this harness.
#[path = "../src/simplex.rs"]
mod simplex;
#[path = "../src/finite_strain_tetra.rs"]
mod finite_strain_tetra;
mod nonlinear_step {
    use std::collections::BTreeMap;
    pub(crate) struct Sample {
        pub(crate) residual: Vec<f64>,
        pub(crate) jacobian: Vec<BTreeMap<usize, f64>>,
    }
}
#[path = "../src/finite_strain_assembly.rs"]
mod finite_strain_assembly;
#[path = "../src/finite_strain_residual.rs"]
mod finite_strain_residual;

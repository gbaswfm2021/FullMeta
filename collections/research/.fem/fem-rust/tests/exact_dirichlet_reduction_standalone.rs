//! Standalone exact-constraint reduction unit tests; no Study route.
mod nonlinear_step {
    use std::collections::BTreeMap;
    pub(crate) struct Sample {
        pub(crate) residual: Vec<f64>,
        pub(crate) jacobian: Vec<BTreeMap<usize, f64>>,
    }
}
#[path = "../src/exact_dirichlet_reduction.rs"]
mod exact_dirichlet_reduction;

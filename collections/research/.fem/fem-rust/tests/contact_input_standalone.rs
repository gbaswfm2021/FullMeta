//! Isolated prepared contact input tests, not a registered Study.
#[path = "../src/quadrature.rs"] mod quadrature;
include!("../src/simplex_rules.rs");
#[path = "../src/finite_strain_tetra.rs"]
mod finite_strain_tetra;
#[path = "../src/simplex.rs"]
mod simplex;
#[path = "../src/simplex_topology.rs"]
mod simplex_topology;
mod nonlinear_step {
    use std::collections::BTreeMap;
    pub(crate) struct Sample {
        pub(crate) residual: Vec<f64>,
        pub(crate) jacobian: Vec<BTreeMap<usize, f64>>,
    }
}
#[path = "../src/contact_input.rs"]
mod contact_input;
#[path = "../src/finite_strain_assembly.rs"]
mod finite_strain_assembly;
#[path = "../src/finite_strain_contact.rs"]
mod finite_strain_contact;
#[path = "../src/finite_strain_residual.rs"]
mod finite_strain_residual;
#[path = "../src/model_bindings.rs"]
mod model_bindings;
#[path = "../src/rigid_sphere_contact.rs"]
mod rigid_sphere_contact;
#[path = "../src/rigid_sphere_contact_assembly.rs"]
mod rigid_sphere_contact_assembly;

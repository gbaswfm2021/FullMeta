#![cfg(all(live_newton_api, real_backend))]
#[path = "../src/contact_continuation.rs"]
mod contact_continuation;
#[path = "../src/contact_input.rs"]
mod contact_input;
#[path = "../src/exact_dirichlet_reduction.rs"]
mod exact_dirichlet_reduction;
#[path = "../src/finite_strain_assembly.rs"]
mod finite_strain_assembly;
#[path = "../src/finite_strain_contact.rs"]
mod finite_strain_contact;
#[path = "../src/finite_strain_residual.rs"]
mod finite_strain_residual;
#[path = "../src/finite_strain_tetra.rs"]
mod finite_strain_tetra;
#[path = "../src/model_bindings.rs"]
mod model_bindings;
#[path = "../target/latest_newton_snapshot.rs"]
mod nonlinear_step;
#[path = "../src/rigid_sphere_contact.rs"]
mod rigid_sphere_contact;
#[path = "../src/rigid_sphere_contact_assembly.rs"]
mod rigid_sphere_contact_assembly;
#[path = "../src/simplex.rs"]
mod simplex;
#[path = "../src/simplex_topology.rs"]
mod simplex_topology;
#[path = "../src/solver_common.rs"]
mod solver_common;
mod assembler {
    #[derive(Default)]
    pub(crate) struct SparseAssemblyWorkspace;
}
fn main() {
    use finite_strain_tetra::IsotropicMaterial;
    use nonlinear_step::Options;
    use rigid_sphere_contact::{RigidIndenter, SphereSurface};
    let nodes = [
        [-0.2, -0.2, 0.75],
        [0.2, -0.2, 0.75],
        [-0.2, 0.2, 0.75],
        [0., 0., 1.5],
    ];
    let cells = [[0, 1, 2, 3]];
    let materials = [IsotropicMaterial {
        young: 12.,
        poisson: 0.25,
    }];
    let model = serde_json::json!({"model":{"selections":[{"id":"face","entity":"boundary"}]}});
    let map = serde_json::json!({"schema":"fullmeta-mesh-map/6","dimension":3,"boundarySelections":[{"selectionId":"face","physicalTag":5}]});
    let data = serde_json::json!({"schema":"fullmeta-rigid-sphere-contact/1","units":{"length":"m","penalty":"N/m^3"},"selectionId":"face", "surface":{"type":"hemisphere","poleAxis":[0,0,1],"equatorToleranceM":0},"center0M":[0,0,-0.45],"centerIncrementM":[0,0,0.5],"radiusM":1,"penaltyNPerM3":12,"continuationFactors":[0.2,0.5,0.8,1]});
    let tol = simplex::DeterminantTolerance::Relative(1e-14);
    let contact = contact_input::prepare(
        &data,
        &model,
        &map,
        &nodes,
        &cells,
        &materials,
        &[([0, 1, 2], 5)],
        tol,
    )
    .unwrap();
    let fixed: Vec<_> = (0..12)
        .filter(|i| ![2, 5, 8].contains(i))
        .map(|i| (i, if i == 11 { -0.02 } else { 0. }))
        .collect();
    let mut reference: Option<Vec<Vec<f64>>> = None;
    for (backend, ordering) in [("faer", "default"), ("rivrs", "amd"), ("rivrs", "metis")] {
        let options = Options {
            absolute_tolerance: 1e-10,
            relative_tolerance: 1e-10,
            max_iterations: 60,
            armijo: 1e-4,
            minimum_step: 1. / 65536.,
            linear_tolerance: 1e-10,
            backend,
            ordering,
            threads: 1,
        };
        let solved = contact_continuation::solve(
            &nodes,
            &cells,
            &materials,
            &contact,
            &fixed,
            &[0.; 12],
            1.,
            tol,
            &options,
            &mut solver_common::SolverCache::default(),
        )
        .unwrap();
        assert_eq!(solved.len(), 4);
        assert_eq!(solved[0].active_quadrature_points, 0);
        assert!(solved[3].active_quadrature_points > 0);
        for s in &solved {
            assert!(
                (s.state[11] + 0.02).abs() < 1e-14
                    && s.max_free_residual < 1e-8
                    && s.minimum_det_f > 0.
            );
            for axis in 0..3 {
                let support: f64 = s
                    .support_reactions
                    .iter()
                    .filter(|(i, _)| i % 3 == axis)
                    .map(|(_, r)| r)
                    .sum();
                assert!((support - s.indenter_force[axis]).abs() < 1e-8);
            }
            if let Some(ref baseline) = reference {
                let i = solved.iter().position(|x| x.factor == s.factor).unwrap();
                for (a, b) in baseline[i].iter().zip(&s.state) {
                    assert!((a - b).abs() < 1e-8);
                }
            }
        }
        if reference.is_none() {
            reference = Some(solved.iter().map(|s| s.state.clone()).collect());
        }
        println!("validated contact continuation for {backend}/{ordering}");
    }
    let bad = contact_input::PreparedContact {
        faces: vec![],
        center0: [0.; 3],
        increment: [0.; 3],
        indenter: RigidIndenter {
            center: [0.; 3],
            radius: 1.,
            surface: SphereSurface::Full,
        },
        penalty: 12.,
        factors: vec![1.],
    };
    let options = Options {
        absolute_tolerance: 1e-10,
        relative_tolerance: 1e-10,
        max_iterations: 1,
        armijo: 1e-4,
        minimum_step: 1. / 65536.,
        linear_tolerance: 1e-10,
        backend: "faer",
        ordering: "default",
        threads: 1,
    };
    assert!(
        contact_continuation::solve(
            &nodes,
            &cells,
            &materials,
            &bad,
            &fixed,
            &[0.; 12],
            1.,
            tol,
            &options,
            &mut solver_common::SolverCache::default()
        )
        .is_err()
    );
    // The first position starts converged; the next deliberately exhausts Newton. No partial steps may be returned.
    assert!(
        contact_continuation::solve(
            &nodes,
            &cells,
            &materials,
            &contact,
            &fixed,
            &reference.as_ref().unwrap()[0],
            1.,
            tol,
            &options,
            &mut solver_common::SolverCache::default()
        )
        .is_err()
    );
    println!("validated rejection of no-contact and failed path");
}


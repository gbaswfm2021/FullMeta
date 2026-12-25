//! Run explicitly with `--cfg live_newton_api` and a fresh, verified copy of
//! the live nonlinear_step.rs at target/latest_newton_snapshot.rs. The dense
//! linear solver below is test-only; this is not a FullMeta Study route.
#![cfg(live_newton_api)]
#[path = "../src/finite_strain_assembly.rs"]
mod finite_strain_assembly;
#[path = "../src/finite_strain_contact.rs"]
mod finite_strain_contact;
#[path = "../src/finite_strain_residual.rs"]
mod finite_strain_residual;
#[path = "../src/finite_strain_tetra.rs"]
mod finite_strain_tetra;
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

#[cfg(not(real_backend))]
mod solver_common {
    use std::collections::BTreeMap;
    #[derive(Clone, Copy, Default)]
    pub(crate) struct C {
        pub(crate) re: f64,
        pub(crate) im: f64,
    }
    #[derive(Default)]
    pub(crate) struct SolverCache;
    /// Tiny partial-pivoted dense linear solver for this isolated test only.
    pub(crate) fn solve_linear_system(
        rows: &[BTreeMap<usize, C>],
        rhs: &[f64],
        _imag: &[f64],
        _tol: f64,
        _backend: &str,
        _ordering: &str,
        _threads: usize,
        _cache: &mut SolverCache,
    ) -> Result<(Vec<f64>, Vec<f64>, f64), String> {
        let n = rhs.len();
        let mut a = vec![vec![0.; n + 1]; n];
        for (i, row) in rows.iter().enumerate() {
            for (&j, v) in row {
                if v.im != 0. {
                    return Err("complex".into());
                }
                a[i][j] = v.re;
            }
            a[i][n] = rhs[i];
        }
        for k in 0..n {
            let p = (k..n)
                .max_by(|&i, &j| a[i][k].abs().total_cmp(&a[j][k].abs()))
                .unwrap();
            a.swap(k, p);
            if a[k][k].abs() < 1e-30 {
                return Err("singular".into());
            }
            for i in (k + 1)..n {
                let t = a[i][k] / a[k][k];
                for j in k..=n {
                    a[i][j] -= t * a[k][j];
                }
            }
        }
        let mut x = vec![0.; n];
        for i in (0..n).rev() {
            x[i] = (a[i][n] - (i + 1..n).map(|j| a[i][j] * x[j]).sum::<f64>()) / a[i][i];
        }
        Ok((x, vec![0.; n], 0.))
    }
}

#[cfg(real_backend)]
mod assembler {
    #[derive(Default)]
    pub(crate) struct SparseAssemblyWorkspace;
}
#[cfg(real_backend)]
#[path = "../src/solver_common.rs"]
mod solver_common;

fn translated_hemisphere_moves_free_face_nodes_and_balances_support(backend: &str, ordering: &str) {
    use finite_strain_contact::ContactSystem;
    use finite_strain_tetra::IsotropicMaterial;
    use nonlinear_step::{AssemblyMode, Options, VariableTransform};
    use rigid_sphere_contact::{RigidIndenter, SphereSurface, TangentMode};
    use simplex::DeterminantTolerance;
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
    let faces = [[0, 1, 2]];
    let system = ContactSystem::prepare(
        &nodes,
        &cells,
        &materials,
        &faces,
        DeterminantTolerance::Relative(1e-14),
    )
    .unwrap();
    // Three independent face-z DOFs remain free; all other DOFs provide a
    // simple, explicitly synthetic support and remove rigid-body modes.
    let free = [2usize, 5, 8];
    let fixed: Vec<_> = (0..12).filter(|i| !free.contains(i)).collect();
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
    let scales = [1.; 12];
    let transforms = vec![VariableTransform::Identity; 12];
    let mut state = vec![0.; 12];
    let mut previous_force = 0.;
    let mut saw_contact = false;
    let mut residual_trials = 0;
    for center_z in [-0.35, -0.20, -0.05, 0.05] {
        let indenter = RigidIndenter {
            center: [0., 0., center_z],
            radius: 1.,
            surface: SphereSurface::Hemisphere {
                pole_axis: [0., 0., 1.],
                equator_tolerance: 0.,
            },
        };
        let solution = nonlinear_step::solve_transformed(
            &state,
            &scales,
            &transforms,
            |x, mode| {
                if mode == AssemblyMode::ResidualOnly {
                    residual_trials += 1;
                }
                let m = if mode == AssemblyMode::Full {
                    TangentMode::Full
                } else {
                    TangentMode::ResidualOnly
                };
                let mut sample = system.assemble(x, indenter, 12., m)?.sample;
                for &i in &fixed {
                    sample.residual[i] = x[i];
                    if !sample.jacobian.is_empty() {
                        sample.jacobian[i].clear();
                        sample.jacobian[i].insert(i, 1.);
                    }
                }
                Ok(sample)
            },
            |x| {
                finite_strain_assembly::orientation_preserving(
                    &nodes,
                    &cells,
                    x,
                    DeterminantTolerance::Relative(1e-14),
                )
                .unwrap_or(false)
            },
            &options,
            &mut solver_common::SolverCache::default(),
        )
        .unwrap();
        state = solution.state;
        let full = system
            .assemble(&state, indenter, 12., TangentMode::Full)
            .unwrap();
        assert!(free.iter().all(|&i| full.sample.residual[i].abs() < 1e-8));
        for axis in 0..3 {
            let support: f64 = fixed
                .iter()
                .filter(|&&i| i % 3 == axis)
                .map(|&i| full.sample.residual[i])
                .sum();
            assert!(
                (support - full.indenter_force[axis]).abs() < 1e-8,
                "support {support} vs indenter {}",
                full.indenter_force[axis]
            );
        }
        let force = -full.indenter_force[2];
        println!("center_z={center_z:.3} min_gap={:?} max_face_uz={:.9} indenter_load={force:.9} det_min={:.9}",
            full.minimum_sample_gap,
            free.iter().map(|&i| state[i]).fold(f64::NEG_INFINITY, f64::max),
            full.minimum_det_f);
        assert!(force + 1e-9 >= previous_force);
        if full.active_faces > 0 {
            saw_contact = true;
            assert!(force > 0.);
            assert!(free.iter().any(|&i| state[i] > 0.));
        }
        previous_force = force;
    }
    assert!(saw_contact && residual_trials > 0);
}

#[cfg(not(real_backend))]
#[test]
fn translated_hemisphere_test_dense() {
    translated_hemisphere_moves_free_face_nodes_and_balances_support("test-dense", "none");
}

#[cfg(real_backend)]
fn main() {
    for (backend, ordering) in [("faer", "default"), ("rivrs", "amd"), ("rivrs", "metis")] {
        println!("backend={backend} ordering={ordering}");
        translated_hemisphere_moves_free_face_nodes_and_balances_support(backend, ordering);
    }
}

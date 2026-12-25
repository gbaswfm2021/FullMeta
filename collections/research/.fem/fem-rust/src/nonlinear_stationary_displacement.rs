//! Shared, displacement-controlled stationary finite-strain primitive.
//!
//! This module is not a Study route. It assumes a stress-free reference,
//! zero external nodal loads, isotropic St Venant--Kirchhoff materials,
//! tetrahedra, and Dirichlet values ramped from zero by the same factor.
//! It has no contact, shell formulation, follower load, or arc-length control.

use crate::finite_strain_assembly::{assemble, orientation_preserving};
use crate::finite_strain_tetra::IsotropicMaterial;
use crate::nonlinear_step::{self, Iteration, Options, Sample};
use crate::simplex::DeterminantTolerance;
use crate::solver_common::SolverCache;
use std::collections::BTreeMap;

/// A constrained global DOF (`3 * node + component`) and its final value.
#[derive(Clone, Copy)]
pub(crate) struct PrescribedDisplacement {
    pub dof: usize,
    pub value: f64,
}

pub(crate) struct StationaryStep {
    pub factor: f64,
    pub state: Vec<f64>,
    /// Internal nodal force on constrained DOFs; zero on free DOFs.
    /// The equal and opposite force acts on the support.
    pub reactions: Vec<f64>,
    pub max_free_residual: f64,
    pub max_constraint_error: f64,
    pub energy: f64,
    pub min_det_f: f64,
    pub history: Vec<Iteration>,
}

/// Equilibrium at each increasing continuation factor, ending exactly at 1.
/// `force_scale` and `displacement_scale` must have matching physical units;
/// they scale free force equations and prescribed displacement equations
/// respectively, both in the Newton norm and its linearized system.
pub(crate) fn solve(
    nodes: &[[f64; 3]],
    elements: &[[usize; 4]],
    materials: &[IsotropicMaterial],
    prescribed: &[PrescribedDisplacement],
    factors: &[f64],
    force_scale: f64,
    displacement_scale: f64,
    determinant_tolerance: DeterminantTolerance,
    options: &Options<'_>,
    cache: &mut SolverCache,
) -> Result<Vec<StationaryStep>, String> {
    let n = nodes.len().checked_mul(3).ok_or("DOF count overflow")?;
    solve_with_assembly(n,prescribed,factors,force_scale,displacement_scale,options,cache,
        |state|assemble(nodes,elements,materials,state,determinant_tolerance),
        |state|orientation_preserving(nodes,elements,state,determinant_tolerance))
}

/// Same shared continuation and essential-constraint machinery as P1, with a
/// conservative cubic Bernstein orientation bound for straight P2 elements.
/// This is a development primitive and does not register a Study route.
pub(crate) fn solve_p2(
    nodes:&[[f64;3]], elements:&[[usize;10]], materials:&[IsotropicMaterial],
    prescribed:&[PrescribedDisplacement], factors:&[f64], force_scale:f64,
    displacement_scale:f64, determinant_tolerance:DeterminantTolerance,
    options:&Options<'_>, cache:&mut SolverCache,
) -> Result<Vec<StationaryStep>,String> {
    let n=nodes.len().checked_mul(3).ok_or("DOF count overflow")?;
    solve_with_assembly(n,prescribed,factors,force_scale,displacement_scale,options,cache,
        |state|crate::finite_strain_assembly_p2::assemble(nodes,elements,materials,state,determinant_tolerance),
        |state|Ok(crate::finite_strain_assembly_p2::determinant_lower_bound(nodes,elements,state,determinant_tolerance)?>0.))
}

fn solve_with_assembly<F,A>(
    n:usize, prescribed:&[PrescribedDisplacement], factors:&[f64], force_scale:f64,
    displacement_scale:f64, options:&Options<'_>, cache:&mut SolverCache,
    mut assemble_system:F, orientation:A,
) -> Result<Vec<StationaryStep>,String>
where F:FnMut(&[f64])->Result<crate::finite_strain_assembly::Assembly,String>,
      A:Fn(&[f64])->Result<bool,String>
{
    if prescribed.is_empty()
        || factors.is_empty()
        || !force_scale.is_finite()
        || force_scale <= 0.0
        || !displacement_scale.is_finite()
        || displacement_scale <= 0.0
        || factors
            .iter()
            .any(|f| !f.is_finite() || *f <= 0.0 || *f > 1.0)
        || factors.windows(2).any(|pair| pair[0] >= pair[1])
        || factors.last().copied() != Some(1.0)
    {
        return Err("Expected constraints, positive equation scales and increasing continuation factors ending at 1.".into());
    }
    let mut boundary = BTreeMap::new();
    for condition in prescribed {
        if condition.dof >= n || !condition.value.is_finite() {
            return Err("Invalid prescribed displacement DOF or value.".into());
        }
        if boundary.insert(condition.dof, condition.value).is_some() {
            return Err("Duplicate prescribed displacement DOF.".into());
        }
    }
    let mut state = vec![0.0; n];
    // Validate geometry, topology, material, and initial orientation before
    // the line search's necessarily boolean admissibility callback.
    assemble_system(&state)?;
    if !orientation(&state)? {
        return Err("Reference state is inverted.".into());
    }
    let mut scales = vec![force_scale; n];
    for &dof in boundary.keys() {
        scales[dof] = displacement_scale;
    }
    let mut result = Vec::with_capacity(factors.len());
    for &factor in factors {
        let solution = nonlinear_step::solve(
            &state,
            &scales,
            |candidate| {
                let mut sample: Sample = assemble_system(candidate)?.sample;
                for (&dof, &value) in &boundary {
                    sample.residual[dof] = candidate[dof] - factor * value;
                    sample.jacobian[dof].clear();
                    sample.jacobian[dof].insert(dof, 1.0);
                }
                Ok(sample)
            },
            |candidate| {
                orientation(candidate).unwrap_or(false)
            },
            options,
            cache,
        )
        .map_err(|error| format!("Continuation factor {factor}: {error}"))?;
        state = solution.state;
        let physical = assemble_system(&state)?;
        let mut reactions = vec![0.0; n];
        let mut max_free_residual = 0.0_f64;
        let mut max_constraint_error = 0.0_f64;
        for dof in 0..n {
            if let Some(&value) = boundary.get(&dof) {
                reactions[dof] = physical.sample.residual[dof];
                max_constraint_error =
                    max_constraint_error.max((state[dof] - factor * value).abs());
            } else {
                max_free_residual = max_free_residual.max(physical.sample.residual[dof].abs());
            }
        }
        result.push(StationaryStep {
            factor,
            state: state.clone(),
            reactions,
            max_free_residual,
            max_constraint_error,
            energy: physical.energy,
            min_det_f: physical.min_det_f,
            history: solution.history,
        });
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    const NODES: [[f64; 3]; 4] = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [0., 0., 1.]];
    const ELEMENTS: [[usize; 4]; 1] = [[0, 1, 2, 3]];
    const MATERIALS: [IsotropicMaterial; 1] = [IsotropicMaterial {
        young: 12.,
        poisson: 0.25,
    }];
    fn options() -> Options<'static> {
        Options {
            absolute_tolerance: 1e-11,
            relative_tolerance: 1e-10,
            max_iterations: 40,
            armijo: 1e-4,
            minimum_step: 1. / 65536.,
            linear_tolerance: 1e-11,
            backend: "faer",
            ordering: "amd",
            threads: 1,
        }
    }
    fn conditions(lift: f64) -> Vec<PrescribedDisplacement> {
        [0, 1, 2, 4, 5, 6, 8, 9, 10, 11]
            .into_iter()
            .map(|dof| PrescribedDisplacement {
                dof,
                value: if dof == 11 { lift } else { 0.0 },
            })
            .collect()
    }
    #[test]
    fn continuation_matches_uniaxial_nonlinear_solution_and_reactions() {
        let result = solve(
            &NODES,
            &ELEMENTS,
            &MATERIALS,
            &conditions(0.1),
            &[0.25, 0.5, 1.],
            1.,
            0.1,
            DeterminantTolerance::Relative(1e-14),
            &options(),
            &mut SolverCache::default(),
        )
        .unwrap();
        for step in result {
            let axial = 1. + 0.1 * step.factor;
            let e = (axial * axial - 1.) / 2.;
            let lateral = (1. - 0.5 * e).sqrt();
            let reaction = 12. * e * axial / 6.;
            assert!((step.state[3] - (lateral - 1.)).abs() < 1e-9);
            assert!((step.state[7] - (lateral - 1.)).abs() < 1e-9);
            assert!((step.reactions[11] - reaction).abs() < 1e-9);
            assert!((step.reactions[2] + reaction).abs() < 1e-9);
            assert!(step.max_free_residual < 1e-9 && step.max_constraint_error < 1e-10);
            assert!(step.min_det_f > 0. && step.energy > 0. && !step.history.is_empty());
        }
    }
    #[test]
    fn small_lift_recovers_linear_elastic_reaction() {
        let lift = 1e-6;
        let result = solve(
            &NODES,
            &ELEMENTS,
            &MATERIALS,
            &conditions(lift),
            &[1.],
            1.,
            lift,
            DeterminantTolerance::Relative(1e-14),
            &options(),
            &mut SolverCache::default(),
        )
        .unwrap();
        assert!((result[0].reactions[11] / (12. * lift / 6.) - 1.).abs() < 2e-6);
    }
    #[cfg(feature = "rivrs-backend")]
    #[test]
    fn rivrs_continuation_matches_faer_and_uniaxial_reaction() {
        let mut rivrs = options();
        rivrs.backend = "rivrs";
        rivrs.ordering = "amd";
        let run = |settings: &Options<'_>| {
            solve(
                &NODES,
                &ELEMENTS,
                &MATERIALS,
                &conditions(0.1),
                &[0.5, 1.],
                1.,
                0.1,
                DeterminantTolerance::Relative(1e-14),
                settings,
                &mut SolverCache::default(),
            )
            .unwrap()
        };
        let a = run(&options());
        for ordering in ["amd", "metis"] {
            rivrs.ordering = ordering;
            let b = run(&rivrs);
            for (faer, sparse) in a.iter().zip(&b) {
                for (left, right) in faer.state.iter().zip(&sparse.state) {
                    assert!((left - right).abs() < 1e-9);
                }
                assert!((faer.energy - sparse.energy).abs() < 1e-10);
                assert!((faer.reactions[11] - sparse.reactions[11]).abs() < 1e-9);
                let stretch = 1. + 0.1 * sparse.factor;
                let expected = 12. * (stretch * stretch - 1.) * stretch / 12.;
                assert!((sparse.reactions[11] - expected).abs() < 1e-9);
                assert!(sparse.max_free_residual < 1e-9 && sparse.max_constraint_error < 1e-10);
            }
        }
    }
    #[test]
    fn inversion_and_duplicate_constraints_are_rejected() {
        assert!(
            solve(
                &NODES,
                &ELEMENTS,
                &MATERIALS,
                &conditions(-1.1),
                &[1.],
                1.,
                1.,
                DeterminantTolerance::Relative(1e-14),
                &options(),
                &mut SolverCache::default()
            )
            .is_err()
        );
        let mut duplicate = conditions(0.1);
        duplicate.push(duplicate[0]);
        assert!(
            solve(
                &NODES,
                &ELEMENTS,
                &MATERIALS,
                &duplicate,
                &[1.],
                1.,
                1.,
                DeterminantTolerance::Relative(1e-14),
                &options(),
                &mut SolverCache::default()
            )
            .is_err()
        );
    }
}

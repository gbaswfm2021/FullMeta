//! Generic in-memory stationary nonlinear study on a prepared triangle mesh.
//!
//! The caller owns scenario declarations, unit-checked materials, mesh and
//! boundary selections, initial fields, scales, admissibility and output.
//! This module deliberately does not advertise a production Study route.

use crate::nonlinear_step::{self, AssemblyMode, Options, Solution};
use crate::nonlinear_volume::{self, NonlinearTriangleMesh, NonlinearVolumePlan};
use crate::solver_common::SolverCache;
use std::collections::HashMap;

pub(crate) type SurfaceInputs<'a> =
    dyn Fn(usize, usize, [f64; 3], [f64; 3]) -> Result<HashMap<String, f64>, String> + 'a;

pub(crate) struct Boundary<'a> {
    pub(crate) plan: &'a NonlinearVolumePlan,
    pub(crate) edges: &'a [([usize; 2], usize)],
    pub(crate) inputs: &'a SurfaceInputs<'a>,
}

/// Homogeneous normal constraints on two components at one node. One normal
/// leaves the tangent equation active; two independent normals constrain both.
pub(crate) struct NormalConstraint {
    pub(crate) dofs: [usize; 2],
    pub(crate) normals: Vec<[f64; 2]>,
}

fn apply_normal_constraints(
    system: &mut nonlinear_step::Sample,
    state: &[f64],
    constraints: &[NormalConstraint],
    prescribed: &[(usize, f64)],
) -> Result<(), String> {
    use std::collections::{BTreeMap, HashSet};
    let n = state.len();
    if !system.matches_state(n) {
        return Err("Normal constraints do not match the nonlinear system size.".into());
    }
    let full = system.mode() == AssemblyMode::Full;
    let fixed = prescribed
        .iter()
        .map(|entry| entry.0)
        .collect::<HashSet<_>>();
    let mut used = HashSet::new();
    let mut changes = Vec::with_capacity(constraints.len());
    for constraint in constraints {
        let [a, b] = constraint.dofs;
        if a >= n
            || b >= n
            || a == b
            || fixed.contains(&a)
            || fixed.contains(&b)
            || !used.insert(a)
            || !used.insert(b)
            || constraint.normals.is_empty()
            || !state[a].is_finite()
            || !state[b].is_finite()
        {
            return Err("Normal constraint has invalid, repeated or prescribed DOFs.".into());
        }
        let mut normals = Vec::with_capacity(constraint.normals.len());
        for &normal in &constraint.normals {
            let length = normal[0].hypot(normal[1]);
            if !length.is_finite() || length <= 0. {
                return Err("Normal constraint direction must be finite and nonzero.".into());
            }
            normals.push([normal[0] / length, normal[1] / length]);
        }
        let first = normals[0];
        let second = normals
            .iter()
            .copied()
            .skip(1)
            .find(|normal| (first[0] * normal[1] - first[1] * normal[0]).abs() > 1e-8);
        let normal_row = |normal: [f64; 2]| {
            if full {
                BTreeMap::from([(a, normal[0]), (b, normal[1])])
            } else {
                BTreeMap::new()
            }
        };
        let normal_value = |normal: [f64; 2]| normal[0] * state[a] + normal[1] * state[b];
        let row_a = normal_row(first);
        let value_a = normal_value(first);
        let (row_b, value_b) = if let Some(normal) = second {
            (normal_row(normal), normal_value(normal))
        } else {
            let tangent = [-first[1], first[0]];
            let mut row = BTreeMap::<usize, f64>::new();
            if full {
                for (&column, &value) in &system.jacobian[a] {
                    *row.entry(column).or_default() += tangent[0] * value;
                }
                for (&column, &value) in &system.jacobian[b] {
                    *row.entry(column).or_default() += tangent[1] * value;
                }
            }
            (
                row,
                tangent[0] * system.residual[a] + tangent[1] * system.residual[b],
            )
        };
        if !value_a.is_finite()
            || !value_b.is_finite()
            || row_a.values().chain(row_b.values()).any(|v| !v.is_finite())
        {
            return Err("Normal constraint produced a non-finite equation.".into());
        }
        changes.push((a, b, row_a, row_b, value_a, value_b));
    }
    for (a, b, row_a, row_b, value_a, value_b) in changes {
        system.residual[a] = value_a;
        system.residual[b] = value_b;
        if full {
            system.jacobian[a] = row_a;
            system.jacobian[b] = row_b;
        }
    }
    Ok(())
}

/// Assemble volume and selected boundary terms on every Newton evaluation,
/// then impose physical prescribed values as residual equations. A failed
/// assembly or unconverged nonlinear solve is returned as an error.
pub(crate) fn solve<F, A>(
    mesh: &NonlinearTriangleMesh,
    volume: &NonlinearVolumePlan,
    boundaries: &[Boundary<'_>],
    normals: &[NormalConstraint],
    prescribed: &[(usize, f64)],
    initial: &[f64],
    scales: &[f64],
    transforms: &[nonlinear_step::VariableTransform],
    mut volume_inputs: F,
    admissible: A,
    options: &Options<'_>,
    cache: &mut SolverCache,
) -> Result<Solution, String>
where
    F: FnMut(usize, usize, [f64; 3]) -> Result<HashMap<String, f64>, String>,
    A: FnMut(&[f64]) -> bool,
{
    if initial.len() != mesh.dof_count() {
        return Err("Nonlinear initial state does not match the prepared mesh.".into());
    }
    nonlinear_step::solve_transformed(
        initial,
        scales,
        transforms,
        |state, mode| {
            let mut system = mesh.assemble_with_mode(volume, state, mode, &mut volume_inputs)?;
            for boundary in boundaries {
                mesh.accumulate_boundary(
                    boundary.plan,
                    state,
                    boundary.edges,
                    |tag, material, point, normal| (boundary.inputs)(tag, material, point, normal),
                    &mut system,
                )?;
            }
            apply_normal_constraints(&mut system, state, normals, prescribed)?;
            nonlinear_volume::apply_essential(&mut system, state, prescribed)?;
            Ok(system)
        },
        admissible,
        options,
        cache,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn runs_a_declared_nonlinear_problem_with_physical_boundary_values() {
        // u=1+x+y solves -div((1+u^2) grad u) + 4u=0 on a square.
        let declaration = json!({"format":"fullmeta-nonlinear-volume/1", "dimension":2,
            "fields":[{"id":"u","components":1}],
            "bindings":[
                {"symbol":"u","field":"u","operator":"value","component":0},
                {"symbol":"ux","field":"u","operator":"gradient","component":0,"axis":0},
                {"symbol":"uy","field":"u","operator":"gradient","component":0,"axis":1}],
            "coefficients":{
                "a":{"add":[1,{"multiply":[{"symbol":"u"},{"symbol":"u"}]}]},
                "fx":{"multiply":[{"symbol":"a"},{"symbol":"ux"}]},
                "fy":{"multiply":[{"symbol":"a"},{"symbol":"uy"}]},
                "source":{"multiply":[4,{"symbol":"u"}]}},
            "terms":[{"field":"u","test":"gradient","sources":["fx","fy"]},
                     {"field":"u","test":"value","sources":["source"]}]});
        let plan = NonlinearVolumePlan::from_json(&declaration).unwrap();
        let nodes = [
            [0., 0., 0.],
            [1., 0., 0.],
            [1., 1., 0.],
            [0., 1., 0.],
            [0.5, 0.5, 0.],
        ];
        let cells = [
            ([0, 1, 4], 1),
            ([1, 2, 4], 1),
            ([2, 3, 4], 1),
            ([3, 0, 4], 1),
        ];
        let mesh =
            NonlinearTriangleMesh::prepare(&plan, &nodes, &cells, &json!({}), "standard").unwrap();
        let options = Options {
            absolute_tolerance: 1e-11,
            relative_tolerance: 1e-10,
            max_iterations: 25,
            armijo: 1e-4,
            minimum_step: 1. / 65536.,
            linear_tolerance: 1e-10,
            backend: "faer",
            ordering: "amd",
            threads: 1,
        };
        let exact = [1., 2., 3., 2., 2.];
        let prescribed = [(0, 1.), (1, 2.), (2, 3.), (3, 2.)];
        let solve_case = |constraints: &[(usize, f64)]| {
            solve(
                &mesh,
                &plan,
                &[],
                &[],
                constraints,
                &[1.1, 1.9, 2.8, 2.1, 1.2],
                &[1.; 5],
                &[nonlinear_step::VariableTransform::Identity; 5],
                |_, _, _| Ok(HashMap::new()),
                |x| x.iter().all(|v| *v > 0.),
                &options,
                &mut SolverCache::default(),
            )
        };
        let result = solve_case(&prescribed).unwrap();
        assert!(
            result
                .state
                .iter()
                .zip(exact)
                .all(|(a, b)| (a - b).abs() < 1e-9)
        );
        assert!(
            solve_case(&[(0, 1.), (0, 2.)])
                .unwrap_err()
                .contains("duplicated")
        );
    }

    #[test]
    fn projects_slip_equations_and_preserves_tangential_physics() {
        use std::collections::BTreeMap;
        let mut system = nonlinear_step::Sample {
            residual: vec![7., 7.],
            jacobian: vec![
                BTreeMap::from([(0, 2.), (1, 3.)]),
                BTreeMap::from([(0, 5.), (1, -1.)]),
            ],
        };
        let normals = [NormalConstraint {
            dofs: [0, 1],
            normals: vec![[0.6, 0.8]],
        }];
        apply_normal_constraints(&mut system, &[1., 2.], &normals, &[]).unwrap();
        assert!((system.residual[0] - 2.2).abs() < 1e-12);
        assert!((system.residual[1] + 1.4).abs() < 1e-12);
        assert!((system.jacobian[1][&0] - 1.4).abs() < 1e-12);
        assert!((system.jacobian[1][&1] + 3.).abs() < 1e-12);
        let mut corner = nonlinear_step::Sample {
            residual: vec![0.; 2],
            jacobian: vec![BTreeMap::new(); 2],
        };
        let normals = [NormalConstraint {
            dofs: [0, 1],
            normals: vec![[1., 0.], [0., 1.]],
        }];
        apply_normal_constraints(&mut corner, &[1., 2.], &normals, &[]).unwrap();
        assert_eq!(corner.residual, vec![1., 2.]);
        assert!(apply_normal_constraints(&mut corner, &[1., 2.], &normals, &[(0, 0.)]).is_err());
    }

    #[test]
    fn residual_only_matches_full_assembly_with_volume_and_boundary_terms() {
        let plan = NonlinearVolumePlan::from_json(&json!({
            "format":"fullmeta-nonlinear-volume/1","dimension":2,
            "fields":[{"id":"v","components":2},{"id":"s","components":1}],
            "bindings":[
                {"symbol":"u","field":"v","component":0,"operator":"value"},
                {"symbol":"s","field":"s","component":0,"operator":"value"},
                {"symbol":"sx","field":"s","component":0,"operator":"gradient","axis":0}],
            "coefficients":{
                "a":{"exp":[{"symbol":"s"}]},
                "f":{"divide":[{"multiply":[{"symbol":"a"},{"symbol":"u"}]},{"symbol":"forcing"}]},
                "g":{"add":[{"symbol":"sx"},{"symbol":"a"}]}},
            "terms":[{"field":"v","test":"value","sources":["f","g"]},
                     {"field":"s","test":"gradient","sources":["g","f"]}]
        }))
        .unwrap();
        let mesh = NonlinearTriangleMesh::prepare(
            &plan,
            &[[0., 0., 0.], [1., 0., 0.], [0., 1., 0.]],
            &[([0, 1, 2], 7)],
            &json!({"integrationMeasure":{"radiusCoordinate":"y"}}),
            "standard",
        )
        .unwrap();
        let state = [1., 2., 3., 4., -1., 1.5, -0.125, 0.25, 0.4];
        let slip = [NormalConstraint {
            dofs: [2, 3],
            normals: vec![[0.6, 0.8]],
        }];
        let prescribed = [(6, -0.5)];
        let evaluate = |mode| {
            let mut sample = mesh
                .assemble_with_mode(&plan, &state, mode, |_, _, _| {
                    Ok(HashMap::from([("forcing".into(), 2.)]))
                })
                .unwrap();
            let volume_only = sample.residual.clone();
            mesh.accumulate_boundary(
                &plan,
                &state,
                &[([1, 2], 9)],
                |_, _, _, normal| Ok(HashMap::from([("forcing".into(), normal[0] + 2.)])),
                &mut sample,
            )
            .unwrap();
            assert_ne!(sample.residual, volume_only);
            apply_normal_constraints(&mut sample, &state, &slip, &prescribed).unwrap();
            nonlinear_volume::apply_essential(&mut sample, &state, &prescribed).unwrap();
            sample
        };
        let full = evaluate(AssemblyMode::Full);
        let residual_only = evaluate(AssemblyMode::ResidualOnly);
        assert!(full.jacobian.iter().any(|row| !row.is_empty()));
        assert!(residual_only.jacobian.is_empty());
        assert_eq!(residual_only.residual[6], 0.375);
        assert!(
            full.residual
                .iter()
                .zip(residual_only.residual)
                .all(|(a, b)| a.to_bits() == b.to_bits())
        );
    }
}

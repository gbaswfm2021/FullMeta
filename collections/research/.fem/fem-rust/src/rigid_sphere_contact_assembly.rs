//! Sparse surface assembly for the standalone rigid-sphere contact kernel.
//!
//! This is not registered as a Study or connected to a mesh selector or
//! global mechanics residual. Before the hemisphere's strict equator check,
//! an axis-aligned bounding box of the *current* linear triangle is tested
//! against the rigid ball. A disjoint box proves the entire face is outside
//! the ball and may safely be skipped. Overlapping boxes are only candidates:
//! a candidate touching/crossing/behind the hemisphere equator is rejected by
//! the local kernel, rather than inventing base/rim contact. The test is
//! conservative and may reject some noncontacting faces with overlapping
//! boxes. No spatial acceleration tree, self-contact or friction is supplied.

use crate::rigid_sphere_contact::{self, RigidIndenter, TangentMode};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug)]
pub(crate) struct SurfaceAssembly {
    pub energy: f64,
    /// Interleaved xyz residual, `3 * node + component`.
    pub residual: Vec<f64>,
    /// Sparse row Jacobian for Full mode; absent for ResidualOnly.
    pub jacobian: Option<Vec<BTreeMap<usize, f64>>>,
    /// Physical force on the rigid indenter; surface force is its negative.
    pub indenter_force: [f64; 3],
    pub culled_faces: usize,
    pub evaluated_faces: usize,
    pub active_faces: usize,
    pub active_quadrature_points: usize,
    /// Minimum only over evaluated quadrature points; None if all culled.
    pub minimum_sample_gap: Option<f64>,
}

/// Returns true only if the current triangle's AABB is provably outside the
/// sphere with a small relative margin; borderline faces remain candidates.
pub(crate) fn disjoint_from_sphere<const N: usize>(
    current: [[f64; 3]; N],
    indenter: RigidIndenter,
) -> Result<bool, String> {
    let mut offset = [0.; 3];
    for axis in 0..3 {
        let minimum = current
            .iter()
            .map(|p| p[axis])
            .fold(f64::INFINITY, f64::min);
        let maximum = current
            .iter()
            .map(|p| p[axis])
            .fold(f64::NEG_INFINITY, f64::max);
        offset[axis] = if indenter.center[axis] < minimum {
            minimum - indenter.center[axis]
        } else if indenter.center[axis] > maximum {
            indenter.center[axis] - maximum
        } else {
            0.
        };
    }
    let distance = offset[0].hypot(offset[1]).hypot(offset[2]);
    if !distance.is_finite() {
        return Err("Contact bounding-box distance is non-finite.".into());
    }
    Ok(distance - indenter.radius > 1e-12 * indenter.radius)
}

/// Assemble selected P1 faces with one fixed indenter and a uniform penalty.
/// Invalid data fail without modifying caller state. Inactive faces may be
/// culled; geometry and obstacle validity are still checked for every input.
pub(crate) fn assemble(
    nodes: &[[f64; 3]],
    faces: &[[usize; 3]],
    state: &[f64],
    indenter: RigidIndenter,
    penalty: f64,
    mode: TangentMode,
) -> Result<SurfaceAssembly, String> {
    assemble_with_integration(nodes, faces, state, indenter, penalty, mode, None)
}

pub(crate) fn assemble_with_integration(
    nodes: &[[f64; 3]],
    faces: &[[usize; 3]],
    state: &[f64],
    indenter: RigidIndenter,
    penalty: f64,
    mode: TangentMode,
    integration: Option<crate::quadrature::TriangleFaceIntegration>,
) -> Result<SurfaceAssembly, String> {
    rigid_sphere_contact::validate_indenter(indenter, penalty)?;
    let n = nodes
        .len()
        .checked_mul(3)
        .ok_or("Contact DOF count overflow.")?;
    if nodes.is_empty()
        || faces.is_empty()
        || state.len() != n
        || nodes
            .iter()
            .flatten()
            .chain(state.iter())
            .any(|v| !v.is_finite())
    {
        return Err(
            "Contact surface requires finite nodes, faces, and three displacements per node."
                .into(),
        );
    }
    let mut out = SurfaceAssembly {
        energy: 0.,
        residual: vec![0.; n],
        jacobian: match mode {
            TangentMode::Full => Some(vec![BTreeMap::new(); n]),
            TangentMode::ResidualOnly => None,
        },
        indenter_force: [0.; 3],
        culled_faces: 0,
        evaluated_faces: 0,
        active_faces: 0,
        active_quadrature_points: 0,
        minimum_sample_gap: None,
    };
    let mut unique = BTreeSet::new();
    for (index, &face) in faces.iter().enumerate() {
        let mut key = face;
        key.sort_unstable();
        if key[2] >= nodes.len() || key.windows(2).any(|pair| pair[0] == pair[1]) {
            return Err(format!(
                "Contact face {index} has repeated or out-of-range nodes."
            ));
        }
        if !unique.insert(key) {
            return Err(format!("Contact face {index} duplicates another face."));
        }
        let reference = face.map(|node| nodes[node]);
        rigid_sphere_contact::reference_face_area(reference)
            .map_err(|error| format!("Contact face {index}: {error}"))?;
        let displacement =
            face.map(|node| [state[3 * node], state[3 * node + 1], state[3 * node + 2]]);
        let current: [[f64; 3]; 3] =
            std::array::from_fn(|a| std::array::from_fn(|i| reference[a][i] + displacement[a][i]));
        if current.iter().flatten().any(|v| !v.is_finite()) {
            return Err(format!(
                "Contact face {index} has non-finite current coordinates."
            ));
        }
        if disjoint_from_sphere(current, indenter)? {
            out.culled_faces += 1;
            continue;
        }
        let local = rigid_sphere_contact::evaluate_with_integration(
            reference,
            displacement,
            indenter,
            penalty,
            mode,
            integration,
        )
        .map_err(|error| format!("Contact face {index}: {error}"))?;
        out.evaluated_faces += 1;
        out.active_quadrature_points += local.active_quadrature_points;
        if local.active_quadrature_points > 0 {
            out.active_faces += 1;
        }
        out.minimum_sample_gap = Some(
            out.minimum_sample_gap
                .map_or(local.minimum_sample_gap, |g| {
                    g.min(local.minimum_sample_gap)
                }),
        );
        out.energy += local.energy;
        for a in 0..3 {
            for i in 0..3 {
                let row = 3 * face[a] + i;
                out.residual[row] += local.residual[a][i];
                if let Some(jacobian) = out.jacobian.as_mut() {
                    let tangent = local
                        .tangent
                        .as_ref()
                        .ok_or("Full contact evaluation omitted its tangent.")?;
                    for b in 0..3 {
                        for j in 0..3 {
                            let value = tangent[a][i][b][j];
                            if value != 0. {
                                *jacobian[row].entry(3 * face[b] + j).or_default() += value;
                            }
                        }
                    }
                }
            }
        }
    }
    out.indenter_force =
        std::array::from_fn(|i| (0..nodes.len()).map(|a| out.residual[3 * a + i]).sum());
    if !out.energy.is_finite()
        || out
            .residual
            .iter()
            .chain(out.indenter_force.iter())
            .any(|v| !v.is_finite())
        || out
            .jacobian
            .as_ref()
            .is_some_and(|j| j.iter().any(|row| row.values().any(|v| !v.is_finite())))
    {
        return Err("Assembled contact energy, residual or Jacobian is non-finite.".into());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rigid_sphere_contact::SphereSurface;
    const NODES: [[f64; 3]; 4] = [
        [-0.2, -0.2, 0.75],
        [0.2, -0.2, 0.75],
        [0.2, 0.2, 0.75],
        [-0.2, 0.2, 0.75],
    ];
    const FACES: [[usize; 3]; 2] = [[0, 1, 2], [0, 2, 3]];
    const OBSTACLE: RigidIndenter = RigidIndenter {
        center: [0.; 3],
        radius: 1.,
        surface: SphereSurface::Full,
    };
    fn eval(state: &[f64], mode: TangentMode) -> SurfaceAssembly {
        assemble(&NODES, &FACES, state, OBSTACLE, 12., mode).unwrap()
    }
    fn near(a: f64, b: f64, tol: f64) {
        assert!(
            (a - b).abs() <= tol * (1. + a.abs().max(b.abs())),
            "{a} != {b}"
        );
    }

    #[test]
    fn shared_node_residual_and_sparse_tangent_match_energy_and_finite_differences() {
        let state = [
            0.01, -0.01, 0.01, -0.01, 0.01, -0.01, 0.01, 0.01, 0.02, -0.01, -0.01, 0.01,
        ];
        let out = eval(&state, TangentMode::Full);
        assert_eq!(out.active_faces, 2);
        assert_eq!(out.culled_faces, 0);
        let residual_only = eval(&state, TangentMode::ResidualOnly);
        assert!(residual_only.jacobian.is_none());
        assert_eq!(out.energy, residual_only.energy);
        assert_eq!(out.residual, residual_only.residual);
        let jac = out.jacobian.as_ref().unwrap();
        let h = 1e-6;
        for col in 0..state.len() {
            let mut p = state;
            let mut m = state;
            p[col] += h;
            m[col] -= h;
            let plus = eval(&p, TangentMode::ResidualOnly);
            let minus = eval(&m, TangentMode::ResidualOnly);
            assert!(plus.jacobian.is_none());
            near(
                (plus.energy - minus.energy) / (2. * h),
                out.residual[col],
                2e-9,
            );
            for row in 0..state.len() {
                let value = jac[row].get(&col).copied().unwrap_or(0.);
                near(
                    (plus.residual[row] - minus.residual[row]) / (2. * h),
                    value,
                    2e-9,
                );
                near(value, jac[col].get(&row).copied().unwrap_or(0.), 1e-13);
            }
        }
        for i in 0..3 {
            near(
                out.indenter_force[i],
                (0..4).map(|a| out.residual[3 * a + i]).sum(),
                1e-14,
            );
            let mut center_plus = OBSTACLE.center;
            let mut center_minus = OBSTACLE.center;
            center_plus[i] += h;
            center_minus[i] -= h;
            let plus = assemble(
                &NODES,
                &FACES,
                &state,
                RigidIndenter {
                    center: center_plus,
                    ..OBSTACLE
                },
                12.,
                TangentMode::ResidualOnly,
            )
            .unwrap();
            let minus = assemble(
                &NODES,
                &FACES,
                &state,
                RigidIndenter {
                    center: center_minus,
                    ..OBSTACLE
                },
                12.,
                TangentMode::ResidualOnly,
            )
            .unwrap();
            near(
                -(plus.energy - minus.energy) / (2. * h),
                out.indenter_force[i],
                2e-9,
            );
        }
    }

    #[test]
    fn distant_faces_behind_hemisphere_are_safely_culled_but_rim_crossings_reject() {
        let indenter = RigidIndenter {
            surface: SphereSurface::Hemisphere {
                pole_axis: [0., 0., 1.],
                equator_tolerance: 0.,
            },
            ..OBSTACLE
        };
        let far = [[3., 0., -0.2], [4., 0., -0.2], [3., 1., -0.2]];
        let out = assemble(
            &far,
            &[[0, 1, 2]],
            &[0.; 9],
            indenter,
            12.,
            TangentMode::Full,
        )
        .unwrap();
        assert_eq!(out.culled_faces, 1);
        assert_eq!(out.evaluated_faces, 0);
        assert_eq!(out.minimum_sample_gap, None);
        assert_eq!(out.energy, 0.);
        assert!(out.residual.iter().all(|v| *v == 0.));
        let crossing = [[-0.2, 0., -0.1], [0.2, 0., 0.1], [0., 0.2, 0.1]];
        assert!(assemble(
            &crossing,
            &[[0, 1, 2]],
            &[0.; 9],
            indenter,
            12.,
            TangentMode::Full
        )
        .unwrap_err()
        .contains("equator"));
    }

    #[test]
    fn winding_does_not_change_sphere_normals_or_force() {
        let state = [0.; 12];
        let original = eval(&state, TangentMode::Full);
        let flipped = assemble(
            &NODES,
            &[[2, 1, 0], [3, 2, 0]],
            &state,
            OBSTACLE,
            12.,
            TangentMode::Full,
        )
        .unwrap();
        near(original.energy, flipped.energy, 1e-13);
        for i in 0..state.len() {
            near(original.residual[i], flipped.residual[i], 1e-13);
        }
        for i in 0..3 {
            near(original.indenter_force[i], flipped.indenter_force[i], 1e-13);
        }
    }

    #[test]
    fn rejects_bad_geometry_topology_and_indenter_even_for_culled_faces() {
        let far = [[3., 0., -0.2], [4., 0., -0.2], [3., 1., -0.2]];
        assert!(assemble(
            &far,
            &[[0, 1, 2]],
            &[0.; 9],
            RigidIndenter {
                radius: 0.,
                ..OBSTACLE
            },
            12.,
            TangentMode::Full
        )
        .is_err());
        let invalid_cap = RigidIndenter {
            surface: SphereSurface::Hemisphere {
                pole_axis: [0.; 3],
                equator_tolerance: 0.,
            },
            ..OBSTACLE
        };
        assert!(assemble(
            &far,
            &[[0, 1, 2]],
            &[0.; 9],
            invalid_cap,
            12.,
            TangentMode::Full
        )
        .is_err());
        assert!(assemble(
            &far,
            &[[0, 1, 2]],
            &[0.; 9],
            OBSTACLE,
            0.,
            TangentMode::Full
        )
        .is_err());
        assert!(assemble(
            &NODES,
            &[[0, 1, 2], [2, 1, 0]],
            &[0.; 12],
            OBSTACLE,
            12.,
            TangentMode::Full
        )
        .is_err());
        assert!(assemble(
            &NODES,
            &[[0, 1, 9]],
            &[0.; 12],
            OBSTACLE,
            12.,
            TangentMode::Full
        )
        .is_err());
        let flat = [[3., 0., 0.], [4., 0., 0.], [5., 0., 0.]];
        assert!(assemble(
            &flat,
            &[[0, 1, 2]],
            &[0.; 9],
            OBSTACLE,
            12.,
            TangentMode::Full
        )
        .is_err());
    }
}

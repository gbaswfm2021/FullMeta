//! Frictionless penalty contact between one P1 reference triangle and a rigid
//! sphere, or the spherical side of an explicitly oriented hemisphere.
//!
//! This scenario-neutral local kernel is not registered, assembled globally,
//! or connected to a FullMeta Study. Coordinates are in metres. For reference
//! area `dA0`, penalty `k` in N/m^3, position `x = sum_a N_a (X_a + u_a)`,
//! fixed indenter center `c`, radius `R`, and gap `g = |x-c| - R`, it uses
//!
//! `Pi_c = integral(0.5*k*min(g,0)^2 dA0)`.
//!
//! On the active branch `g < 0`, `n = (x-c)/|x-c|`, the nodal residual is
//! `R_ai = integral(k*g*N_a*n_i dA0)` and its displacement tangent is
//! `K_ai,bj = integral(k*N_a*N_b*(n_i*n_j + g/|x-c|*(delta_ij-n_i*n_j)) dA0)`.
//! The external force on the deformable surface is `-R`; the equal and
//! opposite physical force on the indenter is `sum_a R_a`. At exactly zero
//! gap the inactive tangent is selected; the classical tangent is not unique.
//!
//! The area is measured on the original triangle, so its weights are fixed as
//! displacement changes. Three equal-weight barycentric points integrate
//! quadratics exactly but NOT the nonlinear sphere gap or a changing active
//! set. An optional shared triangle rule with equal-area subdivision improves
//! sampling without adding face nodes. Point sampling can still miss contact
//! between quadrature points; mesh and quadrature convergence are required.
//! Hemisphere support covers only the
//! spherical side: every current face vertex must be strictly on its pole side
//! of the equator (outside the stated tolerance). Other faces are rejected,
//! not silently treated as full-sphere, rim or base contact. There is no
//! friction, broad-phase search, self-contact, contact-surface selection,
//! obstacle rotation/translation driver, shell mechanics or Study wiring.

#[derive(Clone, Copy, Debug)]
pub(crate) enum SphereSurface {
    /// Entire spherical surface; positive gap is outside the rigid ball.
    Full,
    /// Only the spherical side facing `pole_axis`; no flat base or rim.
    /// Face vertices with axial distance <= `equator_tolerance` are rejected.
    Hemisphere {
        pole_axis: [f64; 3],
        equator_tolerance: f64,
    },
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct RigidIndenter {
    pub center: [f64; 3],
    pub radius: f64,
    pub surface: SphereSurface,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum TangentMode {
    ResidualOnly,
    Full,
}

#[derive(Debug)]
pub(crate) struct ContactResponse {
    /// Contact penalty energy in N m.
    pub energy: f64,
    /// Derivative of energy w.r.t. the deformable nodal displacements.
    pub residual: [[f64; 3]; 3],
    /// `tangent[a][i][b][j] = d residual[a][i] / d displacement[b][j]`.
    pub tangent: Option<[[[[f64; 3]; 3]; 3]; 3]>,
    /// Physical force on the rigid indenter, opposite to that on the surface.
    pub indenter_force: [f64; 3],
    pub active_quadrature_points: usize,
    /// Minimum signed gap among configured integration points, not the face.
    pub minimum_sample_gap: f64,
}

fn sub(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    std::array::from_fn(|i| a[i] - b[i])
}

fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    (0..3).map(|i| a[i] * b[i]).sum()
}

fn norm(a: [f64; 3]) -> f64 {
    a[0].hypot(a[1]).hypot(a[2])
}

/// Shared pointwise sphere penalty law; caller supplies integration weights
/// and finite element shape functions. Gap zero uses the inactive branch.
pub(crate) struct ContactPoint {
    pub gap: f64,
    pub energy_density: f64,
    pub residual: [f64; 3],
    pub tangent: [[f64; 3]; 3],
}
pub(crate) fn point_response(
    point: [f64; 3],
    indenter: RigidIndenter,
    penalty: f64,
) -> Result<ContactPoint, String> {
    let offset = sub(point, indenter.center);
    let distance = norm(offset);
    if !distance.is_finite() || distance <= 1e-12 * indenter.radius {
        return Err(
            "Contact sphere normal is undefined or ill-conditioned near its center.".into(),
        );
    }
    let gap = distance - indenter.radius;
    if !gap.is_finite() {
        return Err("Contact gap is not finite.".into());
    }
    let mut result = ContactPoint {
        gap,
        energy_density: 0.,
        residual: [0.; 3],
        tangent: [[0.; 3]; 3],
    };
    if gap < 0. {
        let normal = offset.map(|v| v / distance);
        result.energy_density = 0.5 * penalty * gap * gap;
        for i in 0..3 {
            result.residual[i] = penalty * gap * normal[i];
            for j in 0..3 {
                let nn = normal[i] * normal[j];
                let delta = if i == j { 1. } else { 0. };
                result.tangent[i][j] = penalty * (nn + (gap / distance) * (delta - nn));
            }
        }
    }
    Ok(result)
}

fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

/// Validate a rigid obstacle even if every surface face is culled.
pub(crate) fn validate_indenter(indenter: RigidIndenter, penalty: f64) -> Result<(), String> {
    if indenter.center.iter().any(|x| !x.is_finite())
        || !indenter.radius.is_finite()
        || indenter.radius <= 0.
        || !penalty.is_finite()
        || penalty <= 0.
    {
        return Err(
            "Contact requires a finite center, positive radius and positive penalty.".into(),
        );
    }
    if let SphereSurface::Hemisphere {
        pole_axis,
        equator_tolerance,
    } = indenter.surface
    {
        let length = norm(pole_axis);
        if pole_axis.iter().any(|v| !v.is_finite())
            || !length.is_finite()
            || length <= 0.
            || !equator_tolerance.is_finite()
            || equator_tolerance < 0.
        {
            return Err(
                "Hemisphere requires a finite nonzero pole axis and nonnegative equator tolerance."
                    .into(),
            );
        }
    }
    Ok(())
}

/// Validate the reference face even when the current face is culled.
pub(crate) fn reference_face_area(reference: [[f64; 3]; 3]) -> Result<f64, String> {
    if reference.iter().flatten().any(|v| !v.is_finite()) {
        return Err("Contact reference coordinates must be finite.".into());
    }
    let edges = [
        sub(reference[1], reference[0]),
        sub(reference[2], reference[0]),
        sub(reference[2], reference[1]),
    ];
    let scale = edges.iter().map(|&e| norm(e)).fold(0.0_f64, f64::max);
    let twice_area = norm(cross(edges[0], edges[1]));
    if !scale.is_finite()
        || !twice_area.is_finite()
        || scale <= 0.
        || !scale.powi(2).is_finite()
        || twice_area <= 1e-14 * scale.powi(2)
    {
        return Err(
            "Contact reference triangle is degenerate or outside the finite numeric range.".into(),
        );
    }
    Ok(twice_area / 2.)
}

/// Evaluate one reference triangle. Errors do not modify external state.
pub(crate) fn evaluate(
    reference: [[f64; 3]; 3],
    displacement: [[f64; 3]; 3],
    indenter: RigidIndenter,
    penalty: f64,
    mode: TangentMode,
) -> Result<ContactResponse, String> {
    evaluate_with_integration(reference, displacement, indenter, penalty, mode, None)
}

pub(crate) fn evaluate_with_integration(
    reference: [[f64; 3]; 3],
    displacement: [[f64; 3]; 3],
    indenter: RigidIndenter,
    penalty: f64,
    mode: TangentMode,
    integration: Option<crate::quadrature::TriangleFaceIntegration>,
) -> Result<ContactResponse, String> {
    validate_indenter(indenter, penalty)?;
    if displacement.iter().flatten().any(|v| !v.is_finite()) {
        return Err("Contact displacements must be finite.".into());
    }
    let area = reference_face_area(reference)?;
    let current: [[f64; 3]; 3] =
        std::array::from_fn(|a| std::array::from_fn(|i| reference[a][i] + displacement[a][i]));
    if current.iter().flatten().any(|v| !v.is_finite()) {
        return Err("Contact current coordinates exceed the finite numeric range.".into());
    }
    if let SphereSurface::Hemisphere {
        pole_axis,
        equator_tolerance,
    } = indenter.surface
    {
        let axis_length = norm(pole_axis);
        let axis = pole_axis.map(|v| v / axis_length);
        // Axial coordinate is affine over the P1 face; vertex checks therefore
        // reject the entire face whenever any part crosses/touches the equator.
        for point in current {
            let axial = dot(sub(point, indenter.center), axis);
            if !axial.is_finite() || axial <= equator_tolerance {
                return Err("Contact face is outside or intersects the hemisphere equator; rim and base contact are unsupported.".into());
            }
        }
    }
    let policy = integration.unwrap_or_else(crate::quadrature::TriangleFaceIntegration::legacy_p1);
    let quadrature = crate::quadrature::subdivided_triangle_face(policy)?;
    let mut energy = 0.0;
    let mut residual = [[0.0; 3]; 3];
    let mut tangent = match mode {
        TangentMode::Full => Some([[[[0.0; 3]; 3]; 3]; 3]),
        TangentMode::ResidualOnly => None,
    };
    let mut active_quadrature_points = 0;
    let mut minimum_sample_gap = f64::INFINITY;
    for (shape, normalized_weight) in quadrature {
        let point: [f64; 3] =
            std::array::from_fn(|i| (0..3).map(|a| shape[a] * current[a][i]).sum());
        let point = point_response(point, indenter, penalty)?;
        minimum_sample_gap = minimum_sample_gap.min(point.gap);
        if point.gap >= 0. {
            continue;
        }
        active_quadrature_points += 1;
        // Keep the original absent-policy P1 area/3 operation unchanged.
        let weight = if integration.is_none() {
            area / 3.
        } else {
            area * normalized_weight
        };
        energy += weight * point.energy_density;
        for a in 0..3 {
            for i in 0..3 {
                residual[a][i] += weight * shape[a] * point.residual[i];
                if let Some(matrix) = tangent.as_mut() {
                    for b in 0..3 {
                        for j in 0..3 {
                            matrix[a][i][b][j] +=
                                weight * shape[a] * shape[b] * point.tangent[i][j];
                        }
                    }
                }
            }
        }
    }
    let indenter_force = std::array::from_fn(|i| (0..3).map(|a| residual[a][i]).sum());
    if !energy.is_finite()
        || !minimum_sample_gap.is_finite()
        || residual
            .iter()
            .flatten()
            .chain(indenter_force.iter())
            .any(|v| !v.is_finite())
        || tangent.as_ref().is_some_and(|v| {
            v.iter()
                .flatten()
                .flatten()
                .flatten()
                .any(|x| !x.is_finite())
        })
    {
        return Err("Contact energy, residual or tangent exceeds the finite numeric range.".into());
    }
    Ok(ContactResponse {
        energy,
        residual,
        tangent,
        indenter_force,
        active_quadrature_points,
        minimum_sample_gap,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    const FACE: [[f64; 3]; 3] = [[0.05, 0.1, 0.75], [0.28, 0.1, 0.75], [0.05, 0.35, 0.75]];
    const INDENTER: RigidIndenter = RigidIndenter {
        center: [0., 0., 0.],
        radius: 1.,
        surface: SphereSurface::Full,
    };
    const U: [[f64; 3]; 3] = [
        [0.01, -0.02, 0.01],
        [-0.01, 0.02, -0.01],
        [0.02, -0.01, 0.02],
    ];
    fn eval(u: [[f64; 3]; 3], center: [f64; 3], mode: TangentMode) -> ContactResponse {
        evaluate(FACE, u, RigidIndenter { center, ..INDENTER }, 13., mode).unwrap()
    }
    fn near(a: f64, b: f64, tol: f64) {
        assert!(
            (a - b).abs() <= tol * (1. + a.abs().max(b.abs())),
            "{a} != {b}"
        );
    }

    #[test]
    fn inactive_contact_and_residual_only_mode_are_exactly_zero() {
        let mut raised = [[0.; 3]; 3];
        for v in &mut raised {
            v[2] = 2.;
        }
        let response = eval(raised, [0.; 3], TangentMode::Full);
        assert_eq!(response.active_quadrature_points, 0);
        assert!(response.minimum_sample_gap > 0.);
        assert_eq!(response.energy, 0.);
        assert_eq!(response.residual, [[0.; 3]; 3]);
        assert_eq!(response.tangent.unwrap(), [[[[0.; 3]; 3]; 3]; 3]);
        assert_eq!(response.indenter_force, [0.; 3]);
        let full = eval(U, [0.; 3], TangentMode::Full);
        let residual = eval(U, [0.; 3], TangentMode::ResidualOnly);
        assert!(residual.tangent.is_none());
        assert_eq!(full.energy, residual.energy);
        assert_eq!(full.residual, residual.residual);
        assert_eq!(full.indenter_force, residual.indenter_force);
        assert_eq!(
            full.active_quadrature_points,
            residual.active_quadrature_points
        );
    }

    #[test]
    fn active_energy_gradient_and_consistent_tangent_match_finite_differences() {
        let r = eval(U, [0.; 3], TangentMode::Full);
        let tangent = r.tangent.unwrap();
        assert_eq!(r.active_quadrature_points, 3);
        let h = 1e-6;
        for b in 0..3 {
            for j in 0..3 {
                let mut plus = U;
                plus[b][j] += h;
                let mut minus = U;
                minus[b][j] -= h;
                let p = eval(plus, [0.; 3], TangentMode::ResidualOnly);
                let m = eval(minus, [0.; 3], TangentMode::ResidualOnly);
                near((p.energy - m.energy) / (2. * h), r.residual[b][j], 2e-9);
                for a in 0..3 {
                    for i in 0..3 {
                        near(
                            (p.residual[a][i] - m.residual[a][i]) / (2. * h),
                            tangent[a][i][b][j],
                            2e-9,
                        );
                        near(tangent[a][i][b][j], tangent[b][j][a][i], 1e-13);
                    }
                }
            }
        }
    }

    #[test]
    fn partly_active_face_uses_only_penetrating_quadrature_points() {
        let face = [[0.1, 0.1, 0.7], [1.2, 0.1, 0.7], [0.1, 1.2, 0.7]];
        let displacement = [[0.; 3]; 3];
        let response = evaluate(face, displacement, INDENTER, 13., TangentMode::Full).unwrap();
        assert_eq!(response.active_quadrature_points, 1);
        assert!(response.energy > 0. && response.minimum_sample_gap < 0.);
        assert!(response.indenter_force[2] < 0.);
        let matrix = response.tangent.unwrap();
        let h = 1e-6;
        for b in 0..3 {
            for j in 0..3 {
                let mut plus = displacement;
                let mut minus = displacement;
                plus[b][j] += h;
                minus[b][j] -= h;
                let p = evaluate(face, plus, INDENTER, 13., TangentMode::ResidualOnly).unwrap();
                let m = evaluate(face, minus, INDENTER, 13., TangentMode::ResidualOnly).unwrap();
                assert_eq!(p.active_quadrature_points, 1);
                assert_eq!(m.active_quadrature_points, 1);
                for a in 0..3 {
                    for i in 0..3 {
                        near(
                            (p.residual[a][i] - m.residual[a][i]) / (2. * h),
                            matrix[a][i][b][j],
                            2e-9,
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn sphere_reaction_is_opposite_surface_force_and_energy_center_derivative() {
        let response = eval(U, [0.; 3], TangentMode::Full);
        let h = 1e-6;
        for i in 0..3 {
            near(
                response.indenter_force[i],
                (0..3).map(|a| response.residual[a][i]).sum(),
                1e-14,
            );
            let mut plus = [0.; 3];
            plus[i] += h;
            let mut minus = [0.; 3];
            minus[i] -= h;
            let derivative = (eval(U, plus, TangentMode::ResidualOnly).energy
                - eval(U, minus, TangentMode::ResidualOnly).energy)
                / (2. * h);
            near(-derivative, response.indenter_force[i], 2e-9);
        }
    }

    #[test]
    fn hemisphere_rejects_equator_crossings_and_accepts_oriented_pole_side() {
        let hemi = RigidIndenter {
            surface: SphereSurface::Hemisphere {
                pole_axis: [0., 0., 2.],
                equator_tolerance: 1e-8,
            },
            ..INDENTER
        };
        let a = evaluate(FACE, U, hemi, 13., TangentMode::Full).unwrap();
        let b = eval(U, [0.; 3], TangentMode::Full);
        near(a.energy, b.energy, 1e-14);
        assert_eq!(a.residual, b.residual);
        let mut crossing = U;
        crossing[0][2] = -0.8;
        assert!(evaluate(FACE, crossing, hemi, 13., TangentMode::Full)
            .unwrap_err()
            .contains("equator"));
        let wrong_pole = RigidIndenter {
            surface: SphereSurface::Hemisphere {
                pole_axis: [0., 0., -1.],
                equator_tolerance: 0.,
            },
            ..INDENTER
        };
        assert!(evaluate(FACE, U, wrong_pole, 13., TangentMode::Full).is_err());
        let mut on_equator = U;
        on_equator[0][2] = -FACE[0][2];
        assert!(evaluate(FACE, on_equator, hemi, 13., TangentMode::Full).is_err());
    }

    #[test]
    fn rejects_degenerate_triangles_undefined_sphere_normals_and_bad_parameters() {
        assert!(evaluate(
            [FACE[0], FACE[1], FACE[1]],
            U,
            INDENTER,
            13.,
            TangentMode::Full
        )
        .is_err());
        assert!(evaluate(FACE, U, INDENTER, 0., TangentMode::Full).is_err());
        assert!(evaluate(
            FACE,
            U,
            RigidIndenter {
                radius: 0.,
                ..INDENTER
            },
            13.,
            TangentMode::Full
        )
        .is_err());
        // All three quadrature points are tested; center equals the first one.
        let first: [f64; 3] =
            std::array::from_fn(|i| (4. * FACE[0][i] + FACE[1][i] + FACE[2][i]) / 6.);
        assert!(evaluate(
            FACE,
            [[0.; 3]; 3],
            RigidIndenter {
                center: first,
                ..INDENTER
            },
            13.,
            TangentMode::Full
        )
        .is_err());
        let bad = RigidIndenter {
            surface: SphereSurface::Hemisphere {
                pole_axis: [0.; 3],
                equator_tolerance: 0.,
            },
            ..INDENTER
        };
        assert!(evaluate(FACE, U, bad, 13., TangentMode::Full).is_err());
    }
}

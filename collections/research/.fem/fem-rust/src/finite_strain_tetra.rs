//! Total-Lagrangian Saint Venant–Kirchhoff P1 tetrahedron element kernel.
//!
//! This is a reusable local kernel, not a registered Study route. It supplies
//! internal energy, nodal residual and its consistent tangent; a global solver,
//! loads, constraints, contact, and continuation must be supplied separately.

use crate::simplex::{DeterminantTolerance, tetra_p1};

/// Isotropic material in consistent units, with E > 0 and -1 < nu < 1/2.
#[derive(Clone, Copy)]
pub(crate) struct IsotropicMaterial {
    pub young: f64,
    pub poisson: f64,
}

/// Material-point response shared by straight tetrahedral discretizations.
/// `tangent[i][j][k][l]` is dP_iJ/dF_kL, with no quadrature weight.
pub(crate) struct MaterialPointResponse {
    pub energy_density: f64,
    pub first_piola: [[f64; 3]; 3],
    pub tangent: [[[[f64; 3]; 3]; 3]; 3],
    pub det_f: f64,
}

pub(crate) fn stvk_response(f: [[f64; 3]; 3], material: IsotropicMaterial) -> Result<MaterialPointResponse, String> {
    let IsotropicMaterial { young, poisson } = material;
    if !young.is_finite() || young <= 0.0 || !poisson.is_finite() || poisson <= -1.0 || poisson >= 0.5 {
        return Err("Isotropic material requires finite E > 0 and -1 < nu < 0.5.".into());
    }
    if f.iter().flatten().any(|v| !v.is_finite()) { return Err("Deformation gradient must be finite.".into()); }
    let det_f = f[0][0] * (f[1][1] * f[2][2] - f[1][2] * f[2][1])
        - f[0][1] * (f[1][0] * f[2][2] - f[1][2] * f[2][0])
        + f[0][2] * (f[1][0] * f[2][1] - f[1][1] * f[2][0]);
    if !det_f.is_finite() || det_f <= 0.0 { return Err("Element deformation has nonpositive or non-finite det(F).".into()); }
    let mu = young / (2.0 * (1.0 + poisson));
    let lambda = young * poisson / ((1.0 + poisson) * (1.0 - 2.0 * poisson));
    let strain: [[f64;3];3] = std::array::from_fn(|j| std::array::from_fn(|l|
        0.5 * ((0..3).map(|i| f[i][j]*f[i][l]).sum::<f64>() - if j==l {1.0} else {0.0})));
    let trace = (0..3).map(|i| strain[i][i]).sum::<f64>();
    let energy_density = 0.5*lambda*trace*trace + mu*strain.iter().flatten().map(|e|e*e).sum::<f64>();
    let s: [[f64;3];3] = std::array::from_fn(|j| std::array::from_fn(|l|
        2.0*mu*strain[j][l] + if j==l {lambda*trace} else {0.0}));
    let first_piola: [[f64;3];3] = std::array::from_fn(|i| std::array::from_fn(|j|
        (0..3).map(|l|f[i][l]*s[l][j]).sum()));
    let tangent = std::array::from_fn(|i| std::array::from_fn(|j| std::array::from_fn(|k| std::array::from_fn(|l| {
        let mut c=lambda*f[i][j]*f[k][l]+mu*f[i][l]*f[k][j];
        if i==k { c+=s[l][j]; }
        if j==l { c+=mu*(0..3).map(|m|f[i][m]*f[k][m]).sum::<f64>(); }
        c
    }))));
    if !energy_density.is_finite() || first_piola.iter().flatten().any(|x| !x.is_finite())
        || tangent.iter().flatten().flatten().flatten().any(|x| !x.is_finite()) {
        return Err("Element response exceeds the finite numeric range.".into());
    }
    Ok(MaterialPointResponse {energy_density,first_piola,tangent,det_f})
}

/// Internal force and its derivative: tangent[a][i][b][k] = dR_ai/du_bk.
pub(crate) struct ElementResponse {
    pub energy: f64,
    pub residual: [[f64; 3]; 4],
    pub tangent: [[[[f64; 3]; 4]; 3]; 4],
    pub det_f: f64,
}

fn deformation_gradient(grad: [[f64; 3]; 4], u: [[f64; 3]; 4]) -> ([[f64; 3]; 3], f64) {
    let mut f = [[0.0; 3]; 3];
    for i in 0..3 {
        for j in 0..3 {
            f[i][j] = if i == j { 1.0 } else { 0.0 };
            for a in 0..4 {
                f[i][j] += u[a][i] * grad[a][j];
            }
        }
    }
    let det = f[0][0] * (f[1][1] * f[2][2] - f[1][2] * f[2][1])
        - f[0][1] * (f[1][0] * f[2][2] - f[1][2] * f[2][0])
        + f[0][2] * (f[1][0] * f[2][1] - f[1][1] * f[2][0]);
    (f, det)
}

/// Geometry-only check used before evaluating a Newton trial. An inverted
/// state returns a nonpositive determinant, not an assembly error.
pub(crate) fn deformation_determinant(
    x: [[f64; 3]; 4],
    u: [[f64; 3]; 4],
    tolerance: DeterminantTolerance,
) -> Result<f64, String> {
    if x.iter()
        .flatten()
        .chain(u.iter().flatten())
        .any(|v| !v.is_finite())
    {
        return Err("Element coordinates and displacements must be finite.".into());
    }
    let (_, grad) = tetra_p1(x, tolerance)?;
    let (_, det) = deformation_gradient(grad, u);
    if !det.is_finite() {
        return Err("Element deformation determinant is not finite.".into());
    }
    Ok(det)
}

/// Compute the exact constant-strain volume integral for a linear tetrahedron.
/// `x` are reference coordinates, `u` are nodal displacements. All values must
/// be finite. `tolerance` controls reference-element degeneracy checks.
pub(crate) fn evaluate(
    x: [[f64; 3]; 4],
    u: [[f64; 3]; 4],
    material: IsotropicMaterial,
    tolerance: DeterminantTolerance,
) -> Result<ElementResponse, String> {
    if x.iter()
        .flatten()
        .chain(u.iter().flatten())
        .any(|v| !v.is_finite())
    {
        return Err("Element coordinates and displacements must be finite.".into());
    }
    let (volume, grad) = tetra_p1(x, tolerance)?;
    let (f, _) = deformation_gradient(grad, u);
    let point = stvk_response(f, material)?;
    let energy = volume * point.energy_density;
    let mut residual = [[0.0; 3]; 4];
    let mut tangent = [[[[0.0; 3]; 4]; 3]; 4];
    for a in 0..4 {
        for i in 0..3 {
            residual[a][i] = volume * (0..3).map(|j| point.first_piola[i][j] * grad[a][j]).sum::<f64>();
            for b in 0..4 {
                for k in 0..3 {
                    for j in 0..3 {
                        for l in 0..3 {
                            tangent[a][i][b][k] += volume * grad[a][j] * point.tangent[i][j][k][l] * grad[b][l];
                        }
                    }
                }
            }
        }
    }
    if !energy.is_finite()
        || residual.iter().flatten().any(|v| !v.is_finite())
        || tangent
            .iter()
            .flatten()
            .flatten()
            .flatten()
            .any(|v| !v.is_finite())
    {
        return Err("Element response exceeds the finite numeric range.".into());
    }
    Ok(ElementResponse {
        energy,
        residual,
        tangent,
        det_f: point.det_f,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    const X: [[f64; 3]; 4] = [
        [0.1, 0.2, -0.1],
        [1.2, 0.1, 0.3],
        [-0.1, 1.4, 0.2],
        [0.2, -0.2, 1.5],
    ];
    const MAT: IsotropicMaterial = IsotropicMaterial {
        young: 12.0,
        poisson: 0.27,
    };
    fn eval(u: [[f64; 3]; 4]) -> ElementResponse {
        evaluate(X, u, MAT, DeterminantTolerance::Relative(1e-14)).unwrap()
    }
    fn near(a: f64, b: f64, tol: f64) {
        assert!(
            (a - b).abs() <= tol * (1.0 + a.abs().max(b.abs())),
            "{a} != {b}"
        );
    }

    #[test]
    fn rigid_translation_and_finite_rotation_have_no_energy_or_internal_force() {
        let angle: f64 = 1.37;
        let (sin, cos) = angle.sin_cos();
        let u = std::array::from_fn(|a| {
            [
                cos * X[a][0] - sin * X[a][1] - X[a][0] + 0.3,
                sin * X[a][0] + cos * X[a][1] - X[a][1] - 0.8,
                0.25,
            ]
        });
        let response = eval(u);
        near(response.det_f, 1.0, 1e-13);
        near(response.energy, 0.0, 1e-13);
        for value in response.residual.iter().flatten() {
            near(*value, 0.0, 1e-13);
        }
        let translated = eval([[0.9, -1.2, 0.3]; 4]);
        near(translated.energy, 0.0, 1e-13);
        for value in translated.residual.iter().flatten() {
            near(*value, 0.0, 1e-13);
        }
    }

    #[test]
    fn energy_gradient_and_residual_tangent_match_independent_differences() {
        let u = [
            [0.05, -0.03, 0.02],
            [-0.04, 0.07, -0.01],
            [0.02, 0.09, 0.04],
            [-0.03, 0.01, -0.05],
        ];
        let response = eval(u);
        let h = 1e-6;
        for b in 0..4 {
            for k in 0..3 {
                let mut plus = u;
                plus[b][k] += h;
                let mut minus = u;
                minus[b][k] -= h;
                let (rp, rm) = (eval(plus), eval(minus));
                near(
                    (rp.energy - rm.energy) / (2.0 * h),
                    response.residual[b][k],
                    2e-9,
                );
                for a in 0..4 {
                    for i in 0..3 {
                        near(
                            (rp.residual[a][i] - rm.residual[a][i]) / (2.0 * h),
                            response.tangent[a][i][b][k],
                            2e-9,
                        );
                        near(
                            response.tangent[a][i][b][k],
                            response.tangent[b][k][a][i],
                            1e-13,
                        );
                    }
                }
            }
        }
        for i in 0..3 {
            near((0..4).map(|a| response.residual[a][i]).sum(), 0.0, 1e-13);
        }
    }

    #[test]
    fn zero_state_tangent_matches_independent_small_strain_elasticity() {
        let response = eval([[0.0; 3]; 4]);
        let (v, g) = tetra_p1(X, DeterminantTolerance::Relative(1e-14)).unwrap();
        let mu = MAT.young / (2.0 * (1.0 + MAT.poisson));
        let lambda = MAT.young * MAT.poisson / ((1.0 + MAT.poisson) * (1.0 - 2.0 * MAT.poisson));
        for a in 0..4 {
            for i in 0..3 {
                for b in 0..4 {
                    for k in 0..3 {
                        let dot: f64 = (0..3).map(|j| g[a][j] * g[b][j]).sum();
                        let expected = v
                            * (lambda * g[a][i] * g[b][k]
                                + mu * g[a][k] * g[b][i]
                                + if i == k { mu * dot } else { 0.0 });
                        near(response.tangent[a][i][b][k], expected, 1e-13);
                    }
                }
            }
        }
    }

    #[test]
    fn rejects_inversion_invalid_material_and_nonfinite_data() {
        let flipped = std::array::from_fn(|a| [-2.0 * X[a][0], 0.0, 0.0]);
        assert!(evaluate(X, flipped, MAT, DeterminantTolerance::Relative(1e-14)).is_err());
        assert!(
            evaluate(
                X,
                [[0.0; 3]; 4],
                IsotropicMaterial {
                    young: 1.0,
                    poisson: 0.5
                },
                DeterminantTolerance::Relative(1e-14)
            )
            .is_err()
        );
        let mut bad = [[0.0; 3]; 4];
        bad[0][0] = f64::NAN;
        assert!(evaluate(X, bad, MAT, DeterminantTolerance::Relative(1e-14)).is_err());
    }
}

//! Finite-strain P1 tetrahedral energy and residual without a tangent.
//!
//! This isolated development primitive is not registered in the dispatcher.
//! It implements the same St Venant--Kirchhoff law as finite_strain_tetra;
//! it does not allocate an element tangent or a global sparse Jacobian. The
//! caller must validate the full accepted state with the full assembler.
use crate::finite_strain_tetra::IsotropicMaterial;
use crate::simplex::{DeterminantTolerance, tetra_p1};
use std::collections::BTreeSet;

pub(crate) struct ResidualAssembly {
    pub energy: f64,
    pub residual: Vec<f64>,
    pub min_det_f: f64,
}

struct ElementResidual {
    energy: f64,
    residual: [[f64; 3]; 4],
    det_f: f64,
}

fn element_residual(
    x: [[f64; 3]; 4],
    u: [[f64; 3]; 4],
    material: IsotropicMaterial,
    tolerance: DeterminantTolerance,
) -> Result<ElementResidual, String> {
    if x.iter()
        .flatten()
        .chain(u.iter().flatten())
        .any(|v| !v.is_finite())
    {
        return Err("Element coordinates and displacements must be finite.".into());
    }
    let IsotropicMaterial { young, poisson } = material;
    if !young.is_finite() || young <= 0. || !poisson.is_finite() || poisson <= -1. || poisson >= 0.5
    {
        return Err("Isotropic material requires finite E > 0 and -1 < nu < 0.5.".into());
    }
    let mu = young / (2. * (1. + poisson));
    let lambda = young * poisson / ((1. + poisson) * (1. - 2. * poisson));
    let (volume, grad) = tetra_p1(x, tolerance)?;
    let mut f = [[0.; 3]; 3];
    for i in 0..3 {
        for j in 0..3 {
            f[i][j] = if i == j { 1. } else { 0. };
            for a in 0..4 {
                f[i][j] += u[a][i] * grad[a][j];
            }
        }
    }
    let det_f = f[0][0] * (f[1][1] * f[2][2] - f[1][2] * f[2][1])
        - f[0][1] * (f[1][0] * f[2][2] - f[1][2] * f[2][0])
        + f[0][2] * (f[1][0] * f[2][1] - f[1][1] * f[2][0]);
    if !det_f.is_finite() || det_f <= 0. {
        return Err("Element deformation has nonpositive or non-finite det(F).".into());
    }
    let mut strain = [[0.; 3]; 3];
    for j in 0..3 {
        for l in 0..3 {
            strain[j][l] = 0.5
                * ((0..3).map(|i| f[i][j] * f[i][l]).sum::<f64>() - if j == l { 1. } else { 0. });
        }
    }
    let trace: f64 = (0..3).map(|i| strain[i][i]).sum();
    let energy = volume
        * (0.5 * lambda * trace * trace + mu * strain.iter().flatten().map(|e| e * e).sum::<f64>());
    let mut s = [[0.; 3]; 3];
    let mut p = [[0.; 3]; 3];
    for j in 0..3 {
        for l in 0..3 {
            s[j][l] = 2. * mu * strain[j][l] + if j == l { lambda * trace } else { 0. };
        }
    }
    for i in 0..3 {
        for j in 0..3 {
            p[i][j] = (0..3).map(|l| f[i][l] * s[l][j]).sum();
        }
    }
    let mut residual = [[0.; 3]; 4];
    for a in 0..4 {
        for i in 0..3 {
            residual[a][i] = volume * (0..3).map(|j| p[i][j] * grad[a][j]).sum::<f64>();
        }
    }
    if !energy.is_finite() || residual.iter().flatten().any(|v| !v.is_finite()) {
        return Err("Element residual exceeds the finite numeric range.".into());
    }
    Ok(ElementResidual {
        energy,
        residual,
        det_f,
    })
}

/// Assemble physical internal force and energy, with no Jacobian allocation.
/// Inputs use the same ordering, material units, degeneracy policy and mesh
/// checks as `finite_strain_assembly::assemble`; the caller applies boundary
/// equations after assembly and must check orientation on every trial.
pub(crate) fn assemble_residual(
    nodes: &[[f64; 3]],
    elements: &[[usize; 4]],
    materials: &[IsotropicMaterial],
    state: &[f64],
    tolerance: DeterminantTolerance,
) -> Result<ResidualAssembly, String> {
    let n = nodes
        .len()
        .checked_mul(3)
        .ok_or("Node count exceeds DOF range.")?;
    if nodes.is_empty()
        || elements.is_empty()
        || materials.len() != elements.len()
        || state.len() != n
    {
        return Err("Nonlinear tetrahedral assembly needs nodes, elements, one material per element and three displacements per node.".into());
    }
    if nodes
        .iter()
        .flatten()
        .chain(state.iter())
        .any(|v| !v.is_finite())
    {
        return Err("Node coordinates and state must be finite.".into());
    }
    let mut residual = vec![0.; n];
    let mut energy = 0.;
    let mut min_det_f = f64::INFINITY;
    let mut seen = BTreeSet::new();
    for (index, (&element, &material)) in elements.iter().zip(materials).enumerate() {
        let mut canonical = element;
        canonical.sort_unstable();
        if canonical[3] >= nodes.len() || canonical.windows(2).any(|pair| pair[0] == pair[1]) {
            return Err(format!(
                "Element {index} has repeated or out-of-range nodes."
            ));
        }
        if !seen.insert(canonical) {
            return Err(format!("Element {index} duplicates another tetrahedron."));
        }
        let x = element.map(|node| nodes[node]);
        let u = element.map(|node| [state[3 * node], state[3 * node + 1], state[3 * node + 2]]);
        let local = element_residual(x, u, material, tolerance)
            .map_err(|e| format!("Element {index}: {e}"))?;
        energy += local.energy;
        min_det_f = min_det_f.min(local.det_f);
        for a in 0..4 {
            for i in 0..3 {
                residual[3 * element[a] + i] += local.residual[a][i];
            }
        }
    }
    if !energy.is_finite() || residual.iter().any(|v| !v.is_finite()) {
        return Err("Global finite-strain residual exceeds the finite numeric range.".into());
    }
    Ok(ResidualAssembly {
        energy,
        residual,
        min_det_f,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::finite_strain_assembly::assemble;
    const NODES: [[f64; 3]; 5] = [
        [0., 0., 0.],
        [1., 0., 0.],
        [0., 1., 0.],
        [0., 0., 1.],
        [1., 1., 1.],
    ];
    const CELLS: [[usize; 4]; 2] = [[0, 1, 2, 3], [4, 1, 3, 2]];
    const MATERIALS: [IsotropicMaterial; 2] = [
        IsotropicMaterial {
            young: 12.,
            poisson: 0.27,
        },
        IsotropicMaterial {
            young: 7.,
            poisson: 0.32,
        },
    ];
    #[test]
    fn residual_and_energy_match_full_assembly_for_multiple_states() {
        let tol = DeterminantTolerance::Relative(1e-14);
        for scale in [0., 0.01, 0.08, 0.2] {
            let state: Vec<_> = (0..15).map(|i| scale * ((i as f64) * 1.13).sin()).collect();
            let r = assemble_residual(&NODES, &CELLS, &MATERIALS, &state, tol).unwrap();
            let full = assemble(&NODES, &CELLS, &MATERIALS, &state, tol).unwrap();
            assert!((r.energy - full.energy).abs() < 1e-12);
            assert!((r.min_det_f - full.min_det_f).abs() < 1e-12);
            for (a, b) in r.residual.iter().zip(full.sample.residual) {
                assert!((a - b).abs() < 1e-12);
            }
        }
    }
    #[test]
    fn rejects_inversion_bad_connectivity_material_and_nonfinite_state() {
        let tol = DeterminantTolerance::Relative(1e-14);
        let state = [0.; 15];
        assert!(assemble_residual(&NODES, &[[0, 1, 1, 3]], &MATERIALS[..1], &state, tol).is_err());
        assert!(assemble_residual(&NODES, &[[0, 1, 2, 5]], &MATERIALS[..1], &state, tol).is_err());
        assert!(
            assemble_residual(
                &NODES,
                &[[0, 1, 2, 3], [3, 2, 1, 0]],
                &MATERIALS,
                &state,
                tol
            )
            .is_err()
        );
        assert!(assemble_residual(&NODES, &CELLS, &MATERIALS[..1], &state, tol).is_err());
        let mut bad = state;
        bad[0] = f64::NAN;
        assert!(assemble_residual(&NODES, &CELLS, &MATERIALS, &bad, tol).is_err());
        let mut inverted = state;
        inverted[3] = -2.;
        assert!(assemble_residual(&NODES, &CELLS, &MATERIALS, &inverted, tol).is_err());
        let invalid = [IsotropicMaterial {
            young: -1.,
            poisson: 0.2,
        }];
        assert!(assemble_residual(&NODES, &CELLS[..1], &invalid, &state, tol).is_err());
    }
}

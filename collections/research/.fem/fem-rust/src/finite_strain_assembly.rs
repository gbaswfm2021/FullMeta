//! Sparse global internal forces and tangent for finite-strain tetrahedra.
//!
//! This primitive does not apply boundary conditions or loads and is not a
//! Study route. Its `Sample` has the same sparse row format as nonlinear_step.

use crate::finite_strain_tetra::{IsotropicMaterial, deformation_determinant, evaluate};
use crate::nonlinear_step::Sample;
use crate::simplex::DeterminantTolerance;
use std::collections::{BTreeMap, BTreeSet};

pub(crate) struct Assembly {
    pub energy: f64,
    pub sample: Sample,
    /// Smallest det(F) across elements; all accepted values are positive.
    pub min_det_f: f64,
}

/// Geometry-only trial-state check for Newton's admissibility callback. Unlike
/// assembly, an inverted element returns `Ok(false)` so a line search can
/// backtrack. Malformed/nonfinite inputs return an error and must be diagnosed
/// before entering a boolean admissibility callback.
pub(crate) fn orientation_preserving(
    nodes: &[[f64; 3]],
    elements: &[[usize; 4]],
    state: &[f64],
    tolerance: DeterminantTolerance,
) -> Result<bool, String> {
    let n = nodes
        .len()
        .checked_mul(3)
        .ok_or("Node count exceeds DOF range.")?;
    if nodes.is_empty()
        || elements.is_empty()
        || state.len() != n
        || nodes
            .iter()
            .flatten()
            .chain(state.iter())
            .any(|v| !v.is_finite())
    {
        return Err("Invalid nodes, elements or state for orientation check.".into());
    }
    for (index, &element) in elements.iter().enumerate() {
        if element.iter().any(|&node| node >= nodes.len()) {
            return Err(format!("Element {index} contains an out-of-range node."));
        }
        let x = element.map(|node| nodes[node]);
        let u = element.map(|node| [state[3 * node], state[3 * node + 1], state[3 * node + 2]]);
        if deformation_determinant(x, u, tolerance)? <= 0.0 {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Assemble nodal xyz DOFs in `3 * node + component` order. Materials are
/// provided per element; `state` is the vector of nodal displacements. Values
/// are built locally and only returned on success, including overflow checks.
pub(crate) fn assemble(
    nodes: &[[f64; 3]],
    elements: &[[usize; 4]],
    materials: &[IsotropicMaterial],
    state: &[f64],
    tolerance: DeterminantTolerance,
) -> Result<Assembly, String> {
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
        .any(|value| !value.is_finite())
    {
        return Err("Node coordinates and state must be finite.".into());
    }
    let mut sample = Sample {
        residual: vec![0.0; n],
        jacobian: vec![BTreeMap::new(); n],
    };
    let mut energy = 0.0;
    let mut min_det_f = f64::INFINITY;
    let mut seen = BTreeSet::new();
    for (element_index, (&element, &material)) in elements.iter().zip(materials).enumerate() {
        let mut canonical = element;
        canonical.sort_unstable();
        if canonical[3] >= nodes.len() || canonical.windows(2).any(|pair| pair[0] == pair[1]) {
            return Err(format!(
                "Element {element_index} has repeated or out-of-range nodes."
            ));
        }
        if !seen.insert(canonical) {
            return Err(format!(
                "Element {element_index} duplicates another tetrahedron."
            ));
        }
        let positions = element.map(|node| nodes[node]);
        let displacement =
            element.map(|node| [state[3 * node], state[3 * node + 1], state[3 * node + 2]]);
        let local = evaluate(positions, displacement, material, tolerance)
            .map_err(|error| format!("Element {element_index}: {error}"))?;
        energy += local.energy;
        min_det_f = min_det_f.min(local.det_f);
        for a in 0..4 {
            for i in 0..3 {
                let row = 3 * element[a] + i;
                sample.residual[row] += local.residual[a][i];
                for b in 0..4 {
                    for k in 0..3 {
                        let value = local.tangent[a][i][b][k];
                        if value != 0.0 {
                            *sample.jacobian[row].entry(3 * element[b] + k).or_default() += value;
                        }
                    }
                }
            }
        }
    }
    if !energy.is_finite()
        || sample.residual.iter().any(|v| !v.is_finite())
        || sample
            .jacobian
            .iter()
            .any(|row| row.values().any(|v| !v.is_finite()))
    {
        return Err("Global finite-strain assembly exceeds the finite numeric range.".into());
    }
    Ok(Assembly {
        energy,
        sample,
        min_det_f,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    const NODES: [[f64; 3]; 5] = [
        [0., 0., 0.],
        [1., 0., 0.],
        [0., 1., 0.],
        [0., 0., 1.],
        [1., 1., 1.],
    ];
    // The tetrahedra share a face; the second has different material constants.
    const ELEMENTS: [[usize; 4]; 2] = [[0, 1, 2, 3], [4, 1, 3, 2]];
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
    fn assembly(state: &[f64]) -> Assembly {
        assemble(
            &NODES,
            &ELEMENTS,
            &MATERIALS,
            state,
            DeterminantTolerance::Relative(1e-14),
        )
        .unwrap()
    }
    fn near(a: f64, b: f64, tolerance: f64) {
        assert!(
            (a - b).abs() <= tolerance * (1.0 + a.abs().max(b.abs())),
            "{a} != {b}"
        );
    }

    #[test]
    fn global_jacobian_and_energy_gradient_match_finite_differences() {
        let state = [
            0.02, -0.04, 0.01, 0.04, 0.01, -0.02, -0.03, 0.02, 0.01, 0.01, 0.02, 0.04, -0.03, 0.01,
            -0.01,
        ];
        let actual = assembly(&state);
        assert!(actual.min_det_f > 0.0);
        let h = 1e-6;
        for col in 0..state.len() {
            let mut plus = state;
            plus[col] += h;
            let mut minus = state;
            minus[col] -= h;
            let (p, m) = (assembly(&plus), assembly(&minus));
            near(
                (p.energy - m.energy) / (2.0 * h),
                actual.sample.residual[col],
                4e-9,
            );
            for row in 0..state.len() {
                let derivative = (p.sample.residual[row] - m.sample.residual[row]) / (2.0 * h);
                let jacobian = actual.sample.jacobian[row]
                    .get(&col)
                    .copied()
                    .unwrap_or(0.0);
                near(derivative, jacobian, 4e-9);
                let transpose = actual.sample.jacobian[col]
                    .get(&row)
                    .copied()
                    .unwrap_or(0.0);
                near(jacobian, transpose, 1e-13);
            }
        }
        // Shared element forces cancel; no external force has been assembled.
        for i in 0..3 {
            near(
                (0..NODES.len())
                    .map(|a| actual.sample.residual[3 * a + i])
                    .sum(),
                0.,
                1e-13,
            );
        }
        // Nodes 0 and 4 have no shared element and therefore no coupling.
        assert!(!actual.sample.jacobian[0].contains_key(&12));
    }

    #[test]
    fn global_finite_rigid_rotation_and_translation_have_zero_forces() {
        let (s, c) = 1.12_f64.sin_cos();
        let mut state = [0.0; 15];
        for (a, x) in NODES.iter().enumerate() {
            state[3 * a] = c * x[0] - s * x[1] - x[0] + 0.4;
            state[3 * a + 1] = s * x[0] + c * x[1] - x[1] - 0.2;
            state[3 * a + 2] = 0.7;
        }
        let result = assembly(&state);
        near(result.energy, 0., 1e-13);
        for value in result.sample.residual {
            near(value, 0., 1e-13);
        }
    }

    #[test]
    fn rejects_bad_topology_inverted_elements_and_mismatched_data() {
        let state = [0.0; 15];
        let tol = DeterminantTolerance::Relative(1e-14);
        assert!(assemble(&NODES, &[[0, 1, 2, 5]], &MATERIALS[..1], &state, tol).is_err());
        assert!(assemble(&NODES, &[[0, 1, 1, 3]], &MATERIALS[..1], &state, tol).is_err());
        assert!(
            assemble(
                &NODES,
                &[[0, 1, 2, 3], [3, 2, 1, 0]],
                &MATERIALS,
                &state,
                tol
            )
            .is_err()
        );
        assert!(assemble(&NODES, &ELEMENTS, &MATERIALS[..1], &state, tol).is_err());
        assert!(assemble(&NODES, &ELEMENTS, &MATERIALS, &state[..14], tol).is_err());
        let mut inverted = state;
        inverted[3] = -2.;
        assert!(orientation_preserving(&NODES, &ELEMENTS, &state, tol).unwrap());
        assert!(!orientation_preserving(&NODES, &ELEMENTS, &inverted, tol).unwrap());
        assert!(assemble(&NODES, &ELEMENTS, &MATERIALS, &inverted, tol).is_err());
    }
}

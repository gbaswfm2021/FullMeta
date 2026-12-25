//! Development-only, unconstrained bulk-plus-rigid-contact assembly.
//!
//! This adapter selects no Study, boundary conditions, loading path or solver.
//! Contact faces are checked once against shared simplex topology when the
//! system is constructed. The caller supplies the current obstacle for each
//! evaluation; the energy derivative includes bulk and frictionless penalty.
use crate::finite_strain_tetra::IsotropicMaterial;
use crate::nonlinear_step::Sample;
use crate::rigid_sphere_contact::{RigidIndenter, TangentMode};
use crate::simplex::DeterminantTolerance;
use crate::simplex_topology::{
    self, SelectedFacetDuplicates, SelectedFacetOwnership, SelectedFacetPolicy, TopologyPolicy,
};

pub(crate) struct CoupledAssembly {
    pub sample: Sample,
    pub bulk_energy: f64,
    pub contact_energy: f64,
    pub minimum_det_f: f64,
    /// Physical force on the obstacle, opposite to its force on the solid.
    pub indenter_force: [f64; 3],
    pub active_faces: usize,
    pub active_quadrature_points: usize,
    pub minimum_sample_gap: Option<f64>,
}

pub(crate) struct ContactSystem<'a> {
    nodes: &'a [[f64; 3]],
    cells: &'a [[usize; 4]],
    materials: &'a [IsotropicMaterial],
    contact_faces: &'a [[usize; 3]],
    tolerance: DeterminantTolerance,
    integration: Option<crate::quadrature::TriangleFaceIntegration>,
}

impl<'a> ContactSystem<'a> {
    /// Validate immutable bulk topology and selected exterior faces once.
    /// This does not establish that the selected surface is the one intended
    /// by a model; selection-to-geometry provenance belongs to the caller.
    pub(crate) fn prepare(
        nodes: &'a [[f64; 3]],
        cells: &'a [[usize; 4]],
        materials: &'a [IsotropicMaterial],
        contact_faces: &'a [[usize; 3]],
        tolerance: DeterminantTolerance,
    ) -> Result<Self, String> {
        Self::prepare_with_integration(nodes, cells, materials, contact_faces, tolerance, None)
    }

    pub(crate) fn prepare_with_integration(
        nodes: &'a [[f64; 3]],
        cells: &'a [[usize; 4]],
        materials: &'a [IsotropicMaterial],
        contact_faces: &'a [[usize; 3]],
        tolerance: DeterminantTolerance,
        integration: Option<crate::quadrature::TriangleFaceIntegration>,
    ) -> Result<Self, String> {
        let n = nodes
            .len()
            .checked_mul(3)
            .ok_or("Node count exceeds DOF range.")?;
        // Reference state validates material, geometry, connectivity and
        // orientation without allocating a bulk tangent.
        crate::finite_strain_residual::assemble_residual(
            nodes,
            cells,
            materials,
            &vec![0.; n],
            tolerance,
        )?;
        let threshold = match tolerance {
            DeterminantTolerance::Relative(fraction) => {
                simplex_topology::DeterminantTolerance::Relative {
                    fraction,
                    reject_equal: true,
                }
            }
            DeterminantTolerance::Absolute(minimum) => {
                simplex_topology::DeterminantTolerance::Absolute {
                    minimum,
                    reject_equal: false,
                }
            }
        };
        let topology = simplex_topology::tetrahedra(
            nodes,
            cells,
            &[],
            TopologyPolicy {
                reject_duplicate_cells: true,
                reject_non_manifold_facets: true,
                require_all_nodes_used: true,
                require_nonempty_cells: true,
                determinant_tolerance: Some(threshold),
            },
        )?;
        let selected: Vec<_> = contact_faces
            .iter()
            .copied()
            .map(|face| (face, 1))
            .collect();
        topology.bind_selected_facets(
            &selected,
            &[1],
            SelectedFacetPolicy {
                ownership: SelectedFacetOwnership::ExteriorOnly,
                duplicates: SelectedFacetDuplicates::Reject,
                require_positive_tag: true,
            },
        )?;
        Ok(Self {
            nodes,
            cells,
            materials,
            contact_faces,
            tolerance,
            integration,
        })
    }

    /// Assemble the unconstrained bulk and contact energy derivatives. Full
    /// returns a tangent; ResidualOnly leaves `sample.jacobian` empty, as in
    /// the current mode-aware Newton contract. No Dirichlet row is modified.
    pub(crate) fn assemble(
        &self,
        state: &[f64],
        indenter: RigidIndenter,
        penalty: f64,
        mode: TangentMode,
    ) -> Result<CoupledAssembly, String> {
        let (mut sample, bulk_energy, minimum_det_f) = match mode {
            TangentMode::Full => {
                let bulk = crate::finite_strain_assembly::assemble(
                    self.nodes,
                    self.cells,
                    self.materials,
                    state,
                    self.tolerance,
                )?;
                (bulk.sample, bulk.energy, bulk.min_det_f)
            }
            TangentMode::ResidualOnly => {
                let bulk = crate::finite_strain_residual::assemble_residual(
                    self.nodes,
                    self.cells,
                    self.materials,
                    state,
                    self.tolerance,
                )?;
                (
                    Sample {
                        residual: bulk.residual,
                        jacobian: Vec::new(),
                    },
                    bulk.energy,
                    bulk.min_det_f,
                )
            }
        };
        let contact = crate::rigid_sphere_contact_assembly::assemble_with_integration(
            self.nodes,
            self.contact_faces,
            state,
            indenter,
            penalty,
            mode,
            self.integration,
        )?;
        for (r, c) in sample.residual.iter_mut().zip(&contact.residual) {
            *r += c;
        }
        if let Some(rows) = contact.jacobian {
            if sample.jacobian.len() != rows.len() {
                return Err("Contact and bulk Jacobian sizes differ.".into());
            }
            for (target, row) in sample.jacobian.iter_mut().zip(rows) {
                for (column, value) in row {
                    *target.entry(column).or_default() += value;
                }
            }
        } else if mode == TangentMode::Full {
            return Err("Full contact assembly omitted its tangent.".into());
        }
        if !bulk_energy.is_finite()
            || !contact.energy.is_finite()
            || !(bulk_energy + contact.energy).is_finite()
            || sample.residual.iter().any(|v| !v.is_finite())
            || sample
                .jacobian
                .iter()
                .any(|row| row.values().any(|v| !v.is_finite()))
        {
            return Err("Coupled bulk and contact assembly is non-finite.".into());
        }
        Ok(CoupledAssembly {
            sample,
            bulk_energy,
            contact_energy: contact.energy,
            minimum_det_f,
            indenter_force: contact.indenter_force,
            active_faces: contact.active_faces,
            active_quadrature_points: contact.active_quadrature_points,
            minimum_sample_gap: contact.minimum_sample_gap,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rigid_sphere_contact::SphereSurface;
    const NODES: [[f64; 3]; 4] = [
        [-0.2, -0.2, 0.75],
        [0.2, -0.2, 0.75],
        [-0.2, 0.2, 0.75],
        [0., 0., 1.5],
    ];
    const CELLS: [[usize; 4]; 1] = [[0, 1, 2, 3]];
    const MAT: [IsotropicMaterial; 1] = [IsotropicMaterial {
        young: 12.,
        poisson: 0.25,
    }];
    const FACE: [[usize; 3]; 1] = [[0, 1, 2]];
    const INDENTER: RigidIndenter = RigidIndenter {
        center: [0., 0., 0.],
        radius: 1.,
        surface: SphereSurface::Full,
    };
    fn system() -> ContactSystem<'static> {
        ContactSystem::prepare(
            &NODES,
            &CELLS,
            &MAT,
            &FACE,
            DeterminantTolerance::Relative(1e-14),
        )
        .unwrap()
    }
    #[test]
    fn unconstrained_penetration_is_raw_contact_force_without_prescribed_rows() {
        let state = [0.; 12];
        let out = system()
            .assemble(&state, INDENTER, 12., TangentMode::ResidualOnly)
            .unwrap();
        let contact = crate::rigid_sphere_contact_assembly::assemble(
            &NODES,
            &FACE,
            &state,
            INDENTER,
            12.,
            TangentMode::ResidualOnly,
        )
        .unwrap();
        assert!(out.sample.jacobian.is_empty());
        assert!(out.bulk_energy.abs() < 1e-14 && out.contact_energy > 0.);
        assert!(
            out.active_faces == 1
                && out.active_quadrature_points == 3
                && out.minimum_sample_gap.unwrap() < 0.
        );
        assert_eq!(out.sample.residual, contact.residual);
        assert_eq!(out.indenter_force, contact.indenter_force);
        assert!(
            out.indenter_force[2] < 0.,
            "indenter reaction must point towards the solid"
        );
    }
    #[test]
    fn full_tangent_and_residual_only_match_energy_and_finite_differences() {
        let system = system();
        let state = [
            0.01, -0.005, 0.02, -0.01, 0.004, 0.01, 0.003, -0.007, 0.015, 0.004, 0.002, -0.01,
        ];
        let full = system
            .assemble(&state, INDENTER, 12., TangentMode::Full)
            .unwrap();
        let r = system
            .assemble(&state, INDENTER, 12., TangentMode::ResidualOnly)
            .unwrap();
        assert_eq!(full.sample.residual, r.sample.residual);
        assert!(r.sample.jacobian.is_empty());
        assert!(
            (full.bulk_energy - r.bulk_energy).abs() < 1e-13
                && (full.contact_energy - r.contact_energy).abs() < 1e-13
        );
        let h = 1e-6;
        for j in 0..12 {
            let mut plus = state;
            plus[j] += h;
            let mut minus = state;
            minus[j] -= h;
            let p = system
                .assemble(&plus, INDENTER, 12., TangentMode::ResidualOnly)
                .unwrap();
            let m = system
                .assemble(&minus, INDENTER, 12., TangentMode::ResidualOnly)
                .unwrap();
            let energy_grad = ((p.bulk_energy + p.contact_energy)
                - (m.bulk_energy + m.contact_energy))
                / (2. * h);
            assert!((energy_grad - full.sample.residual[j]).abs() < 2e-8);
            for i in 0..12 {
                let numerical = (p.sample.residual[i] - m.sample.residual[i]) / (2. * h);
                let value = full.sample.jacobian[i].get(&j).copied().unwrap_or(0.);
                assert!(
                    (numerical - value).abs() < 3e-8,
                    "row {i}, col {j}: {numerical} vs {value}"
                );
            }
        }
    }
    #[test]
    fn rejects_nonexterior_and_duplicate_contact_faces() {
        let nodes = [
            [0., 0., 0.],
            [1., 0., 0.],
            [0., 1., 0.],
            [0., 0., 1.],
            [1., 1., 1.],
        ];
        let cells = [[0, 1, 2, 3], [4, 1, 3, 2]];
        let mats = [MAT[0], MAT[0]];
        let tol = DeterminantTolerance::Relative(1e-14);
        assert!(ContactSystem::prepare(&nodes, &cells, &mats, &[[1, 2, 3]], tol).is_err());
        assert!(
            ContactSystem::prepare(&nodes, &cells, &mats, &[[0, 1, 2], [2, 1, 0]], tol).is_err()
        );
        assert!(ContactSystem::prepare(&nodes, &cells, &mats, &[[0, 1, 4]], tol).is_err());
    }
}

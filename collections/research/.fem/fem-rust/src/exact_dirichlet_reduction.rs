//! Scenario-neutral affine elimination for exact prescribed scalar DOFs.
//!
//! This isolated primitive does not register a Study. The caller assembles
//! physical residual and tangent at the expanded state, then restricts to
//! free rows/columns. In particular, it must not apply row-replacement
//! Dirichlet conditions before reducing the sample.
use crate::nonlinear_step::Sample;
use std::collections::BTreeMap;

pub(crate) struct ExactDirichlet {
    size: usize,
    fixed: BTreeMap<usize, f64>,
    free: Vec<usize>,
    free_index: Vec<Option<usize>>,
}

impl ExactDirichlet {
    pub(crate) fn new(size: usize, prescribed: &[(usize, f64)]) -> Result<Self, String> {
        if size == 0 {
            return Err("An exact Dirichlet reduction needs a nonempty state.".into());
        }
        let mut fixed = BTreeMap::new();
        for &(dof, value) in prescribed {
            if dof >= size || !value.is_finite() {
                return Err("Invalid exact Dirichlet DOF or value.".into());
            }
            if fixed.insert(dof, value).is_some() {
                return Err("Duplicate exact Dirichlet DOF.".into());
            }
        }
        let free: Vec<_> = (0..size).filter(|dof| !fixed.contains_key(dof)).collect();
        if free.is_empty() {
            return Err(
                "Exact Dirichlet reduction has no free DOFs; evaluate prescribed state directly."
                    .into(),
            );
        }
        let mut free_index = vec![None; size];
        for (i, &dof) in free.iter().enumerate() {
            free_index[dof] = Some(i);
        }
        Ok(Self {
            size,
            fixed,
            free,
            free_index,
        })
    }

    pub(crate) fn free_dofs(&self) -> &[usize] {
        &self.free
    }

    /// Extract a warm start; its old constrained values may differ from the
    /// new prescribed values, which `expand` will impose exactly.
    pub(crate) fn restrict_state(&self, state: &[f64]) -> Result<Vec<f64>, String> {
        if state.len() != self.size || state.iter().any(|v| !v.is_finite()) {
            return Err("Full state must be finite and match the reduction.".into());
        }
        Ok(self.free.iter().map(|&i| state[i]).collect())
    }

    pub(crate) fn expand(&self, free_state: &[f64]) -> Result<Vec<f64>, String> {
        if free_state.len() != self.free.len() || free_state.iter().any(|v| !v.is_finite()) {
            return Err("Free state must be finite and match the reduction.".into());
        }
        let mut state = vec![0.; self.size];
        for (&dof, &value) in &self.fixed {
            state[dof] = value;
        }
        for (&dof, &value) in self.free.iter().zip(free_state) {
            state[dof] = value;
        }
        Ok(state)
    }

    /// Returns `r_f` and `K_ff`; residual-only input produces no Jacobian.
    /// All entries, including discarded rows/columns, are validated first.
    pub(crate) fn reduce(&self, sample: Sample) -> Result<Sample, String> {
        if sample.residual.len() != self.size
            || sample.residual.iter().any(|v| !v.is_finite())
            || (!sample.jacobian.is_empty() && sample.jacobian.len() != self.size)
            || sample
                .jacobian
                .iter()
                .any(|row| row.iter().any(|(&j, v)| j >= self.size || !v.is_finite()))
        {
            return Err("Full residual/Jacobian must be finite and match the reduction.".into());
        }
        let residual = self.free.iter().map(|&i| sample.residual[i]).collect();
        let jacobian = if sample.jacobian.is_empty() {
            Vec::new()
        } else {
            self.free
                .iter()
                .map(|&i| {
                    sample.jacobian[i]
                        .iter()
                        .filter_map(|(&j, &value)| self.free_index[j].map(|col| (col, value)))
                        .collect()
                })
                .collect()
        };
        Ok(Sample { residual, jacobian })
    }

    /// Physical residual at fixed DOFs is the support force on the body for
    /// an equilibrium problem with external loads included in the residual.
    pub(crate) fn reactions(&self, residual: &[f64]) -> Result<Vec<(usize, f64)>, String> {
        if residual.len() != self.size || residual.iter().any(|v| !v.is_finite()) {
            return Err("Physical residual must be finite and match the reduction.".into());
        }
        Ok(self.fixed.keys().map(|&i| (i, residual[i])).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn nonzero_prescribed_values_are_expanded_before_restricting_physical_residual() {
        // U = (u0-u1)^2 + (u1-u2)^2/2, with u1=2 and u2=-1.
        // Free equilibrium u0=u1 is possible only if prescribed offsets enter
        // the physical assembly before extracting its free row.
        let map = ExactDirichlet::new(3, &[(1, 2.), (2, -1.)]).unwrap();
        assert_eq!(map.free_dofs(), &[0]);
        assert_eq!(map.restrict_state(&[1.5, 0., 0.]).unwrap(), vec![1.5]);
        let state = map.expand(&[1.5]).unwrap();
        assert_eq!(state, vec![1.5, 2., -1.]);
        let residual = vec![
            2. * (state[0] - state[1]),
            -2. * (state[0] - state[1]) + (state[1] - state[2]),
            state[2] - state[1],
        ];
        let jacobian = vec![
            BTreeMap::from([(0, 2.), (1, -2.)]),
            BTreeMap::from([(0, -2.), (1, 3.), (2, -1.)]),
            BTreeMap::from([(1, -1.), (2, 1.)]),
        ];
        let reduced = map
            .reduce(Sample {
                residual: residual.clone(),
                jacobian,
            })
            .unwrap();
        assert_eq!(reduced.residual, vec![-1.]);
        assert_eq!(reduced.jacobian[0][&0], 2.);
        assert_eq!(map.reactions(&residual).unwrap(), vec![(1, 4.), (2, -3.)]);
        let r = map
            .reduce(Sample {
                residual,
                jacobian: Vec::new(),
            })
            .unwrap();
        assert!(r.jacobian.is_empty());
    }
    #[test]
    fn rejects_invalid_constraints_shapes_and_discarded_invalid_entries() {
        assert!(ExactDirichlet::new(3, &[(3, 0.)]).is_err());
        assert!(ExactDirichlet::new(3, &[(1, 0.), (1, 0.)]).is_err());
        assert!(ExactDirichlet::new(2, &[(0, 0.), (1, 0.)]).is_err());
        let map = ExactDirichlet::new(3, &[(1, 2.)]).unwrap();
        assert!(map.expand(&[0.]).is_err());
        assert!(map.reactions(&[0.; 2]).is_err());
        let mut jac = vec![BTreeMap::new(); 3];
        jac[1].insert(2, f64::NAN);
        assert!(
            map.reduce(Sample {
                residual: vec![0.; 3],
                jacobian: jac
            })
            .is_err()
        );
    }
}

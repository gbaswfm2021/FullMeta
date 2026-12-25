//! Compatible curl eigenmodes with a point-local auxiliary field.
//! Eliminating the auxiliary produces a sparse curl energy. A scalar
//! potential multiplier removes its exact gradient kernel in the primary
//! mass metric. The common companion pencil uses the signed temporal rate.
use super::PencilMode;
use crate::nedelec::discrete_gradient::DiscreteGradient;
use crate::solver_common::{C, SolverCache, c_abs, c_add, c_conj, c_mul, c_scale};
use crate::transient_edge::EdgeTransientMesh;
use crate::transient_plan::{SampleLocation, SampledCoefficient, StateLayout, TransientPlan};
use crate::transient_step::{LinearOptions, SparseMatrix};
use crate::transient_triangle::TriangleTransientMesh;
use crate::weak_form::Operator::{Curl, Value};
use std::collections::{BTreeMap, HashMap};

pub(crate) struct CurlBasis {
    value: [f64; 3],
    curl: [C; 3],
}

pub(crate) trait CompatibleCurlSpace {
    fn dof_count(&self) -> usize;
    fn scalar_gradient(&self, free: &[Option<usize>], kz: f64) -> Result<DiscreteGradient, String>;
    fn visit_curl_samples(
        &self, kz: f64, quadrature: &str,
        visit: impl FnMut(SampleLocation, &[usize], &[usize], &[CurlBasis], &[f64], f64) -> Result<(), String>,
    ) -> Result<(), String>;
    fn nodal_field_values(
        &self, plan: &TransientPlan, layout: &StateLayout, state: &[C], field: usize,
    ) -> Result<Vec<[C; 3]>, String>;
}

impl CompatibleCurlSpace for EdgeTransientMesh {
    fn dof_count(&self) -> usize { self.dof_count() }

    fn scalar_gradient(&self, free: &[Option<usize>], _: f64) -> Result<DiscreteGradient, String> {
        self.scalar_gradient(free)
    }

    fn visit_curl_samples(
        &self, _: f64, quadrature: &str,
        mut visit: impl FnMut(SampleLocation, &[usize], &[usize], &[CurlBasis], &[f64], f64) -> Result<(), String>,
    ) -> Result<(), String> {
        let quadrature = crate::quadrature::tetrahedron_positive(quadrature)?;
        let mut samples = Vec::new();
        self.visit_volume_samples(0., &quadrature, |location, nodes, dofs, basis, barycentric, weight| {
            samples.clear();
            samples.extend(basis.iter().map(|basis| CurlBasis {
                value: basis.value,
                curl: basis.curl.map(|re| C { re, im: 0. }),
            }));
            visit(location, &nodes, dofs, &samples, barycentric, weight)
        })
    }

    fn nodal_field_values(
        &self, plan: &TransientPlan, layout: &StateLayout, state: &[C], field: usize,
    ) -> Result<Vec<[C; 3]>, String> { self.nodal_field_values(plan, layout, state, field) }
}

impl CompatibleCurlSpace for TriangleTransientMesh {
    fn dof_count(&self) -> usize { self.dof_count() }

    fn scalar_gradient(&self, free: &[Option<usize>], kz: f64) -> Result<DiscreteGradient, String> {
        self.scalar_gradient(free, kz)
    }

    fn visit_curl_samples(
        &self, kz: f64, quadrature: &str,
        mut visit: impl FnMut(SampleLocation, &[usize], &[usize], &[CurlBasis], &[f64], f64) -> Result<(), String>,
    ) -> Result<(), String> {
        let kz = C { re: kz, im: 0. };
        let mut samples = Vec::with_capacity(6);
        self.visit_volume_samples(0., quadrature, |location, nodes, dofs, basis, barycentric, weight| {
            samples.clear();
            for basis in basis {
                samples.push(CurlBasis {
                    value: [basis.value[0], basis.value[1], basis.value[2]],
                    curl: crate::weak_form::trial_curl_sample(basis, 2, kz)?,
                });
            }
            visit(location, nodes, dofs, &samples, barycentric, weight)
        })
    }

    fn nodal_field_values(
        &self, plan: &TransientPlan, layout: &StateLayout, state: &[C], field: usize,
    ) -> Result<Vec<[C; 3]>, String> { self.nodal_field_values(plan, layout, state, field) }
}

pub(crate) struct LocalCurlTerms {
    primary_mass: String,
    auxiliary_mass: String,
    damping: Option<String>,
    forward: String,
    adjoint: String,
}

pub(crate) struct Sample {
    mass: f64,
    inverse_auxiliary: f64,
    coupling: f64,
}

impl LocalCurlTerms {
    pub(crate) fn from_plan(plan: &TransientPlan) -> Result<Self, String> {
        if !matches!(plan.dimension, 2 | 3)
            || plan.operator_dimension != 3
            || plan.fields.len() != 2
            || plan.fields.iter().any(|field| field.components != 3)
        {
            return Err("Compatible curl modes require two three-component fields.".into());
        }
        let mut mass = None;
        let mut auxiliary = None;
        let mut damping = None;
        let mut forward = None;
        let mut adjoint = None;
        for term in &plan.terms {
            let destination = match (
                term.test_field,
                term.trial_field,
                term.derivative.is_some(),
                term.form.operators(),
            ) {
                (0, 0, true, (Value, Value)) => &mut mass,
                (1, 1, true, (Value, Value)) => &mut auxiliary,
                (0, 0, false, (Value, Value)) => &mut damping,
                (1, 0, false, (Value, Curl)) => &mut forward,
                (0, 1, false, (Curl, Value)) => &mut adjoint,
                _ => {
                    return Err(
                        "Compatible curl modes require value masses and paired curl couplings."
                            .into(),
                    );
                }
            };
            if destination.replace(term.coefficient.clone()).is_some() {
                return Err("The compatible curl form has a repeated operator term.".into());
            }
        }
        Ok(Self {
            primary_mass: mass.ok_or("Missing primary curl-field mass.")?,
            auxiliary_mass: auxiliary.ok_or("Missing auxiliary curl-field mass.")?,
            damping,
            forward: forward.ok_or("Missing forward curl coupling.")?,
            adjoint: adjoint.ok_or("Missing adjoint curl coupling.")?,
        })
    }

    pub(crate) fn sample(
        &self,
        coefficients: &HashMap<String, SampledCoefficient>,
    ) -> Option<Sample> {
        let scalar = |key: &str| match coefficients.get(key) {
            Some(SampledCoefficient::Scalar(c)) if c.re.is_finite() && c.im == 0. => Some(c.re),
            _ => None,
        };
        let mass = scalar(&self.primary_mass)?;
        let auxiliary_mass = scalar(&self.auxiliary_mass)?;
        let coupling = scalar(&self.forward)?;
        if mass <= 0.
            || auxiliary_mass <= 0.
            || coupling == 0.
            || scalar(&self.adjoint)? != -coupling
            || self
                .damping
                .as_deref()
                .is_some_and(|key| scalar(key) != Some(0.))
        {
            return None;
        }
        Some(Sample {
            mass,
            inverse_auxiliary: 1. / auxiliary_mass,
            coupling,
        })
    }
}

pub(crate) fn solve(
    mesh: &impl CompatibleCurlSpace,
    fixed: &[(usize, C)],
    kz: f64,
    quadrature: &str,
    target: C,
    count: usize,
    krylov: usize,
    options: &LinearOptions<'_>,
    mut coefficients: impl FnMut(SampleLocation) -> Result<Option<Sample>, String>,
) -> Result<Option<Vec<PencilMode>>, String> {
    let raw = mesh.dof_count();
    let mut eliminated = vec![false; raw];
    for &(dof, value) in fixed {
        if dof >= raw || value != C::default() {
            return Ok(None);
        }
        eliminated[dof] = true;
    }
    let free_raw = (0..raw).filter(|&i| !eliminated[i]).collect::<Vec<_>>();
    let n = free_raw.len();
    if n == 0 {
        return Ok(None);
    }
    let mut free = vec![None; raw];
    for (index, &raw) in free_raw.iter().enumerate() {
        free[raw] = Some(index);
    }
    let gradient = mesh.scalar_gradient(&free, kz)?;
    let mut mass = vec![BTreeMap::new(); n];
    let mut stiffness = vec![BTreeMap::new(); n];
    let mut compatible = true;
    mesh.visit_curl_samples(kz, quadrature, |location, _, local, basis, _, weight| {
        if compatible {
            if let Some(sample) = coefficients(location)? {
                let mass_weight = weight * sample.mass;
                let curl_weight =
                    weight * sample.coupling * sample.coupling * sample.inverse_auxiliary;
                for (i, row) in local
                    .iter()
                    .enumerate()
                    .filter_map(|(i, &raw)| free[raw].map(|row| (i, row)))
                {
                    for (j, column) in local
                        .iter()
                        .enumerate()
                        .filter_map(|(j, &raw)| free[raw].map(|column| (j, column)))
                    {
                        mass[row].entry(column).or_insert(C::default()).re +=
                            mass_weight * crate::simplex::dot(basis[i].value, basis[j].value);
                        let curl_product = basis[i].curl.into_iter().zip(basis[j].curl)
                            .fold(C::default(), |sum, (test, trial)| c_add(sum, c_mul(c_conj(test), trial)));
                        let entry = stiffness[row].entry(column).or_default();
                        *entry = c_add(*entry, c_scale(curl_product, curl_weight));
                    }
                }
            } else {
                compatible = false;
            }
        }
        Ok(())
    })?;
    if !compatible {
        return Ok(None);
    }
    let mass_scale = normalize_matrix(&mut mass)?;
    let stiffness_scale = normalize_matrix(&mut stiffness)?;
    let time_rate = stiffness_scale.sqrt() / mass_scale.sqrt();
    let shift = c_scale(target, 1. / time_rate);
    let n_potentials = gradient.columns;
    let mut gauge = vec![BTreeMap::new(); n_potentials];
    for (row, entries) in mass.iter().enumerate() {
        for (&column, &value) in entries {
            for (&potential, &derivative) in &gradient.rows[column] {
                let entry = gauge[potential].entry(row).or_default();
                *entry = c_add(*entry, c_conj(c_mul(value, derivative)));
            }
        }
    }
    let mut potential_stiffness = stiffness.clone();
    let mut potential_mass = mass.clone();
    potential_mass.resize_with(n + n_potentials, BTreeMap::new);
    for (index, row) in gauge.iter_mut().enumerate() {
        let norm = row.values().copied().map(c_abs).fold(0., f64::hypot);
        if !norm.is_finite() || norm <= f64::MIN_POSITIVE {
            return Err("A compatible curl potential has zero mass coupling.".into());
        }
        for (&dof, entry) in row.iter_mut() {
            *entry = c_scale(*entry, 1. / norm);
            potential_stiffness[dof].insert(n + index, c_conj(*entry));
        }
        potential_stiffness.push(row.clone());
    }
    let zero = vec![BTreeMap::new(); n + n_potentials];
    let (a, b) =
        super::linearize_quadratic_polynomial(&potential_stiffness, &zero, &potential_mass)?;
    let candidates = super::solve_generalized_sparse_pencil(
        &a,
        &b,
        shift,
        count,
        krylov,
        options.tolerance,
        options.backend,
        options.ordering,
        options.threads,
        &mut SolverCache::default(),
    )?;
    for entry in stiffness.iter_mut().flat_map(BTreeMap::values_mut) {
        *entry = c_scale(*entry, -1.);
    }
    let mut modes = Vec::with_capacity(count);
    for mut mode in candidates {
        mode.vector.truncate(n);
        super::normalize(&mut mode.vector)?;
        let squared = c_mul(mode.eigenvalue, mode.eigenvalue);
        let residual = super::pencil_residual(&stiffness, &mass, squared, &mode.vector)
            .max(super::norm(&super::matvec(&gauge, &mode.vector)));
        if mode.eigenvalue == C::default() || !residual.is_finite() || residual > options.tolerance
        {
            return Err("A recovered curl mode does not satisfy the compatible spatial equation and potential constraint.".into());
        }
        let mut vector = vec![C::default(); raw];
        for (&dof, value) in free_raw.iter().zip(mode.vector) {
            vector[dof] = value;
        }
        super::orient_mode(&mut vector);
        modes.push(PencilMode {
            eigenvalue: c_scale(mode.eigenvalue, time_rate),
            vector,
            relative_residual: residual,
        });
    }
    Ok(Some(modes))
}

fn normalize_matrix(matrix: &mut SparseMatrix) -> Result<f64, String> {
    let scale = matrix
        .iter()
        .flat_map(BTreeMap::values)
        .copied()
        .map(c_abs)
        .fold(0., f64::max);
    if !scale.is_finite() || scale <= f64::MIN_POSITIVE {
        return Err("Compatible curl stiffness or mass has no finite nonzero scale.".into());
    }
    for entry in matrix.iter_mut().flat_map(BTreeMap::values_mut) {
        *entry = c_scale(*entry, 1. / scale);
    }
    Ok(scale)
}

pub(crate) fn recover_auxiliary(
    mesh: &impl CompatibleCurlSpace,
    node_count: usize,
    primary: &[C],
    rate: C,
    kz: f64,
    quadrature: &str,
    mut coefficients: impl FnMut(SampleLocation) -> Result<Option<Sample>, String>,
) -> Result<Vec<Vec<C>>, String> {
    let mut field = vec![vec![C::default(); node_count]; 3];
    let mut weights = vec![0.; node_count];
    mesh.visit_curl_samples(
        kz,
        quadrature,
        |location, nodes, local, basis, barycentric, weight| {
            let sample = coefficients(location)?
                .ok_or("Curl recovery requires the same constitutive coefficients as assembly.")?;
            let factor = C {
                re: -sample.inverse_auxiliary * sample.coupling,
                im: 0.,
            }
            .div(rate);
            let curl: [C; 3] = std::array::from_fn(|axis| {
                local
                    .iter()
                    .zip(basis)
                    .fold(C::default(), |sum, (&dof, sample)| {
                        c_add(sum, c_mul(primary[dof], sample.curl[axis]))
                    })
            });
            for (&node, &shape) in nodes.iter().zip(barycentric) {
                let projection = weight * shape;
                weights[node] += projection;
                for (component, value) in field.iter_mut().zip(curl) {
                    component[node] =
                        c_add(component[node], c_scale(c_mul(factor, value), projection));
                }
            }
            Ok(())
        },
    )?;
    for component in &mut field {
        for (value, &weight) in component.iter_mut().zip(&weights) {
            if weight > 0. {
                *value = c_scale(*value, 1. / weight);
            }
        }
    }
    Ok(field)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auxiliary_field_recovers_curl_with_the_signed_temporal_factor() {
        let nodes = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [0., 0., 1.]];
        let tet = [0, 1, 2, 3];
        let mesh = EdgeTransientMesh::prepare(&nodes, &[(tet, 1)], 1).unwrap();
        let topology = crate::nedelec_driver::topology(&[tet], nodes.len(), 1).unwrap();
        let mut primary = vec![C::default(); mesh.dof_count()];
        primary[topology.elements[0][0]].re = 1.;
        for direction in [1., -1.] {
            let field = recover_auxiliary(&mesh, nodes.len(), &primary,
                C { re: 0., im: 2. * direction }, 0., "standard",
                |_| Ok(Some(Sample { mass: 1., inverse_auxiliary: 1., coupling: 1. }))).unwrap();
            for (axis, expected) in [0., -direction, direction].into_iter().enumerate() {
                assert!(field[axis].iter().all(|v| v.re.abs() < 1e-13 && (v.im - expected).abs() < 1e-13));
            }
        }
    }

    #[test]
    fn triangle_curl_annihilates_the_constrained_longitudinal_gradient() {
        let nodes = [[0.,0.,0.], [1.,0.,0.], [1.,1.,0.], [0.,1.,0.], [0.4,0.6,0.]];
        let mesh = TriangleTransientMesh::prepare(&nodes,
            &[([0,1,4],1), ([1,2,4],1), ([2,3,4],1), ([3,0,4],1)]).unwrap();
        let mut free = (0..mesh.dof_count()).map(Some).collect::<Vec<_>>();
        for edge in [[0,1], [1,2], [2,3], [3,0]] {
            free[mesh.edge_dof(edge).unwrap()] = None;
            free[mesh.longitudinal_node_dof(edge[0]).unwrap()] = None;
        }
        for (index, reduced) in free.iter_mut().flatten().enumerate() { *reduced = index; }
        for kz in [-2., 2.] {
            let gradient = mesh.scalar_gradient(&free, kz).unwrap();
            assert_eq!(gradient.columns, 1);
            let field = free.iter().map(|row| row.and_then(|row| gradient.rows[row].get(&0).copied())
                .unwrap_or_default()).collect::<Vec<_>>();
            mesh.visit_curl_samples(kz, "standard", |_, _, local, samples, _, _| {
                for axis in 0..3 {
                    let curl = local.iter().zip(samples).fold(C::default(), |sum, (&row, sample)| {
                        c_add(sum, c_mul(field[row], sample.curl[axis]))
                    });
                    assert!(c_abs(curl) < 1e-12);
                }
                Ok(())
            }).unwrap();
        }
    }
}

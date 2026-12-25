//! Sparse observable coordinates for a scalar simplex gradient and local
//! auxiliary fields. The caller supplies the already constrained pencil.
use crate::solver_common::{C, PhaseUnionFind, SolverCache, c_abs, c_add, c_conj, c_mul, c_scale};
use crate::transient_mesh::NodalMesh;
use crate::transient_plan::{SampledCoefficient, TransientPlan};
use crate::transient_step::{FixedDofMap, LinearOptions, SparseMatrix, TransientOperators};
use crate::weak_form::Operator::{Gradient, RotatedGradient, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};

const ONE: C = C { re: 1., im: 0. };

/// Derive the rate from the sample coefficients before multiplication by
/// the cell weight. Equal material rates then use exactly equal group keys.
pub(crate) struct LocalGradientTerms {
    primary_masses: Vec<String>,
    mass: String,
    damping: Option<String>,
    gradient: String,
    dimension: usize,
}

impl LocalGradientTerms {
    pub(crate) fn from_plan(plan: &TransientPlan) -> Result<Self, String> {
        if plan.fields.len() != 2
            || plan.fields[0].components != 1
            || plan.fields[1].components != plan.dimension
            || plan.operator_dimension != plan.dimension
        {
            return Err("Local gradient modes require one nodal scalar and a full-dimensional local vector.".into());
        }
        let mut mass = None;
        let mut primary_masses = Vec::new();
        let mut damping = None;
        let mut adjoint = false;
        let mut gradient = None;
        for term in &plan.terms {
            match (term.test_field, term.trial_field, term.derivative.is_some(), term.form.operators()) {
                (0, 0, true, (Value, Value)) => primary_masses.push(term.coefficient.clone()),
                (0, 0, false, (Value, Value)) => {}
                (1, 1, true, (Value, Value)) if mass.is_none() => mass = Some(term.coefficient.clone()),
                (1, 1, false, (Value, Value)) if damping.is_none() => damping = Some(term.coefficient.clone()),
                (0, 1, false, (Gradient | RotatedGradient, Value)) if !adjoint => adjoint = true,
                (1, 0, false, (Value, Gradient | RotatedGradient)) if gradient.is_none() => gradient = Some(term.coefficient.clone()),
                _ => return Err("Local gradient modes require a scalar value block and signed gradient coupling to the local vector.".into()),
            }
        }
        if !adjoint {
            return Err("Local gradient modes require both gradient couplings.".into());
        }
        if primary_masses.is_empty() {
            return Err("Local gradient primary mass is missing.".into());
        }
        let gradient = gradient.ok_or("Local gradient coefficient is missing.")?;
        let mass = mass.ok_or("Local gradient auxiliary mass is missing.")?;
        Ok(Self {
            primary_masses,
            mass,
            damping,
            gradient,
            dimension: plan.dimension,
        })
    }

    pub(crate) fn rate(
        &self,
        coefficients: &HashMap<String, SampledCoefficient>,
    ) -> Result<Option<f64>, String> {
        let scalar = |key: &str| match coefficients.get(key) {
            Some(SampledCoefficient::Scalar(value)) if value.im == 0. && value.re.is_finite() => {
                Ok(value.re)
            }
            _ => Err(format!(
                "Local gradient coefficient {key:?} must be finite and real."
            )),
        };
        let mass = scalar(&self.mass)?;
        let mut primary_mass = 0.;
        for key in &self.primary_masses {
            primary_mass += scalar(key)?;
        }
        if mass <= 0. || primary_mass <= 0. || !primary_mass.is_finite() {
            // The range split requires a positive mass inner product. Keep
            // the original discretization for previously admitted signed coefficients.
            return Ok(None);
        }
        let damping = self
            .damping
            .as_deref()
            .map(scalar)
            .transpose()?
            .unwrap_or(0.);
        let rate = damping / mass;
        if !rate.is_finite() {
            return Err(
                "Local gradient rates need positive auxiliary mass and finite relaxation.".into(),
            );
        }
        if !spans_gradient(coefficients.get(&self.gradient), self.dimension) {
            return Err(
                "Local gradient modes need a full-rank coupling at every quadrature point.".into(),
            );
        }
        Ok(Some(rate))
    }
}

fn spans_gradient(coefficient: Option<&SampledCoefficient>, dimension: usize) -> bool {
    let values = match coefficient {
        Some(SampledCoefficient::Scalar(value)) => {
            return super::finite(*value) && *value != C::default();
        }
        Some(SampledCoefficient::Tensor {
            rows,
            columns,
            values,
        }) if *rows == dimension
            && *columns == dimension
            && values.len() == dimension * dimension =>
        {
            values
        }
        _ => return false,
    };
    if values.iter().any(|value| !super::finite(*value)) {
        return false;
    }
    let scale = values.iter().copied().map(c_abs).fold(0., f64::max);
    if scale <= 0. || !scale.is_finite() {
        return false;
    }
    let v = values
        .iter()
        .map(|value| C {
            re: value.re / scale,
            im: value.im / scale,
        })
        .collect::<Vec<_>>();
    let minor = |a: usize, b: usize, c: usize, d: usize| {
        c_add(c_mul(v[a], v[d]), c_scale(c_mul(v[b], v[c]), -1.))
    };
    let determinant = if dimension == 2 {
        minor(0, 1, 2, 3)
    } else {
        c_add(
            c_add(
                c_mul(v[0], minor(4, 5, 7, 8)),
                c_scale(c_mul(v[1], minor(3, 5, 6, 8)), -1.),
            ),
            c_mul(v[2], minor(3, 4, 6, 7)),
        )
    };
    super::finite(determinant) && determinant != C::default()
}

pub(crate) struct GradientSite<'a> {
    /// Scalar simplex vertices. An eliminated essential vertex has no DOF.
    pub(crate) primary_dofs: &'a [Option<usize>],
    pub(crate) auxiliary_dofs: &'a [usize],
    pub(crate) relaxation: f64,
}

pub(crate) struct ObservablePencil {
    pub(crate) a: SparseMatrix,
    pub(crate) b: SparseMatrix,
    lift: SparseMatrix,
    coordinate_count: usize,
}

impl ObservablePencil {
    pub(crate) fn recover(&self, vector: &[C]) -> Result<Vec<C>, String> {
        if vector.len() != self.coordinate_count {
            return Err("Observable mode has the wrong coordinate count.".into());
        }
        Ok(super::matvec(&self.lift, vector))
    }
}

pub(crate) fn solve(
    operators: &TransientOperators,
    mapping: Option<&FixedDofMap<'_>>,
    mesh: &NodalMesh<'_>,
    samples_per_cell: usize,
    rates: &[f64],
    target: C,
    requested: usize,
    krylov: usize,
    options: &LinearOptions<'_>,
) -> Result<Vec<super::PencilMode>, String> {
    if samples_per_cell == 0
        || mesh.cells.len().checked_mul(samples_per_cell) != Some(rates.len())
        || mapping.is_some_and(|map| map.weights.iter().any(|weight| *weight != ONE))
    {
        return Err(
            "Local gradient modes require complete quadrature samples and unit periodic weights."
                .into(),
        );
    }
    let raw_primary = mesh.nodes.len();
    let (a, b, free, periodic, raw_dimension) =
        super::pencil_from_transient_operators(operators, mapping)?;
    if raw_primary.checked_add(
        rates
            .len()
            .checked_mul(mesh.dimension)
            .ok_or("Local gradient count overflow.")?,
    ) != Some(raw_dimension)
    {
        return Err("Local gradient sample DOFs do not match the assembled layout.".into());
    }
    let rep_count = periodic.as_ref().map_or(raw_dimension, |map| map.2);
    let mut free_index = vec![None; rep_count];
    for (index, &representative) in free.iter().enumerate() {
        free_index[representative] = Some(index);
    }
    let reduce = |raw| free_index[mapping.map_or(raw, |map| map.representative[raw])];
    let primary = (0..raw_primary)
        .filter_map(reduce)
        .max()
        .map_or(0, |highest| highest + 1);
    if primary == 0 {
        return Ok(Vec::new());
    }
    let cell_nodes = mesh
        .cells
        .iter()
        .map(|cell| cell.nodes.iter().copied().map(reduce).collect::<Vec<_>>())
        .collect::<Vec<_>>();
    let local_dofs = (raw_primary..raw_dimension)
        .map(|raw| reduce(raw).ok_or("A local gradient auxiliary DOF cannot be constrained."))
        .collect::<Result<Vec<_>, _>>()?;
    let sites = rates
        .iter()
        .zip(local_dofs.chunks_exact(mesh.dimension))
        .enumerate()
        .map(|(site, (&relaxation, auxiliary_dofs))| GradientSite {
            primary_dofs: &cell_nodes[site / samples_per_cell],
            auxiliary_dofs,
            relaxation,
        })
        .collect::<Vec<_>>();
    let mut pencil = observable_pencil(&a, &b, primary, &sites)?;
    let mut modes = pencil.solve_modes(&a, &b, &sites, target, requested, krylov, options)?;
    for mode in &mut modes {
        mode.vector = super::expand_mode(&mode.vector, &free, raw_dimension, periodic.as_ref())?;
        super::orient_mode(&mut mode.vector);
    }
    Ok(modes)
}

impl ObservablePencil {
    fn solve_modes(
        &mut self,
        original_a: &SparseMatrix,
        original_b: &SparseMatrix,
        sites: &[GradientSite<'_>],
        target: C,
        requested: usize,
        krylov: usize,
        options: &LinearOptions<'_>,
    ) -> Result<Vec<super::PencilMode>, String> {
        let n = self.a.len();
        let requested = requested.min(n);
        let scales = self
            .b
            .iter()
            .enumerate()
            .map(|(i, row)| {
                let mass = row.get(&i).copied().unwrap_or_default();
                if mass.re <= 0. || mass.im.abs() > 8. * f64::EPSILON * mass.re {
                    return Err(
                        "Observable gradient mass requires a positive diagonal.".to_string()
                    );
                }
                Ok(1. / mass.re.sqrt())
            })
            .collect::<Result<Vec<_>, _>>()?;
        for matrix in [&mut self.a, &mut self.b] {
            for (i, row) in matrix.iter_mut().enumerate() {
                for (&j, value) in row {
                    *value = c_scale(c_scale(*value, scales[i]), scales[j]);
                }
            }
        }
        let rate_scale = self
            .a
            .iter()
            .flat_map(|row| row.values().copied())
            .map(c_abs)
            .fold(c_abs(target), f64::max)
            .max(f64::MIN_POSITIVE);
        for value in self.a.iter_mut().flat_map(|row| row.values_mut()) {
            *value = C {
                re: value.re / rate_scale,
                im: value.im / rate_scale,
            };
        }
        let (_, constants) = gradient_components(&sites.iter().collect::<Vec<_>>())?;
        let mut modes = Vec::new();
        for constant in constants {
            let mut state = vec![C::default(); original_a.len()];
            for &node in &constant {
                state[node] = ONE;
            }
            // Check both actions. A signed boundary form can remove a
            // geometric constant, even when the material has no losses.
            if !is_exact_constant(original_a, &state, &constant) {
                continue;
            }
            let residual = super::pencil_residual(original_a, original_b, C::default(), &state);
            if residual > options.tolerance {
                continue;
            }
            let mut scaled = vec![C::default(); n];
            for &node in &constant {
                scaled[node].re = 1. / scales[node];
            }
            let mass_action = super::matvec(&self.b[..n], &scaled);
            let norm = super::dot(&scaled, &mass_action).re.sqrt();
            if !norm.is_finite() || norm <= 0. {
                return Err("A stationary gradient mode has invalid mass.".into());
            }
            let border = self.a.len();
            let mut constraint = BTreeMap::new();
            for (row, value) in mass_action.into_iter().enumerate() {
                if value != C::default() {
                    let weight = c_scale(value, 1. / norm);
                    self.a[row].insert(border, weight);
                    constraint.insert(row, c_conj(weight));
                }
            }
            self.a.push(constraint);
            self.b.push(BTreeMap::new());
            super::normalize(&mut state)?;
            modes.push(super::PencilMode {
                eigenvalue: C::default(),
                vector: state,
                relative_residual: residual,
            });
        }
        let dynamic = n - modes.len();
        let exact_zeros_needed = if target == C::default() {
            modes.len().min(requested)
        } else {
            0
        };
        let count = (requested - exact_zeros_needed).min(dynamic);
        if count > 0 {
            let shift = C {
                re: target.re / rate_scale,
                im: target.im / rate_scale,
            };
            let mut cache = SolverCache::default();
            let mut last_error = String::new();
            let mut checked = None;
            for offset in [0., 1e-7, -1e-6, 1e-5] {
                let probe = C {
                    re: shift.re,
                    im: shift.im + offset,
                };
                let probe_count = if offset == 0. {
                    count
                } else {
                    dynamic.min(krylov).min(count.saturating_add(3))
                };
                match super::solve_generalized_sparse_pencil(
                    &self.a,
                    &self.b,
                    probe,
                    probe_count,
                    krylov,
                    options.tolerance,
                    options.backend,
                    options.ordering,
                    options.threads,
                    &mut cache,
                ) {
                    Ok(mut candidates) => {
                        let radius = candidates
                            .last()
                            .map_or(0., |mode| distance(mode.eigenvalue, probe));
                        candidates.sort_by(|left, right| {
                            distance(left.eigenvalue, shift)
                                .total_cmp(&distance(right.eigenvalue, shift))
                        });
                        if offset != 0.
                            && probe_count < dynamic
                            && radius
                                < distance(candidates[count - 1].eigenvalue, shift) + offset.abs()
                        {
                            last_error = "Offset search did not cover the full requested radius around the original shift.".into();
                            continue;
                        }
                        candidates.truncate(count);
                        let mut recovered = Vec::new();
                        for mut mode in candidates {
                            mode.vector.truncate(n);
                            for (value, scale) in mode.vector.iter_mut().zip(&scales) {
                                *value = c_scale(*value, *scale);
                            }
                            mode.vector = self.recover(&mode.vector)?;
                            super::normalize(&mut mode.vector)?;
                            mode.eigenvalue = c_scale(mode.eigenvalue, rate_scale);
                            mode.relative_residual = super::pencil_residual(
                                original_a,
                                original_b,
                                mode.eigenvalue,
                                &mode.vector,
                            );
                            if mode.relative_residual.is_finite()
                                && mode.relative_residual <= options.tolerance
                            {
                                recovered.push(mode);
                            }
                        }
                        if recovered.len() == count {
                            checked = Some(recovered);
                            break;
                        }
                        last_error = format!(
                            "Only {} of {count} recovered modes satisfy the original gradient pencil.",
                            recovered.len()
                        );
                    }
                    Err(error) => last_error = error,
                }
            }
            modes.extend(checked.ok_or(last_error)?);
        }
        modes.sort_by(|left, right| {
            distance(left.eigenvalue, target).total_cmp(&distance(right.eigenvalue, target))
        });
        modes.truncate(requested);
        Ok(modes)
    }
}

fn distance(value: C, target: C) -> f64 {
    (value.re - target.re).hypot(value.im - target.im)
}

fn is_exact_constant(a: &SparseMatrix, state: &[C], members: &[usize]) -> bool {
    // Primary damping is assembled from value/value terms. Require its
    // action on the constant to vanish in both directions so a small but
    // nonzero loss stays physical. Gradient cancellation is checked by the
    // full-pencil residual with its arithmetic roundoff bound.
    let present = members.iter().copied().collect::<BTreeSet<_>>();
    let mut column_sums = BTreeMap::<usize, C>::new();
    for &row in members {
        let mut sum = C::default();
        for (&column, &value) in &a[row] {
            if present.contains(&column) {
                sum = c_add(sum, c_mul(value, state[column]));
                let total = column_sums.entry(column).or_default();
                *total = c_add(*total, value);
            }
        }
        if sum != C::default() {
            return false;
        }
    }
    column_sums.values().all(|value| *value == C::default())
}

/// The full P1 gradient kernel contains one constant per unanchored active
/// component. Periodic identifications must have unit weight when forming
/// `primary_dofs`. Work only on touched coordinates, which keeps the cost
/// local when a material has many distinct pointwise relaxation rates.
fn gradient_components(
    sites: &[&GradientSite<'_>],
) -> Result<(BTreeSet<usize>, Vec<Vec<usize>>), String> {
    let indices = sites
        .iter()
        .flat_map(|site| site.primary_dofs.iter().flatten().copied())
        .collect::<BTreeSet<_>>();
    let offset = indices
        .iter()
        .enumerate()
        .map(|(i, &dof)| (dof, i))
        .collect::<BTreeMap<_, _>>();
    let mut groups = PhaseUnionFind::new(indices.len());
    let mut pins = Vec::new();
    for site in sites {
        let mut free = site.primary_dofs.iter().flatten();
        let Some(first) = free.next() else {
            continue;
        };
        let representative = offset[first];
        for node in free {
            groups.constrain(representative, offset[node], ONE)?;
        }
        if site.primary_dofs.iter().any(Option::is_none) {
            pins.push(representative);
        }
    }
    let (representative, _, count) = groups.mapping();
    let mut anchored = vec![false; count];
    for pin in pins {
        anchored[representative[pin]] = true;
    }
    let mut components = vec![Vec::new(); count];
    for (dof, group) in indices.iter().copied().zip(representative) {
        if !anchored[group] {
            components[group].push(dof);
        }
    }
    components.retain(|group| !group.is_empty());
    Ok((indices, components))
}

fn congruence(matrix: &SparseMatrix, lift: &SparseMatrix, dimension: usize) -> SparseMatrix {
    let mut result = vec![BTreeMap::new(); dimension];
    for (row, entries) in matrix.iter().enumerate() {
        for (&column, &value) in entries {
            if c_abs(value) == 0. {
                continue;
            }
            for (&i, &test) in &lift[row] {
                let test_value = c_mul(c_conj(test), value);
                for (&j, &trial) in &lift[column] {
                    let entry = result[i].entry(j).or_default();
                    *entry = c_add(*entry, c_mul(test_value, trial));
                }
            }
        }
    }
    result
}

/// Retain range(N⁻¹G) separately at each local relaxation rate, where A's
/// off-diagonal blocks are Gᴴ and −G. A sparse nodal gauge spans each range,
/// and the congruence keeps the original signed temporal eigenvalue. If a
/// group is full row rank, the original auxiliary coordinates are cheaper.
pub(crate) fn observable_pencil(
    a: &SparseMatrix,
    b: &SparseMatrix,
    primary_count: usize,
    sites: &[GradientSite<'_>],
) -> Result<ObservablePencil, String> {
    let rows = a.len();
    if b.len() != rows
        || primary_count == 0
        || primary_count >= rows
        || a.iter()
            .chain(b)
            .any(|row| row.iter().any(|(&j, &v)| j >= rows || !super::finite(v)))
    {
        return Err(
            "Local gradient pencil has invalid sparse operators or field dimensions.".into(),
        );
    }
    let mut owned = vec![false; rows - primary_count];
    let mut groups = BTreeMap::<u64, Vec<&GradientSite<'_>>>::new();
    for site in sites {
        let rate = site.relaxation;
        if !rate.is_finite()
            || !matches!(site.auxiliary_dofs.len(), 2 | 3)
            || site.primary_dofs.len() != site.auxiliary_dofs.len() + 1
            || site
                .primary_dofs
                .iter()
                .flatten()
                .any(|&j| j >= primary_count)
        {
            return Err("Local gradient site has an invalid simplex, rate or node map.".into());
        }
        let nodes = site
            .primary_dofs
            .iter()
            .flatten()
            .copied()
            .collect::<BTreeSet<_>>();
        for &row in site.auxiliary_dofs {
            if !(primary_count..rows).contains(&row)
                || std::mem::replace(&mut owned[row - primary_count], true)
            {
                return Err(
                    "Local auxiliary DOFs must belong to exactly one gradient site.".into(),
                );
            }
            let mass = b[row].get(&row).copied().unwrap_or_default();
            let damping = a[row].get(&row).copied().unwrap_or_default();
            let expected = -rate * mass.re;
            if mass.re <= 0.
                || mass.im != 0.
                || damping.im != 0.
                || !expected.is_finite()
                || (damping.re - expected).abs()
                    > 8. * f64::EPSILON * damping.re.abs().max(expected.abs())
                || b[row].iter().any(|(&j, &v)| j != row && c_abs(v) != 0.)
                || a[row].iter().any(|(&j, &v)| {
                    if j == row || c_abs(v) == 0. {
                        return false;
                    }
                    if !nodes.contains(&j) {
                        return true;
                    }
                    let opposite = a[j].get(&row).copied().unwrap_or_default();
                    c_abs(c_add(opposite, c_conj(v)))
                        > 8. * f64::EPSILON * c_abs(opposite).max(c_abs(v))
                })
            {
                return Err("Local gradient block must have positive diagonal mass, scalar relaxation and signed adjoint coupling.".into());
            }
        }
        groups
            .entry(if rate == 0. { 0 } else { rate.to_bits() })
            .or_default()
            .push(site);
    }
    if owned.contains(&false) {
        return Err("Local gradient pencil has unassigned auxiliary DOFs.".into());
    }
    for row in 0..primary_count {
        if b[row].range(primary_count..).any(|(_, &v)| c_abs(v) != 0.)
            || a[row].range(primary_count..).any(|(&j, &v)| {
                let opposite = a[j].get(&row).copied().unwrap_or_default();
                c_abs(c_add(v, c_conj(opposite)))
                    > 8. * f64::EPSILON * c_abs(v).max(c_abs(opposite))
            })
        {
            return Err("Primary gradient block has inconsistent auxiliary coupling.".into());
        }
    }

    let mut lift = vec![BTreeMap::new(); rows];
    for (row, entries) in lift[..primary_count].iter_mut().enumerate() {
        entries.insert(row, ONE);
    }
    let mut dimension = primary_count;
    for sites in groups.values() {
        let (mut independent, constants) = gradient_components(sites)?;
        for component in constants {
            independent.remove(&component[0]);
        }
        let auxiliary_count = sites
            .iter()
            .map(|site| site.auxiliary_dofs.len())
            .sum::<usize>();
        if independent.len() > auxiliary_count {
            return Err("Local gradient rank exceeds its auxiliary dimension.".into());
        }
        let auxiliary = sites
            .iter()
            .flat_map(|site| site.auxiliary_dofs.iter().copied());
        if independent.len() == auxiliary_count {
            for row in auxiliary {
                lift[row].insert(dimension, ONE);
                dimension += 1;
            }
            continue;
        }
        let potentials = independent
            .into_iter()
            .enumerate()
            .map(|(index, node)| (node, dimension + index))
            .collect::<BTreeMap<_, _>>();
        dimension += potentials.len();
        for row in auxiliary {
            for (&column, &value) in a[row].range(..primary_count) {
                if let Some(&potential) = potentials.get(&column) {
                    let mass = b[row][&row].re;
                    lift[row].insert(
                        potential,
                        C {
                            re: -value.re / mass,
                            im: -value.im / mass,
                        },
                    );
                }
            }
        }
    }
    let a = congruence(a, &lift, dimension);
    let b = congruence(b, &lift, dimension);
    Ok(ObservablePencil {
        a,
        b,
        lift,
        coordinate_count: dimension,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::solver_common::SolverCache;

    #[test]
    fn observable_gradient_keeps_a_visible_root_at_an_auxiliary_relaxation_pole() {
        // Two disconnected scalar DOFs. The first has a complex pair and
        // local invisible modes at -1. The second has a visible mode at
        // that same -1, and a second real mode at -2.5.
        let real = |value| C { re: value, im: 0. };
        let a = vec![
            BTreeMap::from([(0, real(-1.)), (2, real(2.)), (4, real(3.))]),
            BTreeMap::from([(1, real(-0.5)), (6, ONE)]),
            BTreeMap::from([(0, real(-2.)), (2, real(-1.))]),
            BTreeMap::from([(3, real(-1.))]),
            BTreeMap::from([(0, real(-3.)), (4, real(-1.))]),
            BTreeMap::from([(5, real(-1.))]),
            BTreeMap::from([(1, real(-1.)), (6, real(-3.))]),
            BTreeMap::from([(7, real(-3.))]),
        ];
        let b = (0..a.len()).map(|i| BTreeMap::from([(i, ONE)])).collect();
        let sites = [
            GradientSite {
                primary_dofs: &[Some(0), None, None],
                auxiliary_dofs: &[2, 3],
                relaxation: 1.,
            },
            GradientSite {
                primary_dofs: &[Some(0), None, None],
                auxiliary_dofs: &[4, 5],
                relaxation: 1.,
            },
            GradientSite {
                primary_dofs: &[None, Some(1), None],
                auxiliary_dofs: &[6, 7],
                relaxation: 3.,
            },
        ];
        assert!(observable_pencil(&a, &b, 2, &sites[..2]).is_err());
        let reduced = observable_pencil(&a, &b, 2, &sites).unwrap();
        assert_eq!(reduced.a.len(), 4);
        let modes = super::super::solve_generalized_sparse_pencil(
            &reduced.a,
            &reduced.b,
            real(0.),
            4,
            4,
            1e-11,
            "faer",
            "amd",
            1,
            &mut SolverCache::default(),
        )
        .unwrap();
        let expected = [
            real(-1.),
            real(-2.5),
            C {
                re: -1.,
                im: 13_f64.sqrt(),
            },
            C {
                re: -1.,
                im: -13_f64.sqrt(),
            },
        ];
        for target in expected {
            assert!(
                modes
                    .iter()
                    .any(|mode| c_abs(c_add(mode.eigenvalue, c_scale(target, -1.))) < 1e-12)
            );
        }
        for mode in &modes {
            let recovered = reduced.recover(&mode.vector).unwrap();
            assert!(super::super::pencil_residual(&a, &b, mode.eigenvalue, &recovered) < 1e-12);
        }
    }

    #[test]
    fn observable_gradient_keeps_nearby_relaxation_rates_distinct() {
        let real = |value| C { re: value, im: 0. };
        let rate = 1. + 1e-6;
        let a = vec![
            BTreeMap::from([(1, ONE), (3, ONE)]),
            BTreeMap::from([(0, real(-1.)), (1, real(-1.))]),
            BTreeMap::from([(2, real(-1.))]),
            BTreeMap::from([(0, real(-1.)), (3, real(-rate))]),
            BTreeMap::from([(4, real(-rate))]),
        ];
        let b = (0..a.len()).map(|i| BTreeMap::from([(i, ONE)])).collect();
        let sites = [
            GradientSite {
                primary_dofs: &[Some(0), None, None],
                auxiliary_dofs: &[1, 2],
                relaxation: 1.,
            },
            GradientSite {
                primary_dofs: &[Some(0), None, None],
                auxiliary_dofs: &[3, 4],
                relaxation: rate,
            },
        ];
        let reduced = observable_pencil(&a, &b, 1, &sites).unwrap();
        assert_eq!(reduced.a.len(), 3);
        let modes = super::super::solve_generalized_sparse_pencil(
            &reduced.a,
            &reduced.b,
            real(0.),
            3,
            3,
            1e-11,
            "faer",
            "amd",
            1,
            &mut SolverCache::default(),
        )
        .unwrap();
        let decay = modes
            .iter()
            .find(|mode| mode.eigenvalue.im.abs() < 1e-12)
            .unwrap();
        assert!((decay.eigenvalue.re + 1.000000500000125).abs() < 1e-12);
        let recovered = reduced.recover(&decay.vector).unwrap();
        assert!((1e-7..1e-6).contains(&c_abs(recovered[0])));
        assert!(super::super::pencil_residual(&a, &b, decay.eigenvalue, &recovered) < 1e-12);
    }
}

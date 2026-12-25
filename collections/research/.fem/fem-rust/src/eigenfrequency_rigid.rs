//! Rigid nullspaces for nodal symmetric-gradient forms with a paired time state.
//! The contract selects the operator family. Geometry and constraints supply
//! the exact eigenvectors and their first-order generalized companions.
use super::{PencilMode, pencil_from_transient_operators};
use crate::solver_common::{C, PhaseUnionFind, SolverCache, c_abs, c_add, c_scale};
use crate::transient_mesh::NodalMesh;
use crate::transient_step::{FixedDofMap, LinearOptions, SparseMatrix, TransientOperators};
use std::collections::{BTreeMap, btree_map::Entry};

const ONE: C = C { re: 1., im: 0. };
type SparseVector = BTreeMap<usize, C>;

struct Chain {
    root: SparseVector,
    companion: SparseVector,
    residual: f64,
    undamped: bool,
}

impl Chain {
    fn zero_mode(&self, dimension: usize) -> PencilMode {
        let mut vector = vec![C::default(); dimension];
        add_sparse(&mut vector, &self.root, ONE);
        PencilMode {
            eigenvalue: C::default(),
            vector,
            relative_residual: self.residual,
        }
    }
}

pub(crate) fn solve(
    operators: &TransientOperators,
    mapping: Option<&FixedDofMap<'_>>,
    mesh: &NodalMesh<'_>,
    target: C,
    requested: usize,
    krylov: usize,
    options: &LinearOptions<'_>,
) -> Result<Option<Vec<PencilMode>>, String> {
    if mapping.is_some_and(|map| map.weights.iter().any(|weight| *weight != ONE)) {
        return Ok(None);
    }
    let (a, b, free, periodic, raw_dimension) =
        pencil_from_transient_operators(operators, mapping)?;
    let field_dofs = mesh.nodes.len() * mesh.dimension;
    if field_dofs.checked_mul(2) != Some(raw_dimension) {
        return Err("Rigid-motion modes require two matching nodal vector fields.".into());
    }
    let rep_count = periodic.as_ref().map_or(raw_dimension, |map| map.2);
    let mut inverses = vec![None; rep_count];
    for (index, &representative) in free.iter().enumerate() {
        inverses[representative] = Some(index);
    }
    let reduced = |dof| inverses[mapping.map_or(dof, |map| map.representative[dof])];
    let pairs = (0..field_dofs).map(|raw| {
        match (reduced(raw), reduced(raw + field_dofs)) {
            (Some(u), Some(v)) => Ok(Some((u, v))),
            (None, None) => Ok(None),
            _ => Err("Rigid-motion displacements and their rates have different homogeneous constraints."),
        }
    }).collect::<Result<Vec<_>, _>>()?;
    let motions = constrained_motions(mesh, &pairs)?;
    if motions.is_empty() {
        return Ok(None);
    }
    let mut chains = Vec::new();
    for motion in motions {
        let norm = motion
            .iter()
            .fold(0_f64, |norm, &(_, _, value)| norm.hypot(value));
        if norm <= f64::MIN_POSITIVE || !norm.is_finite() {
            return Ok(None);
        }
        let mut root = SparseVector::new();
        let mut companion = SparseVector::new();
        for (u, v, amplitude) in motion {
            let value = C {
                re: amplitude / norm,
                im: 0.,
            };
            root.insert(u, value);
            companion.insert(v, value);
        }
        let mut state = vec![C::default(); a.len()];
        add_sparse(&mut state, &root, ONE);
        let residual = super::pencil_residual(&a, &b, C::default(), &state);
        if !residual.is_finite() || residual > options.tolerance {
            // A degenerate case or a modified spatial operator can remove the
            // geometric mode. Keep the general pencil available in that case.
            return Ok(None);
        }
        // The declared kinematic blocks are equal, even after applying the
        // same constraints to both fields. A dissipative rate operator can
        // prevent the companion from being a generalized zero eigenvector.
        let undamped = a.iter().zip(&b).all(|(spatial, mass)| {
            sparse_action(spatial, &companion) == sparse_action(mass, &root)
        });
        chains.push(Chain {
            root,
            companion,
            undamped,
            residual,
        });
    }
    let mut modes = Vec::new();
    if target == C::default() && requested <= chains.len() {
        modes.extend(
            chains
                .iter()
                .take(requested)
                .map(|chain| chain.zero_mode(a.len())),
        );
    } else {
        if chains.iter().any(|chain| !chain.undamped) {
            return Ok(None);
        }
        let dynamic_count = a
            .len()
            .checked_sub(2 * chains.len())
            .ok_or("Rigid-motion states exceed the pencil dimension.")?;
        let maximum = requested.min(dynamic_count);
        if maximum > 0 {
            let n = a.len();
            let mut bordered_a = a.clone();
            let mut bordered_b = b.clone();
            let mut columns = Vec::with_capacity(chains.len());
            for chain in &chains {
                let u_col = append_constraint(&mut bordered_a, &mut bordered_b, &b, &chain.root)?;
                let v_col =
                    append_constraint(&mut bordered_a, &mut bordered_b, &b, &chain.companion)?;
                columns.push((u_col, v_col));
            }
            let mut request = requested.saturating_sub(chains.len()).max(1).min(maximum);
            let zero_distance = c_abs(target);
            let mut cache = SolverCache::default();
            let dynamic = loop {
                let candidates = super::solve_generalized_sparse_pencil(
                    &bordered_a,
                    &bordered_b,
                    target,
                    request,
                    krylov,
                    options.tolerance,
                    options.backend,
                    options.ordering,
                    options.threads,
                    &mut cache,
                )
                .map_err(|error| format!("With {} rigid modes separated: {error}", chains.len()))?;
                let last = candidates[request - 1].eigenvalue;
                let distance = (last.re - target.re).hypot(last.im - target.im);
                // A known zero belongs in the result if the closest dynamic
                // modes reach its distance from the target. Otherwise more
                // dynamics may outrank the stationary modes.
                if request == maximum || distance >= zero_distance {
                    break candidates;
                }
                request = request.saturating_mul(2).min(maximum);
            };
            for mut mode in dynamic {
                let rate = mode.eigenvalue;
                if rate == C::default() {
                    return Err(
                        "The deflated symmetric-gradient pencil returned an additional zero mode."
                            .into(),
                    );
                }
                let multipliers = mode.vector.split_off(n);
                for (index, (chain, (u_scale, v_scale))) in chains.iter().zip(&columns).enumerate()
                {
                    // A Q = 0 and A V = B Q. Undo the border multiplier to
                    // recover the eigenvector of the original pencil.
                    let v = c_scale(multipliers[2 * index + 1], -*v_scale).div(rate);
                    let q = c_add(v, c_scale(multipliers[2 * index], -*u_scale)).div(rate);
                    add_sparse(&mut mode.vector, &chain.root, q);
                    add_sparse(&mut mode.vector, &chain.companion, v);
                }
                super::normalize(&mut mode.vector)?;
                mode.relative_residual = super::pencil_residual(&a, &b, rate, &mode.vector);
                if !mode.relative_residual.is_finite() || mode.relative_residual > options.tolerance
                {
                    return Err(
                        "Recovered mode does not satisfy the original symmetric-gradient pencil."
                            .into(),
                    );
                }
                modes.push(mode);
            }
        }
        modes.extend(
            chains
                .iter()
                .take(requested)
                .map(|chain| chain.zero_mode(a.len())),
        );
        let distance = |s: C| (s.re - target.re).hypot(s.im - target.im);
        modes.sort_by(|left, right| {
            distance(left.eigenvalue).total_cmp(&distance(right.eigenvalue))
        });
        modes.truncate(requested);
    }
    for mode in &mut modes {
        mode.vector = super::expand_mode(&mode.vector, &free, raw_dimension, periodic.as_ref())?;
        super::orient_mode(&mut mode.vector);
    }
    Ok(Some(modes))
}

fn append_constraint(
    a: &mut SparseMatrix,
    b: &mut SparseMatrix,
    original_mass: &SparseMatrix,
    direction: &SparseVector,
) -> Result<f64, String> {
    let action = original_mass
        .iter()
        .map(|row| sparse_action(row, direction))
        .collect::<Vec<_>>();
    let largest = action.iter().copied().map(c_abs).fold(0., f64::max);
    if !largest.is_finite() || largest < f64::MIN_POSITIVE {
        return Err("Rigid-motion constraint has a zero or non-finite mass action.".into());
    }
    let column = a.len();
    let scale = 1. / largest;
    for (row, value) in action.into_iter().enumerate() {
        if value != C::default() {
            a[row].insert(column, c_scale(value, scale));
        }
    }
    a.push(direction.clone());
    b.push(BTreeMap::new());
    Ok(scale)
}

fn sparse_action(row: &SparseVector, vector: &SparseVector) -> C {
    row.iter()
        .filter_map(|(column, value)| vector.get(column).map(|entry| (*value, *entry)))
        .fold(C::default(), |sum, (value, entry)| {
            c_add(sum, crate::solver_common::c_mul(value, entry))
        })
}

fn add_sparse(vector: &mut [C], direction: &SparseVector, factor: C) {
    for (&index, &value) in direction {
        vector[index] = c_add(vector[index], crate::solver_common::c_mul(value, factor));
    }
}

type Motion = Vec<(usize, usize, f64)>;

fn constrained_motions(
    mesh: &NodalMesh<'_>,
    dofs: &[Option<(usize, usize)>],
) -> Result<Vec<Motion>, String> {
    let dimension = mesh.dimension;
    let terms = dimension * (dimension + 1) / 2;
    let mut bodies = PhaseUnionFind::new(mesh.nodes.len());
    let mut active = vec![false; mesh.nodes.len()];
    for cell in mesh.cells {
        let Some((&first, rest)) = cell.nodes.split_first() else {
            continue;
        };
        active[first] = true;
        for &node in rest {
            active[node] = true;
            bodies.constrain(first, node, ONE)?;
        }
    }
    let (membership, _, body_count) = bodies.mapping();
    let mut linked = PhaseUnionFind::new(body_count);
    let mut first_dof = BTreeMap::new();
    for (raw, pair) in dofs.iter().enumerate() {
        let node = raw / dimension;
        if let Some((u, _)) = pair.filter(|_| active[node]) {
            match first_dof.entry(u) {
                Entry::Vacant(entry) => {
                    entry.insert(membership[node]);
                }
                Entry::Occupied(entry) => linked.constrain(*entry.get(), membership[node], ONE)?,
            }
        }
    }
    let (linked_body, _, count) = linked.mapping();
    let mut groups = vec![BTreeMap::<usize, Vec<usize>>::new(); count];
    for (node, (&body, is_active)) in membership.iter().zip(active).enumerate() {
        if is_active {
            groups[linked_body[body]]
                .entry(body)
                .or_default()
                .push(node);
        }
    }
    let mut motions = Vec::new();
    for group in groups.into_iter().filter(|group| !group.is_empty()) {
        let size = group.len() * terms;
        let mut constraints = Vec::new();
        let mut rows = BTreeMap::<(usize, usize), Vec<f64>>::new();
        for (index, nodes) in group.into_values().enumerate() {
            let origin = mesh.nodes[nodes[0]];
            let scale = nodes
                .iter()
                .flat_map(|&node| {
                    (0..dimension).map(move |axis| (mesh.nodes[node][axis] - origin[axis]).abs())
                })
                .fold(f64::MIN_POSITIVE, f64::max);
            for node in nodes {
                let coords = std::array::from_fn::<_, 3, _>(|axis| {
                    (mesh.nodes[node][axis] - origin[axis]) / scale
                });
                for axis in 0..dimension {
                    let mut row = vec![0.; size];
                    let offset = index * terms;
                    row[offset + axis] = 1.;
                    let mut term = offset + dimension;
                    for first in 0..dimension {
                        for second in (first + 1)..dimension {
                            if axis == first {
                                row[term] = coords[second];
                            }
                            if axis == second {
                                row[term] = -coords[first];
                            }
                            term += 1;
                        }
                    }
                    if let Some(pair) = dofs[node * dimension + axis] {
                        match rows.entry(pair) {
                            Entry::Vacant(entry) => {
                                entry.insert(row);
                            }
                            Entry::Occupied(entry) => {
                                for (a, b) in row.iter_mut().zip(entry.get()) {
                                    *a -= b;
                                }
                                add_independent(&mut constraints, row);
                            }
                        }
                    } else {
                        add_independent(&mut constraints, row);
                    }
                }
            }
        }
        let rank = constraints.len();
        for index in 0..size {
            let mut axis = vec![0.; size];
            axis[index] = 1.;
            add_independent(&mut constraints, axis);
        }
        for direction in &constraints[rank..] {
            motions.push(
                rows.iter()
                    .filter_map(|(&(u, v), row)| {
                        let amplitude = row.iter().zip(direction).map(|(a, b)| a * b).sum::<f64>();
                        (amplitude != 0.).then_some((u, v, amplitude))
                    })
                    .collect(),
            );
        }
    }
    Ok(motions)
}

fn add_independent(basis: &mut Vec<Vec<f64>>, mut vector: Vec<f64>) {
    for _ in 0..2 {
        for axis in basis.iter() {
            let projection = axis.iter().zip(&vector).map(|(a, b)| a * b).sum::<f64>();
            for (value, component) in vector.iter_mut().zip(axis) {
                *value -= projection * component;
            }
        }
    }
    let length = vector.iter().fold(0_f64, |norm, &value| norm.hypot(value));
    if length > 64. * f64::EPSILON * vector.len() as f64 {
        for component in &mut vector {
            *component /= length;
        }
        basis.push(vector);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::transient_mesh::NodalCell;

    #[test]
    fn geometry_builds_only_rigid_motions_that_survive_constraints() {
        for dimension in [2, 3] {
            let nodes = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [0., 0., 1.]];
            let count = dimension + 1;
            let mesh = NodalMesh {
                dimension,
                nodes: &nodes[..count],
                cells: &[NodalCell {
                    nodes: (0..count).collect(),
                    tag: 1,
                }],
            };
            let field_dofs = count * dimension;
            let all = (0..field_dofs)
                .map(|i| Some((i, i + field_dofs)))
                .collect::<Vec<_>>();
            assert_eq!(
                constrained_motions(&mesh, &all).unwrap().len(),
                dimension * (dimension + 1) / 2
            );
            let mut pinned = all.clone();
            pinned[..dimension].fill(None);
            let rotations = constrained_motions(&mesh, &pinned).unwrap();
            assert_eq!(rotations.len(), dimension * (dimension - 1) / 2);
            assert!(rotations.iter().flatten().all(|(u, _, _)| *u >= dimension));
            let mut tied = all;
            let (first, second) = tied.split_at_mut(dimension);
            second[..dimension].copy_from_slice(first);
            let admissible = constrained_motions(&mesh, &tied).unwrap();
            assert_eq!(
                admissible.len(),
                dimension + (dimension - 1) * (dimension - 2) / 2
            );
        }
    }
}

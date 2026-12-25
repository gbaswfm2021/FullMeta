//! Exact incidence from the compatible scalar potential to oriented edge
//! moments, with homogeneous tangential trace conditions.
use super::{EDGES, FACES, canonical_points};
use crate::simplex::{norm, sub};
use crate::solver_common::{C, PhaseUnionFind};
use crate::transient_step::SparseMatrix;
use std::collections::{BTreeMap, BTreeSet};

const ONE: C = C { re: 1., im: 0. };

pub(crate) struct DiscreteGradient {
    pub(crate) rows: SparseMatrix,
    pub(crate) columns: usize,
}

/// The scalar basis is continuous P1 for order 1. For order 2 it adds one
/// hierarchical edge bubble 4 λ_i λ_j, giving the full continuous P2 space.
/// Remove one constant per connected component and identify the scalar
/// vertex potentials at the two ends of each prescribed tangential edge.
pub(crate) fn assemble(
    nodes: &[[f64; 3]],
    tets: &[[usize; 4]],
    element_dofs: &[Vec<usize>],
    order: u8,
    free: &[Option<usize>],
) -> Result<DiscreteGradient, String> {
    let mut edges = BTreeMap::new();
    let mut regions = PhaseUnionFind::new(nodes.len());
    let mut potentials = PhaseUnionFind::new(nodes.len());
    for (tet, dofs) in tets.iter().zip(element_dofs) {
        for (edge, [a, b]) in EDGES.iter().copied().enumerate() {
            let canonical = canonical_points(vec![tet[a], tet[b]], nodes);
            let [lo, hi] = [canonical[0], canonical[1]];
            let first = dofs[edge * usize::from(order)];
            let second = (order == 2).then(|| dofs[edge * 2 + 1]);
            let constrained = free[first].is_none();
            if second.is_some_and(|dof| free[dof].is_none() != constrained) {
                return Err(
                    "The compatible gradient needs both tangential moments of a constrained edge."
                        .into(),
                );
            }
            if edges.insert([lo, hi], (first, second)).is_none() {
                regions.constrain(lo, hi, ONE)?;
                if constrained {
                    potentials.constrain(lo, hi, ONE)?;
                }
            }
        }
    }

    let (region, _, _) = regions.mapping();
    let (potential, _, _) = potentials.mapping();
    let mut origins = BTreeMap::new();
    let mut classes = BTreeSet::new();
    for &[lo, hi] in edges.keys() {
        for node in [lo, hi] {
            origins.entry(region[node]).or_insert(potential[node]);
            classes.insert(potential[node]);
        }
    }
    for pin in origins.values() {
        classes.remove(pin);
    }
    let vertex_ids = classes
        .into_iter()
        .enumerate()
        .map(|(i, key)| (key, i))
        .collect::<BTreeMap<_, _>>();
    let mut columns = vertex_ids.len();
    let mut rows = vec![BTreeMap::new(); free.iter().flatten().count()];
    let mut bubbles = BTreeMap::new();
    for (&[lo, hi], &(first, second)) in &edges {
        let Some(row) = free[first] else { continue };
        let length = norm(sub(nodes[hi], nodes[lo]));
        let scale = if order == 1 { 1. } else { 1. / length };
        add_vertex_difference(&mut rows[row], &vertex_ids, &potential, lo, hi, scale);
        if let Some(row) = second.and_then(|dof| free[dof]) {
            rows[row].insert(
                columns,
                C {
                    re: -4. / (3. * length),
                    im: 0.,
                },
            );
            bubbles.insert([lo, hi], columns);
            columns += 1;
        }
    }
    if order == 2 {
        for (tet, dofs) in tets.iter().zip(element_dofs) {
            for (face, corners) in FACES.iter().enumerate() {
                let vertices =
                    canonical_points(corners.iter().map(|&local| tet[local]).collect(), nodes);
                let lo = vertices[0];
                for (mode, &hi) in vertices[1..].iter().enumerate() {
                    let mut entries = BTreeMap::new();
                    let length = norm(sub(nodes[hi], nodes[lo]));
                    add_vertex_difference(
                        &mut entries,
                        &vertex_ids,
                        &potential,
                        lo,
                        hi,
                        1. / length,
                    );
                    for [a, b] in [
                        [vertices[0], vertices[1]],
                        [vertices[0], vertices[2]],
                        [vertices[1], vertices[2]],
                    ] {
                        if let Some(&column) = bubbles.get(&[a, b]) {
                            let derivative = i32::from(a == hi) + i32::from(b == hi)
                                - i32::from(a == lo)
                                - i32::from(b == lo);
                            if derivative != 0 {
                                entries.insert(
                                    column,
                                    C {
                                        re: 4. * f64::from(derivative) / (3. * length),
                                        im: 0.,
                                    },
                                );
                            }
                        }
                    }
                    match free[dofs[12 + face * 2 + mode]] {
                        Some(row) => rows[row] = entries,
                        None if !entries.is_empty() => return Err(
                            "The prescribed face moments do not define a compatible scalar trace."
                                .into(),
                        ),
                        None => {}
                    }
                }
            }
        }
    }
    Ok(DiscreteGradient { rows, columns })
}

fn add_vertex_difference(
    row: &mut BTreeMap<usize, C>,
    ids: &BTreeMap<usize, usize>,
    potential: &[usize],
    lo: usize,
    hi: usize,
    scale: f64,
) {
    if potential[lo] == potential[hi] {
        return;
    }
    if let Some(&id) = ids.get(&potential[lo]) {
        row.insert(id, C { re: -scale, im: 0. });
    }
    if let Some(&id) = ids.get(&potential[hi]) {
        row.insert(id, C { re: scale, im: 0. });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::nedelec::{bases_at, quadratic_candidates, second_interpolation};
    use crate::simplex::{geometry, grad_lambda, points_for};

    #[test]
    fn both_moment_orders_represent_curl_free_potentials_with_prescribed_trace() {
        let nodes = [[0., 0., 0.], [1., 0., 0.], [0., 1.4, 0.], [0.1, 0.2, 2.]];
        for order in [1, 2] {
            for tet in [[2, 0, 3, 1], [0, 1, 2, 3]] {
                let topology = crate::nedelec_driver::topology(&[tet], nodes.len(), order).unwrap();
                let dofs = &topology.elements[0];
                let blocked = (0..EDGES.len())
                    .flat_map(|index| {
                        let [a, b] = EDGES[index];
                        let fixed = tet[a] != 3 && tet[b] != 3;
                        (0..usize::from(order)).filter_map(move |m| {
                            fixed.then_some(dofs[index * usize::from(order) + m])
                        })
                    })
                    .chain(
                        FACES
                            .iter()
                            .enumerate()
                            .filter(|_| order == 2)
                            .filter(|(_, ids)| ids.iter().all(|id| tet[*id] != 3))
                            .flat_map(|(face, _)| [dofs[12 + face * 2], dofs[13 + face * 2]]),
                    )
                    .collect::<BTreeSet<_>>();
                let mut count = 0;
                let free = (0..topology.count)
                    .map(|raw| {
                        (!blocked.contains(&raw)).then(|| {
                            let i = count;
                            count += 1;
                            i
                        })
                    })
                    .collect::<Vec<_>>();
                let gradient = assemble(&nodes, &[tet], &topology.elements, order, &free).unwrap();
                assert_eq!(gradient.columns, if order == 1 { 1 } else { 4 });
                let geom = geometry(points_for(tet, &nodes)).unwrap();
                let candidates = quadratic_candidates();
                let interpolation = (order == 2)
                    .then(|| second_interpolation(geom, tet, &nodes, &candidates).unwrap());
                for point in [[0.2, 0.3, 0.4], [0.1, 0.2, 0.3]] {
                    let basis = bases_at(
                        order,
                        geom,
                        grad_lambda(geom),
                        tet,
                        &nodes,
                        interpolation.as_ref(),
                        &candidates,
                        point,
                    );
                    for column in 0..gradient.columns {
                        let mut curl = [0_f64; 3];
                        for (local, raw) in dofs.iter().copied().enumerate() {
                            let coefficient = free[raw]
                                .and_then(|row| gradient.rows[row].get(&column))
                                .copied()
                                .unwrap_or_default();
                            for (entry, sample) in curl.iter_mut().zip(basis[local].curl) {
                                *entry += coefficient.re * sample;
                            }
                        }
                        assert!(norm(curl) < 2e-12, "order {order}, curl {curl:?}");
                    }
                }
            }
        }
    }
}

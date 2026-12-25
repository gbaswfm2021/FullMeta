//! Geometry and P1 basis gradients for straight simplex elements.

/// Geometric degeneracy policy is an explicit numerical choice. Different
/// current scenarios historically use different tolerances; the caller selects
/// the policy until those contracts are consolidated.
#[derive(Clone, Copy)]
pub(crate) enum DeterminantTolerance {
    /// Reject determinants at or below this fraction of the longest edge cubed.
    Relative(f64),
    /// Reject determinants with absolute magnitude below this value.
    Absolute(f64),
}

pub(crate) fn sub(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
pub(crate) fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    (0..3).map(|axis| a[axis] * b[axis]).sum()
}
pub(crate) fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// Return physical volume and barycentric gradients on a tetrahedron. The
/// gradients retain the actual vertex ordering even for a reversed element.
pub(crate) fn tetra_p1(points: [[f64; 3]; 4], tolerance: DeterminantTolerance)
    -> Result<(f64, [[f64; 3]; 4]), String> {
    let a = sub(points[1], points[0]);
    let b = sub(points[2], points[0]);
    let c = sub(points[3], points[0]);
    let determinant = dot(a, cross(b, c));
    if !determinant.is_finite() {
        return Err("Tetrahedron has a non-finite determinant.".into());
    }
    let valid = match tolerance {
        DeterminantTolerance::Relative(factor) if factor.is_finite() && factor >= 0.0 => {
            let scale = dot(a, a).max(dot(b, b)).max(dot(c, c)).sqrt();
            scale != 0.0 && determinant.abs() > factor * scale.powi(3)
        },
        DeterminantTolerance::Absolute(minimum) if minimum.is_finite() && minimum >= 0.0 => {
            determinant != 0.0 && determinant.abs() >= minimum
        },
        _ => return Err("Invalid tetrahedron degeneracy tolerance.".into()),
    };
    if !valid {
        return Err("Tetrahedron is degenerate under the declared tolerance.".into());
    }
    let mut gradients = [[0.0; 3]; 4];
    for (index, cofactor) in [cross(b, c), cross(c, a), cross(a, b)].into_iter().enumerate() {
        for axis in 0..3 {
            gradients[index + 1][axis] = cofactor[axis] / determinant;
        }
    }
    for axis in 0..3 {
        gradients[0][axis] = -gradients[1][axis] - gradients[2][axis] - gradients[3][axis];
    }
    Ok((determinant.abs() / 6.0, gradients))
}

/// Shared local ordering for a straight ten-node tetrahedron: four vertices,
/// followed by the six edge midpoints. This is geometry/basis infrastructure,
/// not a scenario-specific element or a registered Study capability.
pub(crate) const TETRA_P2_EDGES: [(usize, usize); 6] =
    [(0, 1), (0, 2), (0, 3), (1, 2), (1, 3), (2, 3)];

/// Positive degree-four tetrahedral quadrature, returned as barycentric points
/// with weights normalized to sum to one. Constructed by a Duffy transform
/// from 4 x 3 x 3 Gauss--Legendre points on [0,1]^3. Multiplying these
/// weights by physical volume integrates on any affine tetrahedron. Degree
/// four is needed for the energy of a quadratic-displacement StVK solid;
/// the familiar four-point rule is only sufficient for linear elasticity.
pub(crate) fn tetra_degree4_quadrature() -> Vec<([f64; 4], f64)> {
    let r = [(0.06943184420297371,0.17392742256872693),
             (0.33000947820757187,0.32607257743127307),
             (0.6699905217924281,0.32607257743127307),
             (0.9305681557970262,0.17392742256872693)];
    let st = [(0.1127016653792583,5.0/18.0),(0.5,4.0/9.0),(0.8872983346207417,5.0/18.0)];
    let mut result=Vec::with_capacity(36);
    for (r,wr) in r {
        for (s,ws) in st {
            for (t,wt) in st {
                let bary=[(1.0-r)*(1.0-s)*(1.0-t),r,(1.0-r)*s,(1.0-r)*(1.0-s)*t];
                let weight=6.0*wr*ws*wt*(1.0-r)*(1.0-r)*(1.0-s);
                result.push((bary,weight));
            }
        }
    }
    result
}

/// Values and physical gradients of quadratic Lagrange shape functions at a
/// barycentric point, given the physical gradients of the four P1 functions.
pub(crate) fn tetra_p2_basis(
    barycentric: [f64; 4],
    linear_gradients: [[f64; 3]; 4],
) -> Result<([f64; 10], [[f64; 3]; 10]), String> {
    if barycentric.iter().chain(linear_gradients.iter().flatten()).any(|x| !x.is_finite()) {
        return Err("Quadratic tetrahedron basis inputs must be finite.".into());
    }
    if (barycentric.iter().sum::<f64>() - 1.0).abs() > 1e-10 {
        return Err("Tetrahedral barycentric coordinates must sum to one.".into());
    }
    let mut values = [0.; 10];
    let mut gradients = [[0.; 3]; 10];
    for i in 0..4 {
        values[i] = barycentric[i] * (2.0 * barycentric[i] - 1.0);
        for axis in 0..3 {
            gradients[i][axis] = (4.0 * barycentric[i] - 1.0) * linear_gradients[i][axis];
        }
    }
    for (edge, (i, j)) in TETRA_P2_EDGES.into_iter().enumerate() {
        values[4 + edge] = 4.0 * barycentric[i] * barycentric[j];
        for axis in 0..3 {
            gradients[4 + edge][axis] = 4.0 * (barycentric[i] * linear_gradients[j][axis]
                + barycentric[j] * linear_gradients[i][axis]);
        }
    }
    Ok((values, gradients))
}

/// Add shared geometric midpoint nodes to a conforming straight P1 tetrahedral
/// mesh. The original vertex indices remain unchanged, and a shared edge has
/// one global node regardless of either tetrahedron's local orientation.
pub(crate) fn tetra_p2_topology(
    points: &[[f64; 3]], elements: &[[usize; 4]],
) -> Result<(Vec<[f64; 3]>, Vec<[usize; 10]>), String> {
    if points.is_empty() || elements.is_empty() || points.iter().flatten().any(|x| !x.is_finite()) {
        return Err("Quadratic tetrahedral topology requires finite nonempty inputs.".into());
    }
    let mut vertices = points.to_vec();
    let mut edges = std::collections::BTreeMap::<(usize, usize), usize>::new();
    let mut quadratic = Vec::with_capacity(elements.len());
    for tet in elements {
        let mut sorted = *tet;
        sorted.sort_unstable();
        if sorted[3] >= points.len() || sorted.windows(2).any(|pair| pair[0] == pair[1]) {
            return Err("A quadratic tetrahedron has repeated or out-of-range vertices.".into());
        }
        let mut cell = [0usize; 10];
        cell[..4].copy_from_slice(tet);
        for (edge, (i, j)) in TETRA_P2_EDGES.into_iter().enumerate() {
            let (a, b) = (tet[i].min(tet[j]), tet[i].max(tet[j]));
            let id = *edges.entry((a, b)).or_insert_with(|| {
                let id = vertices.len();
                vertices.push(std::array::from_fn(|axis| points[a][axis] / 2.0 + points[b][axis] / 2.0));
                id
            });
            cell[4 + edge] = id;
        }
        quadratic.push(cell);
    }
    Ok((vertices, quadratic))
}


/// Coordinates in physical three-dimensional space.
pub(crate) type V3 = [f64; 3];

pub(crate) fn add(a: V3, b: V3) -> V3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

pub(crate) fn scale(a: V3, s: f64) -> V3 {
    [a[0] * s, a[1] * s, a[2] * s]
}

pub(crate) fn norm(a: V3) -> f64 {
    dot(a, a).sqrt()
}


#[derive(Clone, Copy)]
pub(crate) struct Geo {
    pub(crate) p0: V3,
    pub(crate) inv: [[f64; 3]; 3],
    pub(crate) j: [[f64; 3]; 3],
    pub(crate) det: f64,
}

pub(crate) fn geometry(points: [V3; 4]) -> Result<Geo, String> {
    let p0 = points[0];
    let mut j = [[0.0; 3]; 3];
    for r in 0..3 {
        for c in 0..3 {
            j[r][c] = points[c + 1][r] - p0[r];
        }
    }
    let [a, b, c] = j[0];
    let [d, e, f] = j[1];
    let [g, h, i] = j[2];
    let det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    if !det.is_finite() || det == 0.0 {
        return Err("Tetrahedral mesh contains a degenerate or non-finite element.".into());
    }
    let inv = [
        [
            (e * i - f * h) / det,
            (c * h - b * i) / det,
            (b * f - c * e) / det,
        ],
        [
            (f * g - d * i) / det,
            (a * i - c * g) / det,
            (c * d - a * f) / det,
        ],
        [
            (d * h - e * g) / det,
            (b * g - a * h) / det,
            (a * e - b * d) / det,
        ],
    ];
    if inv.iter().flatten().any(|value| !value.is_finite()) {
        return Err("A tetrahedral coordinate transform exceeds the finite numeric range.".into());
    }
    Ok(Geo { p0, inv, j, det })
}
pub(crate) fn ref_point(g: Geo, p: V3) -> V3 {
    let d = sub(p, g.p0);
    [dot(g.inv[0], d), dot(g.inv[1], d), dot(g.inv[2], d)]
}
pub(crate) fn grad_lambda(g: Geo) -> [V3; 4] {
    let s = add(add(g.inv[0], g.inv[1]), g.inv[2]);
    [scale(s, -1.0), g.inv[0], g.inv[1], g.inv[2]]
}

pub(crate) fn points_for(tet: [usize; 4], nodes: &[V3]) -> [V3; 4] {
    std::array::from_fn(|i| nodes[tet[i]])
}
pub(crate) fn face_area(p: [V3; 3]) -> f64 {
    norm(cross(sub(p[1], p[0]), sub(p[2], p[0]))) / 2.0
}


#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn degree4_tetra_quadrature_integrates_barycentric_monomials() {
        fn factorial(n: usize) -> f64 { (1..=n).fold(1.0, |a, v| a*v as f64) }
        let rule=tetra_degree4_quadrature();
        assert_eq!(rule.len(),36);
        for (point,weight) in &rule {
            assert!(*weight>0.0 && point.iter().all(|v|*v>0.0));
            assert!((point.iter().sum::<f64>()-1.0).abs()<1e-14);
        }
        for a in 0..=4 { for b in 0..=4-a { for c in 0..=4-a-b { for d in 0..=4-a-b-c {
            let powers=[a,b,c,d];
            let actual:f64=rule.iter().map(|(x,w)|w*(0..4).map(|i|x[i].powi(powers[i] as i32)).product::<f64>()).sum();
            let expected=6.0*powers.iter().map(|i|factorial(*i)).product::<f64>()/factorial(a+b+c+d+3);
            assert!((actual-expected).abs()<1e-14,"powers={powers:?}: {actual} != {expected}");
        }}}}
    }
    #[test]
    fn p2_basis_interpolates_nodes_and_reproduces_quadratic_fields() {
        let points = [[0.,0.,0.],[2.,0.,0.],[0.,3.,0.],[0.,0.,4.]];
        let (_, grad) = tetra_p1(points, DeterminantTolerance::Relative(1e-14)).unwrap();
        let mut bary_nodes = [[0.;4];10];
        for i in 0..4 { bary_nodes[i][i] = 1.; }
        for (k,(i,j)) in TETRA_P2_EDGES.into_iter().enumerate() {
            bary_nodes[4+k][i] = 0.5; bary_nodes[4+k][j] = 0.5;
        }
        for (node,bary) in bary_nodes.into_iter().enumerate() {
            let (values, _) = tetra_p2_basis(bary,grad).unwrap();
            for i in 0..10 { assert!((values[i] - if i == node {1.} else {0.}).abs() < 1e-14); }
        }
        let (nodes, _) = tetra_p2_topology(&points, &[[0,1,2,3]]).unwrap();
        let bary = [0.1,0.2,0.3,0.4];
        let (values, gradients) = tetra_p2_basis(bary,grad).unwrap();
        assert!((values.iter().sum::<f64>()-1.).abs()<1e-14);
        for axis in 0..3 { assert!(gradients.iter().map(|g|g[axis]).sum::<f64>().abs()<1e-14); }
        let x = 0.4; let y = 0.9; let z = 1.6;
        let f = |p: [f64;3]| p[0]*p[0] + 2.*p[1]*p[2] - 3.*p[2] + 1.;
        let interpolated: f64 = (0..10).map(|i|values[i]*f(nodes[i])).sum();
        assert!((interpolated-f([x,y,z])).abs()<1e-12);
        for axis in 0..3 {
            let derivative:f64=(0..10).map(|i|gradients[i][axis]*f(nodes[i])).sum();
            assert!((derivative-[2.*x,2.*z,2.*y-3.][axis]).abs()<1e-12);
        }
        assert!(tetra_p2_basis([0.;4],grad).is_err());
    }

    #[test]
    fn p2_topology_shares_edge_nodes_across_reversed_elements() {
        let points=[[0.,0.,0.],[1.,0.,0.],[0.,1.,0.],[0.,0.,1.],[0.,0.,-1.]];
        let (nodes,cells)=tetra_p2_topology(&points,&[[0,1,2,3],[2,1,0,4]]).unwrap();
        assert_eq!(nodes.len(),14); // 5 vertices + 9 distinct edges
        assert_eq!(cells[0][4],cells[1][7]); // shared 0--1
        assert_eq!(cells[0][5],cells[1][5]); // shared 0--2
        assert_eq!(cells[0][7],cells[1][4]); // shared 1--2
        assert_eq!(nodes[cells[0][4]],[0.5,0.,0.]);
        assert!(tetra_p2_topology(&points,&[[0,1,1,3]]).is_err());
        assert!(tetra_p2_topology(&points,&[[0,1,2,9]]).is_err());
    }
    #[test]
    fn p1_gradients_follow_vertex_order_and_reproduce_affine_fields() {
        let points = [[0.,0.,0.],[2.,0.,0.],[0.,3.,0.],[0.,0.,4.]];
        let (volume, gradients) = tetra_p1(points, DeterminantTolerance::Absolute(1e-30)).unwrap();
        assert!((volume - 4.0).abs() < 1e-12);
        for axis in 0..3 {
            let derivative: f64 = (0..4).map(|i| (2.0*points[i][0]-3.0*points[i][1]+4.0*points[i][2]+1.0)*gradients[i][axis]).sum();
            assert!((derivative - [2.,-3.,4.][axis]).abs() < 1e-12);
        }
        let reversed = [points[0], points[2], points[1], points[3]];
        let (other_volume, other_gradients) = tetra_p1(reversed, DeterminantTolerance::Relative(1e-14)).unwrap();
        assert_eq!(volume, other_volume);
        assert_eq!(gradients[1], other_gradients[2]);
        assert_eq!(gradients[2], other_gradients[1]);
    }
    #[test]
    fn rejects_degenerate_or_invalid_tolerance() {
        let points = [[0.,0.,0.], [1.,0.,0.], [0.,1.,0.], [1.,1.,0.]];
        assert!(tetra_p1(points, DeterminantTolerance::Relative(1e-14)).is_err());
        assert!(tetra_p1(points, DeterminantTolerance::Absolute(-1.0)).is_err());
    }

    #[test]
    fn affine_transform_retains_orientation_and_reference_coordinates() {
        let points = [[2., 4., 6.], [4., 4., 6.], [2., 7., 6.], [2., 4., 10.]];
        let transform = geometry(points).unwrap();
        assert!((transform.det - 24.0).abs() < 1e-12);
        let point = [3., 5.5, 8.];
        let reference = ref_point(transform, point);
        for axis in 0..3 { assert!((reference[axis] - 0.5).abs() < 1e-12); }
        let reversed = geometry([points[0], points[2], points[1], points[3]]).unwrap();
        assert!((reversed.det + 24.0).abs() < 1e-12);
        assert!(geometry([points[0], points[1], points[2], points[2]]).is_err());
    }
}

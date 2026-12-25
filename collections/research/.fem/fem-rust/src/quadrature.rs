//! Simplex quadrature with weights normalized to the physical cell measure.
//!
//! These rules describe integration geometry only; formulation-specific
//! restrictions on allowed rules belong in the scenario contract.

#[derive(Clone, Copy)]
pub(crate) struct IntegrationMeasure(Option<usize>);

impl IntegrationMeasure {
    pub(crate) fn from_policy(policy: &serde_json::Value) -> Result<Self, String> {
        match policy.get("integrationMeasure") {
            None => Ok(Self(None)),
            Some(value) => match value
                .get("radiusCoordinate")
                .and_then(serde_json::Value::as_str)
            {
                Some("x") => Ok(Self(Some(0))),
                Some("y") => Ok(Self(Some(1))),
                _ => {
                    Err("An axisymmetric integration measure needs radiusCoordinate x or y.".into())
                }
            },
        }
    }

    pub(crate) fn is_axisymmetric(self) -> bool {
        self.0.is_some()
    }

    pub(crate) fn validate(self, dimension: usize, nodes: &[[f64; 3]]) -> Result<(), String> {
        if let Some(axis) = self.0 {
            if dimension != 2 || nodes.iter().any(|point| point[axis] < 0.) {
                return Err(
                    "Axisymmetric integration needs a 2D mesh with nonnegative radius.".into(),
                );
            }
        }
        Ok(())
    }

    pub(crate) fn factor(self, point: [f64; 3]) -> f64 {
        self.0
            .map_or(1., |axis| std::f64::consts::TAU * point[axis])
    }
}

pub(crate) fn triangle(rule: &str) -> Result<Vec<[f64; 4]>, String> {
    match rule {
        "standard" => Ok(crate::TRI_Q.to_vec()),
        "centroid" => Ok(vec![[1.0 / 3.0, 1.0 / 3.0, 1.0 / 3.0, 1.0]]),
        _ => Err(format!(
            "Unknown constitutive quadrature rule {rule:?}; use 'standard' or 'centroid'."
        )),
    }
}

/// A normalized quadrature rule on a reference triangle used by boundary
/// contact. This is separate from constitutive volume quadrature.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum TriangleFaceRule {
    Triangle3,
    Triangle7,
}

impl TriangleFaceRule {
    pub(crate) fn parse(value: &str) -> Result<Self, String> {
        match value {
            "triangle3" => Ok(Self::Triangle3),
            "triangle7" => Ok(Self::Triangle7),
            _ => Err("Contact face rule must be 'triangle3' or 'triangle7'.".into()),
        }
    }

    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Triangle3 => "triangle3",
            Self::Triangle7 => "triangle7",
        }
    }

    pub(crate) fn code(self) -> u8 {
        match self {
            Self::Triangle3 => 3,
            Self::Triangle7 => 7,
        }
    }
}

/// Shared face-integration policy. `subdivisions` splits one parent triangle
/// into `n²` equal-area triangles before applying `rule` to each piece.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct TriangleFaceIntegration {
    pub(crate) rule: TriangleFaceRule,
    pub(crate) subdivisions: usize,
}

/// Parse the JSON Schema `integer` domain consistently for both authored and
/// prepared inputs, including integral JSON numbers written with a decimal.
pub(crate) fn parse_contact_subdivisions(value: &serde_json::Value) -> Result<usize, String> {
    let integer = value.as_u64().or_else(|| {
        value
            .as_f64()
            .filter(|number| {
                number.is_finite() && number.fract() == 0. && *number >= 1. && *number <= 8.
            })
            .map(|number| number as u64)
    });
    integer
        .filter(|number| (1..=8).contains(number))
        .and_then(|number| usize::try_from(number).ok())
        .ok_or_else(|| "Contact subdivisions must be an integer from 1 through 8.".into())
}

const CONTACT_TRIANGLE3: [([f64; 3], f64); 3] = [
    ([2. / 3., 1. / 6., 1. / 6.], 1. / 3.),
    ([1. / 6., 2. / 3., 1. / 6.], 1. / 3.),
    ([1. / 6., 1. / 6., 2. / 3.], 1. / 3.),
];

const CONTACT_TRIANGLE7: [([f64; 3], f64); 7] = [
    ([1. / 3.; 3], 0.225),
    (
        [
            0.059_715_871_789_770,
            0.470_142_064_105_115,
            0.470_142_064_105_115,
        ],
        0.132_394_152_788_506,
    ),
    (
        [
            0.470_142_064_105_115,
            0.059_715_871_789_770,
            0.470_142_064_105_115,
        ],
        0.132_394_152_788_506,
    ),
    (
        [
            0.470_142_064_105_115,
            0.470_142_064_105_115,
            0.059_715_871_789_770,
        ],
        0.132_394_152_788_506,
    ),
    (
        [
            0.797_426_985_353_087,
            0.101_286_507_323_456,
            0.101_286_507_323_456,
        ],
        0.125_939_180_544_827,
    ),
    (
        [
            0.101_286_507_323_456,
            0.797_426_985_353_087,
            0.101_286_507_323_456,
        ],
        0.125_939_180_544_827,
    ),
    (
        [
            0.101_286_507_323_456,
            0.101_286_507_323_456,
            0.797_426_985_353_087,
        ],
        0.125_939_180_544_827,
    ),
];

impl TriangleFaceIntegration {
    pub(crate) fn new(rule: &str, subdivisions: usize) -> Result<Self, String> {
        if !(1..=8).contains(&subdivisions) {
            return Err("Contact face subdivisions must be an integer from 1 through 8.".into());
        }
        Ok(Self {
            rule: TriangleFaceRule::parse(rule)?,
            subdivisions,
        })
    }

    pub(crate) fn legacy_p1() -> Self {
        Self {
            rule: TriangleFaceRule::Triangle3,
            subdivisions: 1,
        }
    }

    pub(crate) fn legacy_p2() -> Self {
        Self {
            rule: TriangleFaceRule::Triangle7,
            subdivisions: 1,
        }
    }
}

/// Return parent-face barycentric points and weights normalized to sum to
/// one. The caller multiplies each weight by the parent reference-face area.
/// Existing P1 and P2 defaults are triangle3/1 and triangle7/1 respectively.
pub(crate) fn subdivided_triangle_face(
    integration: TriangleFaceIntegration,
) -> Result<Vec<([f64; 3], f64)>, String> {
    let rule: &[([f64; 3], f64)] = match integration.rule {
        TriangleFaceRule::Triangle3 => &CONTACT_TRIANGLE3,
        TriangleFaceRule::Triangle7 => &CONTACT_TRIANGLE7,
    };
    let n = integration.subdivisions;
    if !(1..=8).contains(&n) {
        return Err("Contact face subdivisions must be an integer from 1 through 8.".into());
    }
    let expected = n
        .checked_mul(n)
        .ok_or("Contact face subdivision count overflows.")?;
    let capacity = expected
        .checked_mul(rule.len())
        .ok_or("Contact quadrature point count overflows.")?;
    let scale = 1. / n as f64;
    let weight_scale = 1. / expected as f64;
    let vertex = |i: usize, j: usize| {
        let x = i as f64 * scale;
        let y = j as f64 * scale;
        [1. - x - y, x, y]
    };
    let mut points = Vec::with_capacity(capacity);
    let mut append = |vertices: [[f64; 3]; 3]| {
        for (local, weight) in rule {
            let parent = std::array::from_fn(|k| (0..3).map(|a| local[a] * vertices[a][k]).sum());
            points.push((parent, weight * weight_scale));
        }
    };
    // Upright lattice triangles: i + j <= n - 1.
    for i in 0..n {
        for j in 0..(n - i) {
            append([vertex(i, j), vertex(i + 1, j), vertex(i, j + 1)]);
        }
    }
    // Inverted lattice triangles: i + j <= n - 2.
    for i in 0..n.saturating_sub(1) {
        for j in 0..(n - 1 - i) {
            append([vertex(i + 1, j), vertex(i + 1, j + 1), vertex(i, j + 1)]);
        }
    }
    if points.len() != capacity {
        return Err("Contact face subdivision produced an inconsistent point count.".into());
    }
    Ok(points)
}

/// Five-point Gauss rule on the unit segment. Weights sum to one.
pub(crate) fn segment_gauss5() -> [(f64, f64); 5] {
    [
        (0.046_910_077_030_668, 0.118_463_442_528_095),
        (0.230_765_344_947_158, 0.239_314_335_249_683),
        (0.5, 0.284_444_444_444_444),
        (0.769_234_655_052_842, 0.239_314_335_249_683),
        (0.953_089_922_969_332, 0.118_463_442_528_095),
    ]
}

pub(crate) fn tetrahedron(rule: &str) -> Result<Vec<[f64; 5]>, String> {
    match rule {
        "standard" => Ok(crate::TET_Q
            .iter()
            .map(|q| [q[0], q[1], q[2], q[3], q[4] * 6.0])
            .collect()),
        "centroid" => Ok(vec![[0.25, 0.25, 0.25, 0.25, 1.0]]),
        _ => Err(format!(
            "Unknown constitutive quadrature rule {rule:?}; use 'standard' or 'centroid'."
        )),
    }
}

pub(crate) fn tetrahedron_positive(rule: &str) -> Result<Vec<[f64; 5]>, String> {
    if rule != "standard" {
        return tetrahedron(rule);
    }
    // Symmetric degree-five rule, Table 2 of Gusev et al.,
    // Algorithms for Solving Elliptic Boundary-Value Problems (2021).
    let mut points = Vec::with_capacity(14);
    for (repeated, weight) in [
        (0.092_735_250_310_891_23, 0.073_493_043_116_361_95),
        (0.310_885_919_263_300_6, 0.112_687_925_718_015_85),
    ] {
        for vertex in 0..4 {
            let mut point = [repeated; 5];
            point[vertex] = 1. - 3. * repeated;
            point[4] = weight;
            points.push(point);
        }
    }
    let repeated = 0.045_503_704_125_649_65;
    for first in 0..4 {
        for second in first + 1..4 {
            let mut point = [0.5 - repeated; 5];
            point[first] = repeated;
            point[second] = repeated;
            point[4] = 0.042_546_020_777_081_47;
            points.push(point);
        }
    }
    Ok(points)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalized_rules_integrate_constant_and_linear_barycentric_fields() {
        for rule in ["standard", "centroid"] {
            let triangle = triangle(rule).unwrap();
            assert!((triangle.iter().map(|q| q[3]).sum::<f64>() - 1.0).abs() < 1e-13);
            for axis in 0..3 {
                assert!(
                    (triangle.iter().map(|q| q[axis] * q[3]).sum::<f64>() - 1.0 / 3.0).abs()
                        < 1e-13
                );
            }
            let tetrahedron = tetrahedron(rule).unwrap();
            assert!((tetrahedron.iter().map(|q| q[4]).sum::<f64>() - 1.0).abs() < 1e-13);
            for axis in 0..4 {
                assert!(
                    (tetrahedron.iter().map(|q| q[axis] * q[4]).sum::<f64>() - 0.25).abs() < 1e-13
                );
            }
        }
        assert!(triangle("unknown").is_err());
        assert!(tetrahedron("unknown").is_err());
    }

    #[test]
    fn positive_tetrahedron_integrates_barycentric_monomials_through_degree_five() {
        let points = tetrahedron_positive("standard").unwrap();
        assert_eq!(points.len(), 14);
        assert!(
            points
                .iter()
                .all(|q| q.iter().all(|x| *x > 0.)
                    && (q[..4].iter().sum::<f64>() - 1.).abs() < 1e-15)
        );
        let factorial = |n: i32| (1..=n).product::<i32>() as f64;
        for a in 0..=5 {
            for b in 0..=5 - a {
                for c in 0..=5 - a - b {
                    for d in 0..=5 - a - b - c {
                        let integral = points
                            .iter()
                            .map(|q| {
                                q[4] * q[0].powi(a) * q[1].powi(b) * q[2].powi(c) * q[3].powi(d)
                            })
                            .sum::<f64>();
                        let exact = 6. * factorial(a) * factorial(b) * factorial(c) * factorial(d)
                            / factorial(a + b + c + d + 3);
                        assert!((integral - exact).abs() < 1e-14, "{a}, {b}, {c}, {d}");
                    }
                }
            }
        }
    }
}

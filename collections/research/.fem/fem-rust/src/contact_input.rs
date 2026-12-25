//! Isolated prepared contact inputs; not a registered Study.
//! Numeric fields are SI; authored values require prior unit checking.
use crate::finite_strain_contact::ContactSystem;
use crate::finite_strain_tetra::IsotropicMaterial;
use crate::quadrature::TriangleFaceIntegration;
use crate::rigid_sphere_contact::{RigidIndenter, SphereSurface, validate_indenter};
use crate::simplex::DeterminantTolerance;
use serde_json::Value;

const CONTACT_PREPARED_V1_KEYS: &[&str] = &[
    "schema",
    "units",
    "selectionId",
    "surface",
    "center0M",
    "centerIncrementM",
    "radiusM",
    "penaltyNPerM3",
    "continuationFactors",
];
const CONTACT_PREPARED_V2_KEYS: &[&str] = &[
    "schema",
    "units",
    "selectionId",
    "surface",
    "center0M",
    "centerIncrementM",
    "radiusM",
    "penaltyNPerM3",
    "continuationFactors",
    "integration",
];

pub(crate) struct PreparedContact {
    pub faces: Vec<[usize; 3]>,
    pub center0: [f64; 3],
    pub increment: [f64; 3],
    pub indenter: RigidIndenter,
    pub penalty: f64,
    pub factors: Vec<f64>,
    pub integration: Option<TriangleFaceIntegration>,
}

fn keys(value: &Value, expected: &[&str], label: &str) -> Result<(), String> {
    let o = value
        .as_object()
        .ok_or_else(|| format!("{label} must be an object."))?;
    if o.len() != expected.len() || expected.iter().any(|k| !o.contains_key(*k)) {
        return Err(format!(
            "{label} must contain exactly: {}.",
            expected.join(", ")
        ));
    }
    Ok(())
}
fn number(v: &Value, label: &str) -> Result<f64, String> {
    v.as_f64()
        .filter(|v| v.is_finite())
        .ok_or_else(|| format!("{label} must be a finite number."))
}
fn vector(v: &Value, label: &str) -> Result<[f64; 3], String> {
    let a = v
        .as_array()
        .filter(|a| a.len() == 3)
        .ok_or_else(|| format!("{label} must have three numbers."))?;
    Ok([
        number(&a[0], label)?,
        number(&a[1], label)?,
        number(&a[2], label)?,
    ])
}
impl PreparedContact {
    pub(crate) fn indenter_at(&self, factor: f64) -> Result<RigidIndenter, String> {
        if !factor.is_finite() || !(0.0..=1.0).contains(&factor) {
            return Err("Invalid contact path factor.".into());
        }
        let center = std::array::from_fn(|i| self.center0[i] + factor * self.increment[i]);
        let obstacle = RigidIndenter {
            center,
            ..self.indenter
        };
        validate_indenter(obstacle, self.penalty)?;
        Ok(obstacle)
    }
}

/// Resolve one boundary selection and validate its exterior face set. The
/// caller owns geometry provenance and authored quantity unit conversion.
pub(crate) fn prepare(
    input: &Value,
    model: &Value,
    map: &Value,
    nodes: &[[f64; 3]],
    elements: &[[usize; 4]],
    materials: &[IsotropicMaterial],
    facets: &[([usize; 3], usize)],
    tolerance: DeterminantTolerance,
) -> Result<PreparedContact, String> {
    let schema = input
        .get("schema")
        .and_then(Value::as_str)
        .ok_or("Contact schema is required.")?;
    let is_v2 = match schema {
        "fullmeta-rigid-sphere-contact/1" => false,
        "fullmeta-rigid-sphere-contact/2" => true,
        _ => return Err("Unsupported contact schema.".into()),
    };
    let expected = if is_v2 {
        CONTACT_PREPARED_V2_KEYS
    } else {
        CONTACT_PREPARED_V1_KEYS
    };
    keys(input, expected, "Contact input")?;
    keys(&input["units"], &["length", "penalty"], "Contact units")?;
    if input["units"]["length"].as_str() != Some("m")
        || input["units"]["penalty"].as_str() != Some("N/m^3")
    {
        return Err("Prepared contact units must explicitly be m and N/m^3.".into());
    }
    let id = input["selectionId"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .ok_or("Contact selection ID is required.")?;
    let selections = model
        .pointer("/model/selections")
        .and_then(Value::as_array)
        .ok_or("Model selections must be an array.")?;
    let found: Vec<_> = selections
        .iter()
        .filter(|s| s.get("id").and_then(Value::as_str) == Some(id))
        .collect();
    if found.len() != 1
        || found[0].get("entity").and_then(Value::as_str) != Some("boundary")
        || !matches!(found[0].get("enabled"), None | Some(Value::Bool(true)))
    {
        return Err("Contact requires exactly one enabled boundary selection.".into());
    }
    if map.get("schema").and_then(Value::as_str) != Some("fullmeta-mesh-map/6")
        || map.get("dimension").and_then(Value::as_u64) != Some(3)
    {
        return Err("Contact requires a 3D fullmeta-mesh-map/6.".into());
    }
    let tags = crate::model_bindings::selection_tags(map, "boundarySelections")?;
    let tag = *tags
        .get(id)
        .ok_or("Contact selection is absent from the mesh map.")?;
    let faces: Vec<_> = facets
        .iter()
        .filter(|(_, t)| *t == tag)
        .map(|(face, _)| *face)
        .collect();
    if faces.is_empty() {
        return Err("Contact selection has no tagged faces.".into());
    }
    let center0 = vector(&input["center0M"], "center0M")?;
    let increment = vector(&input["centerIncrementM"], "centerIncrementM")?;
    let s = &input["surface"];
    let surface = match s.get("type").and_then(Value::as_str) {
        Some("sphere") => {
            keys(s, &["type"], "Sphere")?;
            SphereSurface::Full
        }
        Some("hemisphere") => {
            keys(s, &["type", "poleAxis", "equatorToleranceM"], "Hemisphere")?;
            SphereSurface::Hemisphere {
                pole_axis: vector(&s["poleAxis"], "poleAxis")?,
                equator_tolerance: number(&s["equatorToleranceM"], "equatorToleranceM")?,
            }
        }
        _ => return Err("Contact surface must be sphere or hemisphere.".into()),
    };
    let indenter = RigidIndenter {
        center: center0,
        radius: number(&input["radiusM"], "radiusM")?,
        surface,
    };
    let penalty = number(&input["penaltyNPerM3"], "penaltyNPerM3")?;
    validate_indenter(indenter, penalty)?;
    let factors = input["continuationFactors"]
        .as_array()
        .filter(|a| !a.is_empty())
        .ok_or("Contact factors are required.")?
        .iter()
        .map(|v| number(v, "Continuation factor"))
        .collect::<Result<Vec<_>, _>>()?;
    if factors.iter().any(|f| *f <= 0. || *f > 1.)
        || factors.windows(2).any(|p| p[0] >= p[1])
        || factors.last() != Some(&1.)
    {
        return Err("Contact factors must increase in (0,1] and end at 1.".into());
    }
    let integration = if is_v2 {
        let value = &input["integration"];
        keys(value, &["rule", "subdivisions"], "Contact integration")?;
        let rule = value["rule"]
            .as_str()
            .ok_or("Contact integration rule is required.")?;
        let subdivisions = crate::quadrature::parse_contact_subdivisions(&value["subdivisions"])?;
        Some(TriangleFaceIntegration::new(rule, subdivisions)?)
    } else {
        None
    };
    let result = PreparedContact {
        faces,
        center0,
        increment,
        indenter,
        penalty,
        factors,
        integration,
    };
    for &factor in &result.factors {
        result.indenter_at(factor)?;
    }
    ContactSystem::prepare(nodes, elements, materials, &result.faces, tolerance)?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    const N: [[f64; 3]; 4] = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [0., 0., 1.]];
    const E: [[usize; 4]; 1] = [[0, 1, 2, 3]];
    const M: [IsotropicMaterial; 1] = [IsotropicMaterial {
        young: 12.,
        poisson: 0.25,
    }];
    const F: [([usize; 3], usize); 1] = [([0, 1, 2], 5)];
    fn input() -> Value {
        json!({"schema":"fullmeta-rigid-sphere-contact/1", "units":{"length":"m","penalty":"N/m^3"},
        "selectionId":"surface", "surface":{"type":"hemisphere", "poleAxis":[0,0,1], "equatorToleranceM":0},
        "center0M":[0,0,-1], "centerIncrementM":[0,0,0.1], "radiusM":1,
        "penaltyNPerM3":100, "continuationFactors":[0.5,1]})
    }
    fn model() -> Value {
        json!({"model":{"selections":[{"id":"surface","entity":"boundary"}]}})
    }
    fn map() -> Value {
        json!({"schema":"fullmeta-mesh-map/6","dimension":3,
        "boundarySelections":[{"selectionId":"surface","physicalTag":5}]})
    }
    fn run(
        v: &Value,
        model: &Value,
        map: &Value,
        faces: &[([usize; 3], usize)],
    ) -> Result<PreparedContact, String> {
        prepare(
            v,
            model,
            map,
            &N,
            &E,
            &M,
            faces,
            DeterminantTolerance::Relative(1e-14),
        )
    }
    #[test]
    fn binds_exterior_face_and_path() {
        let p = run(&input(), &model(), &map(), &F).unwrap();
        assert_eq!(p.faces, vec![[0, 1, 2]]);
        assert_eq!(p.factors, vec![0.5, 1.]);
        assert_eq!(p.indenter_at(1.).unwrap().center, [0., 0., -0.9]);
    }
    #[test]
    fn rejects_invalid_values_units_and_shapes() {
        for (key, value) in [
            ("radiusM", json!(0)),
            ("penaltyNPerM3", json!(-1)),
            ("center0M", json!([0, 0])),
            ("continuationFactors", json!([1, 0.5])),
            ("schema", json!("unknown")),
        ] {
            let mut v = input();
            v[key] = value;
            assert!(run(&v, &model(), &map(), &F).is_err(), "{key}");
        }
        let mut v = input();
        v["units"]["length"] = json!("mm");
        assert!(run(&v, &model(), &map(), &F).is_err());
        let mut v = input();
        v["unknown"] = json!(1);
        assert!(run(&v, &model(), &map(), &F).is_err());
        let mut v = input();
        v["surface"]["poleAxis"] = json!([0, 0, 0]);
        assert!(run(&v, &model(), &map(), &F).is_err());
        let mut v = input();
        v["surface"]["type"] = json!("cap");
        assert!(run(&v, &model(), &map(), &F).is_err());
    }
    #[test]
    fn rejects_missing_selection_empty_and_duplicate_faces() {
        let mut m = model();
        m["model"]["selections"][0]["entity"] = json!("domain");
        assert!(run(&input(), &m, &map(), &F).is_err());
        assert!(run(&input(), &model(), &map(), &[]).is_err());
        assert!(run(&input(), &model(), &map(), &[F[0], F[0]]).is_err());
        let mut meshmap = map();
        meshmap["boundarySelections"][0]["physicalTag"] = json!(0);
        assert!(run(&input(), &model(), &meshmap, &F).is_err());
        assert!(run(&input(), &model(), &map(), &[([0, 1, 4], 5)]).is_err());
        let mut m = model();
        m["model"]["selections"][0]["enabled"] = json!("yes");
        assert!(run(&input(), &m, &map(), &F).is_err());
        let bad = [IsotropicMaterial {
            young: -1.,
            poisson: 0.25,
        }];
        assert!(
            prepare(
                &input(),
                &model(),
                &map(),
                &N,
                &E,
                &bad,
                &F,
                DeterminantTolerance::Relative(1e-14)
            )
            .is_err()
        );
    }
    #[test]
    fn accepts_explicit_sphere() {
        let mut v = input();
        v["surface"] = json!({"type":"sphere"});
        assert!(run(&v, &model(), &map(), &F).is_ok());
    }
}

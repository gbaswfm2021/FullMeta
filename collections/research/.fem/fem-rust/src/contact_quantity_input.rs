//! Isolated authoring-quantity to prepared-SI conversion for rigid contact.
//! Not a registered scenario, schema, Study, or material/selection binder.
use crate::model_expression::{self, Scalar};
use serde_json::{Value, json};
use std::collections::HashMap;

const CONTACT_AUTHORING_V1_KEYS: &[&str] = &[
    "schema",
    "selectionId",
    "surface",
    "center0",
    "centerIncrement",
    "radius",
    "penalty",
    "continuationFactors",
];
const CONTACT_AUTHORING_V2_KEYS: &[&str] = &[
    "schema",
    "selectionId",
    "surface",
    "center0",
    "centerIncrement",
    "radius",
    "penalty",
    "continuationFactors",
    "integration",
];

fn keys(value: &Value, expected: &[&str], label: &str) -> Result<(), String> {
    let object = value
        .as_object()
        .ok_or_else(|| format!("{label} must be an object."))?;
    if object.len() != expected.len() || expected.iter().any(|key| !object.contains_key(*key)) {
        return Err(format!(
            "{label} must contain exactly: {}.",
            expected.join(", ")
        ));
    }
    Ok(())
}

fn quantity(
    value: &Value,
    expected: &str,
    parameters: &HashMap<String, Scalar>,
    label: &str,
) -> Result<f64, String> {
    keys(value, &["expression", "unit"], label)?;
    let actual = value["unit"]
        .as_str()
        .ok_or_else(|| format!("{label}.unit must be a string."))?;
    let expression = value["expression"]
        .as_str()
        .ok_or_else(|| format!("{label}.expression must be a string."))?;
    let (_, symbols, _) = model_expression::inspect(expression)?;
    if symbols.iter().any(|name| {
        matches!(
            name.as_str(),
            "x" | "y" | "z" | "t" | "freq" | "frequency" | "omega" | "i"
        )
    }) {
        return Err(format!(
            "{label} must be real and independent of position, time, and frequency."
        ));
    }
    let expected_dimension = model_expression::unit(expected)?.1;
    let actual_dimension = model_expression::unit(actual)?.1;
    if expected_dimension
        .iter()
        .zip(actual_dimension)
        .any(|(a, b)| (a - b).abs() > 1e-10)
    {
        return Err(format!("{label} unit must be compatible with {expected}."));
    }
    let result = model_expression::evaluate_quantity(value, parameters, label)?;
    if !result.is_finite() {
        return Err(format!("{label} must evaluate to a finite value."));
    }
    Ok(result)
}

fn vector(
    value: &Value,
    parameters: &HashMap<String, Scalar>,
    label: &str,
) -> Result<Vec<f64>, String> {
    let rows = value
        .as_array()
        .filter(|a| a.len() == 3)
        .ok_or_else(|| format!("{label} requires three quantities."))?;
    rows.iter()
        .enumerate()
        .map(|(i, v)| quantity(v, "m", parameters, &format!("{label}[{i}]")))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn q(expression: &str, unit: &str) -> Value {
        json!({"expression":expression,"unit":unit})
    }
    fn authored() -> Value {
        json!({"schema":"fullmeta-rigid-sphere-contact-authoring/1","selectionId":"top",
            "surface":{"type":"hemisphere","poleAxis":[0,0,2],"equatorTolerance":q("0.2","mm")},
            "center0":[q("1+2","mm"),q("0","m"),q("-4","mm")],
            "centerIncrement":[q("0","m"),q("0","m"),q("5","mm")],
            "radius":q("2.5","mm"),"penalty":q("10^6","N/m^3"),
            "continuationFactors":[0.25,1]})
    }
    #[test]
    fn converts_quantities_and_preserves_path() {
        let out = to_prepared_si(&authored(), &HashMap::new()).unwrap();
        assert!((out["center0M"][0].as_f64().unwrap() - 0.003).abs() < 1e-15);
        assert!((out["radiusM"].as_f64().unwrap() - 0.0025).abs() < 1e-15);
        assert!((out["surface"]["equatorToleranceM"].as_f64().unwrap() - 0.0002).abs() < 1e-15);
        assert_eq!(out["penaltyNPerM3"], json!(1e6));
        assert_eq!(
            out["surface"]["poleAxis"],
            authored()["surface"]["poleAxis"]
        );
        assert_eq!(
            out["continuationFactors"],
            authored()["continuationFactors"]
        );
    }
    #[test]
    fn rejects_wrong_unregistered_units_and_bad_expressions() {
        for (field, value) in [
            ("radius", q("2", "s")),
            ("penalty", q("2", "Pa")),
            ("penalty", q("2", "not_a_unit")),
            ("radius", q("x+1", "mm")),
            ("radius", q("unknown+1", "mm")),
            ("radius", q("1/0", "mm")),
        ] {
            let mut v = authored();
            v[field] = value;
            assert!(to_prepared_si(&v, &HashMap::new()).is_err(), "{field}");
        }
    }
    #[test]
    fn rejects_dimensionful_incompatible_parameter_and_shape() {
        let mut v = authored();
        v["radius"] = q("duration", "m");
        let parameters = HashMap::from([(
            "duration".into(),
            Scalar {
                value: 2.,
                dimension: model_expression::unit("s").unwrap().1,
            },
        )]);
        assert!(to_prepared_si(&v, &parameters).is_err());
        let mut v = authored();
        v["center0"] = json!([q("0", "m")]);
        assert!(to_prepared_si(&v, &HashMap::new()).is_err());
        let mut v = authored();
        v["radius"]["extra"] = json!(1);
        assert!(to_prepared_si(&v, &HashMap::new()).is_err());
    }
    #[test]
    fn converted_output_binds_to_contact_system() {
        let input = to_prepared_si(&authored(), &HashMap::new()).unwrap();
        let model = json!({"model":{"selections":[{"id":"top","entity":"boundary"}]}});
        let map = json!({"schema":"fullmeta-mesh-map/6","dimension":3,
            "boundarySelections":[{"selectionId":"top","physicalTag":4}]});
        let nodes = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [0., 0., 1.]];
        let cells = [[0, 1, 2, 3]];
        let materials = [crate::finite_strain_tetra::IsotropicMaterial {
            young: 12.,
            poisson: 0.25,
        }];
        let result = crate::contact_input::prepare(
            &input,
            &model,
            &map,
            &nodes,
            &cells,
            &materials,
            &[([0, 1, 2], 4)],
            crate::simplex::DeterminantTolerance::Relative(1e-14),
        )
        .unwrap();
        assert!((result.indenter.radius - 0.0025).abs() < 1e-15);
        assert!((result.indenter_at(1.).unwrap().center[2] - 0.001).abs() < 1e-15);
        assert_eq!(result.factors, vec![0.25, 1.]);
    }
    #[test]
    fn evaluates_validated_dimensionless_parameter() {
        let mut input = authored();
        input["radius"] = q("2*scale", "mm");
        let parameters = HashMap::from([(
            "scale".into(),
            Scalar {
                value: 1.25,
                dimension: model_expression::unit("1").unwrap().1,
            },
        )]);
        let result = to_prepared_si(&input, &parameters).unwrap();
        assert!((result["radiusM"].as_f64().unwrap() - 0.0025).abs() < 1e-15);
    }
}

/// Convert explicit quantity pairs via the shared FullMeta quantity runtime.
/// The result must still pass `contact_input::prepare` for selection, path,
/// physical range and mesh topology checks before use.
pub(crate) fn to_prepared_si(
    input: &Value,
    parameters: &HashMap<String, Scalar>,
) -> Result<Value, String> {
    let schema = input
        .get("schema")
        .and_then(Value::as_str)
        .ok_or("Contact authoring schema is required.")?;
    let is_v2 = match schema {
        "fullmeta-rigid-sphere-contact-authoring/1" => false,
        "fullmeta-rigid-sphere-contact-authoring/2" => true,
        _ => return Err("Unsupported contact authoring schema.".into()),
    };
    let expected = if is_v2 {
        CONTACT_AUTHORING_V2_KEYS
    } else {
        CONTACT_AUTHORING_V1_KEYS
    };
    keys(input, expected, "Contact authoring")?;
    let integration = if is_v2 {
        let value = &input["integration"];
        keys(value, &["rule", "subdivisions"], "Contact integration")?;
        let rule = value["rule"]
            .as_str()
            .ok_or("Contact integration rule is required.")?;
        let subdivisions = crate::quadrature::parse_contact_subdivisions(&value["subdivisions"])?;
        Some(crate::quadrature::TriangleFaceIntegration::new(
            rule,
            subdivisions,
        )?)
    } else {
        None
    };
    let selection = input["selectionId"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .ok_or("Contact selection ID is required.")?;
    let surface = &input["surface"];
    let surface = match surface.get("type").and_then(Value::as_str) {
        Some("sphere") => {
            keys(surface, &["type"], "Sphere")?;
            json!({"type":"sphere"})
        }
        Some("hemisphere") => {
            keys(
                surface,
                &["type", "poleAxis", "equatorTolerance"],
                "Hemisphere",
            )?;
            let axis = surface["poleAxis"]
                .as_array()
                .filter(|a| {
                    a.len() == 3 && a.iter().all(|v| v.as_f64().is_some_and(f64::is_finite))
                })
                .ok_or("Hemisphere poleAxis requires three finite numbers.")?;
            json!({"type":"hemisphere", "poleAxis":axis, "equatorToleranceM":quantity(&surface["equatorTolerance"], "m", parameters, "equatorTolerance")?})
        }
        _ => return Err("Contact surface must be sphere or hemisphere.".into()),
    };
    let factors = input["continuationFactors"]
        .as_array()
        .filter(|a| !a.is_empty() && a.iter().all(|v| v.as_f64().is_some_and(f64::is_finite)))
        .ok_or("Contact continuationFactors must be finite numbers.")?;
    let prepared_schema = if is_v2 {
        "fullmeta-rigid-sphere-contact/2"
    } else {
        "fullmeta-rigid-sphere-contact/1"
    };
    let mut prepared = json!({"schema":prepared_schema, "units":{"length":"m","penalty":"N/m^3"},
        "selectionId":selection, "surface":surface,
        "center0M":vector(&input["center0"],parameters,"center0")?,
        "centerIncrementM":vector(&input["centerIncrement"],parameters,"centerIncrement")?,
        "radiusM":quantity(&input["radius"],"m",parameters,"radius")?,
        "penaltyNPerM3":quantity(&input["penalty"],"N/m^3",parameters,"penalty")?,
        "continuationFactors":factors});
    if let Some(integration) = integration {
        prepared["integration"] = json!({
            "rule": integration.rule.as_str(),
            "subdivisions": integration.subdivisions,
        });
    }
    Ok(prepared)
}

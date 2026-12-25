//! Dimension-checked material inputs for generic nonlinear triangle studies.
use crate::model_expression::Scalar;
use serde_json::Value;
use std::collections::HashMap;

/// Evaluate scenario-declared material properties and bindings once per mesh
/// tag. This initial runner rejects position/time dependence rather than
/// silently freezing a spatially varying material at an arbitrary point.
pub(crate) fn prepare(
    package: &Value,
    profile: &str,
    formulation: &str,
    model: &Value,
    map: &Value,
    cells: &[([usize; 3], usize)],
    parameters: &HashMap<String, Scalar>,
) -> Result<HashMap<usize, HashMap<String, f64>>, String> {
    let selection = crate::selection_plan::SelectionPlan::from_json(
        package
            .get("selectionPlan")
            .ok_or("Nonlinear selectionPlan is required.")?,
    )?;
    let mesh_tags = HashMap::from([(
        "materials".to_string(),
        cells.iter().map(|(_, tag)| *tag).collect(),
    )]);
    let bound = selection.bind(model, map, &mesh_tags)?;
    let materials = bound
        .get("materials")
        .ok_or("Nonlinear selectionPlan needs materials.")?
        .iter()
        .map(|entry| (entry.tag, entry.row.clone()))
        .collect::<HashMap<_, _>>();
    let definitions = package
        .pointer("/schemaDocument/x-fem-scenario/materials/properties")
        .and_then(Value::as_array)
        .filter(|v| !v.is_empty())
        .ok_or("Nonlinear material definitions are required.")?;
    for (tag, material) in &materials {
        for definition in definitions {
            if definition.get("representation").and_then(Value::as_str) != Some("quantity") {
                continue;
            }
            let key = definition
                .get("key")
                .and_then(Value::as_str)
                .ok_or("Nonlinear material property key is required.")?;
            let expected = definition
                .get("unit")
                .and_then(Value::as_str)
                .ok_or("Nonlinear material property unit is required.")?;
            let Some(raw) = material.get(key).or_else(|| definition.get("default")) else {
                continue;
            };
            let actual = raw.get("unit").and_then(Value::as_str).ok_or_else(|| {
                format!("Nonlinear material tag {tag} property {key:?} needs a unit.")
            })?;
            if crate::model_expression::unit(actual)?.1
                != crate::model_expression::unit(expected)?.1
            {
                return Err(format!(
                    "Nonlinear material tag {tag} property {key:?} needs units compatible with {expected}."
                ));
            }
        }
    }
    let compiled = crate::material::CompiledMaterialAssignments::compile_with_definitions(
        profile,
        &materials,
        definitions,
    )?;
    if compiled.has_explicit_time_dependence() {
        return Err("Stationary nonlinear materials cannot depend on time.".into());
    }
    let values = compiled.position_independent_values(parameters, 0.)?;
    if values.len() != materials.len() {
        return Err("Stationary nonlinear materials cannot depend on position.".into());
    }
    let bindings = crate::material_bindings::MaterialBindings::from_json(
        package
            .get("materialBindings")
            .and_then(|rows| rows.get(formulation))
            .ok_or("Nonlinear materialBindings for the formulation are required.")?,
    )?;
    if bindings.uses_position() || bindings.uses_time() {
        return Err(
            "Stationary nonlinear material bindings must be position and time independent.".into(),
        );
    }
    let mut output = HashMap::new();
    for (tag, values) in values {
        let evaluated = bindings.evaluate(
            &values,
            parameters,
            &format!("nonlinear material tag {tag}"),
        )?;
        let numeric = evaluated
            .into_iter()
            .map(|(name, value)| (name, value.value))
            .collect::<HashMap<_, _>>();
        if numeric.values().any(|v| !v.is_finite()) {
            return Err("Nonlinear material input is non-finite.".into());
        }
        output.insert(tag, numeric);
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn units_needed_by_coupled_flow_are_available() {
        // W*s is dimensionally a joule; the deployed core supports this
        // equivalent spelling but does not currently register the J symbol.
        for unit in ["W*s/(kg*K)", "Pa*s", "m^2/s^2", "m^2/s^3"] {
            assert!(
                crate::model_expression::unit(unit).is_ok(),
                "unsupported unit {unit}"
            );
        }
    }

    #[test]
    fn binds_materials_by_mesh_tag_and_checks_units() {
        let package = json!({"selectionPlan":{"collections":[{"name":"materials","path":"/model/materials",
            "mapSection":"physicalGroups","kind":"array","missing":"error","disabled":"include",
            "duplicates":"reject","declaredTag":"ignore","coverage":["meshAssigned"],"positiveMeshTags":true}]},
            "schemaDocument":{"x-fem-scenario":{"materials":{"properties":[
                {"key":"density","symbol":"rho","unit":"kg/m^3","representation":"quantity"}]}}},
            "materialBindings":{"f":[{"target":"density","source":"rho","unit":"kg/m^3",
                "bounds":{"exclusiveMinimum":0}}]}});
        let mut model = json!({"model":{"materials":[{"id":"air","selectionId":"whole",
            "density":{"expression":"1.2","unit":"kg/m^3"}}]}});
        let map = json!({"physicalGroups":[{"selectionId":"whole","physicalTag":7}]});
        let cells = [([0, 1, 2], 7)];
        let values = prepare(&package, "test", "f", &model, &map, &cells, &HashMap::new()).unwrap();
        assert!((values[&7]["density"] - 1.2).abs() < 1e-12);
        model["model"]["materials"][0]["density"]["unit"] = json!("Pa");
        assert!(prepare(&package, "test", "f", &model, &map, &cells, &HashMap::new()).is_err());
        assert!(
            prepare(
                &package,
                "test",
                "f",
                &model,
                &map,
                &[([0, 1, 2], 8)],
                &HashMap::new()
            )
            .is_err()
        );
    }
}

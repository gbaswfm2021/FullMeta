use fullmeta_core_sdk::quantity::{evaluate_quantity, get_unit, resolve_parameters};
use serde::Deserialize;
use serde_json::{Map, Number, Value};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Policy {
    reserved_symbols: Vec<String>,
    allowed_functions: Vec<String>,
    integer_fields: Vec<String>,
}

fn definitions(model: &mut Map<String, Value>, key: &str) -> Result<Vec<Value>, String> {
    match model.remove(key) {
        None => Ok(Vec::new()),
        Some(Value::Array(entries)) if entries.len() <= 256 => Ok(entries),
        _ => Err(format!("model.{key} must contain at most 256 definitions.")),
    }
}

pub fn evaluate(document: &mut Value) -> Result<(), String> {
    let Some(model) = document.get_mut("model").and_then(Value::as_object_mut) else {
        return Ok(());
    };
    let mut parameters = definitions(model, "parameters")?;
    let variables = definitions(model, "variables")?;
    let policy: Policy = serde_json::from_str(include_str!("../../definition-policy.json"))
        .map_err(|error| error.to_string())?;
    let mut symbols = if parameters.is_empty() {
        Map::new()
    } else {
        resolve_parameters(
            &parameters,
            &policy.reserved_symbols,
            &policy.allowed_functions,
            "model.parameters",
        )?
    };
    if !variables.is_empty() {
        parameters.extend(variables);
        symbols = resolve_parameters(
            &parameters,
            &policy.reserved_symbols,
            &policy.allowed_functions,
            "model definitions",
        )?;
    }
    for (field, value) in model.iter_mut().filter(|(key, _)| *key != "results") {
        resolve_fields(value, field, &format!("model.{field}"), &symbols, &policy)?;
    }
    Ok(())
}

fn resolve_fields(
    value: &mut Value,
    field: &str,
    path: &str,
    symbols: &Map<String, Value>,
    policy: &Policy,
) -> Result<(), String> {
    if value.get("expression").is_some() && value.get("unit").is_some() {
        let expected = if field.ends_with("Um") {
            "um"
        } else if field.ends_with("Nm") {
            "nm"
        } else {
            "1"
        };
        if value.get("unit").and_then(Value::as_str) != Some(expected) {
            return Err(format!("{path}: expected unit {expected}."));
        }
        let si = evaluate_quantity(value, symbols, path, &policy.allowed_functions)?;
        let number = si / get_unit(expected)?.scale;
        if policy.integer_fields.iter().any(|name| name == field) {
            if number.fract() != 0.0 || number.abs() > 9007199254740991.0 {
                return Err(format!("{path}: the expression must produce an integer."));
            }
            *value = Value::from(number as i64);
        } else {
            *value =
                Value::Number(Number::from_f64(number).ok_or_else(|| {
                    format!("{path}: the expression must produce a finite number.")
                })?);
        }
        return Ok(());
    }
    match value {
        Value::Object(fields) => {
            for (key, child) in fields {
                resolve_fields(child, key, &format!("{path}.{key}"), symbols, policy)?;
            }
        }
        Value::Array(items) => {
            for (index, child) in items.iter_mut().enumerate() {
                resolve_fields(child, field, &format!("{path}[{index}]"), symbols, policy)?;
            }
        }
        _ => {}
    }
    Ok(())
}

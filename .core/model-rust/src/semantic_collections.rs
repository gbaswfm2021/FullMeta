//! Collection relations over explicitly supplied values and projections.
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

fn identity(value: &Value) -> String {
    match value {
        Value::Object(values) => {
            let mut keys = values.keys().collect::<Vec<_>>(); keys.sort();
            format!("{{{}}}",keys.into_iter().map(|key|format!("{}:{}",json!(key),identity(&values[key]))).collect::<Vec<_>>().join(","))
        }
        Value::Array(values) => format!("[{}]",values.iter().map(identity).collect::<Vec<_>>().join(",")),
        Value::Number(value) => { let number = value.as_f64().unwrap(); format!("#{}",if number == 0.0 { 0.0 } else { number }) },
        _ => value.to_string(),
    }
}

fn pointer(path: &str) -> bool {
    if !path.is_empty() && !path.starts_with('/') { return false; }
    let mut chars = path.chars();
    while let Some(character) = chars.next() { if character == '~' && !matches!(chars.next(),Some('0'|'1')) { return false; } }
    true
}

pub fn validate(request: &Value) -> Result<Value, String> {
    let kind = request.get("kind").and_then(Value::as_str).unwrap_or("unique");
    if !["unique","subset","disjoint"].contains(&kind) {
        return Err("Unknown collection relation kind.".into());
    }
    let rows = request.get("value").and_then(Value::as_array).ok_or("Collection uniqueness requires an array.")?;
    let default_paths = json!([""]);
    let paths = request.get("projections").unwrap_or(&default_paths).as_array()
        .filter(|paths| !paths.is_empty() && paths.len() <= 64).ok_or("Use 1 to 64 collection projection paths.")?;
    let paths = paths.iter().map(|path| path.as_str().filter(|path| pointer(path))
        .ok_or("Collection projections must be JSON Pointers.")).collect::<Result<Vec<_>,_>>()?;
    let path = request.get("path").and_then(Value::as_str).unwrap_or("collection");
    if kind != "unique" {
        let reference = request.get("reference").and_then(Value::as_array).ok_or("Collection relations require a reference array.")?;
        let reference_path = request.get("referenceProjection").and_then(Value::as_str).unwrap_or("");
        if !pointer(reference_path) { return Err("Reference projection must be a JSON Pointer.".into()); }
        let mut errors = Vec::new();
        for (index,row) in rows.iter().enumerate() {
            for projection in &paths {
                let value = row.pointer(projection).unwrap_or(&Value::Null);
                let found = reference.iter().enumerate().find(|(_,candidate)| identity(candidate.pointer(reference_path).unwrap_or(&Value::Null)) == identity(value));
                if kind == "subset" && found.is_none() { errors.push(format!("{path}: value {value} at row {index} is absent from the reference set.")); }
                if kind == "disjoint" { if let Some((other_index,other)) = found { errors.push(format!("{path}: conflicting value {value} at row {index} and reference row {other_index}: {other}.")); } }
            }
        }
        return Ok(json!({"errors":errors}));
    }
    let mut seen = HashMap::new();
    let mut duplicates = Vec::new();
    let mut errors = Vec::new();
    for (index, row) in rows.iter().enumerate() {
        let mut local = HashSet::new();
        for projection in &paths {
            let mut value = row.pointer(projection).cloned().unwrap_or(Value::Null);
            if let Some(omitted) = request.get("omitMapValue") {
                value.as_object_mut().ok_or("Canonical collection projections must be objects.")?.retain(|_,value| identity(value) != identity(omitted));
            }
            let identity = identity(&value);
            // Several projections on one row may name the same value.
            if !local.insert(identity.clone()) { continue; }
            if let Some(first) = seen.get(&identity) {
                errors.push(format!("{path}: duplicate value {value} at rows {first} and {index} (zero-based indexes)."));
                duplicates.push(json!({"value":value,"firstIndex":first,"index":index}));
            } else { seen.insert(identity,index); }
        }
    }
    Ok(json!({"errors":errors,"duplicates":duplicates}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn aliases_allow_self_identity_but_identify_both_conflicting_rows() {
        let request = json!({"value":[{"id":"a","name":"a"},{"id":"b","name":"a"}],"projections":["/id","/name"]});
        let result = validate(&request).unwrap();
        assert_eq!(result["duplicates"],json!([{"value":"a","firstIndex":0,"index":1}]));
    }
    #[test]
    fn numeric_identity_matches_the_rule_engine_and_pointers_are_checked() {
        let result=validate(&json!({"value":[0,0.0,-0.0]})).unwrap();
        assert_eq!(result["duplicates"].as_array().unwrap().len(),2);
        assert!(validate(&json!({"value":[],"projections":["/~2"]})).is_err());
    }
    #[test]
    fn canonical_projection_preserves_input_and_reports_sparse_duplicates() {
        let request = json!({"value":[{"membership":{"a":"inside"}},{"membership":{"b":"outside","a":"inside"}}],"projections":["/membership"],"omitMapValue":"outside"});
        let before = request.clone(); let result = validate(&request).unwrap();
        assert_eq!(request,before);
        assert_eq!(result["duplicates"][0]["firstIndex"],0);
        assert_eq!(result["duplicates"][0]["index"],1);
    }
}

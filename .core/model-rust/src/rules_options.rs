//! Resolve and validate named choices against caller-supplied option catalogs.
//!
//! The declaration supplies field names, ordered value sources, contextual
//! defaults, and conditional option sets. No application tree paths or domain
//! vocabulary are built into the resolver.
use serde_json::{Map, Value};
use std::collections::HashSet;

type Result<T> = std::result::Result<T, String>;

fn field<'a>(value: &'a Value, key: &str, path: &str) -> Result<&'a Value> {
    value.get(key).ok_or_else(|| format!("{path}.{key} is required."))
}

fn name<'a>(value: &'a Value, key: &str, path: &str) -> Result<&'a str> {
    field(value, key, path)?.as_str().filter(|value| !value.is_empty())
        .ok_or_else(|| format!("{path}.{key} must be a nonempty string."))
}

fn effective_options(options: &Value, rules: &Value, state: &Map<String, Value>) -> Result<Map<String, Value>> {
    let mut options = options.as_object().cloned().ok_or("Option sets must be an object.")?;
    let rules = rules.as_array().ok_or("Conditional option rules must be an array.")?;
    for rule in rules {
        let conditions = field(rule, "when", "Conditional option rule")?.as_object()
            .ok_or("Conditional option rule.when must be an object.")?;
        let overrides = field(rule, "options", "Conditional option rule")?.as_object()
            .ok_or("Conditional option rule.options must be an object.")?;
        if conditions.iter().all(|(key, expected)| state.get(key) == Some(expected)) {
            for (key, allowed) in overrides { options.insert(key.clone(), allowed.clone()); }
        }
    }
    Ok(options)
}

fn value_type(value: &Value, kind: &str) -> Result<bool> {
    match kind {
        "string" => Ok(value.as_str().is_some_and(|value| !value.is_empty())),
        "unsignedInteger" => Ok(value.as_u64().is_some()),
        "integer" => Ok(value.as_i64().is_some() || value.as_u64().is_some()),
        "number" => Ok(value.as_f64().is_some_and(f64::is_finite)),
        "boolean" => Ok(value.is_boolean()),
        _ => Err(format!("Unknown option value type {kind:?}.")),
    }
}

fn source_value<'a>(definition: &Value, source_rule: &Value, sources: &'a Map<String, Value>, state: &Map<String, Value>, key: &str) -> Result<Option<&'a Value>> {
    let source_name = name(source_rule, "source", "Option value source")?;
    let source = sources.get(source_name)
        .ok_or_else(|| format!("Option value source {source_name:?} was not supplied."))?;
    if !source.is_object() && !source.is_null() {
        return Err(format!("Option value source {source_name:?} must be an object or null."));
    }
    let contextual = match source_rule.get("byContext") {
        None => false,
        Some(Value::Bool(value)) => *value,
        _ => return Err("Option value source.byContext must be boolean.".into()),
    };
    if !contextual { return Ok(source.get(key)); }
    let Some(selector) = definition.get("defaultByContext") else { return Ok(None); };
    let context_key = name(selector, "contextKey", "Option default selector")?;
    let property = name(selector, "property", "Option default selector")?;
    let context_value = state.get(context_key)
        .ok_or_else(|| format!("Option default selector uses unresolved context key {context_key:?}."))?;
    let lookup = context_value.as_str().map(str::to_string).unwrap_or_else(|| context_value.to_string());
    Ok(source.get(property).and_then(|values| values.get(&lookup)))
}

/// Return the effective field values after checking the complete selection.
///
/// `resolution.fields` declares `key`, `type`, and optional `defaultByContext`;
/// `resolution.sourceOrder` declares named sources and optional `byContext`.
/// `sources` supplies those objects. `initial_context` supplies independent
/// values used by conditional rules and default selectors.
pub fn resolve(resolution: &Value, option_sets: &Value, conditional_rules: &Value, sources: &Value, initial_context: &Value) -> Result<Value> {
    let fields = field(resolution, "fields", "Option resolution")?.as_array()
        .filter(|fields| !fields.is_empty()).ok_or("Option resolution.fields must be a nonempty array.")?;
    let source_order = field(resolution, "sourceOrder", "Option resolution")?.as_array()
        .filter(|sources| !sources.is_empty()).ok_or("Option resolution.sourceOrder must be a nonempty array.")?;
    let sources = sources.as_object().ok_or("Option sources must be an object.")?;
    let mut state = initial_context.as_object().cloned().ok_or("Initial option context must be an object.")?;
    let mut names = HashSet::new();
    let mut resolved = Map::new();
    for definition in fields {
        let key = name(definition, "key", "Option field declaration")?;
        let kind = name(definition, "type", "Option field declaration")?;
        if !names.insert(key.to_string()) { return Err(format!("Option resolution repeats field {key:?}.")); }
        let mut value = None;
        for source_rule in source_order {
            if let Some(candidate) = source_value(definition, source_rule, sources, &state, key)? {
                value = Some(candidate);
                break;
            }
        }
        let value = value.ok_or_else(|| format!("No value or declared default resolves option {key:?}."))?;
        if !value_type(value, kind)? { return Err(format!("Option {key:?} must have declared value type {kind}.")); }
        let options = effective_options(option_sets, conditional_rules, &state)?;
        let allowed = options.get(key).and_then(Value::as_array)
            .ok_or_else(|| format!("Allowed options for {key:?} must be an array."))?;
        for option in allowed {
            if !value_type(option, kind)? { return Err(format!("The option catalog for {key:?} must have declared value type {kind}.")); }
        }
        if !allowed.contains(value) { return Err(format!("Option {key:?}={value} is not supported by the declared choices.")); }
        state.insert(key.to_string(), value.clone());
        resolved.insert(key.to_string(), value.clone());
    }
    let options = effective_options(option_sets, conditional_rules, &state)?;
    if let Some(key) = options.keys().find(|key| !names.contains(*key)) {
        return Err(format!("Option catalog field {key:?} has no resolution declaration."));
    }
    for (key, value) in &resolved {
        let allowed = options.get(key).and_then(Value::as_array)
            .ok_or_else(|| format!("Allowed options for {key:?} must be an array."))?;
        if !allowed.contains(value) { return Err(format!("Option {key:?}={value} is not supported by the complete selection.")); }
    }
    Ok(Value::Object(resolved))
}

#[cfg(test)]
mod tests {
    use super::resolve;
    use serde_json::json;

    #[test]
    fn declared_sources_control_explicit_and_contextual_default_precedence() {
        let mut resolution = json!({
            "fields": [{"key":"copies","type":"unsignedInteger",
                "defaultByContext":{"property":"copiesByTier","contextKey":"tier"}}],
            "sourceOrder": [{"source":"request"},{"source":"preferences"},
                {"source":"catalog","byContext":true},{"source":"catalog"}]
        });
        let choices = json!({"copies":[1,2,4,8]});
        let mut sources = json!({
            "request":{"copies":8}, "preferences":{"copies":2},
            "catalog":{"copies":1,"copiesByTier":{"premium":4}}
        });
        let context = json!({"tier":"premium"});
        assert_eq!(resolve(&resolution, &choices, &json!([]), &sources, &context).unwrap(), json!({"copies":8}));
        resolution["sourceOrder"].as_array_mut().unwrap().swap(0, 1);
        assert_eq!(resolve(&resolution, &choices, &json!([]), &sources, &context).unwrap(), json!({"copies":2}));
        sources["request"] = json!({});
        sources["preferences"] = json!({});
        assert_eq!(resolve(&resolution, &choices, &json!([]), &sources, &context).unwrap(), json!({"copies":4}));
        assert_eq!(resolve(&resolution, &choices, &json!([]), &sources, &json!({"tier":"basic"})).unwrap(), json!({"copies":1}));
    }

    #[test]
    fn complete_context_rechecks_choices_resolved_before_their_condition() {
        let resolution = json!({
            "fields":[{"key":"colorSpace","type":"string"},{"key":"destination","type":"string"}],
            "sourceOrder":[{"source":"request"}]
        });
        let choices = json!({"colorSpace":["rgb","cmyk"],"destination":["web","print"]});
        let conditions = json!([
            {"when":{"distribution":"public"},"options":{"destination":["web"]}},
            {"when":{"destination":"web"},"options":{"colorSpace":["rgb"]}}
        ]);
        let invalid = json!({"request":{"colorSpace":"cmyk","destination":"web"}});
        let error = resolve(&resolution, &choices, &conditions, &invalid, &json!({"distribution":"public"})).unwrap_err();
        assert!(error.contains("complete selection"), "{error}");
        let valid = json!({"request":{"colorSpace":"rgb","destination":"web"}});
        assert_eq!(resolve(&resolution, &choices, &conditions, &valid, &json!({"distribution":"public"})).unwrap(), valid["request"]);
        let private = json!({"request":{"colorSpace":"cmyk","destination":"print"}});
        assert_eq!(resolve(&resolution, &choices, &conditions, &private, &json!({"distribution":"private"})).unwrap(), private["request"]);
        assert!(resolve(&resolution, &choices, &conditions, &private, &json!({"distribution":"public"})).is_err());
    }

    #[test]
    fn malformed_catalog_and_unresolved_context_default_are_reported() {
        let resolution = json!({
            "fields":[{"key":"copies","type":"unsignedInteger",
                "defaultByContext":{"property":"copiesByTier","contextKey":"tier"}}],
            "sourceOrder":[{"source":"catalog","byContext":true},{"source":"catalog"}]
        });
        let sources = json!({"catalog":{"copies":1,"copiesByTier":{"premium":4}}});
        let missing_context = resolve(&resolution, &json!({"copies":[1,4]}), &json!([]), &sources, &json!({})).unwrap_err();
        assert!(missing_context.contains("unresolved context key"), "{missing_context}");
        let malformed_choices = resolve(&resolution, &json!({"copies":[1,"4"]}), &json!([]), &sources, &json!({"tier":"premium"})).unwrap_err();
        assert!(malformed_choices.contains("option catalog"), "{malformed_choices}");
        let missing_source = resolve(&resolution, &json!({"copies":[1,4]}), &json!([]), &json!({}), &json!({"tier":"premium"})).unwrap_err();
        assert!(missing_source.contains("was not supplied"), "{missing_source}");
    }
}

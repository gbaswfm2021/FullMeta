use serde_json::{Map, Value};
use regex_automata::meta::Regex;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

const MAX_ERRORS: usize = 80;
const MAX_DEPTH: usize = 128;

pub fn validate(value: &Value, schema: &Value) -> Vec<String> {
    validate_with_root(value, schema, schema)
}

pub fn validate_with_root(value: &Value, schema: &Value, root: &Value) -> Vec<String> {
    let mut errors = Vec::new();
    visit(value, schema, root, "$", 0, &mut errors);
    errors.truncate(MAX_ERRORS);
    errors
}

fn visit(value: &Value, schema: &Value, root: &Value, path: &str, depth: usize, errors: &mut Vec<String>) {
    if errors.len() >= MAX_ERRORS { return; }
    if depth > MAX_DEPTH {
        errors.push(format!("{path}: JSON Schema validation exceeded the maximum nesting depth."));
        return;
    }
    if let Some(allowed) = schema.as_bool() {
        if !allowed { errors.push(format!("{path}: value is not allowed by the JSON Schema.")); }
        return;
    }
    let Some(rule) = schema.as_object() else {
        errors.push(format!("{path}: invalid JSON Schema rule."));
        return;
    };

    if let Some(reference) = rule.get("$ref").and_then(Value::as_str) {
        match resolve_reference(root, reference) {
            Ok(target) => visit(value, target, root, path, depth + 1, errors),
            Err(message) => errors.push(message),
        }
    }

    if let Some(branches) = rule.get("allOf").and_then(Value::as_array) {
        for branch in branches {
            visit(value, branch, root, path, depth + 1, errors);
        }
    }
    if let Some(condition) = rule.get("if") {
        let mut condition_errors = Vec::new();
        visit(value, condition, root, path, depth + 1, &mut condition_errors);
        let branch = if condition_errors.is_empty() { rule.get("then") } else { rule.get("else") };
        if let Some(branch) = branch {
            visit(value, branch, root, path, depth + 1, errors);
        }
    }

    let declared_types: Vec<&str> = match rule.get("type") {
        Some(Value::String(value)) => vec![value],
        Some(Value::Array(values)) => values.iter().filter_map(Value::as_str).collect(),
        _ => Vec::new(),
    };
    if !declared_types.is_empty() && !declared_types.iter().any(|kind| matches_type(value, kind)) {
        errors.push(format!("{path}: must be {}.", declared_types.join(" or ")));
        return;
    }
    if let Some(expected) = rule.get("const") {
        if !json_equal(value, expected) { errors.push(format!("{path}: must equal {}.", expected)); }
    }
    if let Some(choices) = rule.get("enum").and_then(Value::as_array) {
        if !choices.iter().any(|choice| json_equal(choice, value)) {
            errors.push(format!("{path}: must be one of {}.", choices.iter().map(Value::to_string).collect::<Vec<_>>().join(", ")));
        }
    }

    if let Some(number) = value.as_f64() {
        check_number(rule, "minimum", number, |actual, bound| actual < bound, "must be at least", path, errors);
        check_number(rule, "maximum", number, |actual, bound| actual > bound, "must be no greater than", path, errors);
        check_number(rule, "exclusiveMinimum", number, |actual, bound| actual <= bound, "must be greater than", path, errors);
        check_multiple_of(rule, number, path, errors);
    }
    if let Some(text) = value.as_str() {
        let count = text.chars().count();
        check_length(rule, "minLength", count, true, path, errors);
        check_length(rule, "maxLength", count, false, path, errors);
        if let Some(pattern) = rule.get("pattern").and_then(Value::as_str) {
            match matches_pattern(pattern, text) {
                Some(true) => {}
                Some(false) => errors.push(format!("{path}: must match {pattern}.")),
                None => errors.push(format!("{path}: JSON Schema pattern {pattern:?} is not implemented by the model validator.")),
            }
        }
    }
    if let Some(items) = value.as_array() {
        check_length(rule, "minItems", items.len(), true, path, errors);
        check_length(rule, "maxItems", items.len(), false, path, errors);
        if rule.get("uniqueItems").and_then(Value::as_bool).unwrap_or(false) {
            for index in 0..items.len() {
                if items[..index].iter().any(|prior| json_equal(prior, &items[index])) {
                    errors.push(format!("{path}: items must be unique."));
                    break;
                }
            }
        }
        if let Some(prefix) = rule.get("prefixItems").and_then(Value::as_array) {
            for (index, child_schema) in prefix.iter().enumerate().take(items.len()) {
                visit(&items[index], child_schema, root, &format!("{path}[{index}]"), depth + 1, errors);
            }
        }
        if let Some(item_schema) = rule.get("items") {
            let first = rule.get("prefixItems").and_then(Value::as_array).map_or(0, Vec::len);
            for (index, item) in items.iter().enumerate().skip(first) {
                visit(item, item_schema, root, &format!("{path}[{index}]"), depth + 1, errors);
            }
        }
        if let Some(contains_schema) = rule.get("contains") {
            let matches = items.iter().filter(|item| {
                let mut candidate_errors = Vec::new();
                visit(item, contains_schema, root, path, depth + 1, &mut candidate_errors);
                candidate_errors.is_empty()
            }).count();
            let minimum = rule.get("minContains").and_then(Value::as_u64).unwrap_or(1) as usize;
            let maximum = rule.get("maxContains").and_then(Value::as_u64).map(|value| value as usize).unwrap_or(usize::MAX);
            if matches < minimum || matches > maximum {
                errors.push(format!("{path}: must contain between {minimum} and {} matching item(s); found {matches}.", if maximum == usize::MAX { "unlimited".to_string() } else { maximum.to_string() }));
            }
        }
    }
    if let Some(object) = value.as_object() {
        if let Some(name_schema) = rule.get("propertyNames") {
            for key in object.keys() {
                visit(&Value::String(key.clone()), name_schema, root,
                    &format!("{path} (property name {key:?})"), depth + 1, errors);
            }
        }
        if let Some(required) = rule.get("required").and_then(Value::as_array) {
            for key in required.iter().filter_map(Value::as_str) {
                if !object.contains_key(key) { errors.push(format!("{path}.{key}: is required.")); }
            }
        }
        let properties = rule.get("properties").and_then(Value::as_object);
        if let Some(properties) = properties {
            for (key, child_schema) in properties {
                if let Some(child) = object.get(key) {
                    visit(child, child_schema, root, &format!("{path}.{key}"), depth + 1, errors);
                }
            }
        }
        for (key, child) in object {
            if properties.is_some_and(|entries| entries.contains_key(key)) { continue; }
            match rule.get("additionalProperties") {
                Some(Value::Bool(false)) => errors.push(format!("{path}.{key}: property is not allowed.")),
                Some(child_schema @ Value::Object(_)) => visit(child, child_schema, root, &format!("{path}.{key}"), depth + 1, errors),
                _ => {}
            }
        }
    }
    if let Some(branches) = rule.get("oneOf").and_then(Value::as_array) {
        let branch_errors: Vec<Vec<String>> = branches.iter().map(|branch| {
            let mut nested = Vec::new();
            visit(value, branch, root, path, depth + 1, &mut nested);
            nested
        }).collect();
        let matches = branch_errors.iter().filter(|branch| branch.is_empty()).count();
        if matches > 1 {
            errors.push(format!("{path}: must match exactly one allowed schema variant (matched {matches})."));
        } else if matches == 0 {
            let most_relevant = branch_errors.iter().filter(|branch| !branch.is_empty()).min_by_key(|branch| branch.len());
            let details = most_relevant.map(|branch| branch.iter().take(4).cloned().collect::<Vec<_>>().join(" ")).unwrap_or_default();
            errors.push(if details.is_empty() { format!("{path}: does not match an allowed schema variant.") }
                else { format!("{path}: does not match an allowed schema variant. {details}") });
        }
    }
    if let Some(negated) = rule.get("not") {
        let mut nested = Vec::new();
        visit(value, negated, root, path, depth + 1, &mut nested);
        if nested.is_empty() { errors.push(format!("{path}: matches a forbidden schema variant.")); }
    }
}

/// Resolve references only within the explicitly supplied schema context.
/// External documents must first be bundled with `SchemaContext`.
pub(crate) fn resolve_reference<'a>(root: &'a Value, reference: &str) -> Result<&'a Value, String> {
    let fragment = if reference.is_empty() {
        ""
    } else if let Some(fragment) = reference.strip_prefix('#') {
        fragment
    } else {
        let (document_id, fragment) = reference.split_once('#').unwrap_or((reference, ""));
        if root.get("$id").and_then(Value::as_str).map(|id| id.trim_end_matches('#')) != Some(document_id) {
            return Err(format!("External JSON Schema reference {reference:?} requires a caller-provided SchemaContext containing its document."));
        }
        fragment
    };
    if fragment.is_empty() { return Ok(root); }
    if !fragment.starts_with('/') {
        return Err(format!("Unsupported JSON Schema anchor in {reference:?}."));
    }
    root.pointer(fragment).ok_or_else(|| format!("Unresolved JSON Schema reference {reference:?}."))
}

fn matches_type(value: &Value, kind: &str) -> bool {
    match kind {
        "null" => value.is_null(),
        "object" => value.is_object(),
        "array" => value.is_array(),
        "string" => value.is_string(),
        "boolean" => value.is_boolean(),
        "integer" => value.as_i64().is_some() || value.as_u64().is_some()
            || value.as_f64().is_some_and(|number| number.is_finite() && number.fract() == 0.0),
        "number" => value.as_f64().is_some_and(f64::is_finite),
        _ => false,
    }
}

fn json_equal(left: &Value, right: &Value) -> bool {
    match (left, right) {
        (Value::Number(left), Value::Number(right)) => left.as_f64() == right.as_f64(),
        (Value::Array(left), Value::Array(right)) => left.len() == right.len()
            && left.iter().zip(right).all(|(left, right)| json_equal(left, right)),
        (Value::Object(left), Value::Object(right)) => left.len() == right.len()
            && left.iter().all(|(key, value)| right.get(key).is_some_and(|other| json_equal(value, other))),
        _ => left == right,
    }
}

fn check_number(rule: &Map<String, Value>, keyword: &str, actual: f64, fails: impl FnOnce(f64, f64) -> bool, label: &str, path: &str, errors: &mut Vec<String>) {
    if let Some(bound) = rule.get(keyword).and_then(Value::as_f64) {
        if fails(actual, bound) { errors.push(format!("{path}: {label} {bound}.")); }
    }
}

fn check_multiple_of(rule: &Map<String, Value>, actual: f64, path: &str, errors: &mut Vec<String>) {
    let Some(divisor) = rule.get("multipleOf").and_then(Value::as_f64) else { return; };
    if !divisor.is_finite() || divisor <= 0.0 { return; }

    let quotient = actual / divisor;
    let is_multiple = if quotient.is_finite() {
        // Decimal JSON values such as 0.3 / 0.1 can land one ULP beside an
        // integer in binary floating point. Accept only that rounding error.
        let nearest = quotient.round();
        (quotient - nearest).abs() <= f64::EPSILON * quotient.abs().max(1.0) * 8.0
    } else {
        // Avoid treating an overflowed quotient as an integer. The remainder
        // path still recognizes exact binary multiples at extreme magnitudes.
        actual % divisor == 0.0
    };
    if !is_multiple { errors.push(format!("{path}: must be a multiple of {divisor}.")); }
}

fn check_length(rule: &Map<String, Value>, keyword: &str, actual: usize, minimum: bool, path: &str, errors: &mut Vec<String>) {
    if let Some(bound) = rule.get(keyword).and_then(Value::as_u64).map(|value| value as usize) {
        if (minimum && actual < bound) || (!minimum && actual > bound) {
            let (prefix, noun) = if minimum { ("must contain at least", "") } else { ("must contain no more than", "") };
            errors.push(format!("{path}: {prefix} {bound}{noun} {}.", match keyword { "minLength" | "maxLength" => "characters", _ => "items" }));
        }
    }
}

#[derive(Clone)]
struct CompiledPattern {
    body: Regex,
    assertions: Vec<(Regex, bool)>,
}

impl CompiledPattern {
    fn new(pattern: &str) -> Option<Self> {
        let mut assertions = Vec::new();
        let body = if let Some(mut remaining) = pattern.strip_prefix('^') {
            // Leading lookaheads on an anchored pattern can be evaluated as
            // independent anchored regular expressions. No document-specific
            // pattern or string vocabulary is built into the checker.
            while remaining.starts_with("(?=") || remaining.starts_with("(?!") {
                let positive = remaining.starts_with("(?=");
                let mut depth = 1usize;
                let mut escaped = false;
                let mut in_class = false;
                let mut end = None;
                for (offset, ch) in remaining[3..].char_indices() {
                    if escaped { escaped = false; continue; }
                    if ch == '\\' { escaped = true; continue; }
                    if ch == '[' && !in_class { in_class = true; continue; }
                    if ch == ']' && in_class { in_class = false; continue; }
                    if in_class { continue; }
                    if ch == '(' { depth += 1; }
                    if ch == ')' {
                        depth -= 1;
                        if depth == 0 { end = Some(offset + 3); break; }
                    }
                }
                let end = end?;
                let condition = Regex::new(&format!("\\A(?:{})", &remaining[3..end])).ok()?;
                assertions.push((condition, positive));
                remaining = &remaining[end + 1..];
            }
            // A top-level alternative may bypass the leading assertion. Such
            // patterns need branch-local assertions, not a global predicate.
            // Report this unsupported combination instead of changing its meaning.
            if !assertions.is_empty() && top_level_alternation(remaining) { return None; }
            format!("^{remaining}")
        } else { pattern.to_owned() };
        Some(Self { body: Regex::new(&body).ok()?, assertions })
    }

    fn is_match(&self, value: &str) -> bool {
        self.assertions.iter().all(|(pattern, positive)| pattern.is_match(value) == *positive)
            && self.body.is_match(value)
    }
}

fn top_level_alternation(pattern: &str) -> bool {
    let mut depth = 0usize;
    let mut escaped = false;
    let mut in_class = false;
    for ch in pattern.chars() {
        if escaped { escaped = false; continue; }
        if ch == '\\' { escaped = true; continue; }
        if ch == '[' && !in_class { in_class = true; continue; }
        if ch == ']' && in_class { in_class = false; continue; }
        if in_class { continue; }
        match ch {
            '(' => depth += 1,
            ')' => depth = depth.saturating_sub(1),
            '|' if depth == 0 => return true,
            _ => {},
        }
    }
    false
}

fn matches_pattern(pattern: &str, value: &str) -> Option<bool> {
    static PATTERNS: OnceLock<Mutex<HashMap<String, Option<CompiledPattern>>>> = OnceLock::new();
    let compiled = {
        let mut cache = PATTERNS.get_or_init(|| Mutex::new(HashMap::new())).lock().ok()?;
        cache.entry(pattern.to_owned()).or_insert_with(|| CompiledPattern::new(pattern)).clone()
    }?;
    Some(compiled.is_match(value))
}

#[cfg(test)]
mod tests {
    use super::validate;
    use serde_json::json;

    #[test]
    fn multiple_of_rejects_nonmultiples_through_a_referenced_definition() {
        let schema = json!({
            "$defs": { "ExistingNumber": { "type": "number", "minimum": 0, "multipleOf": 0.5 } },
            "properties": { "model": { "properties": { "name": { "$ref": "#/$defs/ExistingNumber" } } } }
        });
        let errors = validate(&json!({ "model": { "name": 1.3 } }), &schema);
        assert_eq!(errors, ["$.model.name: must be a multiple of 0.5."]);
    }

    #[test]
    fn multiple_of_accepts_exact_and_decimal_multiples() {
        assert!(validate(&json!(0), &json!({ "type": "number", "multipleOf": 0.5 })).is_empty());
        assert!(validate(&json!(1.5), &json!({ "type": "number", "multipleOf": 0.5 })).is_empty());
        assert!(validate(&json!(0.3), &json!({ "type": "number", "multipleOf": 0.1 })).is_empty());
        assert!(validate(&json!(-1.5), &json!({ "type": "number", "multipleOf": 0.5 })).is_empty());
    }
}

//! Schema navigation used by edit operations. This module knows no application
//! collection names: reference targets and edit scopes come from the schema.
use crate::transactions::{Part, get};
use serde_json::{Value, json};

const MAX_DEPTH: usize = 256;
const MAX_NODES: usize = 1_000_000;

#[derive(Clone, Copy)]
enum ResolveMode {
    Edit,
    Presentation { select_variants: bool },
}

impl ResolveMode {
    fn is_presentation(self) -> bool { matches!(self, Self::Presentation { .. }) }
}

/// Resolve the rules active for `value`. The result is for navigation and edit
/// annotations; validation must continue to use the original, unflattened schema.
pub(crate) fn resolve(schema: &Value, root: &Value, value: &Value) -> Result<Value, String> {
    resolve_inner(schema, root, Some(value), 0, ResolveMode::Edit)
}

fn resolve_inner(schema: &Value, root: &Value, value: Option<&Value>, depth: usize, mode: ResolveMode) -> Result<Value, String> {
    if depth > MAX_DEPTH { return Err("Schema edit navigation exceeded its nesting limit.".to_string()); }
    if schema.is_boolean() { return Ok(schema.clone()); }
    let object = schema.as_object().ok_or_else(|| "Schema edit navigation requires an object or boolean schema.".to_string())?;
    let mut result = Value::Object(object.iter()
        .filter(|(key, _)| !matches!(key.as_str(), "$ref" | "allOf" | "oneOf" | "anyOf" | "if" | "then" | "else" | "dependentSchemas"))
        .map(|(key, value)| (key.clone(), value.clone())).collect());
    if let Some(reference) = object.get("$ref").and_then(Value::as_str) {
        let referred = crate::schema::resolve_reference(root, reference)?;
        let mut target = resolve_inner(referred, root, value, depth + 1, mode)?;
        if mode.is_presentation() {
            merge_for_mode(&mut target, result, root, value, depth, mode)?;
            result = target;
        } else { merge(&mut result, target)?; }
    }
    if let Some(branches) = object.get("allOf").and_then(Value::as_array) {
        for branch in branches {
            merge_for_mode(&mut result, resolve_inner(branch, root, value, depth + 1, mode)?, root, value, depth, mode)?;
        }
    }
    if let (Some(condition), Some(value)) = (object.get("if"), value) {
        let keyword = if crate::schema::validate_with_root(value, condition, root).is_empty() { "then" } else { "else" };
        if let Some(branch) = object.get(keyword) {
            merge_for_mode(&mut result, resolve_inner(branch, root, Some(value), depth + 1, mode)?, root, Some(value), depth, mode)?;
        }
    }
    if let (Some(dependencies), Some(current)) = (object.get("dependentSchemas").and_then(Value::as_object), value.and_then(Value::as_object)) {
        for (key, branch) in dependencies {
            if current.contains_key(key) {
                merge_for_mode(&mut result, resolve_inner(branch, root, value, depth + 1, mode)?, root, value, depth, mode)?;
            }
        }
    }
    for keyword in ["oneOf", "anyOf"] {
        if let Some(branches) = object.get(keyword).and_then(Value::as_array) {
            if matches!(mode, ResolveMode::Presentation { select_variants: false }) {
                if let Some(result) = result.as_object_mut() { result.insert(keyword.to_string(), Value::Array(branches.clone())); }
                continue;
            }
            let mut candidates = Vec::new();
            let mut valid = Vec::new();
            for branch in branches {
                let resolved = resolve_inner(branch, root, value, depth + 1, mode)?;
                if compatible(&resolved, root, value, depth + 1, mode)? { candidates.push(resolved.clone()); }
                if value.is_some_and(|value| crate::schema::validate_with_root(value, branch, root).is_empty()) { valid.push(resolved); }
            }
            // Draft items may omit required values. Available type/const/enum
            // discriminators still select their branch without requiring a
            // complete, valid item during every individual edit.
            let selected = if mode.is_presentation() {
                if valid.len() == 1 { valid } else if candidates.len() == 1 { candidates } else {
                    if let Some(result) = result.as_object_mut() { result.insert(keyword.to_string(), Value::Array(branches.clone())); }
                    Vec::new()
                }
            } else if valid.is_empty() { candidates } else { valid };
            for branch in selected { merge_for_mode(&mut result, branch, root, value, depth, mode)?; }
        }
    }
    Ok(result)
}

fn compatible(schema: &Value, root: &Value, value: Option<&Value>, depth: usize, mode: ResolveMode) -> Result<bool, String> {
    if depth > MAX_DEPTH { return Err("Schema edit navigation exceeded its nesting limit.".to_string()); }
    if schema == &Value::Bool(false) { return Ok(false); }
    let Some(value) = value else { return Ok(true); };
    if let Some(expected) = schema.get("const") {
        if value != expected { return Ok(false); }
    }
    if let Some(choices) = schema.get("enum").and_then(Value::as_array) {
        if !choices.contains(value) { return Ok(false); }
    }
    if let Some(kind) = schema.get("type") {
        let matches = match kind {
            Value::String(kind) => matches_type(value, kind),
            Value::Array(kinds) => kinds.iter().filter_map(Value::as_str).any(|kind| matches_type(value, kind)),
            _ => true,
        };
        if !matches { return Ok(false); }
    }
    if let (Some(properties), Some(current)) = (schema.get("properties").and_then(Value::as_object), value.as_object()) {
        for (key, child) in properties {
            if let Some(actual) = current.get(key) {
                let resolved = resolve_inner(child, root, Some(actual), depth + 1, mode)?;
                if !compatible(&resolved, root, Some(actual), depth + 1, mode)? { return Ok(false); }
            }
        }
    }
    Ok(true)
}

fn matches_type(value: &Value, kind: &str) -> bool {
    match kind {
        "null" => value.is_null(), "object" => value.is_object(), "array" => value.is_array(),
        "string" => value.is_string(), "boolean" => value.is_boolean(), "number" => value.is_number(),
        "integer" => value.as_i64().is_some() || value.as_u64().is_some()
            || value.as_f64().is_some_and(|number| number.is_finite() && number.fract() == 0.0),
        _ => false,
    }
}

/// Editing policies need strict, unambiguous merges. Presentation also combines
/// constraints and display annotations so callers can render an effective rule.
fn merge_for_mode(target: &mut Value, source: Value, root: &Value, value: Option<&Value>, depth: usize, mode: ResolveMode) -> Result<(), String> {
    if !mode.is_presentation() { return merge(target, source); }
    if *target == Value::Bool(false) || source == Value::Bool(true) { return Ok(()); }
    if source == Value::Bool(false) { *target = source; return Ok(()); }
    if *target == Value::Bool(true) { *target = source; return Ok(()); }
    if target.get("const").zip(source.get("const")).is_some_and(|(left, right)| left != right) {
        *target = Value::Bool(false);
        return Ok(());
    }
    let target = target.as_object_mut().ok_or_else(|| "Cannot merge a non-object navigation schema.".to_string())?;
    let source = source.as_object().ok_or_else(|| "Cannot merge a non-object navigation schema.".to_string())?;
    for (key, incoming) in source {
        let Some(previous) = target.get_mut(key) else { target.insert(key.clone(), incoming.clone()); continue; };
        if previous == incoming { continue; }
        match key.as_str() {
            "properties" | "patternProperties" => {
                let old = previous.as_object_mut().ok_or_else(|| format!("Schema {key} must be an object."))?;
                let new = incoming.as_object().ok_or_else(|| format!("Schema {key} must be an object."))?;
                for (property, child) in new {
                    if let Some(existing) = old.get_mut(property) {
                        if existing != child {
                            let combined = json!({ "allOf": [existing.clone(), child.clone()] });
                            *existing = resolve_inner(&combined, root, value.and_then(|value| value.get(property)), depth + 1, mode)?;
                        }
                    } else { old.insert(property.clone(), child.clone()); }
                }
            }
            "prefixItems" => {
                let old = previous.as_array_mut().ok_or_else(|| "Schema prefixItems must be an array.".to_string())?;
                let new = incoming.as_array().ok_or_else(|| "Schema prefixItems must be an array.".to_string())?;
                for (index, child) in new.iter().enumerate() {
                    if let Some(existing) = old.get_mut(index) {
                        if existing != child {
                            let combined = json!({ "allOf": [existing.clone(), child.clone()] });
                            *existing = resolve_inner(&combined, root, value.and_then(|value| value.get(index)), depth + 1, mode)?;
                        }
                    } else { old.push(child.clone()); }
                }
            }
            "items" => {
                // Each array entry can select a different schema alternative.
                // Preserve the composition until navigation reaches its index.
                *previous = json!({ "allOf": [previous.clone(), incoming.clone()] });
            }
            "additionalProperties" | "propertyNames" => {
                let combined = json!({ "allOf": [previous.clone(), incoming.clone()] });
                *previous = resolve_inner(&combined, root, None, depth + 1, mode)?;
            }
            "required" => {
                let old = previous.as_array_mut().ok_or_else(|| "Schema required must be an array.".to_string())?;
                let new = incoming.as_array().ok_or_else(|| "Schema required must be an array.".to_string())?;
                for entry in new { if !old.contains(entry) { old.push(entry.clone()); } }
            }
            "enum" => {
                let old = previous.as_array_mut().ok_or_else(|| "Schema enum must be an array.".to_string())?;
                let new = incoming.as_array().ok_or_else(|| "Schema enum must be an array.".to_string())?;
                old.retain(|entry| new.contains(entry));
            }
            "minimum" | "exclusiveMinimum" | "minLength" | "minItems" | "minProperties" => {
                if previous.as_f64().zip(incoming.as_f64()).is_some_and(|(old, new)| new > old) { *previous = incoming.clone(); }
            }
            "maximum" | "exclusiveMaximum" | "maxLength" | "maxItems" | "maxProperties" => {
                if previous.as_f64().zip(incoming.as_f64()).is_some_and(|(old, new)| new < old) { *previous = incoming.clone(); }
            }
            "x-fullmeta-ui" => {
                let old = previous.as_object_mut().ok_or_else(|| "Schema x-fullmeta-ui must be an object.".to_string())?;
                let new = incoming.as_object().ok_or_else(|| "Schema x-fullmeta-ui must be an object.".to_string())?;
                old.extend(new.iter().map(|(key, value)| (key.clone(), value.clone())));
            }
            "x-fullmeta-edit" | "x-fullmeta-modelReference" | "x-fullmeta-keyReference" => merge_policy(previous, incoming, key)?,
            key if key.starts_with("x-fullmeta-symbol") || key.starts_with("x-fullmeta-expression") => {
                return Err(format!("Ambiguous schema editing annotation {key}; active branches declare conflicting values."));
            }
            _ => { *previous = incoming.clone(); }
        }
    }
    if let Some(constant) = target.get("const").cloned() {
        if let Some(choices) = target.get_mut("enum").and_then(Value::as_array_mut) { choices.retain(|entry| entry == &constant); }
    }
    Ok(())
}

/// Expand only reference chains. Alternative branches remain available to
/// callers displaying a variant selector; annotations beside a reference win.
pub(crate) fn presentation_reference(schema: &Value, root: &Value) -> Result<Value, String> {
    fn visit(schema: &Value, root: &Value, depth: usize) -> Result<Value, String> {
        if depth > MAX_DEPTH { return Err("Schema reference navigation exceeded its nesting limit.".to_string()); }
        if schema.is_boolean() { return Ok(schema.clone()); }
        let object = schema.as_object().ok_or_else(|| "Schema navigation requires an object or boolean schema.".to_string())?;
        let Some(reference) = object.get("$ref").and_then(Value::as_str) else { return Ok(schema.clone()); };
        let target = crate::schema::resolve_reference(root, reference)?;
        let mut result = visit(target, root, depth + 1)?;
        if result == Value::Bool(false) { return Ok(result); }
        if result == Value::Bool(true) { result = json!({}); }
        let resolved = result.as_object_mut().ok_or_else(|| "A schema reference must select an object or boolean schema.".to_string())?;
        resolved.extend(object.iter().filter(|(key, _)| key.as_str() != "$ref").map(|(key, value)| (key.clone(), value.clone())));
        Ok(result)
    }
    visit(schema, root, 0)
}

/// Read a declared child rule, including explicit additionalProperties/items.
/// Unlike mutation navigation, an undeclared child is absent rather than an
/// implicit empty rule; this keeps presentation paths optional.
fn presentation_child(schema: &Value, part: &Part) -> Result<Option<Value>, String> {
    if schema.is_boolean() { return Ok(Some(schema.clone())); }
    match part {
        Part::Key(key) => {
            if let Some(child) = schema.get("properties").and_then(|properties| properties.get(key)) { return Ok(Some(child.clone())); }
            if schema.get("patternProperties").and_then(Value::as_object).is_some_and(|properties| !properties.is_empty()) {
                return Err("Schema navigation of patternProperties requires an explicit property declaration.".to_string());
            }
            Ok(schema.get("additionalProperties").cloned())
        }
        Part::Index(index) => {
            if let Some(child) = schema.get("prefixItems").and_then(Value::as_array).and_then(|items| items.get(*index)) { return Ok(Some(child.clone())); }
            Ok(schema.get("items").cloned())
        }
    }
}

pub(crate) fn presentation_at(model: &Value, root: &Value, path: &[Part], select_variants: bool) -> Result<Option<Value>, String> {
    if path.len() > MAX_DEPTH { return Err("Schema navigation exceeded its path nesting limit.".to_string()); }
    let mut current = Some(model);
    let mut rule = root.clone();
    for part in path {
        let active = resolve_inner(&rule, root, current, 0, ResolveMode::Presentation { select_variants: true })?;
        let Some(child) = presentation_child(&active, part)? else { return Ok(None); };
        rule = child;
        current = current.and_then(|value| match part { Part::Key(key) => value.get(key), Part::Index(index) => value.get(*index) });
    }
    resolve_inner(&rule, root, current, 0, ResolveMode::Presentation { select_variants }).map(Some)
}

pub(crate) fn presentation_property(schema: &Value, root: &Value, value: Option<&Value>, key: &str) -> Result<Option<Value>, String> {
    let active = resolve_inner(schema, root, value, 0, ResolveMode::Presentation { select_variants: true })?;
    presentation_child(&active, &Part::Key(key.to_string()))
}

pub(crate) fn presentation_item(schema: &Value, root: &Value, value: Option<&Value>, index: usize) -> Result<Option<Value>, String> {
    let active = resolve_inner(schema, root, value, 0, ResolveMode::Presentation { select_variants: true })?;
    presentation_child(&active, &Part::Index(index))
}

fn merge(target: &mut Value, source: Value) -> Result<(), String> {
    if *target == Value::Bool(false) || source == Value::Bool(true) { return Ok(()); }
    if source == Value::Bool(false) { *target = source; return Ok(()); }
    if *target == Value::Bool(true) { *target = source; return Ok(()); }
    let target = target.as_object_mut().ok_or_else(|| "Cannot merge a non-object edit schema.".to_string())?;
    let source = source.as_object().ok_or_else(|| "Cannot merge a non-object edit schema.".to_string())?;
    for (key, value) in source {
        let Some(previous) = target.get_mut(key) else { target.insert(key.clone(), value.clone()); continue; };
        if previous == value { continue; }
        match key.as_str() {
            "properties" | "patternProperties" => {
                let old = previous.as_object_mut().ok_or_else(|| format!("Schema {key} must be an object."))?;
                let new = value.as_object().ok_or_else(|| format!("Schema {key} must be an object."))?;
                for (property, child) in new {
                    if let Some(existing) = old.get_mut(property) {
                        if existing != child { *existing = json!({ "allOf": [existing.clone(), child.clone()] }); }
                    } else { old.insert(property.clone(), child.clone()); }
                }
            }
            "items" | "additionalProperties" | "propertyNames" => {
                *previous = json!({ "allOf": [previous.clone(), value.clone()] });
            }
            "required" => {
                let old = previous.as_array_mut().ok_or_else(|| "Schema required must be an array.".to_string())?;
                let new = value.as_array().ok_or_else(|| "Schema required must be an array.".to_string())?;
                for entry in new { if !old.contains(entry) { old.push(entry.clone()); } }
            }
            "x-fullmeta-edit" | "x-fullmeta-modelReference" | "x-fullmeta-keyReference" => {
                merge_policy(previous, value, key)?;
            }
            key if key.starts_with("x-fullmeta-symbol") || key.starts_with("x-fullmeta-expression") => {
                return Err(format!("Ambiguous schema editing annotation {key}; active branches declare conflicting values."));
            }
            // Descriptive annotations and validation constraints do not govern
            // editing. Keep their first declaration; the original schema remains
            // authoritative for validation, including all composed constraints.
            _ => {}
        }
    }
    Ok(())
}

fn merge_policy(target: &mut Value, source: &Value, label: &str) -> Result<(), String> {
    if target == source { return Ok(()); }
    if let (Some(old), Some(new)) = (target.as_object_mut(), source.as_object()) {
        for (key, value) in new {
            if let Some(existing) = old.get_mut(key) { merge_policy(existing, value, &format!("{label}.{key}"))?; }
            else { old.insert(key.clone(), value.clone()); }
        }
        return Ok(());
    }
    Err(format!("Ambiguous schema editing annotation {label}; active branches declare conflicting values."))
}

fn child_schema(schema: &Value, part: &Part) -> Result<Value, String> {
    if schema == &Value::Bool(false) { return Ok(Value::Bool(false)); }
    match part {
        Part::Key(key) => {
            if let Some(child) = schema.get("properties").and_then(|properties| properties.get(key)) { return Ok(child.clone()); }
            if schema.get("patternProperties").and_then(Value::as_object).is_some_and(|properties| !properties.is_empty()) {
                return Err("Edit navigation of patternProperties requires an explicit property declaration.".to_string());
            }
            Ok(schema.get("additionalProperties").cloned().unwrap_or_else(|| json!({})))
        }
        Part::Index(index) => {
            if let Some(child) = schema.get("prefixItems").and_then(Value::as_array).and_then(|items| items.get(*index)) { return Ok(child.clone()); }
            Ok(schema.get("items").cloned().unwrap_or_else(|| json!({})))
        }
    }
}

/// Find an active schema by absolute model path. A missing final property is
/// supported so generic insertion can initialize declared optional collections.
pub(crate) fn at(model: &Value, root: &Value, path: &[Part]) -> Result<Value, String> {
    let mut current = model;
    let mut schema = resolve(root, root, model)?;
    for (index, part) in path.iter().enumerate() {
        let child = child_schema(&schema, part)?;
        current = match part { Part::Key(key) => current.get(key), Part::Index(index) => current.get(*index) }
            .or_else(|| (index + 1 == path.len()).then_some(&Value::Null))
            .ok_or_else(|| "Cannot navigate the schema: an intermediate model path does not exist.".to_string())?;
        schema = resolve(&child, root, current)?;
    }
    Ok(schema)
}

/// Return an enclosing schema-declared scope. Explicit `model` and `root`
/// scopes refer to the supplied document root for existing reference contracts.
pub(crate) fn scope(model: &Value, root: &Value, path: &[Part], name: Option<&str>) -> Result<Vec<Part>, String> {
    if matches!(name, Some("model" | "root")) { return Ok(Vec::new()); }
    for length in (0..=path.len()).rev() {
        let rule = at(model, root, &path[..length])?;
        if let Some(declared) = rule.pointer("/x-fullmeta-edit/scope").and_then(Value::as_str) {
            if name.is_none_or(|name| name == declared) { return Ok(path[..length].to_vec()); }
        }
    }
    if let Some(name) = name { Err(format!("No enclosing schema editing scope named {name:?} exists.")) }
    else { Ok(Vec::new()) }
}

/// Visit actual model values and their active schema rules. Schema definitions,
/// annotations, defaults and other schema data are never treated as model nodes.
pub(crate) fn walk(model: &Value, root: &Value) -> Result<Vec<(Vec<Part>, Value)>, String> {
    let mut result = Vec::new();
    walk_inner(model, root, root, &mut Vec::new(), &mut result, 0)?;
    Ok(result)
}

fn walk_inner(value: &Value, schema: &Value, root: &Value, path: &mut Vec<Part>, result: &mut Vec<(Vec<Part>, Value)>, depth: usize) -> Result<(), String> {
    if depth > MAX_DEPTH || result.len() >= MAX_NODES { return Err("Model edit traversal exceeded its size or nesting limit.".to_string()); }
    let active = resolve(schema, root, value)?;
    result.push((path.clone(), active.clone()));
    match value {
        Value::Object(object) => for (key, child) in object {
            let part = Part::Key(key.clone());
            let child_rule = child_schema(&active, &part)?;
            path.push(part);
            walk_inner(child, &child_rule, root, path, result, depth + 1)?;
            path.pop();
        },
        Value::Array(array) => for (index, child) in array.iter().enumerate() {
            let part = Part::Index(index);
            let child_rule = child_schema(&active, &part)?;
            path.push(part);
            walk_inner(child, &child_rule, root, path, result, depth + 1)?;
            path.pop();
        },
        _ => {}
    }
    Ok(())
}

fn contract_path(value: Option<&Value>, label: &str) -> Result<Vec<Part>, String> {
    match value {
        Some(Value::String(key)) => Ok(vec![Part::Key(key.clone())]),
        Some(Value::Array(parts)) => parts.iter().map(|part| {
            if let Some(key) = part.as_str() { Ok(Part::Key(key.to_string())) }
            else if let Some(index) = part.as_u64() { usize::try_from(index).map(Part::Index).map_err(|_| format!("Schema {label} array index is too large.")) }
            else { Err(format!("Schema {label} must contain object keys or array indexes.")) }
        }).collect(),
        _ => Err(format!("Schema {label} requires a target path.")),
    }
}

/// Return eligible target items and their absolute paths, preserving collection
/// order. A target path can identify an array of records or one record object.
/// The caller can read targetProperty (default `id`) from each item.
pub(crate) fn references(model: &Value, root: &Value, path: &[Part], contract: &Value) -> Result<Vec<(Value, Vec<Part>)>, String> {
    let predicate = contract.get("targetSchema");
    if predicate.is_some_and(|schema| !schema.is_object() && !schema.is_boolean()) {
        return Err("Schema modelReference.targetSchema must be an object or boolean schema.".to_string());
    }
    let scope_name = contract.get("scope").and_then(Value::as_str);
    let base = scope(model, root, path, scope_name)?;
    let mut target_path = base.clone();
    target_path.extend(contract_path(contract.get("targetPath"), "modelReference.targetPath")?);
    let Some(targets) = get(model, &target_path) else { return Ok(Vec::new()); };
    let property = contract.get("targetProperty").and_then(Value::as_str).unwrap_or("id");
    let excluded = occupied_references(model, path, &base, contract)?;
    let mut result = Vec::new();
    let mut push_eligible = |item: &Value, item_path: Vec<Part>| {
        let Some(identity) = item.get(property) else { return; };
        if excluded.contains(identity) || predicate.is_some_and(|schema| !crate::schema::validate_with_root(item, schema, root).is_empty()) { return; }
        result.push((item.clone(), item_path));
    };
    match targets {
        Value::Array(items) => for (index, item) in items.iter().enumerate() {
            let mut item_path = target_path.clone(); item_path.push(Part::Index(index));
            push_eligible(item, item_path);
        },
        Value::Object(_) => push_eligible(targets, target_path),
        _ => return Err("A schema reference target must be an array collection or an object record.".to_string()),
    }
    Ok(result)
}

fn occupied_references(model: &Value, path: &[Part], base: &[Part], contract: &Value) -> Result<Vec<Value>, String> {
    let Some(collection) = contract.get("uniqueWithinCollection") else { return Ok(Vec::new()); };
    let mut collection_path = base.to_vec();
    collection_path.extend(contract_path(Some(collection), "modelReference.uniqueWithinCollection")?);
    let Some(items) = get(model, &collection_path).and_then(Value::as_array) else { return Ok(Vec::new()); };
    let property = contract.get("uniqueProperty").and_then(Value::as_str)
        .or_else(|| path.last().and_then(|part| if let Part::Key(key) = part { Some(key.as_str()) } else { None }))
        .ok_or_else(|| "A unique reference contract requires uniqueProperty.".to_string())?;
    let sibling_property = contract.get("exceptSiblingProperty").and_then(Value::as_str);
    let mut owner_path = path.to_vec();
    let mut owner = None;
    while !owner_path.is_empty() {
        owner_path.pop();
        if let Some(value) = get(model, &owner_path).filter(|value| value.is_object()) {
            if sibling_property.is_none_or(|property| value.get(property).is_some()) { owner = Some(value); break; }
        }
    }
    let own_identity = sibling_property.and_then(|property| owner.and_then(|owner| owner.get(property)));
    let mut result = Vec::new();
    for (index, item) in items.iter().enumerate() {
        let same_path = path.starts_with(&collection_path) && path.get(collection_path.len()) == Some(&Part::Index(index));
        let same_identity = sibling_property.is_some_and(|property| own_identity.is_some_and(|identity| item.get(property) == Some(identity)));
        if same_path || same_identity { continue; }
        if let Some(value) = item.get(property) {
            if let Some(values) = value.as_array() { result.extend(values.iter().cloned()); }
            else { result.push(value.clone()); }
        }
    }
    Ok(result)
}

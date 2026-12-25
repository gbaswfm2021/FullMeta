//! Application-independent validation utilities. Applications supply their own
//! schema documents and semantic rules; no scenario registry is kept here.

use serde_json::{Value, json};
use std::collections::{HashMap, HashSet, VecDeque};

/// Check document-wide identifier uniqueness without interpreting model physics.
pub fn unique_id_errors(value: &Value) -> Vec<String> {
    fn walk(value: &Value, path: &str, ids: &mut HashMap<String, String>, errors: &mut Vec<String>) {
        match value {
            Value::Array(items) => for (index, item) in items.iter().enumerate() {
                walk(item, &format!("{path}[{index}]"), ids, errors);
            },
            Value::Object(object) => {
                if let Some(id) = object.get("id").and_then(Value::as_str) {
                    if let Some(first) = ids.insert(id.to_string(), path.to_string()) {
                        if errors.len() < 80 {
                            errors.push(format!("Duplicate ID {id:?} at {path}; first declared at {first}."));
                        }
                    }
                }
                for (key, child) in object { walk(child, &format!("{path}.{key}"), ids, errors); }
            }
            _ => {}
        }
    }
    let mut errors = Vec::new();
    walk(value, "$", &mut HashMap::new(), &mut errors);
    errors
}

fn pointer_key(key: &str) -> String { key.replace('~', "~0").replace('/', "~1") }

/// Visit only schema positions. The reference contract's `targetSchema` is an
/// explicit schema position; other annotations, defaults and consts are data.
pub(crate) fn children(value: &Value, definitions: bool) -> Vec<(String, &Value)> {
    let Some(object) = value.as_object() else { return Vec::new(); };
    let mut result = Vec::new();
    if let Some(schema) = value.pointer("/x-fullmeta-modelReference/targetSchema") {
        if schema.is_object() || schema.is_boolean() {
            result.push(("/x-fullmeta-modelReference/targetSchema".to_string(), schema));
        }
    }
    for (key, child) in object {
        let schema_map = matches!(key.as_str(), "properties" | "patternProperties" | "dependentSchemas" | "dependencies")
            || (definitions && matches!(key.as_str(), "$defs" | "definitions"));
        if schema_map {
            if let Some(entries) = child.as_object() {
                for (name, schema) in entries {
                    if schema.is_object() || schema.is_boolean() {
                        result.push((format!("/{}/{}", pointer_key(key), pointer_key(name)), schema));
                    }
                }
            }
        } else if matches!(key.as_str(), "allOf" | "anyOf" | "oneOf" | "prefixItems" | "items") && child.is_array() {
            for (index, schema) in child.as_array().unwrap().iter().enumerate() {
                result.push((format!("/{}/{index}", pointer_key(key)), schema));
            }
        } else if matches!(key.as_str(), "additionalProperties" | "additionalItems" | "items" | "contains"
            | "propertyNames" | "unevaluatedItems" | "unevaluatedProperties" | "not" | "if" | "then" | "else" | "contentSchema")
            && (child.is_object() || child.is_boolean()) {
            result.push((format!("/{}", pointer_key(key)), child));
        }
    }
    result
}

fn resource_id(id: &str, base: Option<&str>) -> String {
    let id = id.strip_suffix('#').unwrap_or(id);
    if id.contains(':') || base.is_none() { return id.to_string(); }
    let base = base.unwrap();
    let joined = if id.starts_with('/') {
        if let Some(scheme) = base.find("://") {
            let authority_end = base[scheme + 3..].find('/').map(|n| n + scheme + 3).unwrap_or(base.len());
            format!("{}{id}", &base[..authority_end])
        } else { id.to_string() }
    } else {
        match base.rsplit_once('/') { Some((directory, _)) => format!("{directory}/{id}"), None => id.to_string() }
    };
    let prefix_end = joined.find("://").and_then(|n| joined[n + 3..].find('/').map(|m| n + 3 + m)).unwrap_or(0);
    let (prefix, path) = joined.split_at(prefix_end);
    let mut parts = Vec::new();
    for part in path.split('/') {
        match part { "." => {}, ".." => { parts.pop(); }, _ => parts.push(part) }
    }
    format!("{prefix}{}", parts.join("/"))
}

#[derive(Clone)]
struct Resource { document: usize, pointer: String, id: Option<String> }

fn register(value: &Value, location: &str, inherited: &Resource,
    resources: &mut HashMap<String, Resource>, scopes: &mut HashMap<(usize, String), Resource>) -> Result<(), String> {
    if value.pointer("/x-fullmeta-modelReference/targetSchema")
        .is_some_and(|schema| !schema.is_object() && !schema.is_boolean()) {
        return Err(format!("Schema {location}/x-fullmeta-modelReference/targetSchema must be an object or boolean schema."));
    }
    let mut scope = inherited.clone();
    if let Some(id) = value.get("$id") {
        let id = id.as_str().filter(|id| !id.is_empty()).ok_or("Schema $id must be a nonempty string.")?;
        let id = resource_id(id, inherited.id.as_deref());
        if id.contains('#') { return Err(format!("Schema resource $id {id:?} cannot contain an anchor.")); }
        scope = Resource { document: inherited.document, pointer: location.to_string(), id: Some(id.clone()) };
        if let Some(previous) = resources.insert(id.clone(), scope.clone()) {
            if previous.document != scope.document || previous.pointer != scope.pointer {
                return Err(format!("Duplicate JSON Schema resource {id:?}."));
            }
        }
    }
    scopes.insert((scope.document, location.to_string()), scope.clone());
    for (suffix, child) in children(value, true) {
        register(child, &format!("{location}{suffix}"), &scope, resources, scopes)?;
    }
    Ok(())
}

/// Bundle the reachable schema graph into local JSON Pointers. Unused definitions
/// may describe other applications; they are never resolved or interpreted.
/// This handles local, absolute and relative document references and nested $id
/// resources. Anchors are intentionally unsupported by the schema engine.
pub fn bundle_schema(root: &Value, documents: &[Value]) -> Result<Value, String> {
    bundle_schema_with_entrypoints(root, documents, &[])
}

/// Prepare additional root-local definitions explicitly selected by the caller.
pub fn bundle_schema_with_entrypoints(root: &Value, documents: &[Value], entrypoints: &[String]) -> Result<Value, String> {
    for pointer in entrypoints {
        if !pointer.is_empty() && !pointer.starts_with('/') {
            return Err(format!("Schema entry point {pointer:?} must be a root-local JSON Pointer."));
        }
        let node = root.pointer(pointer).ok_or_else(|| format!("Missing schema entry point {pointer:?}."))?;
        if !node.is_object() && !node.is_boolean() {
            return Err(format!("Schema entry point {pointer:?} must select an object or boolean schema."));
        }
    }
    if !root.is_object() && !root.is_boolean() { return Err("The root JSON Schema must be an object or boolean.".into()); }
    let mut sources = vec![root.clone()];
    for document in documents {
        if !document.is_object() && !document.is_boolean() {
            return Err("Schema documents must be objects or booleans.".into());
        }
        if !sources.contains(document) { sources.push(document.clone()); }
    }
    let mut namespace = "__schemaDocuments".to_string();
    while root.get("$defs").is_some_and(|defs| defs.get(&namespace).is_some()) { namespace.push('_'); }
    let prefixes = (0..sources.len()).map(|index| {
        if index == 0 { String::new() } else { format!("/$defs/{namespace}/{}", index - 1) }
    }).collect::<Vec<_>>();
    let mut resources = HashMap::new();
    let mut scopes = HashMap::new();
    for (index, source) in sources.iter().enumerate() {
        register(source, "", &Resource { document: index, pointer: String::new(), id: None }, &mut resources, &mut scopes)?;
    }
    // Boolean roots have no place to embed imports, and need no references.
    if root.is_boolean() { return Ok(root.clone()); }
    let mut bundled = root.clone();
    if sources.len() > 1 {
        let defs = bundled.as_object_mut().unwrap().entry("$defs").or_insert_with(|| json!({}))
            .as_object_mut().ok_or("Schema $defs must be an object.")?;
        let embedded = sources.iter().enumerate().skip(1).map(|(index, source)| ((index - 1).to_string(), source.clone()))
            .collect::<serde_json::Map<String, Value>>();
        defs.insert(namespace, Value::Object(embedded));
    }
    let mut pending = VecDeque::from([(0usize, String::new())]);
    for pointer in entrypoints { pending.push_back((0, pointer.clone())); }
    let mut visited = HashSet::new();
    while let Some((document, pointer)) = pending.pop_front() {
        if !visited.insert((document, pointer.clone())) { continue; }
        let node = sources[document].pointer(&pointer).ok_or_else(|| format!("Unresolved JSON Schema pointer {pointer:?}."))?;
        // A pointer can enter an arbitrary schema container (for example a
        // namespaced definition map). Its target becomes a schema position
        // when referenced, even if the container has no schema keyword.
        if !scopes.contains_key(&(document, pointer.clone())) {
            let mut ancestor = pointer.as_str();
            let inherited = loop {
                if let Some(scope) = scopes.get(&(document, ancestor.to_string())) { break scope.clone(); }
                ancestor = ancestor.rsplit_once('/').map(|(parent, _)| parent)
                    .ok_or_else(|| format!("Cannot resolve schema scope for {pointer:?}."))?;
            };
            register(node, &pointer, &inherited, &mut resources, &mut scopes)?;
        }
        let scope = &scopes[&(document, pointer.clone())];
        let output_pointer = format!("{}{pointer}", prefixes[document]);
        let output = bundled.pointer_mut(&output_pointer).ok_or("Could not locate a bundled schema node.")?;
        if let Some(object) = output.as_object_mut() {
            // Keep the root document ID as its resource identity. Rule
            // declarations can carry detached schema fragments that refer
            // back to root definitions with an absolute self-reference, so
            // validation needs that ID when resolving against the bundled
            // root. Nested and imported resource IDs still need to be removed
            // after their references have been localized.
            if document != 0 || !pointer.is_empty() { object.remove("$id"); }
            object.remove("$schema");
            if let Some(reference) = node.get("$ref").and_then(Value::as_str) {
                let (target, fragment) = if let Some(fragment) = reference.strip_prefix('#') {
                    (scope.clone(), fragment)
                } else {
                    let (id, fragment) = reference.split_once('#').unwrap_or((reference, ""));
                    let id = resource_id(id, scope.id.as_deref());
                    let target = resources.get(&id).ok_or_else(|| format!("JSON Schema reference {reference:?} requires an application-provided document {id:?}."))?;
                    (target.clone(), fragment)
                };
                if !fragment.is_empty() && !fragment.starts_with('/') {
                    return Err(format!("Unsupported JSON Schema anchor in {reference:?}."));
                }
                let target_pointer = format!("{}{fragment}", target.pointer);
                if sources[target.document].pointer(&target_pointer).is_none() {
                    return Err(format!("Unresolved JSON Schema reference {reference:?}."));
                }
                object.insert("$ref".into(), Value::String(format!("#{}{target_pointer}", prefixes[target.document])));
                pending.push_back((target.document, target_pointer));
            }
        }
        for (suffix, _) in children(node, false) { pending.push_back((document, format!("{pointer}{suffix}"))); }
    }
    Ok(bundled)
}

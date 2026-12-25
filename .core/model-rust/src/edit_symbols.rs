//! Symbol edits driven by declarations and reference contracts in the schema.

use serde_json::Value;

use crate::edit_schema;
use crate::transactions::{Part, get, get_mut};

#[derive(Clone)]
struct Declaration {
    path: Vec<Part>,
    scope: Vec<Part>,
    namespace: String,
    kind: String,
    text: String,
}

struct Change {
    declaration: Declaration,
    next: String,
}

/// Rename one schema-declared symbol and all references bound to it.
pub(crate) fn rename(
    model: &Value,
    root: &Value,
    path: &[Part],
    next: &str,
) -> Result<Value, String> {
    let declarations = declarations(model, root)?;
    let declaration = declarations.iter().find(|entry| entry.path == path)
        .ok_or_else(|| "The requested path is not a schema-declared symbol.".to_string())?
        .clone();
    if declaration.text == next { return Ok(model.clone()); }
    let mut candidate = model.clone();
    *get_mut(&mut candidate, path)
        .ok_or_else(|| "The symbol path no longer exists.".to_string())? = Value::String(next.to_string());
    let changes = vec![Change { declaration, next: next.to_string() }];
    check_changed_names(&candidate, root, &changes)?;
    rewrite_references(model, &mut candidate, root, &declarations, &changes)?;
    Ok(candidate)
}

/// Synchronize symbols changed by a complete-item replacement. All rewrites
/// use the original bindings, so simultaneous renames cannot cascade.
pub(crate) fn sync(
    model: &mut Value,
    root: &Value,
    item_path: &[Part],
    previous: &Value,
    replacement: &Value,
) -> Result<(), String> {
    if previous == replacement { return Ok(()); }
    let mut before = model.clone();
    *get_mut(&mut before, item_path)
        .ok_or_else(|| "The replaced item path no longer exists.".to_string())? = previous.clone();
    let old_declarations = declarations(&before, root)?;
    let new_declarations = declarations(model, root)?;
    let changes: Vec<Change> = old_declarations.iter()
        .filter(|entry| is_prefix(item_path, &entry.path))
        .filter_map(|old| new_declarations.iter().find(|new| {
            new.path == old.path && new.namespace == old.namespace
                && new.kind == old.kind && new.scope == old.scope && new.text != old.text
        }).map(|new| Change { declaration: old.clone(), next: new.text.clone() }))
        .collect();
    if changes.is_empty() { return Ok(()); }
    let mut candidate = model.clone();
    check_changed_names(&candidate, root, &changes)?;
    rewrite_references(&before, &mut candidate, root, &old_declarations, &changes)?;
    *model = candidate;
    Ok(())
}

/// Make declarations in a cloned subtree unique in their declared namespaces.
/// References in the clone retain their original meaning, as in an ordinary
/// copy operation; cloning a declaration does not retarget its formula.
pub(crate) fn unique_clone(
    model: &Value,
    root: &Value,
    array_path: &[Part],
    copy: &mut Value,
) -> Result<(), String> {
    let mut candidate = model.clone();
    let array = get_mut(&mut candidate, array_path).and_then(Value::as_array_mut)
        .ok_or_else(|| "The clone destination is not an array.".to_string())?;
    let mut item_path = array_path.to_vec();
    item_path.push(Part::Index(array.len()));
    array.push(copy.clone());
    let mut occupied = declarations(model, root)?;
    let copied: Vec<Declaration> = declarations(&candidate, root)?.into_iter()
        .filter(|entry| is_prefix(&item_path, &entry.path)).collect();
    for mut declaration in copied {
        if occupied.iter().any(|entry| same_namespace(entry, &declaration) && entry.text == declaration.text) {
            let stem = declaration.text.trim_end_matches(|character: char| character.is_ascii_digit());
            let stem = if stem.is_empty() { "symbol" } else { stem };
            let mut suffix = 1usize;
            let next = loop {
                let next = format!("{stem}{suffix}");
                if !occupied.iter().any(|entry| same_namespace(entry, &declaration) && entry.text == next) {
                    break next;
                }
                suffix += 1;
            };
            *get_mut(&mut candidate, &declaration.path)
                .ok_or_else(|| "The cloned symbol path no longer exists.".to_string())? = Value::String(next.clone());
            declaration.text = next;
        }
        occupied.push(declaration);
    }
    *copy = get(&candidate, &item_path)
        .ok_or_else(|| "The cloned item path no longer exists.".to_string())?.clone();
    Ok(())
}

fn declarations(model: &Value, root: &Value) -> Result<Vec<Declaration>, String> {
    let mut result = Vec::new();
    for (path, schema) in edit_schema::walk(model, root)? {
        let Some(contract) = schema.pointer("/x-fullmeta-edit/symbol") else { continue; };
        let namespace = contract.get("namespace").and_then(Value::as_str)
            .filter(|namespace| !namespace.is_empty())
            .ok_or_else(|| "A schema symbol declaration requires a namespace.".to_string())?;
        let kind = contract.get("kind").and_then(Value::as_str).unwrap_or("value");
        if !matches!(kind, "value" | "call") {
            return Err(format!("Unknown schema symbol kind “{kind}”."));
        }
        let Some(text) = get(model, &path).and_then(Value::as_str) else { continue; };
        // Symbol namespaces are document-wide unless the declaration explicitly
        // names a narrower scope. Reference contracts may use another default.
        let scope = edit_schema::scope(model, root, &path,
            Some(contract.get("scope").and_then(Value::as_str).unwrap_or("root")))?;
        result.push(Declaration {
            path, scope, namespace: namespace.to_string(), kind: kind.to_string(), text: text.to_string(),
        });
    }
    Ok(result)
}

fn same_namespace(left: &Declaration, right: &Declaration) -> bool {
    left.namespace == right.namespace && left.scope == right.scope
}

fn check_changed_names(model: &Value, root: &Value, changes: &[Change]) -> Result<(), String> {
    let declarations = declarations(model, root)?;
    for change in changes {
        if change.next.is_empty() { return Err("A symbol cannot be empty.".into()); }
        if declarations.iter().any(|entry| {
            entry.path != change.declaration.path && same_namespace(entry, &change.declaration)
                && entry.text == change.next
        }) {
            return Err(format!("Symbol “{}” is already declared in namespace “{}”.", change.next, change.declaration.namespace));
        }
    }
    Ok(())
}

fn rewrite_references(
    before: &Value,
    candidate: &mut Value,
    root: &Value,
    declarations: &[Declaration],
    changes: &[Change],
) -> Result<(), String> {
    let nodes = edit_schema::walk(candidate, root)?;
    let mut updates = Vec::new();
    let mut key_updates = Vec::new();
    for (path, schema) in &nodes {
        if changes.iter().any(|change| change.declaration.path == *path) { continue; }
        if let Some(contract) = schema.get("x-fullmeta-modelReference") {
            if contract.get("keyReference").and_then(Value::as_bool) == Some(true)
                && context_enabled(candidate, &nodes, path)? {
                if let Some(map) = get(candidate, path).and_then(Value::as_object) {
                    let mut renamed = std::collections::BTreeMap::new();
                    for change in changes {
                        if map.contains_key(&change.declaration.text)
                            && targets_declaration(before, root, path, contract, &change.declaration)? {
                            if renamed.get(&change.declaration.text).is_some_and(|next| next != &change.next) {
                                return Err("A reference-map key matches more than one renamed declaration.".into());
                            }
                            renamed.insert(change.declaration.text.clone(), change.next.clone());
                        }
                    }
                    if !renamed.is_empty() { key_updates.push((path.clone(), renamed)); }
                }
            }
        }
        let Some(text) = get(candidate, path).and_then(Value::as_str) else { continue; };
        let mut updated = text.to_string();
        if let Some(expression) = schema.pointer("/x-fullmeta-edit/expression") {
            updated = rewrite_expression(text, path, expression, declarations, changes, before, root)?;
        }
        let mut referenced_changes = Vec::new();
        if let Some(contract) = schema.get("x-fullmeta-modelReference") {
            for change in changes {
                if targets_declaration(before, root, path, contract, &change.declaration)? && text == change.declaration.text {
                    referenced_changes.push(change.next.clone());
                }
            }
        }
        if let Some(contract) = schema.get("x-fullmeta-symbolReference") {
            if context_enabled(candidate, &nodes, path)? {
                for change in changes {
                    if !targets_declaration(before, root, path, contract, &change.declaration)? { continue; }
                    if let Some(suffixes) = contract.get("suffixes").and_then(Value::as_array) {
                        for suffix in suffixes {
                            let suffix = suffix.as_str().ok_or_else(|| "Symbol-reference suffixes must be strings.".to_string())?;
                            if text == format!("{}{suffix}", change.declaration.text) {
                                referenced_changes.push(format!("{}{suffix}", change.next));
                            }
                        }
                    } else if text == change.declaration.text {
                        referenced_changes.push(change.next.clone());
                    }
                }
            }
        }
        referenced_changes.sort();
        referenced_changes.dedup();
        if referenced_changes.len() > 1 {
            return Err("A symbol reference matches more than one renamed declaration.".into());
        }
        if let Some(next) = referenced_changes.into_iter().next() { updated = next; }
        if updated != text { updates.push((path.clone(), updated)); }
    }
    for (path, updated) in updates {
        *get_mut(candidate, &path)
            .ok_or_else(|| "The symbol reference path no longer exists.".to_string())? = Value::String(updated);
    }
    // Value paths still use original keys. Move nested maps before their parents,
    // and rebuild each map from its original entries so swaps cannot cascade.
    key_updates.sort_by(|(left, _), (right, _)| right.len().cmp(&left.len()));
    for (path, renamed) in key_updates {
        let map = get_mut(candidate, &path).and_then(Value::as_object_mut)
            .ok_or("The reference-map path no longer exists.")?;
        let mut updated = serde_json::Map::new();
        for (key, value) in std::mem::take(map) {
            let key = renamed.get(&key).cloned().unwrap_or(key);
            if updated.insert(key.clone(), value).is_some() {
                let location = path.iter().map(|part| match part {
                    Part::Key(key) => key.replace('~', "~0").replace('/', "~1"),
                    Part::Index(index) => index.to_string(),
                }).collect::<Vec<_>>().join("/");
                return Err(format!("Cannot rename a reference-map key at /{location}: destination key {key:?} already exists."));
            }
        }
        *map = updated;
    }
    Ok(())
}

fn targets_declaration(
    model: &Value,
    root: &Value,
    path: &[Part],
    contract: &Value,
    declaration: &Declaration,
) -> Result<bool, String> {
    // Newly added reference fields have no previous binding to rename.
    if get(model, path).is_none() { return Ok(false); }
    let property = contract.get("targetProperty").and_then(Value::as_str).unwrap_or("id");
    for (_, mut target_path) in edit_schema::references(model, root, path, contract)? {
        target_path.push(Part::Key(property.to_string()));
        if target_path == declaration.path { return Ok(true); }
    }
    Ok(false)
}

fn context_enabled(model: &Value, nodes: &[(Vec<Part>, Value)], path: &[Part]) -> Result<bool, String> {
    for (ancestor_path, ancestor_schema) in nodes.iter().filter(|(ancestor, _)| is_prefix(ancestor, path)) {
        let Some(context) = ancestor_schema.get("x-fullmeta-symbolReferenceContext") else { continue; };
        let when = context.get("when")
            .ok_or_else(|| "A symbol-reference context requires a condition.".to_string())?;
        let condition_path = when.get("path").and_then(Value::as_array)
            .ok_or_else(|| "A symbol-reference condition requires a path.".to_string())?;
        let equals = when.get("equals")
            .ok_or_else(|| "A symbol-reference condition requires an equals value.".to_string())?;
        let Some(ancestor) = get(model, ancestor_path) else { return Ok(false); };
        if !condition_matches(ancestor, condition_path, equals)? { return Ok(false); }
    }
    Ok(true)
}

fn condition_matches(value: &Value, path: &[Value], expected: &Value) -> Result<bool, String> {
    let Some((part, rest)) = path.split_first() else { return Ok(value == expected); };
    if part.as_str() == Some("*") {
        match value {
            Value::Array(items) => {
                for item in items { if condition_matches(item, rest, expected)? { return Ok(true); } }
            }
            Value::Object(items) => {
                for item in items.values() { if condition_matches(item, rest, expected)? { return Ok(true); } }
            }
            _ => {}
        }
        return Ok(false);
    }
    let child = if let Some(key) = part.as_str() { value.get(key) }
        else if let Some(index) = part.as_u64() {
            let index = usize::try_from(index).map_err(|_| "A symbol-reference condition index is too large.".to_string())?;
            value.get(index)
        }
        else { return Err("Symbol-reference condition paths require keys, indexes or wildcards.".into()); };
    match child { Some(child) => condition_matches(child, rest, expected), None => Ok(false) }
}

fn rewrite_expression(
    expression: &str,
    path: &[Part],
    contract: &Value,
    declarations: &[Declaration],
    changes: &[Change],
    model: &Value,
    root: &Value,
) -> Result<String, String> {
    let namespaces = contract.get("namespaces").and_then(Value::as_array)
        .ok_or_else(|| "A schema expression declaration requires namespaces.".to_string())?;
    if !changes.iter().any(|change| namespaces.iter().any(|namespace| namespace.as_str() == Some(change.declaration.namespace.as_str()))) {
        return Ok(expression.to_string());
    }
    let inspected = fullmeta_core::expression::inspect_expression(expression).ok();
    let argument_bindings = expression_bindings(model, root, path, contract)?;
    let mut scoped_names = Vec::new();
    if !argument_bindings.is_empty() {
        let tree = &inspected.as_ref().ok_or_else(||
            "Cannot safely rename symbols in an incomplete scoped expression. Repair its syntax first.".to_string())?.tree;
        let active = argument_bindings.iter().enumerate().filter(|(_, binding)| binding.calls.is_none()).map(|(index, _)| index).collect::<Vec<_>>();
        expression_names(tree, &argument_bindings, &active, &mut scoped_names);
    }
    let mut scoped_names = scoped_names.into_iter();
    let bytes = expression.as_bytes();
    let mut result = String::with_capacity(expression.len());
    let mut cursor = 0;
    while cursor < bytes.len() {
        if bytes[cursor].is_ascii_alphabetic() || bytes[cursor] == b'_' {
            let start = cursor;
            cursor += 1;
            while cursor < bytes.len() && (bytes[cursor].is_ascii_alphanumeric() || bytes[cursor] == b'_') { cursor += 1; }
            let token = &expression[start..cursor];
            // A letter after a digit may be part of a numeric exponent or
            // an invalid identifier. It is not a standalone symbol token.
            if start > 0 && (bytes[start - 1].is_ascii_alphanumeric() || bytes[start - 1] == b'_') {
                result.push_str(token);
                continue;
            }
            let mut after = cursor;
            while after < bytes.len() && bytes[after].is_ascii_whitespace() { after += 1; }
            let call = bytes.get(after) == Some(&b'(');
            let kind = if call { "call" } else { "value" };
            let local_bindings = if argument_bindings.is_empty() { Vec::new() } else {
                let (name, is_call, bindings) = scoped_names.next()
                    .ok_or("The expression's symbol scope could not be resolved.")?;
                if name != token || is_call != call { return Err("The expression's symbol scope could not be resolved.".into()); }
                bindings
            };
            let mut replacement: Option<&str> = None;
            if !call || inspected.as_ref().is_some_and(|parsed| parsed.calls.iter().any(|name| name == token)) {
                for change in changes.iter().filter(|change| {
                    change.declaration.kind == kind && change.declaration.text == token
                        && namespaces.iter().any(|namespace| namespace.as_str() == Some(change.declaration.namespace.as_str()))
                        && (call || !local_bindings.iter().any(|index| {
                            let binding = &argument_bindings[*index];
                            binding.namespace == change.declaration.namespace && binding.symbols.iter().any(|name| name == token)
                        }))
                }) {
                    if bound_to(declarations, path, token, kind, &change.declaration) {
                        if !call && local_bindings.iter().any(|index| {
                            let binding = &argument_bindings[*index];
                            binding.namespace == change.declaration.namespace && binding.symbols.contains(&change.next)
                        }) {
                            return Err(format!("Renaming {token:?} to {:?} would capture an expression-local binding.", change.next));
                        }
                        if replacement.is_some_and(|previous| previous != change.next) {
                            return Err(format!("Expression symbol “{token}” has ambiguous namespace bindings."));
                        }
                        replacement = Some(&change.next);
                    }
                }
            }
            result.push_str(replacement.unwrap_or(token));
        } else {
            let character = expression[cursor..].chars().next().ok_or_else(|| "Invalid expression text.".to_string())?;
            result.push(character);
            cursor += character.len_utf8();
        }
    }
    Ok(result)
}

struct ArgumentBinding {
    calls: Option<Vec<String>>,
    namespace: String,
    symbols: Vec<String>,
}

fn binding_strings(value: Option<&Value>, label: &str) -> Result<Vec<String>, String> {
    value.and_then(Value::as_array).ok_or_else(|| format!("{label} must be an array."))?
        .iter().map(|value| value.as_str().filter(|text| !text.is_empty()).map(str::to_string)
            .ok_or_else(|| format!("{label} must contain nonempty strings."))).collect()
}

fn expression_bindings(model: &Value, root: &Value, path: &[Part], contract: &Value) -> Result<Vec<ArgumentBinding>, String> {
    let Some(bindings) = contract.get("localBindings") else { return Ok(Vec::new()); };
    bindings.as_array().ok_or("Expression localBindings must be an array.")?.iter().map(|binding| {
        let namespace = binding.get("namespace").and_then(Value::as_str).filter(|text| !text.is_empty())
            .ok_or("An expression argument binding requires a namespace.")?.to_string();
        let symbols = binding_strings(binding.get("symbols"), "Expression argument binding symbols")?;
        if symbols.is_empty() { return Err("Expression argument binding symbols must not be empty.".into()); }
        let mut calls = if binding.get("callNames").is_some() {
            binding_strings(binding.get("callNames"), "Expression argument binding callNames")?
        } else { Vec::new() };
        if let Some(references) = binding.get("callReferences") {
            for reference in references.as_array().ok_or("Expression argument binding callReferences must be an array.")? {
                if !reference.is_object() { return Err("Expression argument binding callReferences must contain reference contracts.".into()); }
                let property = reference.get("targetProperty").and_then(Value::as_str).unwrap_or("id");
                for (target, _) in edit_schema::references(model, root, path, reference)? {
                    if let Some(name) = target.get(property).and_then(Value::as_str) { calls.push(name.to_string()); }
                }
            }
        }
        calls.sort(); calls.dedup();
        let calls = if binding.get("callNames").is_some() || binding.get("callReferences").is_some() { Some(calls) } else { None };
        Ok(ArgumentBinding { calls, namespace, symbols })
    }).collect()
}

// AST traversal follows identifier occurrence order, so edits retain the source
// text's whitespace, grouping and number spelling rather than reprinting it.
fn expression_names(node: &fullmeta_core::expression::AstNode, bindings: &[ArgumentBinding], active: &[usize], output: &mut Vec<(String, bool, Vec<usize>)>) {
    use fullmeta_core::expression::AstNode;
    match node {
        AstNode::Number { .. } => {},
        AstNode::Symbol { name } => output.push((name.clone(), false, active.to_vec())),
        AstNode::Unary { value, .. } => expression_names(value, bindings, active, output),
        AstNode::Binary { left, right, .. } => {
            expression_names(left, bindings, active, output);
            expression_names(right, bindings, active, output);
        },
        AstNode::Call { name, args } => {
            output.push((name.clone(), true, active.to_vec()));
            let mut nested = active.to_vec();
            nested.extend(bindings.iter().enumerate().filter(|(_, binding)| binding.calls.as_ref().is_some_and(|calls| calls.contains(name))).map(|(index, _)| index));
            for argument in args { expression_names(argument, bindings, &nested, output); }
        },
    }
}

#[cfg(test)]
mod scoped_expression_tests {
    use super::*;
    use serde_json::json;

    fn change(namespace: &str, kind: &str, text: &str, next: &str) -> Change {
        Change { declaration: Declaration { path: vec![Part::Key(text.into())], scope: vec![], namespace: namespace.into(), kind: kind.into(), text: text.into() }, next: next.into() }
    }
    fn rewrite(text: &str, contract: Value, changes: Vec<Change>, model: Value) -> Result<String, String> {
        let declarations = changes.iter().map(|change| change.declaration.clone()).collect::<Vec<_>>();
        rewrite_expression(text, &[], &contract, &declarations, &changes, &model, &json!({}))
    }
    fn contract() -> Value { json!({"namespaces":["values","parameters","calls"],"localBindings":[{"namespace":"values","symbols":["clock"],"callNames":["sample"]}]}) }

    #[test]
    fn argument_locals_shadow_only_the_declared_namespace_and_call() {
        let changes = vec![change("values", "value", "clock", "elapsed"), change("parameters", "value", "span", "width")];
        assert_eq!(rewrite("clock + sample ( abs(clock) + span, clock) + other(clock) + 1e-3", contract(), changes, json!({})).unwrap(),
            "elapsed + sample ( abs(clock) + width, clock) + other(elapsed) + 1e-3");
        assert_eq!(rewrite("sample(clock) + clock", contract(), vec![change("parameters", "value", "clock", "elapsed")], json!({})).unwrap(),
            "sample(elapsed) + elapsed");
    }

    #[test]
    fn call_references_resolve_from_the_original_document_during_call_renames() {
        let contract = json!({"namespaces":["values","calls"],"localBindings":[{"namespace":"values","symbols":["clock"],
            "callReferences":[{"scope":"root","targetPath":["operators"],"targetProperty":"alias"}]}]});
        let model = json!({"operators":[{"alias":"sample"},{"alias":"second"}]});
        assert_eq!(rewrite("clock + sample(clock) + second(sin(clock)) + other(clock)", contract,
            vec![change("values", "value", "clock", "elapsed"),change("calls", "call", "sample", "renamed")], model).unwrap(),
            "elapsed + renamed(clock) + second(sin(clock)) + other(elapsed)");
    }

    #[test]
    fn scoped_edits_reject_incomplete_syntax_and_malformed_binding_contracts() {
        assert!(rewrite("sample(clock +", contract(), vec![change("values", "value", "clock", "elapsed")], json!({})).unwrap_err().contains("incomplete scoped expression"));
        assert_eq!(rewrite("sample(clock +", contract(), vec![change("unrelated", "value", "clock", "elapsed")], json!({})).unwrap(), "sample(clock +");
        for binding in [json!({"symbols":["clock"],"callNames":["sample"]}),
            json!({"namespace":"values","symbols":[],"callNames":["sample"]}),
            json!({"namespace":"values","symbols":["clock"],"callNames":1}),
            json!({"namespace":"values","symbols":["clock"],"callReferences":[1]})] {
            assert!(rewrite("clock",json!({"namespaces":["values"],"localBindings":[binding]}),vec![change("values","value","clock","elapsed")],json!({})).is_err());
        }
    }

    #[test]
    fn whole_expression_locals_and_capture_checks_preserve_binding_identity() {
        let contract = json!({"namespaces":["parameters"],"localBindings":[{"namespace":"parameters","symbols":["coordinate"]}]});
        assert_eq!(rewrite("coordinate + span + fn(coordinate)",contract.clone(),vec![change("parameters","value","coordinate","renamed")],json!({})).unwrap(),
            "coordinate + span + fn(coordinate)");
        assert!(rewrite("coordinate + span",contract,vec![change("parameters","value","span","coordinate")],json!({})).unwrap_err().contains("would capture"));
        let contract = json!({"namespaces":["parameters"],"localBindings":[{"namespace":"parameters","symbols":["coordinate"],"callNames":["sample"]}]});
        assert_eq!(rewrite("span + coordinate + sample(coordinate)",contract.clone(),vec![change("parameters","value","span","coordinate")],json!({})).unwrap(),
            "coordinate + coordinate + sample(coordinate)");
        assert!(rewrite("span + sample(span)",contract,vec![change("parameters","value","span","coordinate")],json!({})).unwrap_err().contains("would capture"));
    }
}

fn bound_to(declarations: &[Declaration], path: &[Part], text: &str, kind: &str, target: &Declaration) -> bool {
    let mut best: Option<&Declaration> = None;
    let mut ambiguous = false;
    for declaration in declarations.iter().filter(|entry| {
        entry.namespace == target.namespace && entry.kind == kind && entry.text == text && is_prefix(&entry.scope, path)
    }) {
        match best {
            None => { best = Some(declaration); ambiguous = false; }
            Some(previous) if declaration.scope.len() > previous.scope.len() => { best = Some(declaration); ambiguous = false; }
            Some(previous) if declaration.scope.len() == previous.scope.len() && declaration.path != previous.path => { ambiguous = true; }
            _ => {}
        }
    }
    !ambiguous && best.is_some_and(|declaration| declaration.path == target.path)
}

fn is_prefix(prefix: &[Part], path: &[Part]) -> bool {
    prefix.len() <= path.len() && prefix.iter().zip(path).all(|(left, right)| left == right)
}

//! Data-oriented expression and symbol-table validation.
//!
//! Rows, scopes, function arities and reserved names are supplied explicitly by
//! schema rules. No application tree structure or catalog is interpreted here.
use fullmeta_core::expression::{AstNode, inspect_expression};
use serde_json::{Value, json};
use std::collections::{BTreeSet, HashMap, HashSet};

type Checked<T> = Result<T, String>;

fn strings(value: Option<&Value>, label: &str) -> Checked<Vec<String>> {
    match value {
        None => Ok(Vec::new()),
        Some(Value::Array(items)) => items.iter().map(|item| item.as_str().map(str::to_owned)
            .ok_or_else(|| format!("Expression {label} must contain strings."))).collect(),
        _ => Err(format!("Expression {label} must be an array.")),
    }
}

fn rows<'a>(request: &'a Value, key: &str) -> Checked<&'a [Value]> {
    request.get(key).and_then(Value::as_array).map(Vec::as_slice)
        .ok_or_else(|| format!("Expression validation requires the {key} array."))
}

fn symbols(request: &Value) -> Checked<Value> {
    let symbol_key = request.get("symbolKey").and_then(Value::as_str).unwrap_or("symbol");
    let reserved = strings(request.get("reservedSymbols"), "reservedSymbols")?;
    let mut seen = HashMap::<String, String>::new();
    let mut errors = Vec::new();
    let mut names = Vec::new();
    for collection in rows(request, "collections")? {
        let path = collection.get("path").and_then(Value::as_str).unwrap_or("symbols");
        let key = collection.get("symbolKey").and_then(Value::as_str).unwrap_or(symbol_key);
        let entries = collection.get("rows").and_then(Value::as_array).ok_or("Each symbol collection requires rows.")?;
        for (index, entry) in entries.iter().enumerate() {
            let symbol = entry.get(key).and_then(Value::as_str).unwrap_or("");
            let location = format!("{path}[{index}]");
            if let Some(first) = seen.insert(symbol.to_owned(), location.clone()) {
                errors.push(format!("Duplicate model symbol {symbol:?} in {location}; first declared at {first}."));
            }
            if reserved.iter().any(|name| name == symbol) {
                errors.push(format!("{location}.{key} {symbol:?} is reserved and cannot be redefined."));
            }
            names.push(symbol.to_owned());
        }
    }
    Ok(json!({"errors":errors,"symbols":names}))
}

fn analyze(request: &Value) -> Checked<Value> {
    let input = request.get("input").ok_or("Definition validation requires input.")?;
    let result = fullmeta_core::analysis::analyze_expression_definitions(input)?;
    let mut errors = result.errors;
    errors.extend(result.capability_errors.iter().cloned());
    Ok(json!({"errors":errors,"capabilityErrors":result.capability_errors,"ordered":result.ordered}))
}

fn parameters(request: &Value) -> Checked<Value> {
    let parameters = rows(request, "parameters")?;
    let reserved = strings(request.get("reservedSymbols"), "reservedSymbols")?;
    let functions = strings(request.get("allowedFunctions"), "allowedFunctions")?;
    let path = request.get("path").and_then(Value::as_str).unwrap_or("parameters");
    let result = match request.get("evaluationPolicy") {
        Some(policy) => fullmeta_core::quantity::EvaluationPolicy::from_json(policy)
            .and_then(|policy| fullmeta_core::quantity::resolve_parameters_with_policy(parameters, &reserved, &policy, path)),
        None => fullmeta_core::quantity::resolve_parameters(parameters, &reserved, &functions, path),
    };
    match result {
        Ok(symbols) => Ok(json!({"errors":[],"symbols":symbols})),
        Err(error) => Ok(json!({"errors":[error],"symbols":{}})),
    }
}

fn runtime_symbols(request: &Value) -> Checked<Value> {
    let mut symbols = request.get("symbols").and_then(Value::as_object).cloned().unwrap_or_default();
    if let Some(mask) = request.get("dimensionMask") {
        let mask = mask.as_array().filter(|mask| mask.len() == 5).ok_or("A dimension mask requires five numeric or null entries.")?;
        if mask.iter().any(|entry| !entry.is_null() && entry.as_f64().is_none_or(|value| !value.is_finite())) { return Err("A dimension mask requires five numeric or null entries.".into()); }
        for scalar in symbols.values_mut() {
            let dimension = scalar.get_mut("dimension").and_then(Value::as_array_mut).filter(|dimension| dimension.len() == 5).ok_or("Masked symbols require five dimension components.")?;
            for (component, replacement) in dimension.iter_mut().zip(mask) { if !replacement.is_null() { *component = replacement.clone(); } }
        }
    }
    for descriptor in rows(request, "descriptors")? {
        let name = descriptor.get("symbol").and_then(Value::as_str).filter(|name| !name.is_empty())
            .ok_or("A runtime symbol descriptor requires a nonempty symbol.")?;
        let unit = descriptor.get("unit").and_then(Value::as_str).ok_or("A runtime symbol descriptor requires a unit.")?;
        let dimension = fullmeta_core::quantity::get_unit(unit)?.dimension;
        let value = descriptor.get("value").and_then(Value::as_f64).unwrap_or(0.0);
        symbols.insert(name.to_owned(), json!({"value":value,"dimension":dimension}));
    }
    Ok(json!({"errors":[],"symbols":symbols}))
}

fn walk_expression(
    node: &AstNode,
    scope: Option<&str>,
    known: &HashSet<String>,
    symbol_rules: &HashMap<String, Value>,
    callables: &HashMap<String, Value>,
    restrict_functions: bool,
    path: &str,
    errors: &mut Vec<String>,
) {
    match node {
        AstNode::Number { .. } => {}
        AstNode::Symbol { name } => {
            if !known.contains(name) { errors.push(format!("{path} uses unknown symbol {name:?}.")); }
            if let (Some(scope), Some(scopes)) = (scope, symbol_rules.get(name).and_then(|rule| rule.get("allowedScopes")).and_then(Value::as_array)) {
                if !scopes.iter().any(|allowed| allowed.as_str() == Some(scope)) {
                    errors.push(format!("{path}: symbol {name:?} is not permitted in scope {scope:?}."));
                }
            }
        }
        AstNode::Unary { value, .. } => walk_expression(value, scope, known, symbol_rules, callables, restrict_functions, path, errors),
        AstNode::Binary { left, right, .. } => {
            walk_expression(left, scope, known, symbol_rules, callables, restrict_functions, path, errors);
            walk_expression(right, scope, known, symbol_rules, callables, restrict_functions, path, errors);
        }
        AstNode::Call { name, args } => {
            let rule = callables.get(name);
            if restrict_functions && rule.is_none() { errors.push(format!("{path}: function {name:?} is not declared.")); }
            if let Some(rule) = rule {
                let minimum = rule.get("minArgs").and_then(Value::as_u64).unwrap_or(0) as usize;
                let maximum = rule.get("maxArgs").and_then(Value::as_u64).map(|count| count as usize);
                if args.len() < minimum || maximum.is_some_and(|maximum| args.len() > maximum) {
                    errors.push(format!("{path}: {name} received {} arguments; the declared range is {minimum}..{}.", args.len(), maximum.map(|value| value.to_string()).unwrap_or_else(|| "unlimited".into())));
                }
                if rule.get("evaluationSupported").and_then(Value::as_bool) == Some(false) {
                    errors.push(format!("{path}: evaluation of callable {name:?} is unsupported."));
                }
            }
            let child_scope = rule.and_then(|rule| rule.get("argumentScope")).and_then(Value::as_str).or(scope);
            for argument in args { walk_expression(argument, child_scope, known, symbol_rules, callables, restrict_functions, path, errors); }
        }
    }
}

fn expression(request: &Value) -> Checked<Value> {
    let source = request.get("expression").and_then(Value::as_str).ok_or("Expression validation requires expression text.")?;
    let path = request.get("path").and_then(Value::as_str).unwrap_or("expression");
    let mut errors = Vec::new();
    if request.get("requireNonBlank").and_then(Value::as_bool) == Some(true) && source.trim().is_empty() {
        errors.push(format!("{path} must not be empty; remove it to clear the expression."));
        return Ok(json!({"errors":errors,"symbols":[],"calls":[]}));
    }
    let inspected = match inspect_expression(source) {
        Ok(inspected) => inspected,
        Err(error) => return Ok(json!({"errors":[format!("{path}: {error}")],"symbols":[],"calls":[]})),
    };
    let mut known = strings(request.get("allowedSymbols"), "allowedSymbols")?.into_iter().collect::<HashSet<_>>();
    if let Some(values) = request.get("symbols").and_then(Value::as_object) { known.extend(values.keys().cloned()); }
    let mut symbol_rules = HashMap::new();
    for descriptor in request.get("symbolRules").and_then(Value::as_array).into_iter().flatten() {
        let name = descriptor.get("symbol").and_then(Value::as_str).ok_or("Expression symbolRules entries require a symbol.")?;
        known.insert(name.to_owned());
        symbol_rules.insert(name.to_owned(), descriptor.clone());
    }
    let mut callables = HashMap::new();
    for descriptor in request.get("callables").and_then(Value::as_array).into_iter().flatten() {
        let name = descriptor.get("name").and_then(Value::as_str).ok_or("Expression callable entries require a name.")?;
        callables.insert(name.to_owned(), descriptor.clone());
    }
    let scope = request.get("scope").and_then(Value::as_str);
    walk_expression(&inspected.tree, scope, &known, &symbol_rules, &callables, request.get("callables").is_some(), path, &mut errors);
    if let Some(unit) = request.get("unit").and_then(Value::as_str) {
        let symbols = request.get("symbols").and_then(Value::as_object).cloned().unwrap_or_default();
        let functions = strings(request.get("allowedFunctions"), "allowedFunctions")?;
        let quantity = json!({"expression":source,"unit":unit});
        if let Err(error) = fullmeta_core::quantity::infer_quantity_dimension(&quantity, &symbols, path, &functions) { errors.push(error); }
    }
    let mut dependencies = inspected.symbols.iter().cloned().collect::<BTreeSet<_>>();
    if request.get("dependencyRows").is_some() {
        let mut graph = HashMap::new();
        for row in rows(request, "dependencyRows")? {
            let symbol = row.get("symbol").and_then(Value::as_str).ok_or("Dependency rows require a symbol.")?;
            let source = row.get("expression").and_then(Value::as_str).ok_or("Dependency rows require expression text.")?;
            let symbols = inspect_expression(source)?.symbols;
            if graph.insert(symbol.to_owned(), symbols).is_some() { return Err(format!("Duplicate dependency symbol {symbol:?}.")); }
        }
        fn visit(symbol: &str, graph: &HashMap<String, Vec<String>>, active: &mut HashSet<String>, complete: &mut HashSet<String>, found: &mut BTreeSet<String>) -> Checked<()> {
            if complete.contains(symbol) { return Ok(()); }
            if !active.insert(symbol.to_owned()) { return Err(format!("Expression dependencies contain a cycle at {symbol:?}.")); }
            if active.len() > 128 { return Err("Expression dependencies exceed 128 levels.".into()); }
            if let Some(children) = graph.get(symbol) {
                for child in children { found.insert(child.clone()); visit(child, graph, active, complete, found)?; }
            }
            active.remove(symbol); complete.insert(symbol.to_owned()); Ok(())
        }
        let mut complete = HashSet::new();
        for symbol in &inspected.symbols { visit(symbol, &graph, &mut HashSet::new(), &mut complete, &mut dependencies)?; }
    }
    Ok(json!({"errors":errors,"symbols":dependencies,"directSymbols":inspected.symbols,"calls":inspected.calls}))
}

/// Validate normalized expression rows selected by the caller's schema rules.
/// `parameters` returns resolved symbols; `definitions` preserves the kernel's
/// dependency ordering, function arities and expression-scope diagnostics.
pub fn validate(request: &Value) -> Checked<Value> {
    match request.get("kind").and_then(Value::as_str).unwrap_or("definitions") {
        "parameters" => parameters(request),
        "definitions" => analyze(request),
        "symbols" => symbols(request),
        "runtimeSymbols" => runtime_symbols(request),
        "expression" => expression(request),
        kind => Err(format!("Unknown expression validation kind {kind:?}.")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runtime_dimension_masks_preserve_only_unmasked_components() {
        let request = json!({"kind":"runtimeSymbols","symbols":{"temperature":{"value":2,"dimension":[0,0,0,0,1]},"length":{"value":3,"dimension":[1,0,0,0,0]}},
            "dimensionMask":[0,0,0,0,null],"descriptors":[{"symbol":"x","unit":"1"}]});
        let result = validate(&request).unwrap();
        assert_eq!(result["symbols"]["length"]["dimension"], json!([0,0,0,0,0]));
        assert_eq!(result["symbols"]["temperature"]["dimension"], json!([0,0,0,0,1]));
        assert_eq!(request["symbols"]["length"]["dimension"], json!([1,0,0,0,0]));
    }

    #[test]
    fn expression_dependencies_follow_declared_rows_and_reject_cycles() {
        let mut request = json!({"kind":"expression","expression":"offset","allowedSymbols":["offset"],
            "dependencyRows":[{"symbol":"offset","expression":"twice+1"},{"symbol":"twice","expression":"2*length"},{"symbol":"length","expression":"3"}]});
        let result = validate(&request).unwrap();
        assert_eq!(result["symbols"], json!(["length","offset","twice"]));
        assert_eq!(result["directSymbols"], json!(["offset"]));
        request["dependencyRows"][2]["expression"] = json!("offset");
        assert!(validate(&request).unwrap_err().contains("cycle"));
    }

    #[test]
    fn arbitrary_collection_symbols_share_a_declared_namespace() {
        let report = validate(&json!({"kind":"symbols","symbolKey":"code","collections":[
            {"path":"first table","rows":[{"code":"shared"}]},
            {"path":"second table","rows":[{"code":"shared"}]}
        ]})).unwrap();
        assert_eq!(report["errors"].as_array().unwrap().len(), 1);
        assert!(report["errors"][0].as_str().unwrap().contains("second table"));
    }

    #[test]
    fn parameters_resolve_units_and_reject_supplied_reserved_names() {
        let report = validate(&json!({"kind":"parameters","parameters":[
            {"symbol":"span","expression":"2","unit":"mm"},
            {"symbol":"double_span","expression":"2*span","unit":"m"}
        ],"reservedSymbols":["locked"]})).unwrap();
        assert_eq!(report["errors"], json!([]));
        assert!((report["symbols"]["double_span"]["value"].as_f64().unwrap() - 0.004).abs() < 1e-14);
        let report = validate(&json!({"kind":"parameters","parameters":[
            {"symbol":"locked","expression":"2","unit":"1"}
        ],"reservedSymbols":["locked"]})).unwrap();
        assert!(!report["errors"].as_array().unwrap().is_empty());
    }

    #[test]
    fn definition_scopes_arities_and_cycles_come_from_supplied_tables() {
        let cases = [
            json!({"definitions":[{"symbol":"reading","name":"Reading","expression":"position","unit":"m"}],
                "symbols":[{"symbol":"position","unit":"m","allowedScopes":["local"]}],
                "rules":{"definitionScope":"summary"}}),
            json!({"definitions":[{"symbol":"reading","name":"Reading","expression":"sin(1,2)","unit":"1"}],
                "callables":[{"name":"sin","kind":"function","minArgs":1,"maxArgs":1,"dimensionSupported":true}]}),
            json!({"definitions":[{"symbol":"first","name":"First","expression":"second","unit":"1"},
                {"symbol":"second","name":"Second","expression":"first","unit":"1"}]}),
        ];
        for input in cases {
            let report = validate(&json!({"kind":"definitions","input":input})).unwrap();
            assert!(!report["errors"].as_array().unwrap().is_empty(), "Expected a declared-scope, arity or cycle diagnostic: {report}");
        }
    }
}

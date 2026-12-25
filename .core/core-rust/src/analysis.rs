use crate::expression::{
    AstNode, has_variable_exponent, inspect_expression, node_calls, node_symbols, references_any,
};
use crate::quantity::{
    Dimension, ZERO_DIMENSION, dimension_from_json, get_unit, infer_quantity_dimension, resolve_parameters,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisResult {
    pub errors: Vec<String>,
    pub capability_errors: Vec<String>,
    pub ordered: Vec<Value>,
}

#[derive(Clone)]
struct CallableRule {
    kind: String,
    display_name: Option<String>,
    min_args: Option<usize>,
    max_args: Option<usize>,
    operator_type: Option<String>,
    supported_operator_types: HashSet<String>,
    evaluation_supported: bool,
    dimension_supported: bool,
    argument_scope: Option<String>,
}

#[derive(Clone)]
struct SymbolRule {
    scopes: Option<HashSet<String>>,
    unit: Option<String>,
    dimension: Option<Dimension>,
    kind: Option<String>,
}

fn strings(value: Option<&Value>) -> HashSet<String> {
    value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_string)
        .collect()
}

fn valid_identifier(value: &str) -> bool {
    let mut characters = value.chars();
    characters
        .next()
        .is_some_and(|character| character.is_ascii_alphabetic() || character == '_')
        && characters.all(|character| character.is_ascii_alphanumeric() || character == '_')
}

fn symbol_rules(input: &Value) -> HashMap<String, SymbolRule> {
    input
        .get("symbols")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|entry| {
            let symbol = entry.get("symbol")?.as_str()?.to_string();
            let scopes = entry.get("allowedScopes").and_then(Value::as_array).map(|values| {
                values.iter().filter_map(Value::as_str).map(str::to_string).collect()
            });
            let dimension = entry.get("dimension").and_then(dimension_from_json);
            Some((symbol, SymbolRule {
                scopes,
                unit: entry.get("unit").and_then(Value::as_str).map(str::to_string),
                dimension,
                kind: entry.get("kind").and_then(Value::as_str).map(str::to_string),
            }))
        })
        .collect()
}

fn callable_rules(input: &Value) -> HashMap<String, CallableRule> {
    let supported_operator_types = strings(input.pointer("/rules/supportedOperatorTypes"));
    input
        .get("callables")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|entry| {
            let name = entry.get("name")?.as_str()?.to_string();
            Some((name, CallableRule {
                kind: entry.get("kind").and_then(Value::as_str).unwrap_or("function").to_string(),
                display_name: entry.get("displayName").and_then(Value::as_str).map(str::to_string),
                min_args: entry.get("minArgs").and_then(Value::as_u64).map(|value| value as usize),
                max_args: entry.get("maxArgs").and_then(Value::as_u64).map(|value| value as usize),
                operator_type: entry.get("operatorType").and_then(Value::as_str).map(str::to_string),
                supported_operator_types: supported_operator_types.clone(),
                evaluation_supported: entry.get("evaluationSupported").and_then(Value::as_bool).unwrap_or(true),
                dimension_supported: entry.get("dimensionSupported").and_then(Value::as_bool).unwrap_or(true),
                argument_scope: entry.get("argumentScope").and_then(Value::as_str).map(str::to_string),
            }))
        })
        .collect()
}

struct DefinitionWalker<'a, 'tree> {
    known_symbols: &'a HashSet<String>,
    declared_symbols: &'a HashSet<String>,
    rules: &'a HashMap<String, SymbolRule>,
    callables: &'a HashMap<String, CallableRule>,
    errors: &'a mut Vec<String>,
    capability_errors: &'a mut Vec<String>,
    forbidden_symbols: HashSet<&'tree str>,
    definition_symbol: &'a str,
    definition_label: &'a str,
    definition_path: &'a str,
    definition_index: usize,
    integration_argument_count: usize,
}

impl<'tree> DefinitionWalker<'_, 'tree> {
    fn arity_error(&mut self, callable: &str, allowed: &str, count: usize) {
        let noun = if count == 1 { "argument" } else { "arguments" };
        // Preserve JSON Pointer escaping when the caller supplies a pointer.
        let path = if self.definition_path.starts_with('/') {
            format!("{}/{}/expression", self.definition_path, self.definition_index)
        } else {
            format!("{}[{}].expression", self.definition_path, self.definition_index)
        };
        self.errors.push(format!(
            "{} {}: {callable} expects {allowed}. Received {count} {noun} at {path}.",
            self.definition_label, self.definition_symbol,
        ));
    }

    fn walk(&mut self, node: &'tree AstNode, scope: Option<&str>) {
        match node {
            AstNode::Number { .. } => {}
            AstNode::Symbol { name } => {
                // Explicit table entries (parameters and definitions) resolve
                // before contextual symbols such as coordinates. In FullMeta,
                // for example, a declared global `t` is transmission amplitude;
                // the coordinate `t` remains available as an integration
                // argument when no definition shadows it.
                let rule = self.rules.get(name);
                let scope_forbidden = !self.declared_symbols.contains(name)
                    && rule.and_then(|rule| rule.scopes.as_ref())
                        .is_some_and(|scopes| !scopes.contains(scope.unwrap_or("global")));
                if (!self.known_symbols.contains(name) || scope_forbidden)
                    && self.forbidden_symbols.insert(name)
                {
                    let field = rule.and_then(|rule| rule.kind.as_deref()) == Some("field");
                    let detail = if field { " (field symbols must be inside an integration call)" } else { "" };
                    self.errors.push(format!(
                        "{} {}: unknown symbol “{name}”{detail}.",
                        self.definition_label, self.definition_symbol,
                    ));
                }
            }
            AstNode::Unary { value, .. } => self.walk(value, scope),
            AstNode::Binary { left, right, .. } => {
                self.walk(left, scope);
                self.walk(right, scope);
            }
            AstNode::Call { name, args } => {
                let mut argument_scope = scope;
                if let Some(rule) = self.callables.get(name) {
                    if rule.kind == "operator" {
                        let operator_type = rule.operator_type.as_deref().unwrap_or("unknown");
                        if !rule.supported_operator_types.is_empty() && !rule.supported_operator_types.contains(operator_type) {
                            self.errors.push(format!("Variable {}: integration call {name}(…) references an unsupported operator type {operator_type}.", self.definition_symbol));
                        } else if !rule.evaluation_supported {
                            self.capability_errors.push(format!("{} {}: {operator_type} operator {} is a valid definition, but evaluation does not support it yet.", self.definition_label, self.definition_symbol, rule.display_name.as_deref().unwrap_or(name)));
                        }
                        let expected = rule.min_args.unwrap_or(self.integration_argument_count);
                        if args.len() != expected {
                            let noun = if expected == 1 { "expression" } else { "expressions" };
                            self.arity_error(&format!("integration operator {name}(…)"), &format!("exactly {expected} {noun}"), args.len());
                        }
                        argument_scope = Some(rule.argument_scope.as_deref().unwrap_or("integrationArgument"));
                    } else if let Some(minimum) = rule.min_args {
                        if args.len() < minimum || rule.max_args.is_some_and(|maximum| args.len() > maximum) {
                            let noun = if minimum == 1 { "argument" } else { "arguments" };
                            let allowed = match rule.max_args {
                                Some(maximum) if minimum == maximum => format!("exactly {minimum} {noun}"),
                                Some(maximum) => format!("between {minimum} and {maximum} arguments"),
                                None => format!("at least {minimum} {noun}"),
                            };
                            self.arity_error(&format!("{name}(…)"), &allowed, args.len());
                        }
                    }
                } else {
                    self.capability_errors.push(format!("{} {}: function “{name}” is a valid expression call, but the configured evaluator does not implement it yet.", self.definition_label, self.definition_symbol));
                }
                for argument in args {
                    self.walk(argument, argument_scope);
                }
            }
        }
    }
}

struct Definition {
    row: Value,
    tree: Option<AstNode>,
    index: usize,
}

fn visit_dependencies(
    symbol: &str,
    definitions: &HashMap<String, Definition>,
    active: &mut Vec<String>,
    complete: &mut HashSet<String>,
    ordered: &mut Vec<Value>,
    errors: &mut Vec<String>,
    dependency_label: &str,
) {
    if complete.contains(symbol) {
        return;
    }
    if let Some(cycle_at) = active.iter().position(|entry| entry == symbol) {
        let mut cycle = active[cycle_at..].to_vec();
        cycle.push(symbol.to_string());
        errors.push(format!("{dependency_label} dependency cycle: {}.", cycle.join(" → ")));
        return;
    }
    active.push(symbol.to_string());
    if let Some(Definition { tree: Some(tree), .. }) = definitions.get(symbol) {
        for dependency in node_symbols(tree) {
            if definitions.contains_key(&dependency) {
                visit_dependencies(&dependency, definitions, active, complete, ordered, errors, dependency_label);
            }
        }
    }
    active.pop();
    complete.insert(symbol.to_string());
    if let Some(Definition { row, tree, .. }) = definitions.get(symbol) {
        let mut definition = row.clone();
        if let Some(object) = definition.as_object_mut() {
            if let Some(tree) = tree {
                object.insert("ast".to_string(), serde_json::to_value(tree).unwrap_or(Value::Null));
            }
        }
        ordered.push(definition);
    }
}

fn dims_to_value(dimension: Dimension) -> Value {
    json!(dimension)
}

fn parameters_as_symbols(parameters: &[Value], reserved_symbols: &[String], allowed_functions: &[String], parameter_path: &str) -> Result<Map<String, Value>, String> {
    resolve_parameters(parameters, reserved_symbols, allowed_functions, parameter_path)
}

pub fn analyze_expression_definitions(input: &Value) -> Result<AnalysisResult, String> {
    let definitions_rows = input.get("definitions").and_then(Value::as_array).cloned().unwrap_or_default();
    let parameters = input.get("parameters").and_then(Value::as_array).cloned().unwrap_or_default();
    let rules = input.get("rules").cloned().unwrap_or_else(|| json!({}));
    let reserved_symbols = strings(rules.get("reservedDefinitionSymbols"));
    let reserved_parameter_symbols = strings(rules.get("reservedParameterSymbols"));
    let mut always_known = strings(rules.get("builtInSymbols"));
    let frequency_symbols = strings(rules.get("frequencySymbols"));
    always_known.extend(frequency_symbols.iter().cloned());
    let rule_map = symbol_rules(input);
    let callables = callable_rules(input);
    let integration_argument_count = rules
        .get("integrationArgumentCount")
        .and_then(Value::as_u64)
        .unwrap_or(1) as usize;
    let definition_label = rules.get("definitionLabel").and_then(Value::as_str).unwrap_or("Definition");
    let definition_scope = rules.get("definitionScope").and_then(Value::as_str);
    let definition_path = rules.get("definitionPath").and_then(Value::as_str).unwrap_or("definitions");
    let collection_label = rules.get("collectionLabel").and_then(Value::as_str).unwrap_or("definition");
    let dependency_label = rules.get("dependencyLabel").and_then(Value::as_str).unwrap_or("Expression definition");

    let mut result = AnalysisResult::default();
    let parameter_symbols: HashSet<String> = parameters.iter()
        .filter_map(|parameter| parameter.get("symbol").and_then(Value::as_str).map(str::to_string))
        .collect();
    let mut definition_map = HashMap::new();
    let mut symbols_in_order = Vec::new();

    for (index, definition) in definitions_rows.iter().enumerate() {
        let label = format!("{definition_path}[{index}]");
        if !definition.is_object() {
            result.errors.push(format!("{label} must be an object."));
            continue;
        }
        let symbol = definition.get("symbol").and_then(Value::as_str).unwrap_or("");
        if !valid_identifier(symbol) {
            result.errors.push(format!("{label}.symbol is invalid."));
        } else if reserved_symbols.contains(symbol) {
            result.errors.push(format!("{label}.symbol “{symbol}” is reserved for a built-in expression value and cannot be redefined."));
        } else if parameter_symbols.contains(symbol) {
            result.errors.push(format!("{label}.symbol duplicates a parameter symbol “{symbol}”."));
        } else if definition_map.contains_key(symbol) {
            result.errors.push(format!("Duplicate {collection_label} symbol “{symbol}”."));
        }
        if rules.get("requireDefinitionName").and_then(Value::as_bool).unwrap_or(false)
            && definition.get("name").and_then(Value::as_str).is_none_or(|name| name.trim().is_empty())
        {
            result.errors.push(format!("{label}.name must not be empty."));
        }
        let unit_name = definition.get("unit").and_then(Value::as_str).unwrap_or("");
        if let Err(error) = get_unit(unit_name) {
            result.errors.push(format!("{label}.unit: {error}"));
        }
        let expression = definition.get("expression").and_then(Value::as_str).unwrap_or("");
        let tree = match inspect_expression(expression) {
            Ok(parsed) => Some(parsed.tree),
            Err(error) => {
                result.errors.push(format!("{label}.expression: {error}"));
                None
            }
        };
        if valid_identifier(symbol) && !reserved_symbols.contains(symbol) && !parameter_symbols.contains(symbol) && !definition_map.contains_key(symbol) {
            symbols_in_order.push(symbol.to_string());
            definition_map.insert(symbol.to_string(), Definition { row: definition.clone(), tree, index });
        }
    }

    let callable_function_names: HashSet<String> = callables
        .iter()
        .filter(|(_, rule)| rule.kind == "function")
        .map(|(name, _)| name.clone())
        .collect();
    for entry in input.get("callables").and_then(Value::as_array).into_iter().flatten() {
        let name = entry.get("name").and_then(Value::as_str).unwrap_or("");
        if entry.get("kind").and_then(Value::as_str) == Some("operator")
            && callable_function_names.contains(name)
        {
            result.errors.push(format!("Integration operator ID “{name}” conflicts with a built-in expression function."));
        }
    }
    let mut known_symbols = parameter_symbols.clone();
    known_symbols.extend(definition_map.keys().cloned());
    known_symbols.extend(always_known.iter().cloned());
    known_symbols.extend(rule_map.keys().cloned());
    let mut declared_symbols = parameter_symbols.clone();
    declared_symbols.extend(definition_map.keys().cloned());
    for symbol in &symbols_in_order {
        let Definition { tree: Some(tree), index, .. } = &definition_map[symbol] else { continue };
        DefinitionWalker {
            known_symbols: &known_symbols,
            declared_symbols: &declared_symbols,
            rules: &rule_map,
            callables: &callables,
            errors: &mut result.errors,
            capability_errors: &mut result.capability_errors,
            forbidden_symbols: HashSet::new(),
            definition_symbol: symbol,
            definition_label,
            definition_path,
            definition_index: *index,
            integration_argument_count,
        }.walk(tree, definition_scope);
    }

    let mut active = Vec::new();
    let mut complete = HashSet::new();
    for symbol in &symbols_in_order {
        visit_dependencies(symbol, &definition_map, &mut active, &mut complete, &mut result.ordered, &mut result.errors, dependency_label);
    }

    let supported_eval_functions = callables
        .iter()
        .filter(|(_, rule)| rule.kind == "function" && rule.evaluation_supported)
        .map(|(name, _)| name.clone())
        .collect::<Vec<_>>();
    let reserved_parameters: Vec<_> = reserved_parameter_symbols.iter().cloned().collect();
    let parameter_path = rules.get("parameterPath").and_then(Value::as_str).unwrap_or("parameters");
    if let Ok(mut dimensional_symbols) = parameters_as_symbols(&parameters, &reserved_parameters, &supported_eval_functions, parameter_path) {
        for symbol in &frequency_symbols {
            if rule_map.get(symbol).and_then(|rule| rule.unit.as_deref()).is_some() {
                let unit = get_unit(rule_map[symbol].unit.as_deref().unwrap_or("1"));
                if let Ok(unit) = unit {
                    dimensional_symbols.insert(symbol.clone(), json!({ "value": 1.0, "dimension": unit.dimension }));
                }
            } else {
                let hz = get_unit("Hz").expect("Hz is a built-in unit");
                dimensional_symbols.insert(symbol.clone(), json!({ "value": 1.0, "dimension": hz.dimension }));
            }
        }
        for (symbol, rule) in &rule_map {
            if let Some(dimension) = rule.dimension {
                dimensional_symbols.insert(symbol.clone(), json!({ "value": 1.0, "dimension": dimension }));
            } else if let Some(unit_name) = &rule.unit {
                if let Ok(unit) = get_unit(unit_name) {
                    dimensional_symbols.insert(symbol.clone(), json!({ "value": 1.0, "dimension": unit.dimension }));
                }
            }
        }
        let mut invalid_definition_units = HashSet::new();
        let variable_symbols: HashSet<String> = definition_map.keys().cloned().collect();
        for (symbol, definition) in &definition_map {
            let unit_name = definition.row.get("unit").and_then(Value::as_str).unwrap_or("");
            match get_unit(unit_name) {
                Ok(unit) => { dimensional_symbols.insert(symbol.clone(), json!({ "value": 0.0, "dimension": unit.dimension })); }
                Err(_) => { invalid_definition_units.insert(symbol.clone()); }
            }
        }

        let mut unresolved_dimensions = invalid_definition_units;
        let dimension_functions = callables.iter()
            .filter(|(_, rule)| rule.kind == "function" && rule.dimension_supported)
            .map(|(name, _)| name.clone())
            .collect::<Vec<_>>();
        for definition in &result.ordered {
            let symbol = definition.get("symbol").and_then(Value::as_str).unwrap_or("");
            let Some(Definition { row: raw_definition, tree: Some(tree), .. }) = definition_map.get(symbol) else {
                unresolved_dimensions.insert(symbol.to_string());
                continue;
            };
            if result.errors.iter().any(|error| error.starts_with(&format!("{definition_label} {symbol}:"))) {
                unresolved_dimensions.insert(symbol.to_string());
                continue;
            }
            let expression_symbols = node_symbols(tree);
            let calls = node_calls(tree);
            let has_unknown = expression_symbols.iter().any(|name| !known_symbols.contains(name) && !frequency_symbols.contains(name));
            let has_field_or_coordinate = definition_scope != Some("pointwiseExpression") && expression_symbols.iter().any(|name| {
                rule_map.get(name).is_some_and(|rule| matches!(rule.kind.as_deref(), Some("field" | "coordinate")))
                    || (matches!(name.as_str(), "x" | "y" | "z" | "t") && !variable_symbols.contains(name))
            });
            let has_unsupported_call = calls.iter().any(|name| callables.get(name).is_none_or(|rule| rule.kind == "operator" || !rule.dimension_supported));
            if has_unknown || has_field_or_coordinate || has_unsupported_call || has_variable_exponent(tree, &variable_symbols) {
                unresolved_dimensions.insert(symbol.to_string());
                continue;
            }
            let quantity = json!({
                "expression": raw_definition.get("expression").and_then(Value::as_str).unwrap_or(""),
                "unit": raw_definition.get("unit").and_then(Value::as_str).unwrap_or("")
            });
            let path = format!("{definition_path}.{symbol}");
            match infer_quantity_dimension(&quantity, &dimensional_symbols, &path, &dimension_functions) {
                Ok(dimension) => {
                    dimensional_symbols.insert(symbol.to_string(), json!({ "value": 0.0, "dimension": dims_to_value(dimension) }));
                }
                Err(error) => {
                    if expression_symbols.iter().any(|dependency| unresolved_dimensions.contains(dependency)) {
                        unresolved_dimensions.insert(symbol.to_string());
                    } else {
                        result.errors.push(error);
                    }
                }
            }
        }
    }

    Ok(result)
}

#[allow(dead_code)]
fn _keep_generic_ast_helpers_used(node: &AstNode, symbols: &HashSet<String>) -> bool {
    references_any(node, symbols)
}

#[allow(dead_code)]
fn _null_map() -> Map<String, Value> {
    Map::new()
}

#[allow(dead_code)]
fn _dimensionless() -> Value {
    json!(ZERO_DIMENSION)
}

#[cfg(test)]
mod tests {
    use super::analyze_expression_definitions;
    use serde_json::json;

    #[test]
    fn callable_arity_identifies_the_expression_and_received_count() {
        let input = json!({
            "definitions": [
                {"symbol":"valid", "expression":"1", "unit":"1"},
                {"symbol":"power", "expression":"pow(2)", "unit":"1"},
                {"symbol":"minimum", "expression":"min()", "unit":"1"},
                {"symbol":"range", "expression":"choose(1,2,3,4)", "unit":"1"},
                {"symbol":"integral", "expression":"integrate(1, 2)", "unit":"1"}
            ],
            "callables": [
                {"name":"pow", "minArgs":2, "maxArgs":2},
                {"name":"min", "minArgs":1},
                {"name":"choose", "minArgs":1, "maxArgs":3},
                {"name":"integrate", "kind":"operator", "minArgs":1}
            ],
            "rules":{"definitionPath":"/model/variables", "definitionLabel":"Global variable"}
        });
        let result = analyze_expression_definitions(&input).unwrap();
        assert_eq!(result.errors, [
            "Global variable power: pow(…) expects exactly 2 arguments. Received 1 argument at /model/variables/1/expression.",
            "Global variable minimum: min(…) expects at least 1 argument. Received 0 arguments at /model/variables/2/expression.",
            "Global variable range: choose(…) expects between 1 and 3 arguments. Received 4 arguments at /model/variables/3/expression.",
            "Global variable integral: integration operator integrate(…) expects exactly 1 expression. Received 2 arguments at /model/variables/4/expression.",
        ]);
        assert!(result.capability_errors.is_empty());
    }

    #[test]
    fn callable_arity_uses_the_default_definition_path_without_a_pointer() {
        let input = json!({
            "definitions":[{"symbol":"reading", "expression":"sin(1, 2)", "unit":"1"}],
            "callables":[{"name":"sin", "minArgs":1, "maxArgs":1}]
        });
        assert_eq!(analyze_expression_definitions(&input).unwrap().errors, [
            "Definition reading: sin(…) expects exactly 1 argument. Received 2 arguments at definitions[0].expression.",
        ]);
    }

    #[test]
    fn unknown_symbol_diagnostics_are_unique_within_each_expression() {
        let input = json!({
            "definitions":[
                {"symbol":"first", "expression":"integrate(t) + t + t + missing + missing + q + q", "unit":"1"},
                {"symbol":"second", "expression":"t/t", "unit":"1"},
                {"symbol":"inside", "expression":"integrate(t+t+q+q)", "unit":"1"}
            ],
            "symbols":[
                {"symbol":"t", "allowedScopes":["integrationArgument"]},
                {"symbol":"q", "allowedScopes":["integrationArgument"], "kind":"field"}
            ],
            "callables":[{"name":"integrate", "kind":"operator"}]
        });
        assert_eq!(analyze_expression_definitions(&input).unwrap().errors, [
            "Definition first: unknown symbol “t”.",
            "Definition first: unknown symbol “missing”.",
            "Definition first: unknown symbol “q” (field symbols must be inside an integration call).",
            "Definition second: unknown symbol “t”.",
        ]);
    }
}

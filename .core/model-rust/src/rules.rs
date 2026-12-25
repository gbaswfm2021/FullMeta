//! Declarative checks over caller-supplied JSON, schemas and bindings.
//!
//! Rule kinds describe data operations. Application paths, catalogs, units,
//! messages and policies belong to the supplied schema.
use serde_json::{Map, Value, json};
use crate::{rules_graph, rules_options, semantic_collections, semantic_expressions, semantic_quantities};

pub fn validate(model: &Value, schema: &Value, documents: &[Value], context: &Value) -> Result<Vec<String>, String> {
    let declaration = schema.get("x-fullmeta-rules")
        .ok_or("The supplied schema has no x-fullmeta-rules declaration.")?;
    validate_declaration(model, schema, documents, context, declaration)
}

/// Execute an explicit rule declaration against the original schema. Callers
/// can select different validation boundaries without copying the document or
/// teaching the interpreter application-specific entrypoint names.
pub fn validate_declaration(model: &Value, schema: &Value, documents: &[Value], context: &Value, declaration: &Value) -> Result<Vec<String>, String> {
    validate_declaration_at_depth(model, schema, documents, context, declaration, 0)
}

fn validate_declaration_at_depth(model: &Value, schema: &Value, documents: &[Value], context: &Value, declaration: &Value, program_depth: usize) -> Result<Vec<String>, String> {
    if program_depth >= 32 { return Err("Nested validation programs exceeded the call-depth limit.".into()); }
    let limit = declaration.get("maximumErrors").and_then(Value::as_u64)
        .filter(|limit| *limit > 0).ok_or("x-fullmeta-rules.maximumErrors must be positive.")? as usize;
    let rules = declaration.get("rules").and_then(Value::as_array)
        .ok_or("x-fullmeta-rules.rules must be an array.")?;
    let mut variables = Map::new();
    if rules.iter().any(|rule|uses_binding(rule,"documents")) {
        variables.insert("documents".into(),Value::Array(documents.to_vec()));
    }
    variables.insert("path".into(), json!("$"));
    variables.insert("__path".into(), json!([]));
    let mut evaluator = Evaluator { model, schema, documents, context, errors: Vec::new(), limit, program_depth };
    evaluator.run(rules, &mut variables)?;
    Ok(evaluator.errors)
}

fn uses_binding(value:&Value,name:&str)->bool {
    match value {
        Value::Object(object)=>object.get("var").or_else(||object.get("from")).and_then(Value::as_str)==Some(name)
            || object.values().any(|value|uses_binding(value,name)),
        Value::Array(items)=>items.iter().any(|value|uses_binding(value,name)),
        _=>false,
    }
}

struct Evaluator<'a> {
    model: &'a Value,
    schema: &'a Value,
    documents: &'a [Value],
    context: &'a Value,
    errors: Vec<String>,
    limit: usize,
    program_depth: usize,
}

impl Evaluator<'_> {
    fn value(&self, variables: &Map<String, Value>, expression: &Value) -> Result<Value, String> {
        rules_graph::evaluate(self.model, self.schema, self.context, variables, expression)
    }

    fn predicate(&self, variables: &Map<String, Value>, expression: &Value) -> Result<bool, String> {
        self.value(variables,expression)?.as_bool().ok_or("A validation rule predicate must evaluate to a boolean.".into())
    }

    fn error(&mut self, variables: &Map<String, Value>, error: String) {
        if self.errors.len() < self.limit {
            let path = variables.get("path").and_then(Value::as_str).unwrap_or("$");
            self.errors.push(if error.starts_with('$') || path == "$" { error } else { format!("{path}: {error}") });
        }
    }

    fn run(&mut self, rules: &[Value], variables: &mut Map<String, Value>) -> Result<bool, String> {
        for rule in rules {
            if self.errors.len() >= self.limit { return Ok(true); }
            if let Some(condition) = rule.get("when") {
                if !self.predicate(variables, condition)? { continue; }
            }
            let before = self.errors.len();
            if let Some(name) = rule.get("let").and_then(Value::as_str) {
                let value = self.value(variables, rule.get("value").ok_or("A let rule requires value.")?)?;
                variables.insert(name.into(), value);
            } else if let Some(collection) = rule.get("forEach").or_else(|| rule.get("forEachTree")) {
                let name = rule.get("as").and_then(Value::as_str).unwrap_or("item");
                let index_name = rule.get("indexAs").and_then(Value::as_str).unwrap_or("index");
                let path_name = rule.get("pathAs").and_then(Value::as_str).unwrap_or("path");
                let children = rule.get("rules").and_then(Value::as_array).ok_or("A forEach rule requires rules.")?;
                let selections = if collection.get("from").is_some() {
                    rules_graph::select(self.model, self.schema, self.context, variables, collection)?
                        .into_iter().map(|selection| (selection.value, Some(selection.path))).collect::<Vec<_>>()
                } else {
                    let value = self.value(variables, collection)?;
                    match value {
                        Value::Array(items) => items.into_iter().map(|item| (item, None)).collect(),
                        Value::Null => Vec::new(),
                        _ => return Err("A forEach source must evaluate to an array or null.".into()),
                    }
                };
                let mut pending = selections.into_iter().enumerate().map(|(index,(value,path))|(index,value,path)).rev().collect::<Vec<_>>();
                let mut visited = 0usize;
                while let Some((index,value,path)) = pending.pop() {
                    visited += 1;
                    if visited > 1_000_000 { return Err("A rule tree traversal exceeded its item limit.".into()); }
                    let mut local = variables.clone();
                    local.insert(name.into(), value);
                    local.insert(index_name.into(), json!(index));
                    let path=path.unwrap_or_else(|| {
                        let mut path=variables.get("__path").and_then(Value::as_array).cloned().unwrap_or_default();
                        path.push(json!(index));path
                    });
                    let display = display_path(&path);
                    if path_name != "path" { local.insert(path_name.into(), json!(path)); }
                    local.insert("__path".into(),json!(path));
                    local.insert("path".into(), json!(display));
                    if self.run(children, &mut local)? { return Ok(true); }
                    if rule.get("forEachTree").is_some() {
                        let query=rule.get("children").ok_or("A forEachTree rule requires a children selector.")?;
                        let descendants=rules_graph::select(self.model,self.schema,self.context,&local,query)?;
                        for (index,selection) in descendants.into_iter().enumerate().rev() {
                            pending.push((index,selection.value,Some(selection.path)));
                        }
                    }
                }
            } else if let Some(condition) = rule.get("if") {
                let key = if self.predicate(variables, condition)? { "then" } else { "else" };
                if let Some(children) = rule.get(key) {
                    let children = children.as_array().ok_or("Conditional rule branches must be arrays.")?;
                    if self.run(children, variables)? { return Ok(true); }
                }
            } else if let Some(assertion) = rule.get("assert") {
                if !self.predicate(variables, assertion)? {
                    let message = self.value(variables, rule.get("message").ok_or("An assert rule requires message.")?)?;
                    self.error(variables, message.as_str().ok_or("A rule message must evaluate to a string.")?.into());
                }
            } else if let Some(kind) = rule.get("check").and_then(Value::as_str) {
                let mut input = self.value(variables, rule.get("input").unwrap_or(&json!({"literal":{}})))?;
                if let Some(object) = input.as_object_mut() {
                    object.entry("path").or_insert_with(|| variables.get("path").cloned().unwrap_or(json!("$")));
                }
                let result = match kind {
                    "quantity" => semantic_quantities::validate(&input),
                    "collection" => semantic_collections::validate(&input),
                    "expression" => semantic_expressions::validate(&input),
                    "options" => rules_options::resolve(
                        &input["resolution"], &input["options"], &input["rules"], &input["sources"], &input["context"]),
                    "schema" => Ok(json!({"errors": crate::schema::validate_with_root(&input["value"], &input["schema"], self.schema)})),
                    "rules" => (|| {
                        let value = input.get("value").ok_or("A rules check requires an explicit value.")?;
                        let declaration = input.get("declaration").ok_or("A rules check requires an explicit declaration.")?;
                        let context = input.get("context").unwrap_or(self.context);
                        let mut errors = validate_declaration_at_depth(
                            value, self.schema, self.documents, context, declaration, self.program_depth + 1,
                        )?;
                        if let Some(parent_path) = variables.get("path").and_then(Value::as_str).filter(|path| *path != "$") {
                            for error in &mut errors {
                                if let Some(relative) = error.strip_prefix('$') {
                                    *error = format!("{parent_path}{relative}");
                                }
                            }
                        }
                        Ok(json!({"errors": errors}))
                    })(),
                    "uniqueIds" => Ok(json!({"errors":crate::validation::unique_id_errors(input.get("value").unwrap_or(self.model))})),
                    _ => return Err(format!("Unknown declarative check kind {kind:?}.")),
                };
                match result {
                    Ok(result) => {
                        if let Some(errors) = result.get("errors").and_then(Value::as_array) {
                            for error in errors {
                                self.error(variables, error.as_str().ok_or("Check errors must be strings.")?.into());
                            }
                        }
                        if let Some(name) = rule.get("bind").and_then(Value::as_str) { variables.insert(name.into(), result); }
                    }
                    Err(error) => {
                        self.error(variables, error);
                        if let Some(name) = rule.get("bind").and_then(Value::as_str) { variables.insert(name.into(), Value::Null); }
                    }
                }
            } else { return Err("A validation rule requires let, forEach, if, assert or check.".into()); }
            if rule.get("haltOnErrors").and_then(Value::as_bool) == Some(true) && self.errors.len() > before { return Ok(true); }
        }
        Ok(false)
    }
}

fn display_path(path: &[Value]) -> String {
    let mut display = "$".to_string();
    for part in path {
        if let Some(index) = part.as_u64() { display.push_str(&format!("[{index}]")); }
        else if let Some(key) = part.as_str() { display.push('.'); display.push_str(key); }
    }
    display
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rules_schema(rules: Value) -> Value {
        json!({"type":"object","x-fullmeta-rules":{"maximumErrors":20,"rules":rules}})
    }

    fn interval_schema() -> Value {
        let mut schema = rules_schema(json!([
            {"let":"policy","value":{"schema":"/quantityPolicy"}},
            {"check":"expression","bind":"resolved","haltOnErrors":true,"input":{"object":{
                "kind":"parameters","parameters":{"model":"/constants"},"reservedSymbols":{"context":"/reservedNames"},"path":"constants"
            }}},
            {"let":"symbols","value":{"var":"resolved","path":"/symbols"}},
            {"forEach":{"from":"root","path":"/intervals/*"},"as":"interval","rules":[
                {"check":"quantity","bind":"lower","input":{"op":"merge","args":[{"var":"policy"},{"object":{
                    "value":{"var":"interval","path":"/lower"},"symbols":{"var":"symbols"},"expectedUnit":"m",
                    "bounds":{"object":{"minimum":{"context":"/minimumPosition"}}}
                }}]}},
                {"check":"quantity","bind":"upper","input":{"op":"merge","args":[{"var":"policy"},{"object":{
                    "value":{"var":"interval","path":"/upper"},"symbols":{"var":"symbols"},"expectedUnit":"m",
                    "bounds":{"object":{"minimum":{"context":"/minimumPosition"}}}
                }}]}},
                {"assert":{"op":"lte","args":[{"var":"lower","path":"/value"},{"var":"upper","path":"/value"}]},
                    "message":"The lower endpoint must not exceed the upper endpoint."}
            ]}
        ]));
        schema["quantityPolicy"] = json!({"dimensionTolerance":1e-10,"allowedFunctions":[]});
        schema
    }

    #[test]
    fn supplied_sources_drive_parameters_quantities_and_cross_row_relations() {
        let schema = interval_schema();
        let mut model = json!({
            "constants":[{"symbol":"step","expression":"2","unit":"mm"}],
            "intervals":[
                {"lower":{"expression":"1","unit":"mm"},"upper":{"expression":"2*step","unit":"m"}},
                {"lower":{"expression":"3*step","unit":"m"},"upper":{"expression":"4*step","unit":"m"}}
            ]
        });
        let context = json!({"reservedNames":["protected"],"minimumPosition":0.001});
        assert_eq!(validate(&model, &schema, &[], &context).unwrap(), Vec::<String>::new());
        model["intervals"][1]["upper"]["expression"] = json!("step");
        let errors = validate(&model, &schema, &[], &context).unwrap();
        assert_eq!(errors.len(), 1);
        assert!(errors[0].contains("$.intervals[1]"));
        assert!(errors[0].contains("lower endpoint"));
        let stricter_context = json!({"reservedNames":["protected"],"minimumPosition":0.01});
        assert!(validate(&model, &schema, &[], &stricter_context).unwrap().len() >= 4);
    }

    #[test]
    fn document_sources_and_dynamic_paths_are_application_supplied() {
        let schema = rules_schema(json!([
            {"let":"selectedPath","value":{"context":"/selectedPath"}},
            {"assert":{"op":"eq","args":[{"model":{"var":"selectedPath"}},7]},"message":"Wrong selected value."},
            {"assert":{"op":"eq","args":[{"op":"length","args":[{"var":"documents"}]},1]},"message":"Wrong document count."},
            {"assert":{"op":"eq","args":[{"schema":"/type"},"object"]},"message":"Wrong supplied schema."}
        ]));
        let documents = vec![json!({"title":"An unrelated document"})];
        assert!(validate(&json!({"arbitrary":{"nested":7}}), &schema, &documents,
            &json!({"selectedPath":"/arbitrary/nested"})).unwrap().is_empty());
    }

    #[test]
    fn unknown_rule_kinds_and_forms_return_contract_diagnostics() {
        let unknown_check = rules_schema(json!([{"check":"unregistered-check","input":{"literal":{}}}]));
        assert!(validate(&json!({}), &unknown_check, &[], &json!({})).unwrap_err().contains("Unknown declarative check kind"));
        let unknown_form = rules_schema(json!([{"unexpected-rule":true}]));
        assert!(validate(&json!({}), &unknown_form, &[], &json!({})).unwrap_err().contains("A validation rule requires"));
    }

    #[test]
    fn draft_structure_does_not_implicitly_execute_semantic_rules() {
        let schema = json!({
            "type":"object","properties":{"entries":{"type":"array","items":{"type":"number"}}},
            "$defs":{"complete":{"properties":{"entries":{"minItems":1}}}},
            "x-fullmeta-rules":{"maximumErrors":5,"rules":[
                {"check":"schema","input":{"object":{"value":{"model":""},"schema":{"schema":"/$defs/complete"}}}}
            ]}
        });
        let draft = json!({"entries":[]});
        assert!(crate::schema::validate(&draft, &schema).is_empty());
        assert_eq!(validate(&draft, &schema, &[], &json!({})).unwrap().len(), 1);
        assert!(validate(&json!({"entries":[3]}), &schema, &[], &json!({})).unwrap().is_empty());
    }

    #[test]
    fn malformed_control_predicates_do_not_silently_skip_checks() {
        let schema = rules_schema(json!([
            {"when":"invalid predicate","assert":false,"message":"This check must not be skipped silently."}
        ]));
        assert!(validate(&json!({}), &schema, &[], &json!({})).is_err());
    }
}

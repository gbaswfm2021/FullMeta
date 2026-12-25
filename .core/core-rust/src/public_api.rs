//! JSON adapters for the remaining public core APIs.
use crate::{expression, pointwise, quantity};
use serde::de::DeserializeOwned;
use serde_json::{Map, Value, json};
use std::{
    cell::RefCell,
    collections::{HashMap, HashSet},
};

fn required<'a>(request: &'a Value, key: &str) -> Result<&'a Value, String> {
    request
        .get(key)
        .ok_or_else(|| format!("Core request requires {key:?}."))
}
fn decode<T: DeserializeOwned>(request: &Value, key: &str) -> Result<T, String> {
    serde_json::from_value(required(request, key)?.clone())
        .map_err(|e| format!("Invalid {key:?}: {e}"))
}
fn string<'a>(request: &'a Value, key: &str) -> Result<&'a str, String> {
    required(request, key)?
        .as_str()
        .ok_or_else(|| format!("Core request requires a string {key:?}."))
}
fn symbols(request: &Value) -> Result<Map<String, Value>, String> {
    match request.get("symbols") {
        None => Ok(Map::new()),
        Some(value) => value
            .as_object()
            .cloned()
            .ok_or("Core symbols must be an object.".into()),
    }
}
fn policy(request: &Value) -> Result<quantity::EvaluationPolicy, String> {
    quantity::EvaluationPolicy::from_json(required(request, "evaluationPolicy")?)
}
fn path<'a>(request: &'a Value, default: &'a str) -> &'a str {
    request
        .get("path")
        .and_then(Value::as_str)
        .unwrap_or(default)
}
fn finite(value: f64) -> Result<Value, String> {
    if value.is_finite() {
        Ok(json!(value))
    } else {
        Err("The result is non-finite and cannot be represented as JSON.".into())
    }
}
fn complex(value: pointwise::ComplexValue) -> Result<Value, String> {
    if value.re.is_finite() && value.im.is_finite() {
        Ok(json!(value))
    } else {
        Err("The complex result is non-finite and cannot be represented as JSON.".into())
    }
}

enum Compiled {
    Expression(quantity::CompiledExpression),
    Quantity(quantity::CompiledQuantity),
}
#[derive(Default)]
struct CompiledRegistry {
    next: u64,
    items: HashMap<u64, Compiled>,
}
thread_local! { static COMPILED: RefCell<CompiledRegistry> = RefCell::new(CompiledRegistry::default()); }
fn insert(value: Compiled) -> Result<Value, String> {
    COMPILED.with(|cell| {
        let mut registry = cell.borrow_mut();
        if registry.items.len() >= 1024 {
            return Err("Too many compiled core objects; release an existing handle.".into());
        }
        let handle = registry
            .next
            .checked_add(1)
            .filter(|id| *id <= 9_007_199_254_740_991)
            .ok_or("Compiled handle space exhausted.")?;
        registry.next = handle;
        registry.items.insert(handle, value);
        Ok(json!(handle))
    })
}
fn handle(request: &Value) -> Result<u64, String> {
    required(request, "handle")?
        .as_u64()
        .filter(|id| *id != 0)
        .ok_or("Compiled handle must be a positive integer.".into())
}
fn evaluate_compiled(
    compiled: &Compiled,
    values: &Map<String, Value>,
    path: &str,
) -> Result<Value, String> {
    match compiled {
        Compiled::Expression(value) => {
            let result = value.evaluate(values, path)?;
            if !result.value.is_finite() || result.dimension.iter().any(|value| !value.is_finite())
            {
                return Err("The result is non-finite and cannot be represented as JSON.".into());
            }
            serde_json::to_value(result).map_err(|e| e.to_string())
        }
        Compiled::Quantity(value) => finite(value.evaluate(values, path)?),
    }
}

pub fn execute(operation: &str, request: &Value) -> Result<Value, String> {
    match operation {
        "parse_expression" => serde_json::to_value(expression::parse_expression(string(
            request,
            "expression",
        )?)?)
        .map_err(|e| e.to_string()),
        "node_symbols" => Ok(json!(expression::node_symbols(&decode(request, "tree")?))),
        "node_calls" => Ok(json!(expression::node_calls(&decode(request, "tree")?))),
        "polynomial_degree_capped_2" => {
            fn degree(node: &expression::AstNode, variables: &HashSet<String>) -> usize {
                match node {
                    expression::AstNode::Number { .. } => 0,
                    expression::AstNode::Symbol { name } => usize::from(variables.contains(name)),
                    expression::AstNode::Unary { value, .. } => degree(value, variables),
                    expression::AstNode::Binary { op, left, right } => {
                        let a=degree(left,variables);let b=degree(right,variables);
                        match op.as_str() { "+"|"-"=>a.max(b), "*"=>a.saturating_add(b).min(2),
                            "/" if b==0=>a, _ if a==0&&b==0=>0, _=>2 }
                    }
                    expression::AstNode::Call { args, .. } => usize::from(args.iter().any(|arg|degree(arg,variables)>0))*2,
                }
            }
            let tree=decode(request,"tree")?;let variables=decode::<Vec<String>>(request,"names")?.into_iter().collect();
            Ok(json!(degree(&tree,&variables)))
        }
        "references_any" | "has_variable_exponent" => {
            let tree = decode(request, "tree")?;
            let names: HashSet<String> = decode::<Vec<String>>(request, "names")?
                .into_iter()
                .collect();
            Ok(json!(if operation == "references_any" {
                expression::references_any(&tree, &names)
            } else {
                expression::has_variable_exponent(&tree, &names)
            }))
        }
        "evaluate_ast" => {
            let tree = decode(request, "tree")?;
            let definitions: Vec<Value> = request
                .get("definitions")
                .map(|value| {
                    serde_json::from_value(value.clone())
                        .map_err(|e| format!("Invalid definitions: {e}"))
                })
                .transpose()?
                .unwrap_or_default();
            let mut stack: Vec<String> = request
                .get("stack")
                .map(|value| {
                    serde_json::from_value(value.clone()).map_err(|e| format!("Invalid stack: {e}"))
                })
                .transpose()?
                .unwrap_or_default();
            finite(expression::evaluate_ast(
                &tree,
                &symbols(request)?,
                &definitions,
                &mut stack,
            )?)
        }
        "evaluate_function" => finite(expression::evaluate_function(
            string(request, "name")?,
            &decode::<Vec<f64>>(request, "args")?,
        )?),
        "dimension_from_json" => Ok(json!(quantity::dimension_from_json(required(
            request,
            "dimension"
        )?))),
        "infer_quantity_dimension_with_policy" => {
            let dimension = quantity::infer_quantity_dimension_with_policy(
                required(request, "quantity")?,
                &symbols(request)?,
                path(request, "quantity"),
                &policy(request)?,
            )?;
            if dimension.iter().any(|value| !value.is_finite()) {
                return Err(
                    "The dimension is non-finite and cannot be represented as JSON.".into(),
                );
            }
            Ok(json!(dimension))
        }
        "symbols_from_pairs" => Ok(json!(quantity::symbols_from_pairs(&decode::<
            Vec<(String, f64)>,
        >(
            request, "pairs"
        )?))),
        "evaluate_complex_call" => complex(pointwise::evaluate_complex_call(
            string(request, "name")?,
            &decode::<Vec<pointwise::ComplexValue>>(request, "args")?,
        )?),
        "evaluate_complex_ast" => complex(pointwise::evaluate_complex_ast(
            &decode(request, "tree")?,
            &decode(request, "symbols")?,
        )?),
        "evaluate_complex_definitions" => {
            let definitions: Vec<(String, expression::AstNode)> = decode(request, "definitions")?;
            let values = pointwise::evaluate_complex_definitions(
                &definitions,
                &decode(request, "symbols")?,
            )?;
            if values
                .values()
                .any(|value| !value.re.is_finite() || !value.im.is_finite())
            {
                return Err(
                    "A complex result is non-finite and cannot be represented as JSON.".into(),
                );
            }
            Ok(json!(values))
        }
        "validate_evaluation_policy" => {
            policy(request)?;
            Ok(json!(true))
        }
        "parse_evaluation_policy" => {
            let p = policy(request)?;
            let sign = match p.sign_zero_mode {
                quantity::SignZeroMode::PreserveZero => "preserveZero",
                quantity::SignZeroMode::SignedOne => "signedOne",
            };
            Ok(
                json!({"allowedFunctions":p.allowed_functions,"builtinSymbols":p.builtin_symbols,"dimensionTolerance":p.dimension_tolerance,
                "allowDimensionlessZeroAddition":p.allow_dimensionless_zero_addition,"requireFiniteIntermediates":p.require_finite_intermediates,"signZeroMode":sign}),
            )
        }
        "compile_expression" => {
            insert(Compiled::Expression(quantity::CompiledExpression::compile(
                string(request, "expression")?,
                policy(request)?,
                path(request, "expression"),
            )?))
        }
        "compile_quantity" => insert(Compiled::Quantity(quantity::CompiledQuantity::compile(
            required(request, "quantity")?,
            policy(request)?,
            path(request, "quantity"),
        )?)),
        "compiled_uses_symbol" => {
            let id = handle(request)?;
            let name = string(request, "name")?;
            COMPILED.with(|cell| {
                let registry = cell.borrow();
                let value = registry
                    .items
                    .get(&id)
                    .ok_or("Unknown or released compiled handle.")?;
                Ok(json!(match value {
                    Compiled::Expression(value) => value.uses_symbol(name),
                    Compiled::Quantity(value) => value.uses_symbol(name),
                }))
            })
        }
        "evaluate_compiled" | "evaluate_compiled_batch" => {
            let id = handle(request)?;
            COMPILED.with(|cell| {
                let registry = cell.borrow();
                let value = registry
                    .items
                    .get(&id)
                    .ok_or("Unknown or released compiled handle.")?;
                if operation == "evaluate_compiled" {
                    evaluate_compiled(value, &symbols(request)?, path(request, "expression"))
                } else {
                    let rows: Vec<Map<String, Value>> = decode(request, "symbolTables")?;
                    rows.iter()
                        .map(|row| evaluate_compiled(value, row, path(request, "expression")))
                        .collect::<Result<Vec<_>, _>>()
                        .map(|values| json!(values))
                }
            })
        }
        "release_compiled" => {
            let id = handle(request)?;
            COMPILED.with(|cell| {
                if cell.borrow_mut().items.remove(&id).is_some() {
                    Ok(json!(true))
                } else {
                    Err("Unknown or released compiled handle.".into())
                }
            })
        }
        _ => Err(format!("Unknown core operation “{operation}”.")),
    }
}

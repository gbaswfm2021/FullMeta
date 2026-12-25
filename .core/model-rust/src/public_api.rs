//! JSON adapters for public model operations that take caller-supplied data.
use crate::{
    SchemaContext, argv, rules, rules_options, runtime_paths, semantic_collections,
    semantic_expressions, semantic_quantities, validation,
};
use serde::de::DeserializeOwned;
use serde_json::{Map, Value, json};
use std::{cell::RefCell, collections::HashMap};
#[cfg(any(target_os = "windows", target_os = "linux"))]
use std::sync::Arc;

fn required<'a>(request: &'a Value, key: &str) -> Result<&'a Value, String> {
    request
        .get(key)
        .ok_or_else(|| format!("Model request requires {key:?}."))
}
fn decode<T: DeserializeOwned>(request: &Value, key: &str) -> Result<T, String> {
    serde_json::from_value(required(request, key)?.clone())
        .map_err(|error| format!("Invalid {key:?}: {error}"))
}
fn optional<T: DeserializeOwned + Default>(request: &Value, key: &str) -> Result<T, String> {
    request
        .get(key)
        .map(|value| {
            serde_json::from_value(value.clone())
                .map_err(|error| format!("Invalid {key:?}: {error}"))
        })
        .transpose()
        .map(Option::unwrap_or_default)
}
fn text<'a>(request: &'a Value, key: &str) -> Result<&'a str, String> {
    required(request, key)?
        .as_str()
        .ok_or_else(|| format!("Model request requires a string {key:?}."))
}
fn path(request: &Value) -> &str {
    request
        .get("path")
        .and_then(Value::as_str)
        .unwrap_or("value")
}
fn symbols(request: &Value) -> Result<Map<String, Value>, String> {
    optional(request, "symbols")
}
fn number(request: &Value) -> Result<f64, String> {
    match required(request, "value")? {
        Value::Null => Ok(f64::NAN),
        value => value
            .as_f64()
            .ok_or("Model value must be a JSON number or null.".into()),
    }
}

#[derive(Default)]
struct Handles<T> {
    next: u64,
    items: HashMap<u64, T>,
}
impl<T> Handles<T> {
    fn insert(&mut self, value: T) -> Result<Value, String> {
        if self.items.len() >= 1024 {
            return Err("Too many live model handles; release an existing handle.".into());
        }
        let id = self
            .next
            .checked_add(1)
            .filter(|id| *id <= 9_007_199_254_740_991)
            .ok_or("Model handle space exhausted.")?;
        self.next = id;
        self.items.insert(id, value);
        Ok(json!(id))
    }
}
#[cfg(any(target_os = "windows", target_os = "linux"))]
type ComplexHandle = Arc<semantic_quantities::CompiledComplexQuantity>;
#[cfg(not(any(target_os = "windows", target_os = "linux")))]
type ComplexHandle = semantic_quantities::CompiledComplexQuantity;

#[cfg(any(target_os = "windows", target_os = "linux"))]
fn complex_handle(value: semantic_quantities::CompiledComplexQuantity) -> ComplexHandle { Arc::new(value) }
#[cfg(not(any(target_os = "windows", target_os = "linux")))]
fn complex_handle(value: semantic_quantities::CompiledComplexQuantity) -> ComplexHandle { value }

enum ModelHandle {
    Context(SchemaContext),
    Complex(ComplexHandle),
}
thread_local! { static MODEL_HANDLES: RefCell<Handles<ModelHandle>> = RefCell::new(Handles { next: 0, items: HashMap::new() }); }
fn handle(request: &Value) -> Result<u64, String> {
    required(request, "handle")?
        .as_u64()
        .filter(|id| *id > 0)
        .ok_or("Model handle must be a positive integer.".into())
}
fn evaluate_complex(
    value: &semantic_quantities::CompiledComplexQuantity,
    symbols: &Map<String, Value>,
    path: &str,
) -> Result<Value, String> {
    serde_json::to_value(value.evaluate(symbols, path)?).map_err(|error| error.to_string())
}

#[cfg(any(target_os = "windows", target_os = "linux"))]
pub(crate) fn evaluate_compiled_complex_with<F>(
    id: u64,
    path: &str,
    symbols: F,
) -> Result<fullmeta_core::pointwise::ComplexValue, String>
where
    F: Fn(&str) -> Option<(f64, fullmeta_core::quantity::Dimension)>,
{
    // Release the registry borrow before calling the foreign callback. An Arc
    // keeps this quantity alive even if a reentrant call releases its handle.
    let value = MODEL_HANDLES.with(|cell| {
        let registry = cell.borrow();
        match registry.items.get(&id) {
            Some(ModelHandle::Complex(value)) => Ok(Arc::clone(value)),
            _ => Err("Unknown or released complex quantity handle.".to_string()),
        }
    })?;
    value.evaluate_with(symbols, path)
}

pub fn execute(operation: &str, request: &Value) -> Result<Value, String> {
    match operation {
        #[cfg(any(target_os = "windows", target_os = "linux"))]
        "native_sdk_version" => Ok(json!(2)),
        "argv_string_value" => Ok(json!(argv::string_value(
            text(request, "value")?,
            required(request, "declaration")?,
            required(request, "schema")?
        )?)),
        "argv_decode" => serde_json::to_value(argv::decode(
            &decode::<Vec<String>>(request, "arguments")?,
            required(request, "declaration")?,
            required(request, "schema")?,
        )?)
        .map_err(|error| error.to_string()),
        "program_registry" => {
            runtime_paths::program_registry(&decode::<Vec<Value>>(request, "documents")?)
        }
        #[cfg(not(target_arch = "wasm32"))]
        "load_schema_documents" => {
            let mut documents = crate::schema_documents::load_schema_documents(
                std::path::Path::new(text(request, "path")?),
            )?;
            for document in &mut documents {
                crate::validation_source::prepare(document)?;
            }
            Ok(Value::Array(documents))
        }
        #[cfg(not(target_arch = "wasm32"))]
        "prepare_schema_programs" => {
            let mut schema = required(request, "schema")?.clone();
            crate::validation_source::prepare(&mut schema)?;
            Ok(schema)
        }
        #[cfg(not(target_arch = "wasm32"))]
        "installation_root" => Ok(json!(runtime_paths::installation_root()?.to_string_lossy())),
        #[cfg(not(target_arch = "wasm32"))]
        "external_program_path" | "runtime_tool_path" => {
            let documents = decode::<Vec<Value>>(request, "documents")?;
            let schema_file = std::path::Path::new(text(request, "schemaFile")?);
            let root = std::path::Path::new(text(request, "root")?);
            let id = text(request, "id")?;
            let resolved = if operation == "external_program_path" {
                runtime_paths::external_program_path(&documents, schema_file, root, id)?
            } else {
                runtime_paths::runtime_tool_path(&documents, schema_file, root, id)?
            };
            Ok(json!(resolved.to_string_lossy()))
        }
        "validate_rule_declaration" => Ok(json!(rules::validate_declaration(
            required(request, "model")?,
            required(request, "schema")?,
            &optional::<Vec<Value>>(request, "documents")?,
            request.get("context").unwrap_or(&json!({})),
            required(request, "declaration")?
        )?)),
        #[cfg(any(target_os = "windows", target_os = "linux"))]
        "validate_rules_direct" => Ok(json!(rules::validate(
            required(request, "model")?,
            required(request, "schema")?,
            &optional::<Vec<Value>>(request, "documents")?,
            request.get("context").unwrap_or(&json!({})),
        )?)),
        "resolve_options" => rules_options::resolve(
            required(request, "resolution")?,
            required(request, "optionSets")?,
            required(request, "conditionalRules")?,
            required(request, "sources")?,
            required(request, "context")?,
        ),
        "validate_resolved_number" => Ok(json!(semantic_quantities::validate_resolved_number(
            number(request)?,
            required(request, "rules")?,
            path(request),
            text(request, "unit")?
        )?)),
        "numeric_bounds" => {
            let mut errors = optional::<Vec<String>>(request, "errors")?;
            semantic_quantities::numeric_bounds(
                number(request)?,
                required(request, "rules")?,
                path(request),
                text(request, "unit")?,
                &mut errors,
            )?;
            Ok(json!(errors))
        }
        "validate_semantic_collections" => {
            semantic_collections::validate(required(request, "input")?)
        }
        "validate_semantic_expressions" => {
            semantic_expressions::validate(required(request, "input")?)
        }
        "validate_semantic_quantities" => {
            semantic_quantities::validate(required(request, "input")?)
        }
        "unique_id_errors" => Ok(json!(validation::unique_id_errors(required(
            request, "value"
        )?))),
        "bundle_schema" => validation::bundle_schema(
            required(request, "schema")?,
            &optional::<Vec<Value>>(request, "documents")?,
        ),
        "bundle_schema_with_entrypoints" => validation::bundle_schema_with_entrypoints(
            required(request, "schema")?,
            &optional::<Vec<Value>>(request, "documents")?,
            &optional::<Vec<String>>(request, "entrypoints")?,
        ),
        "schema_context_new" => {
            let context = SchemaContext::new_with_entrypoints(
                required(request, "schema")?.clone(),
                optional(request, "documents")?,
                optional(request, "entrypoints")?,
            )?;
            MODEL_HANDLES.with(|items| items.borrow_mut().insert(ModelHandle::Context(context)))
        }
        "schema_context_from_documents" => {
            let context = SchemaContext::from_documents(decode(request, "documents")?)?;
            MODEL_HANDLES.with(|items| items.borrow_mut().insert(ModelHandle::Context(context)))
        }
        #[cfg(any(target_os = "windows", target_os = "linux"))]
        "schema_context_validate" | "schema_context_validate_fragment" | "schema_context_validate_at"
        | "schema_context_validate_rules" | "schema_context_validate_declaration" | "schema_context_bind_policy" => {
            let id = handle(request)?;
            MODEL_HANDLES.with(|cell| {
                let registry = cell.borrow();
                let Some(ModelHandle::Context(context)) = registry.items.get(&id) else {
                    return Err("Unknown or released schema context handle.".into());
                };
                let root = context.root();
                match operation {
                    "schema_context_validate" => Ok(json!(crate::schema::validate(required(request, "value")?, root))),
                    "schema_context_validate_fragment" => Ok(json!(crate::schema::validate_with_root(
                        required(request, "value")?, required(request, "schemaNode")?, root))),
                    "schema_context_validate_at" => {
                        let pointer = text(request, "schemaPath")?;
                        let node = root.pointer(pointer).ok_or_else(|| format!("Missing schema fragment {pointer:?}."))?;
                        Ok(json!(crate::schema::validate_with_root(required(request, "value")?, node, root)))
                    }
                    "schema_context_validate_rules" => Ok(json!(rules::validate(
                        required(request, "model")?, root, context.documents(), required(request, "context")?)?)),
                    "schema_context_validate_declaration" => Ok(json!(rules::validate_declaration(
                        required(request, "model")?, root, context.documents(), required(request, "context")?, required(request, "declaration")?)?)),
                    _ => crate::runtime_expressions::bind_policy(required(request, "model")?, root,
                        required(request, "context")?, required(request, "declaration")?),
                }
            })
        }
        #[cfg(not(target_arch = "wasm32"))]
        "schema_context_from_path" => {
            let context = SchemaContext::from_path(std::path::Path::new(text(request, "path")?))?;
            MODEL_HANDLES.with(|items| items.borrow_mut().insert(ModelHandle::Context(context)))
        }
        "schema_context_root"
        | "schema_context_documents"
        | "schema_context_document_annotations"
        | "schema_context_schema_annotations"
        | "schema_context_model_role_values" => {
            let id = handle(request)?;
            MODEL_HANDLES.with(|cell| {
                let registry = cell.borrow();
                let Some(ModelHandle::Context(context)) = registry.items.get(&id) else {
                    return Err("Unknown or released schema context handle.".into());
                };
                match operation {
                    "schema_context_root" => Ok(context.root().clone()),
                    "schema_context_documents" => Ok(json!(context.documents())),
                    "schema_context_document_annotations" => {
                        Ok(json!(context.document_annotations(text(request, "key")?)))
                    }
                    "schema_context_schema_annotations" => {
                        Ok(json!(context.schema_annotations(text(request, "key")?)?))
                    }
                    _ => Ok(json!(context.model_role_values(
                        required(request, "model")?,
                        text(request, "role")?
                    )?)),
                }
            })
        }
        "schema_context_take_root" | "schema_context_release" => {
            let id = handle(request)?;
            MODEL_HANDLES.with(|cell| {
                let mut registry = cell.borrow_mut();
                if !matches!(registry.items.get(&id), Some(ModelHandle::Context(_))) {
                    return Err("Unknown or released schema context handle.".into());
                }
                let Some(ModelHandle::Context(context)) = registry.items.remove(&id) else {
                    unreachable!()
                };
                Ok(if operation == "schema_context_take_root" {
                    context.into_root()
                } else {
                    json!(true)
                })
            })
        }
        "evaluate_complex_quantity" => {
            serde_json::to_value(semantic_quantities::evaluate_complex_quantity(
                required(request, "quantity")?,
                &symbols(request)?,
                required(request, "policy")?,
                path(request),
            )?)
            .map_err(|error| error.to_string())
        }
        "compile_complex_quantity" => {
            let value = semantic_quantities::CompiledComplexQuantity::compile(
                required(request, "quantity")?,
                required(request, "policy")?,
                path(request),
            )?;
            MODEL_HANDLES.with(|items| items.borrow_mut().insert(ModelHandle::Complex(complex_handle(value))))
        }
        "evaluate_compiled_complex_quantity" | "evaluate_compiled_complex_quantity_batch" => {
            let id = handle(request)?;
            MODEL_HANDLES.with(|cell| {
                let registry = cell.borrow();
                let Some(ModelHandle::Complex(value)) = registry.items.get(&id) else {
                    return Err("Unknown or released complex quantity handle.".into());
                };
                if operation == "evaluate_compiled_complex_quantity" {
                    evaluate_complex(value, &symbols(request)?, path(request))
                } else {
                    let rows: Vec<Map<String, Value>> = decode(request, "symbolTables")?;
                    rows.iter()
                        .map(|row| evaluate_complex(value, row, path(request)))
                        .collect::<Result<Vec<_>, _>>()
                        .map(|rows| json!(rows))
                }
            })
        }
        "release_compiled_complex_quantity" => {
            let id = handle(request)?;
            MODEL_HANDLES.with(|cell| {
                let mut registry = cell.borrow_mut();
                if !matches!(registry.items.get(&id), Some(ModelHandle::Complex(_))) {
                    return Err("Unknown or released complex quantity handle.".into());
                }
                registry.items.remove(&id);
                Ok(json!(true))
            })
        }
        _ => Err(format!("Unknown model operation “{operation}”.")),
    }
}

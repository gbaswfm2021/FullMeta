pub mod analysis;
pub mod expression;
pub mod language;
pub mod pointwise;
pub mod quantity;
mod public_api;

#[cfg(any(target_os = "windows", target_os = "linux"))]
mod language_native;

use serde_json::{json, Value};

/// Executes a JSON request against the generic expression core API.
///
/// This entry point is shared by native Rust callers and the WASM C ABI. The
/// request is data-oriented: it contains expression rows, symbol values, and
/// optional rule tables, never a FullMeta model tree.
pub fn execute_json(request: &Value) -> Result<Value, String> {
    let operation = request
        .get("operation")
        .and_then(Value::as_str)
        .ok_or_else(|| "Core request requires an operation name.".to_string())?;

    match operation {
        "inspect_expression" => {
            let expression = required_string(request, "expression")?;
            serde_json::to_value(expression::inspect_expression(expression)?)
                .map_err(|error| error.to_string())
        }
        "evaluate_expression" => {
            let expression = required_string(request, "expression")?;
            let symbols = request
                .get("symbols")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            let definitions = request
                .get("definitions")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let stack = string_list(request.get("stack"));
            let value = expression::evaluate_expression(expression, &symbols, &definitions, &stack)?;
            Ok(json!(value))
        }
        "validate_expression" => {
            let expression = required_string(request, "expression")?;
            let symbols = request
                .get("symbols")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            let definitions = request
                .get("definitions")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            match expression::inspect_expression(expression) {
                Ok(_) => {
                    if request
                        .get("evaluate")
                        .and_then(Value::as_bool)
                        .unwrap_or(false)
                    {
                        expression::evaluate_expression(expression, &symbols, &definitions, &[])?;
                    }
                    Ok(json!({ "ok": true, "message": "Expression is valid" }))
                }
                Err(message) => Ok(json!({ "ok": false, "message": message })),
            }
        }
        "get_unit" => {
            let name = required_string(request, "unit")?;
            serde_json::to_value(quantity::get_unit(name)?).map_err(|error| error.to_string())
        }
        "supported_units" => Ok(json!(quantity::supported_units())),
        "evaluate_model_expression" => {
            let expression = required_string(request, "expression")?;
            let symbols = request
                .get("symbols")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            let allowed_functions = string_list(request.get("allowedFunctions"));
            let path = request.get("path").and_then(Value::as_str).unwrap_or("expression");
            let result = match request.get("evaluationPolicy") {
                Some(value) => quantity::CompiledExpression::compile(
                    expression, quantity::EvaluationPolicy::from_json(value)?, path,
                )?.evaluate(&symbols, path)?,
                None => quantity::evaluate_model_expression(expression, &symbols, path, &allowed_functions)?,
            };
            serde_json::to_value(result)
            .map_err(|error| error.to_string())
        }
        "evaluate_quantity" => {
            let quantity = request
                .get("quantity")
                .ok_or_else(|| "Core request requires a quantity row.".to_string())?;
            let symbols = request
                .get("symbols")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            let allowed_functions = string_list(request.get("allowedFunctions"));
            let path = request.get("path").and_then(Value::as_str).unwrap_or("quantity");
            let result = match request.get("evaluationPolicy") {
                Some(value) => quantity::CompiledQuantity::compile(
                    quantity, quantity::EvaluationPolicy::from_json(value)?, path,
                )?.evaluate(&symbols, path)?,
                None => quantity::evaluate_quantity(quantity, &symbols, path, &allowed_functions)?,
            };
            Ok(json!(result))
        }
        "infer_quantity_dimension" => {
            let quantity = request
                .get("quantity")
                .ok_or_else(|| "Core request requires a quantity row.".to_string())?;
            let symbols = request
                .get("symbols")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            let allowed_functions = string_list(request.get("allowedFunctions"));
            serde_json::to_value(quantity::infer_quantity_dimension(
                quantity,
                &symbols,
                request.get("path").and_then(Value::as_str).unwrap_or("quantity"),
                &allowed_functions,
            )?)
            .map_err(|error| error.to_string())
        }
        "resolve_parameters" => {
            let parameters = request
                .get("parameters")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let reserved_symbols = string_list(request.get("reservedSymbols"));
            let allowed_functions = string_list(request.get("allowedFunctions"));
            let path = request.get("parameterPath").and_then(Value::as_str).unwrap_or("parameters");
            let result = match request.get("evaluationPolicy") {
                Some(value) => quantity::resolve_parameters_with_policy(
                    &parameters, &reserved_symbols, &quantity::EvaluationPolicy::from_json(value)?, path,
                )?,
                None => quantity::resolve_parameters(&parameters, &reserved_symbols, &allowed_functions, path)?,
            };
            serde_json::to_value(result)
            .map_err(|error| error.to_string())
        }
        "analyze_expression_definitions" => {
            let input = request
                .get("input")
                .ok_or_else(|| "Core request requires an analysis input table.".to_string())?;
            serde_json::to_value(analysis::analyze_expression_definitions(input)?)
                .map_err(|error| error.to_string())
        }
        "evaluate_pointwise_fields" => pointwise::evaluate_pointwise_fields(request),
        _ => public_api::execute(operation, request),
    }
}

fn required_string<'a>(value: &'a Value, key: &str) -> Result<&'a str, String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("Core request requires a string {key:?}."))
}

fn string_list(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_string)
        .collect()
}

#[cfg(any(target_arch = "wasm32", any(target_os = "windows", target_os = "linux")))]
mod wasm_abi {
    use super::execute_json;
    use serde_json::{json, Value};
    use std::cell::RefCell;

    thread_local! {
        static OUTPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn core_alloc(length: usize) -> *mut u8 {
        let mut bytes = vec![0_u8; length].into_boxed_slice();
        let pointer = bytes.as_mut_ptr();
        std::mem::forget(bytes);
        pointer
    }

    #[unsafe(no_mangle)]
    pub unsafe extern "C" fn core_dealloc(pointer: *mut u8, length: usize) {
        if !pointer.is_null() {
            let slice = std::ptr::slice_from_raw_parts_mut(pointer, length);
            drop(unsafe { Box::from_raw(slice) });
        }
    }

    #[unsafe(no_mangle)]
    pub unsafe extern "C" fn core_execute(pointer: *const u8, length: usize) {
        let response = if pointer.is_null() {
            json!({ "ok": false, "error": "Core request buffer is null." })
        } else {
            let bytes = unsafe { std::slice::from_raw_parts(pointer, length) };
            match serde_json::from_slice::<Value>(bytes) {
                Ok(request) => match execute_json(&request) {
                    Ok(value) => json!({ "ok": true, "value": value }),
                    Err(error) => json!({ "ok": false, "error": error }),
                },
                Err(error) => json!({ "ok": false, "error": format!("Invalid core request JSON: {error}") }),
            }
        };
        let bytes = serde_json::to_vec(&response).unwrap_or_else(|error| {
            format!("{{\"ok\":false,\"error\":{}}}", serde_json::to_string(&error.to_string()).unwrap_or_else(|_| "\"serialization failed\"".to_string())).into_bytes()
        });
        OUTPUT.with(|output| *output.borrow_mut() = bytes);
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn core_output_pointer() -> *const u8 {
        OUTPUT.with(|output| output.borrow().as_ptr())
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn core_output_length() -> usize {
        OUTPUT.with(|output| output.borrow().len())
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn core_clear_output() {
        OUTPUT.with(|output| output.borrow_mut().clear());
    }
}

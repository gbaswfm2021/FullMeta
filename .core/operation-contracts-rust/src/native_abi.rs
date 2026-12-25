//! JSON interface for callers of the Windows dynamic library.
use crate::{Diagnostic, Registry};
use serde_json::{Value, json};
use std::cell::RefCell;

thread_local! {
    static OUTPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

struct ApiError {
    message: String,
    diagnostic: Option<Diagnostic>,
}
impl From<String> for ApiError {
    fn from(message: String) -> Self {
        Self {
            message,
            diagnostic: None,
        }
    }
}
impl From<&str> for ApiError {
    fn from(message: &str) -> Self {
        message.to_owned().into()
    }
}
impl From<Diagnostic> for ApiError {
    fn from(diagnostic: Diagnostic) -> Self {
        Self {
            message: diagnostic.to_string(),
            diagnostic: Some(diagnostic),
        }
    }
}

fn execute(request: &Value) -> Result<Value, ApiError> {
    let operation = request
        .get("operation")
        .and_then(Value::as_str)
        .ok_or("Operation request requires a string operation.")?;
    if operation == "sdk_api_version" {
        return Ok(json!(1));
    }
    if operation == "digest" {
        let bytes = if let Some(text) = request.get("text").and_then(Value::as_str) {
            text.as_bytes().to_vec()
        } else {
            serde_json::from_value::<Vec<u8>>(
                request
                    .get("bytes")
                    .cloned()
                    .ok_or("Digest requires text or bytes.")?,
            )
            .map_err(|error| format!("Invalid bytes: {error}"))?
        };
        return Ok(json!(crate::digest(&bytes)));
    }
    if operation == "error_response" || operation == "error_event" {
        let issues = serde_json::from_value::<Vec<crate::Diagnostic>>(
            request
                .get("diagnostics")
                .cloned()
                .ok_or("Request requires diagnostics.")?,
        )
        .map_err(|error| format!("Invalid diagnostics: {error}"))?;
        return Ok(if operation == "error_response" {
            crate::error_response(&issues)
        } else {
            crate::error_event(&issues)
        });
    }
    if operation == "diagnostic_new" {
        let field = |name| {
            request
                .get(name)
                .and_then(Value::as_str)
                .ok_or_else(|| format!("Request requires {name}."))
        };
        let diagnostic = crate::Diagnostic::new(
            field("code")?,
            field("message")?,
            request
                .get("path")
                .and_then(Value::as_str)
                .map(str::to_string),
            field("stage")?,
        );
        return serde_json::to_value(diagnostic).map_err(|error| error.to_string().into());
    }
    // Accept the registry as text so its identity reflects the exact original bytes.
    let registry_json = request
        .get("registryJson")
        .and_then(Value::as_str)
        .ok_or("Operation request requires registryJson as a string.")?;
    if operation == "install_default_registry" {
        crate::install_default_registry(registry_json.as_bytes())?;
        return Ok(json!(true));
    }
    if operation == "binding_from_environment" {
        crate::install_default_registry(registry_json.as_bytes())?;
        let program = request
            .get("program")
            .and_then(Value::as_str)
            .ok_or("Request requires program.")?;
        let entry = request
            .get("entry")
            .and_then(Value::as_str)
            .ok_or("Request requires entry.")?;
        return crate::binding_from_environment(program, entry)
            .map(|identity| json!(identity))
            .map_err(ApiError::from);
    }
    let registry = Registry::from_bytes(registry_json.as_bytes())?;
    let id = || {
        request
            .get("id")
            .and_then(Value::as_str)
            .ok_or("Operation request requires an id.")
    };
    match operation {
        "document" => Ok(registry.document().clone()),
        "contract_digest" => Ok(json!(registry.contract_digest())),
        "describe" => Ok(registry.describe(request.get("program").and_then(Value::as_str))),
        "descriptor" => registry.descriptor(id()?).cloned().map_err(ApiError::from),
        "resolve_binding" => {
            let binding = request
                .get("binding")
                .ok_or("Operation request requires a binding.")?;
            registry
                .resolve_binding(binding)
                .map(|identity| identity.as_json())
                .map_err(ApiError::from)
        }
        "validate_input" | "validate_result" | "validate_event" => {
            let value = request
                .get("value")
                .ok_or("Operation request requires a value.")?;
            let result = match operation {
                "validate_input" => registry.validate_input(id()?, value),
                "validate_result" => registry.validate_result(id()?, value),
                _ => registry.validate_event(id()?, value),
            };
            Ok(json!({"valid": result.is_ok(), "diagnostics": result.err().unwrap_or_default()}))
        }
        _ => Err(format!("Unknown operation contracts request: {operation}").into()),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn contracts_alloc(length: usize) -> *mut u8 {
    let mut bytes = vec![0_u8; length].into_boxed_slice();
    let pointer = bytes.as_mut_ptr();
    std::mem::forget(bytes);
    pointer
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn contracts_dealloc(pointer: *mut u8, length: usize) {
    if !pointer.is_null() {
        drop(unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(pointer, length)) });
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn contracts_execute(pointer: *const u8, length: usize) {
    let response = if pointer.is_null() {
        json!({"ok": false, "error": "Operation request buffer is null."})
    } else {
        let bytes = unsafe { std::slice::from_raw_parts(pointer, length) };
        match serde_json::from_slice::<Value>(bytes) {
            Ok(request) => match execute(&request) {
                Ok(value) => json!({"ok": true, "value": value}),
                Err(error) => {
                    let mut response = json!({"ok": false, "error": error.message});
                    if let Some(diagnostic) = error.diagnostic {
                        response["diagnostic"] = json!(diagnostic);
                    }
                    response
                }
            },
            Err(error) => {
                json!({"ok": false, "error": format!("Invalid operation request JSON: {error}")})
            }
        }
    };
    OUTPUT.with(|output| {
        *output.borrow_mut() = serde_json::to_vec(&response).expect("JSON response is serializable")
    });
}

#[unsafe(no_mangle)]
pub extern "C" fn contracts_output_pointer() -> *const u8 {
    OUTPUT.with(|output| output.borrow().as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn contracts_output_length() -> usize {
    OUTPUT.with(|output| output.borrow().len())
}

#[unsafe(no_mangle)]
pub extern "C" fn contracts_clear_output() {
    OUTPUT.with(|output| output.borrow_mut().clear());
}

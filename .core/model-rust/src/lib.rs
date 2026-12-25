use serde_json::{Value, json};
use std::borrow::Cow;

pub mod schema;
pub mod context;
pub use context::SchemaContext;
#[cfg(not(target_arch = "wasm32"))]
pub mod schema_documents;
#[cfg(not(target_arch = "wasm32"))]
mod validation_source;
pub mod runtime_paths;
pub mod transactions;
pub mod navigation;
mod edit_schema;
mod edit_symbols;
mod edit_effects;
pub mod validation;
pub mod rules;
pub mod rules_graph;
pub mod rules_options;
pub mod semantic_expressions;
pub mod semantic_quantities;
pub mod semantic_collections;
pub mod runtime_expressions;
pub mod argv;
mod public_api;

/// One application's immutable schema data retained by the long-lived WASM
/// instance. The bundled schema serves validation, editing and navigation;
/// the original schema context preserves rule declarations and imported docs.
pub struct RegisteredSchema {
    source: Value,
    bundled: Value,
    rule_context: SchemaContext,
}

impl RegisteredSchema {
    #[cfg(any(target_arch = "wasm32", any(target_os = "windows", target_os = "linux")))]
    fn from_request(request: &Value) -> Result<Self, String> {
        let source = request.get("schema")
            .filter(|schema| schema.is_object() || schema.is_boolean())
            .ok_or("Schema registration requires request.schema as an object or boolean.")?;
        let bundled = request.get("bundledSchema")
            .filter(|schema| schema.is_object() || schema.is_boolean())
            .ok_or("Schema registration requires request.bundledSchema as an object or boolean.")?;
        let documents = request.get("documents").and_then(Value::as_array)
            .ok_or("Schema registration requires request.documents as an array.")?;
        let rule_context = SchemaContext::new_with_entrypoints(
            source.clone(), documents.clone(), validation_entrypoints(source)?,
        )?;
        Ok(Self { source: source.clone(), bundled: bundled.clone(), rule_context })
    }

    fn source(&self) -> &Value { &self.source }
    fn bundled(&self) -> &Value { &self.bundled }
    fn rule_context(&self) -> &SchemaContext { &self.rule_context }
}

/// Every caller selects and supplies its application schema. Imported documents
/// can accompany it as `request.documents`, or be bundled beforehand.
pub(crate) fn schema_for_request(request: &Value) -> Result<Cow<'_, Value>, String> {
    schema_for_request_with_entrypoints(request, Vec::new())
}

fn schema_for_request_with_entrypoints(request: &Value, entrypoints: Vec<String>) -> Result<Cow<'_, Value>, String> {
    let schema = request.get("schema")
        .ok_or("Model operations require a method-provided request.schema.")?;
    if !schema.is_object() && !schema.is_boolean() {
        return Err("request.schema must be a JSON Schema object or boolean.".into());
    }
    match request.get("documents") {
        None => {
            Ok(Cow::Borrowed(schema))
        },
        Some(documents) => {
            let documents = documents.as_array()
                .ok_or("request.documents must be an array of JSON Schema documents.")?;
            let context = SchemaContext::new_with_entrypoints(schema.clone(), documents.clone(), entrypoints)?;
            Ok(Cow::Owned(context.into_root()))
        }
    }
}

fn schema_pointer_for_request(request: &Value) -> Result<&str, String> {
    let pointer = request.get("schemaPath").and_then(Value::as_str)
        .ok_or("Schema fragment operation requires request.schemaPath.")?;
    if !pointer.is_empty() && !pointer.starts_with('/') {
        return Err("request.schemaPath must be a root-local JSON Pointer.".into());
    }
    Ok(pointer)
}

fn schema_fragment<'a>(root: &'a Value, pointer: &str) -> Result<&'a Value, String> {
    let fragment = root.pointer(pointer)
        .ok_or_else(|| format!("Missing schema fragment {pointer:?}."))?;
    if !fragment.is_object() && !fragment.is_boolean() {
        return Err("request.schemaPath must select an object or boolean schema.".into());
    }
    Ok(fragment)
}

fn request_fragment<'a>(request: &'a Value, root: &'a Value) -> Result<&'a Value, String> {
    match request.get("schemaNode") {
        Some(node) => Ok(node),
        None => schema_fragment(root, schema_pointer_for_request(request)?),
    }
}

pub fn execute_json(request: &Value) -> Result<Value, String> {
    execute_json_with_schema(request, None)
}

fn execute_json_with_schema(request: &Value, configured: Option<&RegisteredSchema>) -> Result<Value, String> {
    let operation = request.get("operation").and_then(Value::as_str)
        .ok_or_else(|| "Model request requires an operation name.".to_string())?;
    match operation {
        "validate_schema" => {
            let model = request.get("model").ok_or_else(|| "Model request requires model JSON.".to_string())?;
            let schema = operation_schema(request, configured)?;
            Ok(json!(schema::validate(model, &schema)))
        }
        "validate_json_schema" => {
            let value = request.get("value").ok_or_else(|| "Schema validation request requires JSON value.".to_string())?;
            let schema = operation_schema(request, configured)?;
            Ok(json!(schema::validate(value, &schema)))
        }
        "validate_json_schema_at" => {
            let value = request.get("value").ok_or("Schema validation request requires JSON value.")?;
            let root = schema_for_fragment_request(request, configured)?;
            let fragment = request_fragment(request, &root)?;
            Ok(json!(schema::validate_with_root(value, fragment, &root)))
        }
        "schema_resolve" | "schema_property" | "schema_item" => {
            let root = schema_for_fragment_request(request, configured)?;
            let fragment = request_fragment(request, &root)?;
            match operation {
                "schema_resolve" => navigation::resolve(fragment, &root),
                "schema_property" => {
                    let key = request.get("key").and_then(Value::as_str)
                        .ok_or("Schema property navigation requires a string request.key.")?;
                    Ok(navigation::property(fragment, &root, request.get("value"), key)?.unwrap_or(Value::Null))
                }
                _ => {
                    let index = request.get("index").and_then(Value::as_u64)
                        .and_then(|index| usize::try_from(index).ok())
                        .ok_or("Schema item navigation requires a nonnegative integer request.index.")?;
                    Ok(navigation::item(fragment, &root, request.get("value"), index)?.unwrap_or(Value::Null))
                }
            }
        }
        "schema_at_path" => {
            let model = request.get("model").ok_or("Schema navigation requires request.model.")?;
            let path = request.get("path").and_then(Value::as_array)
                .ok_or("Schema navigation requires an array request.path.")?;
            let resolve_variant = match request.get("resolveVariant") {
                None => true,
                Some(Value::Bool(value)) => *value,
                _ => return Err("request.resolveVariant must be a boolean.".into()),
            };
            let root = operation_schema(request, configured)?;
            Ok(navigation::at(model, &root, path, resolve_variant)?.unwrap_or(Value::Null))
        }
        "validate_rules" => {
            let model = request.get("model").ok_or("Rule validation requires request.model.")?;
            if request.get("schema").is_none() {
                let configured = configured.ok_or("Rule validation requires request.schema or a registered schemaHandle.")?;
                let external_documents = &configured.rule_context().documents()[1..];
                let context = request.get("context").cloned().unwrap_or_else(|| json!({}));
                return Ok(json!(rules::validate(model, configured.rule_context().root(), external_documents, &context)?));
            }
            let source = request.get("schema").ok_or("Rule validation requires request.schema.")?;
            let entrypoints = validation_entrypoints(source)?;
            let root = schema_for_request_with_entrypoints(request, entrypoints)?;
            let documents = request.get("documents").and_then(Value::as_array).cloned().unwrap_or_default();
            let context = request.get("context").cloned().unwrap_or_else(|| json!({}));
            Ok(json!(rules::validate(model, &root, &documents, &context)?))
        }
        "validate_model" => {
            let model = request.get("model").ok_or("Model validation requires request.model.")?;
            if request.get("schema").is_none() {
                let configured = configured.ok_or("Model validation requires request.schema or a registered schemaHandle.")?;
                let structure_errors = schema::validate(model, configured.bundled());
                let errors = if structure_errors.is_empty() {
                    if configured.source().get("x-fullmeta-rules").is_some() {
                        let context = request.get("context").cloned().unwrap_or_else(|| json!({}));
                        rules::validate(
                            model,
                            configured.rule_context().root(),
                            &configured.rule_context().documents()[1..],
                            &context,
                        )?
                    } else { Vec::new() }
                } else { structure_errors.clone() };
                return Ok(json!({
                    "valid": errors.is_empty(),
                    "structureErrors": structure_errors,
                    "errors": errors,
                }));
            }
            let source = request.get("schema").ok_or("Model validation requires request.schema.")?;
            let root = schema_for_request_with_entrypoints(request, validation_entrypoints(source)?)?;
            let documents = request.get("documents").and_then(Value::as_array).cloned().unwrap_or_default();
            let structure_errors = schema::validate(model, &root);
            let errors = if structure_errors.is_empty() {
                if source.get("x-fullmeta-rules").is_some() {
                    let context = request.get("context").cloned().unwrap_or_else(|| json!({}));
                    rules::validate(model, &root, &documents, &context)?
                } else { Vec::new() }
            } else { structure_errors.clone() };
            Ok(json!({
                "valid": errors.is_empty(),
                "structureErrors": structure_errors,
                "errors": errors,
            }))
        }
        "bind_runtime_policy" => {
            let model = request.get("model").ok_or("Runtime policy binding requires request.model.")?;
            let context = request.get("context").ok_or("Runtime policy binding requires request.context.")?;
            let declaration = request.get("declaration").ok_or("Runtime policy binding requires request.declaration.")?;
            let root = operation_schema(request, configured)?;
            runtime_expressions::bind_policy(model, &root, context, declaration)
        }
        "study_result_csv_columns" => Err("Result columns are method data; obtain them from the calling method.".into()),
        "transaction" => match configured {
            Some(schema) if request.get("schema").is_none() => transactions::execute_with_schema(request, schema.bundled()),
            _ => transactions::execute(request),
        },
        "validated_transaction" => match configured {
            Some(schema) if request.get("schema").is_none() => transactions::execute_validated_with_schema(request, schema.bundled()),
            _ => transactions::execute_validated(request),
        },
        _ => public_api::execute(operation, request),
    }
}

fn operation_schema<'a>(request: &'a Value, configured: Option<&'a RegisteredSchema>) -> Result<Cow<'a, Value>, String> {
    if request.get("schema").is_some() { return schema_for_request(request); }
    if let Some(configured) = configured { return Ok(Cow::Borrowed(configured.bundled())); }
    schema_for_request(request)
}

fn schema_for_fragment_request<'a>(request: &'a Value, configured: Option<&'a RegisteredSchema>) -> Result<Cow<'a, Value>, String> {
    if request.get("schema").is_none() {
        if let Some(configured) = configured { return Ok(Cow::Borrowed(configured.bundled())); }
    }
    let entrypoints = if let Some(node) = request.get("schemaNode") {
        if request.get("schemaPath").is_some() {
            return Err("Specify either request.schemaNode or request.schemaPath, not both.".into());
        }
        if !node.is_object() && !node.is_boolean() {
            return Err("request.schemaNode must be an object or boolean schema bound to request.schema.".into());
        }
        Vec::new()
    } else {
        vec![schema_pointer_for_request(request)?.to_string()]
    };
    schema_for_request_with_entrypoints(request, entrypoints)
}

fn validation_entrypoints(schema: &Value) -> Result<Vec<String>, String> {
    schema.pointer("/x-fullmeta-rules/entrypoints").and_then(Value::as_array)
        .map(|items| items.iter().map(|item| item.as_str().map(str::to_string)
            .ok_or_else(|| "Validation entrypoints must be JSON Pointer strings.".to_string())).collect::<Result<Vec<_>, _>>())
        .transpose().map(Option::unwrap_or_default)
}

#[cfg(any(target_arch = "wasm32", any(target_os = "windows", target_os = "linux")))]
mod wasm_abi {
    use super::{execute_json_with_schema, RegisteredSchema};
    use serde_json::{json, Value};
    use std::cell::RefCell;
    use std::collections::HashMap;

    thread_local! {
        static OUTPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
        static SCHEMAS: RefCell<HashMap<String, RegisteredSchema>> = RefCell::new(HashMap::new());
    }

    fn execute_registered_request(request: &Value) -> Result<Value, String> {
        match request.get("operation").and_then(Value::as_str) {
            Some("configure_schema") => {
                let handle = request.get("schemaHandle").and_then(Value::as_str)
                    .filter(|handle| !handle.trim().is_empty())
                    .ok_or("Schema registration requires a nonempty request.schemaHandle.")?;
                let schema = RegisteredSchema::from_request(request)?;
                SCHEMAS.with_borrow_mut(|schemas| { schemas.insert(handle.to_string(), schema); });
                Ok(json!({ "schemaHandle": handle }))
            }
            Some("release_schema") => {
                let handle = request.get("schemaHandle").and_then(Value::as_str)
                    .ok_or("Schema release requires request.schemaHandle.")?;
                SCHEMAS.with_borrow_mut(|schemas| { schemas.remove(handle); });
                Ok(json!(true))
            }
            _ => SCHEMAS.with_borrow(|schemas| {
                let configured = match request.get("schemaHandle").and_then(Value::as_str) {
                    Some(handle) => Some(schemas.get(handle)
                        .ok_or_else(|| format!("The registered schema handle {handle:?} is no longer available."))?),
                    None => None,
                };
                execute_json_with_schema(request, configured)
            }),
        }
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn model_alloc(length: usize) -> *mut u8 {
        let mut bytes = vec![0_u8; length].into_boxed_slice();
        let pointer = bytes.as_mut_ptr();
        std::mem::forget(bytes);
        pointer
    }

    #[unsafe(no_mangle)]
    pub unsafe extern "C" fn model_dealloc(pointer: *mut u8, length: usize) {
        if !pointer.is_null() {
            let slice = std::ptr::slice_from_raw_parts_mut(pointer, length);
            drop(unsafe { Box::from_raw(slice) });
        }
    }

    #[unsafe(no_mangle)]
    pub unsafe extern "C" fn model_execute(pointer: *const u8, length: usize) {
        let response = if pointer.is_null() {
            json!({ "ok": false, "error": "Model request buffer is null." })
        } else {
            let bytes = unsafe { std::slice::from_raw_parts(pointer, length) };
            match serde_json::from_slice::<Value>(bytes) {
                Ok(request) => match execute_registered_request(&request) {
                    Ok(value) => json!({ "ok": true, "value": value }),
                    Err(error) => json!({ "ok": false, "error": error }),
                },
                Err(error) => json!({ "ok": false, "error": format!("Invalid model request JSON: {error}") }),
            }
        };
        let bytes = serde_json::to_vec(&response).unwrap_or_else(|error| {
            format!("{{\"ok\":false,\"error\":{}}}", serde_json::to_string(&error.to_string()).unwrap_or_else(|_| "\"serialization failed\"".to_string())).into_bytes()
        });
        OUTPUT.with(|output| *output.borrow_mut() = bytes);
    }

    /// A scalar symbol and its five SI dimension exponents at the C boundary.
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    #[repr(C)]
    pub struct ModelSymbolValue {
        pub value: f64,
        pub dimension: [f64; 5],
    }

    #[cfg(any(target_os = "windows", target_os = "linux"))]
    #[repr(C)]
    pub struct ModelComplexValue {
        pub re: f64,
        pub im: f64,
    }

    /// The callback returns 1 if found, 0 if missing, or another value on error.
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    pub type ModelSymbolLookup = unsafe extern "C" fn(
        context: *mut std::ffi::c_void,
        name: *const u8,
        name_length: usize,
        value: *mut ModelSymbolValue,
    ) -> i32;

    /// Evaluates an existing thread-local compiled quantity without JSON symbols.
    /// See model-native.h for the pointer, callback, and error contracts.
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    #[unsafe(no_mangle)]
    pub unsafe extern "C" fn model_evaluate_compiled_complex_with(
        handle: u64,
        path_pointer: *const u8,
        path_length: usize,
        callback: Option<ModelSymbolLookup>,
        context: *mut std::ffi::c_void,
        result: *mut ModelComplexValue,
    ) -> i32 {
        fn failure(message: String) -> i32 {
            let response = json!({"ok": false, "error": message});
            OUTPUT.with(|output| *output.borrow_mut() = serde_json::to_vec(&response).expect("error JSON is serializable"));
            0
        }
        if result.is_null() { return failure("Complex result pointer is null.".into()); }
        let Some(callback) = callback else { return failure("Symbol lookup callback is null.".into()); };
        if path_length > isize::MAX as usize || (path_pointer.is_null() && path_length != 0) {
            return failure("Complex evaluation path buffer is invalid.".into());
        }
        let bytes = if path_length == 0 { &[][..] } else { unsafe { std::slice::from_raw_parts(path_pointer, path_length) } };
        let path = match std::str::from_utf8(bytes) {
            Ok(path) => path,
            Err(error) => return failure(format!("Complex evaluation path is not UTF-8: {error}")),
        };
        let invalid_callback = std::cell::Cell::new(false);
        let evaluated = super::public_api::evaluate_compiled_complex_with(handle, path, |name| {
            let mut symbol = ModelSymbolValue { value: 0.0, dimension: [0.0; 5] };
            match unsafe { callback(context, name.as_ptr(), name.len(), &mut symbol) } {
                1 => Some((symbol.value, symbol.dimension)),
                0 => None,
                _ => { invalid_callback.set(true); None }
            }
        });
        if invalid_callback.get() { return failure("Symbol lookup callback failed.".into()); }
        match evaluated {
            Ok(value) => {
                unsafe { result.write(ModelComplexValue { re: value.re, im: value.im }); }
                1
            }
            Err(error) => failure(error),
        }
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn model_output_pointer() -> *const u8 {
        OUTPUT.with(|output| output.borrow().as_ptr())
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn model_output_length() -> usize {
        OUTPUT.with(|output| output.borrow().len())
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn model_clear_output() {
        OUTPUT.with(|output| output.borrow_mut().clear());
    }

    #[cfg(all(test, any(target_os = "windows", target_os = "linux")))]
    mod native_callback_tests {
        use super::*;
        use std::ffi::c_void;

        struct Symbols { phase: f64, dimension: [f64; 5], mode: i32, release: Option<u64> }

        unsafe extern "C" fn lookup(context: *mut c_void, name: *const u8, length: usize, out: *mut ModelSymbolValue) -> i32 {
            let symbols = unsafe { &mut *context.cast::<Symbols>() };
            if let Some(handle) = symbols.release.take() {
                let request = format!("{{\"operation\":\"release_compiled_complex_quantity\",\"handle\":{handle}}}");
                unsafe { model_execute(request.as_ptr(), request.len()); }
            }
            if symbols.mode != 1 { return symbols.mode; }
            if unsafe { std::slice::from_raw_parts(name, length) } != b"phase" { return 0; }
            unsafe { out.write(ModelSymbolValue { value: symbols.phase, dimension: symbols.dimension }); }
            1
        }

        fn json_call(value: Value) -> Value {
            let bytes = serde_json::to_vec(&value).unwrap();
            unsafe { model_execute(bytes.as_ptr(), bytes.len()); }
            OUTPUT.with(|output| serde_json::from_slice(&output.borrow()).unwrap())
        }

        fn create() -> u64 {
            json_call(json!({"operation":"compile_complex_quantity",
                "quantity":{"expression":"exp(-j*phase)","unit":"1"},
                "policy":{"dimensionTolerance":1e-10,"imaginarySymbol":"j","allowedFunctions":["exp"],"complexFunctions":["exp"]},
                "path":"signal"}))["value"].as_u64().unwrap()
        }
        fn evaluate(handle: u64, symbols: &mut Symbols) -> (i32, ModelComplexValue) {
            let mut output = ModelComplexValue { re: 123.0, im: 456.0 };
            let status = unsafe { model_evaluate_compiled_complex_with(handle, b"sample".as_ptr(), 6,
                Some(lookup), (symbols as *mut Symbols).cast(), &mut output) };
            (status, output)
        }
        fn error() -> String {
            OUTPUT.with(|output| serde_json::from_slice::<Value>(&output.borrow()).unwrap()["error"].as_str().unwrap().to_string())
        }

        #[test]
        fn callback_matches_typed_rust_evaluation_and_preserves_errors() {
            let handle = create();
            let mut symbols = Symbols { phase: 0.0, dimension: [0.0; 5], mode: 1, release: None };
            let direct = crate::semantic_quantities::CompiledComplexQuantity::compile(
                &json!({"expression":"exp(-j*phase)","unit":"1"}),
                &json!({"dimensionTolerance":1e-10,"imaginarySymbol":"j","allowedFunctions":["exp"],"complexFunctions":["exp"]}), "signal").unwrap();
            for phase in [0.0, std::f64::consts::FRAC_PI_2, -0.7] {
                symbols.phase = phase;
                let expected = direct.evaluate_with(|name| (name == "phase").then_some((phase, [0.0; 5])), "sample").unwrap();
                let (status, actual) = evaluate(handle, &mut symbols);
                assert_eq!(status, 1);
                assert_eq!(actual.re, expected.re);
                assert_eq!(actual.im, expected.im);
            }
            symbols.mode = 0;
            let expected = direct.evaluate_with(|_| None, "sample").unwrap_err();
            let (status, unchanged) = evaluate(handle, &mut symbols);
            assert_eq!(status, 0);
            assert_eq!(error(), expected);
            assert_eq!((unchanged.re, unchanged.im), (123.0, 456.0));
            symbols.mode = 1;
            symbols.dimension = [1.0, 0.0, 0.0, 0.0, 0.0];
            let expected = direct.evaluate_with(|_| Some((symbols.phase, symbols.dimension)), "sample").unwrap_err();
            assert_eq!(evaluate(handle, &mut symbols).0, 0);
            assert_eq!(error(), expected);
            symbols.mode = 3;
            assert_eq!(evaluate(handle, &mut symbols).0, 0);
            assert_eq!(error(), "Symbol lookup callback failed.");
            assert_eq!(evaluate(999_999, &mut symbols).0, 0);
            assert!(error().contains("Unknown or released"));
            let status = unsafe { model_evaluate_compiled_complex_with(handle, std::ptr::null(), 0, None,
                std::ptr::null_mut(), &mut ModelComplexValue { re: 0.0, im: 0.0 }) };
            assert_eq!(status, 0);
            assert!(error().contains("callback is null"));
            assert!(json_call(json!({"operation":"release_compiled_complex_quantity","handle":handle}))["ok"].as_bool().unwrap());
            assert_eq!(evaluate(handle, &mut symbols).0, 0);
        }

        #[test]
        fn callback_may_release_the_handle_while_evaluating() {
            let handle = create();
            let mut symbols = Symbols { phase: 0.0, dimension: [0.0; 5], mode: 1, release: Some(handle) };
            assert_eq!(evaluate(handle, &mut symbols).0, 1);
            assert_eq!(evaluate(handle, &mut symbols).0, 0);
            assert!(error().contains("Unknown or released"));
        }

        #[test]
        fn compiled_handles_are_thread_local() {
            let handle = create();
            let result = std::thread::spawn(move || {
                let mut symbols = Symbols { phase: 0.0, dimension: [0.0; 5], mode: 1, release: None };
                let status = evaluate(handle, &mut symbols).0;
                (status, error())
            }).join().unwrap();
            assert_eq!(result.0, 0);
            assert!(result.1.contains("Unknown or released"));
            assert!(json_call(json!({"operation":"release_compiled_complex_quantity","handle":handle}))["ok"].as_bool().unwrap());
        }
    }
}

//! Explicit declaration-driven argument decoding.
//!
//! Callers supply the argument vector, option/mode descriptions and logical
//! schema. This decoder knows no command names or application layout.
use serde::Serialize;
use serde_json::{Map, Value, json};
use std::collections::HashMap;

type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Debug, Serialize)]
pub struct DecodedArgs {
    pub arguments: Vec<String>,
    pub globals: Map<String, Value>,
    pub mode: String,
    pub values: Map<String, Value>,
    pub help: bool,
    pub empty: bool,
}

fn array<'a>(value: &'a Value, key: &str) -> Result<&'a [Value]> {
    value.get(key).and_then(Value::as_array).map(Vec::as_slice)
        .ok_or_else(|| format!("Argument declaration requires array {key:?}."))
}

fn text<'a>(value: &'a Value, key: &str) -> Result<&'a str> {
    value.get(key).and_then(Value::as_str)
        .ok_or_else(|| format!("Argument declaration requires string {key:?}."))
}

fn message(declaration: &Value, key: &str, fallback: String, token: &str) -> String {
    declaration.get(key).and_then(Value::as_str)
        .map(|message| message.replace("{token}", token)).unwrap_or(fallback)
}

fn matches_name(declaration: &Value, name: &str) -> Result<bool> {
    for candidate in array(declaration, "names")? {
        if candidate.as_str().ok_or("Argument names must contain strings.")? == name { return Ok(true); }
    }
    Ok(false)
}

fn named<'a>(declarations: &'a [Value], name: &str) -> Result<Option<&'a Value>> {
    for declaration in declarations {
        if matches_name(declaration, name)? { return Ok(Some(declaration)); }
    }
    Ok(None)
}

fn schema_errors(value: &Value, declaration: &Value, key: &str, root: &Value) -> Vec<String> {
    declaration.get(key).map(|schema| crate::schema::validate_with_root(value, schema, root)).unwrap_or_default()
}

/// Normalize one declared string value and apply its supplied schema predicate.
pub fn string_value(input: &str, declaration: &Value, schema: &Value) -> Result<String> {
    let mut value = input.to_string();
    if let Some(operations) = declaration.get("normalize") {
        for operation in operations.as_array().ok_or("String normalization must be an array.")? {
            match text(operation, "op")? {
                "trim" => value = value.trim().to_string(),
                "replace" => value = value.replace(text(operation, "from")?, text(operation, "to")?),
                "stripPrefix" => value = value.strip_prefix(text(operation, "value")?).unwrap_or(&value).to_string(),
                operation => return Err(format!("Unknown argument string normalization {operation:?}.")),
            }
        }
    }
    let errors = schema_errors(&json!(value), declaration, "valueSchema", schema);
    if errors.is_empty() { Ok(value) }
    else { Err(message(declaration, "valueError", errors.join("\n"), input)) }
}

fn option(arguments: &[String], index: &mut usize, declaration: &Value,
    values: &mut Map<String, Value>, counts: &mut HashMap<String, usize>, schema: &Value) -> Result<()> {
    let token = &arguments[*index];
    let key = text(declaration, "key")?;
    let count = counts.entry(key.to_string()).or_default();
    *count += 1;
    if let Some(maximum) = declaration.get("maximumOccurrences") {
        let maximum = maximum.as_u64().ok_or("maximumOccurrences must be a nonnegative integer.")?;
        if *count as u64 > maximum {
            return Err(message(declaration, "repeatError", format!("Argument {token:?} occurs too many times."), token));
        }
    }
    let arity = declaration.get("arity").and_then(Value::as_u64)
        .ok_or("Every option requires a nonnegative integer arity.")?;
    let value = match arity {
        0 => declaration.get("flagValue").cloned().unwrap_or(json!(true)),
        1 => {
            *index += 1;
            let value = arguments.get(*index).ok_or_else(|| message(declaration, "valueError", format!("Argument {token:?} requires a value."), token))?;
            Value::String(string_value(value, declaration, schema)?)
        },
        _ => return Err("The argument decoder supports option arity zero or one.".into()),
    };
    // Repeated options without a declared occurrence limit retain their last
    // value, while the original forwarding vector preserves every occurrence.
    values.insert(key.to_string(), value);
    Ok(())
}

/// Decode global options first, preserve the remaining forwarding vector, then
/// select a named mode or the explicitly declared fallback mode.
pub fn decode(arguments: &[String], declaration: &Value, schema: &Value) -> Result<DecodedArgs> {
    let mut decoded = DecodedArgs {
        arguments:Vec::new(), globals:Map::new(), mode:String::new(),
        values:Map::new(), help:false, empty:false,
    };
    let globals = array(declaration, "globals")?;
    let mut global_counts = HashMap::new();
    let mut index = 0;
    while index < arguments.len() {
        if let Some(global) = named(globals, &arguments[index])? {
            option(arguments, &mut index, global, &mut decoded.globals, &mut global_counts, schema)?;
        } else { decoded.arguments.push(arguments[index].clone()); }
        index += 1;
    }
    decoded.empty = decoded.arguments.is_empty();
    let help = declaration.get("help").ok_or("Argument declaration requires help settings.")?;
    let help_names = array(help, "names")?;
    decoded.help = decoded.empty || decoded.arguments.iter().any(|argument| help_names.iter().any(|name| name.as_str() == Some(argument)));
    if decoded.help { return Ok(decoded); }

    let modes = array(declaration, "modes")?;
    let selected = named(modes, &decoded.arguments[0])?;
    let mode = selected.or_else(|| declaration.get("fallback"))
        .ok_or_else(|| format!("No argument mode accepts {:?}.", decoded.arguments[0]))?;
    decoded.mode = text(mode, "id")?.to_string();
    let errors = schema_errors(&json!(decoded.arguments), mode, "argumentsSchema", schema);
    if !errors.is_empty() {
        return Err(message(mode, "argumentError", errors.join("\n"), &decoded.arguments[0]));
    }
    if let Some(captures) = mode.get("captures") {
        for capture in captures.as_array().ok_or("Argument captures must be an array.")? {
            let index = capture.get("index").and_then(Value::as_u64)
                .and_then(|index| usize::try_from(index).ok()).ok_or("Argument captures require an index.")?;
            if let Some(value) = decoded.arguments.get(index) {
                decoded.values.insert(text(capture,"key")?.to_string(), json!(string_value(value,capture,schema)?));
            }
        }
    }
    if let Some(options) = mode.get("options") {
        let options = options.as_array().ok_or("Mode options must be an array.")?;
        let mut counts = HashMap::new();
        let mut index = mode.get("optionsStart").and_then(Value::as_u64)
            .and_then(|index| usize::try_from(index).ok()).ok_or("A mode with options requires optionsStart.")?;
        while index < decoded.arguments.len() {
            let token = &decoded.arguments[index];
            let descriptor = named(options, token)?.ok_or_else(|| message(mode,"unknownOptionError",format!("Unknown argument {token:?}."),token))?;
            option(&decoded.arguments, &mut index, descriptor, &mut decoded.values, &mut counts, schema)?;
            index += 1;
        }
    }
    let errors = schema_errors(&Value::Object(decoded.values.clone()), mode, "valuesSchema", schema);
    if !errors.is_empty() {
        return Err(message(mode, "combinationError", errors.join("\n"), &decoded.arguments[0]));
    }
    Ok(decoded)
}

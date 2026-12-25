//! Application-neutral data selectors and relation expressions for schema rules.
//!
//! Callers supply the model, logical schema, optional context and local bindings.
//! Source names, paths, catalogs, numeric bounds and policy are schema data.
use serde_json::{Map, Value, json};

const MAX_QUERY_VALUES: usize = 1_000_000;
const MAX_QUERY_DEPTH: usize = 128;

#[derive(Clone, Debug)]
pub(crate) struct Selection {
    pub value: Value,
    pub path: Vec<Value>,
}

pub(crate) fn evaluate(model: &Value, schema: &Value, context: &Value,
    vars: &Map<String, Value>, expression: &Value) -> Result<Value, String> {
    eval(model, schema, context, vars, expression, 0)
}

pub(crate) fn select(model: &Value, schema: &Value, context: &Value,
    vars: &Map<String, Value>, query: &Value) -> Result<Vec<Selection>, String> {
    select_inner(model, schema, context, vars, query, 0)
}

fn required<'a>(object: &'a Value, key: &str) -> Result<&'a Value, String> {
    object.get(key).ok_or_else(|| format!("Rule expression requires {key:?}."))
}

fn boolean(value: Value) -> Result<bool, String> {
    value.as_bool().ok_or_else(|| "A rule predicate must evaluate to a boolean.".into())
}

fn numeric(value: &Value) -> Result<f64, String> {
    value.as_f64().filter(|value| value.is_finite())
        .ok_or_else(|| "A numeric rule operand must be a finite number.".into())
}

fn list(value: Value) -> Result<Vec<Value>, String> {
    match value {
        Value::Null => Ok(Vec::new()),
        Value::Array(values) => Ok(values),
        _ => Err("A collection rule operand must be an array.".into()),
    }
}

fn equal(left: &Value, right: &Value) -> bool {
    match (left, right) {
        (Value::Number(left), Value::Number(right)) => left.as_f64() == right.as_f64(),
        (Value::Array(left), Value::Array(right)) => left.len() == right.len()
            && left.iter().zip(right).all(|(left, right)| equal(left, right)),
        (Value::Object(left), Value::Object(right)) => left.len() == right.len()
            && left.iter().all(|(key, value)| right.get(key).is_some_and(|other| equal(value, other))),
        _ => left == right,
    }
}

#[derive(Clone)]
enum Part { Key(String), Index(usize), Wildcard }

fn path_parts(model: &Value, schema: &Value, context: &Value, vars: &Map<String, Value>,
    path: &Value, depth: usize) -> Result<Vec<Part>, String> {
    match path {
        Value::Null => Ok(Vec::new()),
        Value::String(pointer) => {
            if pointer.is_empty() { return Ok(Vec::new()); }
            if !pointer.starts_with('/') { return Err("A rule source path must be a JSON Pointer or an array of keys/indexes.".into()); }
            pointer.split('/').skip(1).map(|part| {
                let part = part.replace("~1", "/").replace("~0", "~");
                Ok(if part == "*" { Part::Wildcard } else { Part::Key(part) })
            }).collect()
        },
        Value::Array(parts) => parts.iter().map(|part| {
            let part = if part.is_object() {
                eval(model, schema, context, vars, part.get("value").unwrap_or(part), depth + 1)?
            } else { part.clone() };
            if let Some(key) = part.as_str() {
                Ok(if key == "*" { Part::Wildcard } else { Part::Key(key.to_string()) })
            } else if let Some(index) = part.as_u64() {
                usize::try_from(index).map(Part::Index).map_err(|_| "Rule path index is too large.".into())
            } else { Err("Rule path entries must evaluate to keys or nonnegative indexes.".into()) }
        }).collect(),
        Value::Object(_) => {
            let path = eval(model, schema, context, vars, path, depth + 1)?;
            path_parts(model, schema, context, vars, &path, depth + 1)
        },
        _ => Err("A rule source path must evaluate to a JSON Pointer or path array.".into()),
    }
}

fn extend_path(path: &[Value], part: Value) -> Vec<Value> {
    let mut path = path.to_vec();
    path.push(part);
    path
}

fn follow(source: &Value, parts: &[Part]) -> Result<Vec<Selection>, String> {
    // Traverse by reference and copy only final selected values. Schema roots
    // may contain large declarative programs that must not be cloned per get.
    let mut values = vec![(source, Vec::<Value>::new())];
    for part in parts {
        let mut next = Vec::new();
        for (selected, selected_path) in values {
            match part {
                Part::Wildcard => match selected {
                    Value::Array(items) => for (index, item) in items.iter().enumerate() {
                        next.push((item, extend_path(&selected_path, json!(index))));
                    },
                    Value::Object(items) => for (key, item) in items {
                        next.push((item, extend_path(&selected_path, json!(key))));
                    },
                    Value::Null => {},
                    _ => return Err("Rule wildcard navigation requires an array or object.".into()),
                },
                Part::Key(key) => {
                    let child = if let Some(object) = selected.as_object() {
                        object.get(key).map(|value| (value, json!(key)))
                    } else if let Some(array) = selected.as_array() {
                        key.parse::<usize>().ok().and_then(|index| array.get(index).map(|value| (value, json!(index))))
                    } else { None };
                    if let Some((value, key)) = child {
                        next.push((value, extend_path(&selected_path, key)));
                    }
                },
                Part::Index(index) => {
                    let child = if let Some(object) = selected.as_object() {
                        object.get(&index.to_string()).map(|value| (value, json!(index.to_string())))
                    } else { selected.get(*index).map(|value| (value, json!(index))) };
                    if let Some((value, key)) = child {
                        next.push((value, extend_path(&selected_path, key)));
                    }
                },
            }
        }
        if next.len() > MAX_QUERY_VALUES { return Err("Rule selector exceeded its value limit.".into()); }
        values = next;
    }
    Ok(values.into_iter().map(|(value, path)| Selection { value: value.clone(), path }).collect())
}

fn source<'a>(model: &'a Value, schema: &'a Value, context: &'a Value,
    vars: &'a Map<String, Value>, query: &Value) -> Result<&'a Value, String> {
    if let Some(name) = query.get("from").and_then(Value::as_str) {
        return match name {
            "root" | "model" => Ok(model),
            "schema" => Ok(schema),
            "context" => Ok(context),
            _ => vars.get(name).ok_or_else(|| format!("Rule source binding {name:?} is not defined.")),
        };
    }
    if let Some(name) = query.get("var").and_then(Value::as_str) {
        return match name {
            "root" | "model" => Ok(model), "schema" => Ok(schema), "context" => Ok(context),
            _ => vars.get(name).ok_or_else(|| format!("Rule binding {name:?} is not defined.")),
        };
    }
    if query.get("model").is_some() { return Ok(model); }
    if query.get("schema").is_some() { return Ok(schema); }
    if query.get("context").is_some() { return Ok(context); }
    Err("Rule selector requires from, var, model, schema or context.".into())
}

fn select_inner(model: &Value, schema: &Value, context: &Value, vars: &Map<String, Value>,
    query: &Value, depth: usize) -> Result<Vec<Selection>, String> {
    if depth > MAX_QUERY_DEPTH { return Err("Rule selector exceeded its nesting limit.".into()); }
    if !query.is_object() { return Err("A rule selector must be an object.".into()); }
    if let Some(condition) = query.get("when") {
        if !boolean(eval(model, schema, context, vars, condition, depth + 1)?)? { return Ok(Vec::new()); }
    }
    let source = source(model, schema, context, vars, query)?;
    let path = query.get("path").or_else(|| query.get("model"))
        .or_else(|| query.get("schema")).or_else(|| query.get("context")).unwrap_or(&Value::Null);
    let parts = path_parts(model, schema, context, vars, path, depth + 1)?;
    let mut selections = follow(source, &parts)?;
    if let Some(predicate) = query.get("where") {
        let binding = query.get("as").and_then(Value::as_str).unwrap_or("item");
        let mut filtered = Vec::new();
        let mut local = vars.clone();
        for (index, selected) in selections.into_iter().enumerate() {
            local.insert(binding.to_string(), selected.value.clone());
            local.insert("item".into(), selected.value.clone());
            local.insert("index".into(), json!(index));
            local.insert("key".into(), selected.path.last().cloned().unwrap_or(Value::Null));
            if boolean(eval(model, schema, context, &local, predicate, depth + 1)?)? { filtered.push(selected); }
        }
        selections = filtered;
    }
    if let Some(base) = query.get("basePath") {
        let base = eval(model, schema, context, vars, base, depth + 1)?;
        let base = base.as_array().ok_or("Rule basePath must evaluate to a path array.")?;
        for selected in &mut selections {
            let mut path = base.clone();
            path.extend(selected.path.iter().cloned());
            selected.path = path;
        }
    }
    if query.get("first").and_then(Value::as_bool) == Some(true) { selections.truncate(1); }
    Ok(selections)
}

fn eval(model: &Value, schema: &Value, context: &Value, vars: &Map<String, Value>,
    expression: &Value, depth: usize) -> Result<Value, String> {
    if depth > MAX_QUERY_DEPTH { return Err("Rule expression exceeded its nesting limit.".into()); }
    let Some(object) = expression.as_object() else {
        return if let Some(items) = expression.as_array() {
            items.iter().map(|item| eval(model, schema, context, vars, item, depth + 1)).collect::<Result<Vec<_>, _>>().map(Value::Array)
        } else { Ok(expression.clone()) };
    };
    if let Some(literal) = object.get("literal") { return Ok(literal.clone()); }
    if let Some(fields) = object.get("object") {
        let fields = fields.as_object().ok_or("Rule object constructor requires an object.")?;
        return fields.iter().map(|(key, value)| Ok((key.clone(), eval(model, schema, context, vars, value, depth + 1)?)))
            .collect::<Result<Map<_, _>, String>>().map(Value::Object);
    }
    if let Some(items) = object.get("array") {
        let items = items.as_array().ok_or("Rule array constructor requires an array.")?;
        return items.iter().map(|item| eval(model, schema, context, vars, item, depth + 1)).collect::<Result<Vec<_>, _>>().map(Value::Array);
    }
    if let Some(operation) = object.get("op") {
        let operation = operation.as_str().ok_or("Rule op must be a string.")?;
        return operation_value(model, schema, context, vars, expression, operation, depth + 1);
    }
    if ["from", "var", "model", "schema", "context"].iter().any(|key| object.contains_key(*key)) {
        let selected = select_inner(model, schema, context, vars, expression, depth + 1)?;
        let explicit_query = expression.get("from").is_some();
        let path = expression.get("path").or_else(|| expression.get("model"))
            .or_else(|| expression.get("schema")).or_else(|| expression.get("context")).unwrap_or(&Value::Null);
        let wildcard = path_parts(model, schema, context, vars, path, depth + 1)?.iter().any(|part| matches!(part, Part::Wildcard));
        if expression.get("first").and_then(Value::as_bool) == Some(true) { return Ok(selected.into_iter().next().map(|value| value.value).unwrap_or(Value::Null)); }
        if explicit_query || wildcard { return Ok(Value::Array(selected.into_iter().map(|value| value.value).collect())); }
        return Ok(selected.into_iter().next().map(|value| value.value).unwrap_or(Value::Null));
    }
    // JSON Schema fragments and other plain objects are data. Use the explicit
    // object constructor when object members themselves are expressions.
    Ok(expression.clone())
}

fn operation_value(model: &Value, schema: &Value, context: &Value, vars: &Map<String, Value>,
    rule: &Value, operation: &str, depth: usize) -> Result<Value, String> {
    let args = rule.get("args").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
    let arg = |index: usize| -> Result<Value, String> {
        eval(model, schema, context, vars, args.get(index).ok_or_else(|| format!("Rule operation {operation:?} requires argument {}.", index + 1))?, depth + 1)
    };
    match operation {
        "choose" => {
            let condition = rule.get("when").or_else(|| args.first()).ok_or("Rule choose requires a condition.")?;
            let selected = if boolean(eval(model, schema, context, vars, condition, depth + 1)?)? {
                rule.get("then").or_else(|| args.get(1))
            } else { rule.get("else").or_else(|| args.get(2)) };
            eval(model, schema, context, vars, selected.ok_or("Rule choose requires both alternatives.")?, depth + 1)
        },
        "coalesce" => {
            for item in args {
                let value = eval(model, schema, context, vars, item, depth + 1)?;
                if !value.is_null() { return Ok(value); }
            }
            Ok(Value::Null)
        },
        "all" | "any" => {
            for item in args {
                let value = eval(model, schema, context, vars, item, depth + 1)?;
                let values = if let Value::Array(values) = value { values } else { vec![value] };
                for value in values {
                    let value = boolean(value)?;
                    if operation == "all" && !value { return Ok(json!(false)); }
                    if operation == "any" && value { return Ok(json!(true)); }
                }
            }
            Ok(json!(operation == "all"))
        },
        "not" => Ok(json!(!boolean(arg(0)?)?)),
        "eq" => Ok(json!(equal(&arg(0)?, &arg(1)?))),
        "ne" => Ok(json!(!equal(&arg(0)?, &arg(1)?))),
        "lt" | "lte" | "gt" | "gte" => {
            let left = numeric(&arg(0)?)?;
            let right = numeric(&arg(1)?)?;
            Ok(json!(match operation { "lt" => left < right, "lte" => left <= right, "gt" => left > right, _ => left >= right }))
        },
        "isNull" => Ok(json!(arg(0)?.is_null())),
        "abs" => Ok(json!(numeric(&arg(0)?)?.abs())),
        "product" => {
            let mut product = 1u64;
            for value in list(arg(0)?)? {
                let value = value.as_u64().ok_or("Rule product requires nonnegative integer operands.")?;
                product = product.checked_mul(value).ok_or("Rule integer product overflowed.")?;
            }
            Ok(json!(product))
        },
        "productAtMost" => {
            let factors = list(arg(0)?)?;
            let maximum = arg(1)?.as_u64().ok_or("Rule productAtMost requires a nonnegative integer maximum.")?;
            let factors = factors.iter().map(|value| value.as_u64().ok_or("Rule productAtMost requires nonnegative integer factors."))
                .collect::<Result<Vec<_>, _>>()?;
            if factors.contains(&0) { return Ok(json!(true)); }
            let mut product = 1u64;
            for factor in factors {
                if product > maximum / factor { return Ok(json!(false)); }
                product *= factor;
            }
            Ok(json!(product <= maximum))
        },
        "has" => {
            let value = arg(0)?;
            let key = arg(1)?;
            let exists = if let Some(key) = key.as_str() { value.as_object().is_some_and(|value| value.contains_key(key)) }
                else if let Some(index) = key.as_u64().and_then(|index| usize::try_from(index).ok()) {
                    if let Some(value) = value.as_object() { value.contains_key(&index.to_string()) }
                    else { value.as_array().is_some_and(|value| index < value.len()) }
                }
                else { return Err("Rule has requires a string key or nonnegative index.".into()); };
            Ok(json!(exists))
        },
        "get" => {
            let value = if let Some(value) = rule.get("value") { eval(model, schema, context, vars, value, depth + 1)? } else { arg(0)? };
            let key = if let Some(key) = rule.get("key") { eval(model, schema, context, vars, key, depth + 1)? } else { arg(1)? };
            Ok(if let Some(key) = key.as_str() { value.get(key).cloned() }
                else if let Some(index) = key.as_u64().and_then(|index| usize::try_from(index).ok()) {
                    if let Some(value) = value.as_object() { value.get(&index.to_string()).cloned() }
                    else { value.get(index).cloned() }
                }
                else { return Err("Rule get requires a string key or nonnegative index.".into()); }.unwrap_or(Value::Null))
        },
        "descendants" => {
            let items = list(eval(model, schema, context, vars, required(rule, "items")?, depth + 1)?)?;
            let child_path = required(rule, "childrenPath")?;
            let parts = path_parts(model, schema, context, vars, child_path, depth + 1)?;
            if parts.is_empty() { return Err("Rule descendants requires a nonempty child path.".into()); }
            let mut pending: Vec<_> = items.into_iter().rev().map(|item| (item, 0usize)).collect();
            let mut result = Vec::new();
            while let Some((item, level)) = pending.pop() {
                if level > MAX_QUERY_DEPTH { return Err("Rule descendants exceeded its nesting limit.".into()); }
                for child in follow(&item, &parts)?.into_iter().rev() { pending.push((child.value, level + 1)); }
                result.push(item);
                if result.len() + pending.len() > MAX_QUERY_VALUES { return Err("Rule descendants exceeded its value limit.".into()); }
            }
            Ok(Value::Array(result))
        },
        "map" | "filter" | "lookup" => {
            let items = eval(model, schema, context, vars, required(rule, "items")?, depth + 1)?;
            let items = list(items)?;
            let binding = rule.get("as").and_then(Value::as_str).unwrap_or("item");
            let body = required(rule, if operation == "map" { "value" } else { "where" })?;
            let mut result = Vec::new();
            let mut local = vars.clone();
            for (index, item) in items.into_iter().enumerate() {
                local.insert(binding.to_string(), item.clone());
                local.insert("item".into(), item.clone());
                local.insert("index".into(), json!(index));
                let value = eval(model, schema, context, &local, body, depth + 1)?;
                if operation == "map" { result.push(value); }
                else if boolean(value)? {
                    if operation == "lookup" { return Ok(item); }
                    result.push(item);
                }
                if result.len() > MAX_QUERY_VALUES { return Err("Rule projection exceeded its value limit.".into()); }
            }
            if operation == "lookup" { Ok(Value::Null) } else { Ok(Value::Array(result)) }
        },
        "contains" => {
            let collection = arg(0)?;
            let value = arg(1)?;
            match collection {
                Value::Null => Ok(json!(false)),
                Value::Array(items) => Ok(json!(items.iter().any(|item| equal(item, &value)))),
                Value::Object(items) => Ok(json!(value.as_str().is_some_and(|key| items.contains_key(key)))),
                _ => Err("Rule contains requires an array or object.".into()),
            }
        },
        "subset" | "setEqual" => {
            let left = list(arg(0)?)?;
            let right = list(arg(1)?)?;
            let subset = left.iter().all(|item| right.iter().any(|other| equal(item, other)));
            Ok(json!(subset && (operation == "subset" || right.iter().all(|item| left.iter().any(|other| equal(item, other))))))
        },
        "unique" | "distinct" => {
            let items = list(arg(0)?)?;
            let mut result = Vec::new();
            for item in items {
                if result.iter().any(|prior| equal(prior, &item)) {
                    if operation == "unique" { return Ok(json!(false)); }
                } else { result.push(item); }
            }
            if operation == "unique" { Ok(json!(true)) } else { Ok(Value::Array(result)) }
        },
        "keys" | "values" | "entries" => {
            let value = arg(0)?;
            let Some(object) = value.as_object() else {
                return if value.is_null() { Ok(json!([])) } else { Err(format!("Rule {operation} requires an object.")) };
            };
            Ok(Value::Array(object.iter().map(|(key, value)| match operation {
                "keys" => json!(key), "values" => value.clone(), _ => json!({"key":key,"value":value}),
            }).collect()))
        },
        "length" => {
            let value = arg(0)?;
            let length = match value { Value::Null => 0, Value::Array(items) => items.len(), Value::Object(items) => items.len(), Value::String(value) => value.chars().count(), _ => return Err("Rule length requires a collection or string.".into()) };
            Ok(json!(length))
        },
        "trim" => {
            let value = arg(0)?;
            Ok(json!(value.as_str().ok_or("Rule trim requires a string.")?.trim()))
        },
        "text" => {
            let mut result = String::new();
            for item in args {
                let value = eval(model, schema, context, vars, item, depth + 1)?;
                if let Some(value) = value.as_str() { result.push_str(value); } else { result.push_str(&value.to_string()); }
            }
            Ok(json!(result))
        },
        "format" => {
            let format = arg(0)?;
            let format = format.as_str().ok_or("Rule format requires a string template.")?;
            let mut result = format.to_string();
            for index in 1..args.len() {
                let value = arg(index)?;
                let replacement = value.as_str().map(str::to_string).unwrap_or_else(|| value.to_string());
                result = result.replace(&format!("{{{}}}", index - 1), &replacement);
            }
            Ok(json!(result))
        },
        "pathString" => {
            let path = arg(0)?;
            let path = path.as_array().ok_or("Rule pathString requires a path array.")?;
            let mut result = "$".to_string();
            for part in path {
                if let Some(index) = part.as_u64() { result.push_str(&format!("[{index}]")); }
                else if let Some(key) = part.as_str() { result.push('.'); result.push_str(key); }
                else { return Err("Rule pathString entries must be keys or indexes.".into()); }
            }
            Ok(json!(result))
        },
        "norm" => {
            let values = list(arg(0)?)?;
            let mut norm = 0.0_f64;
            for value in values { norm = norm.hypot(numeric(&value)?); }
            if !norm.is_finite() { return Err("Rule vector norm is not finite.".into()); }
            Ok(json!(norm))
        },
        "flatten" => {
            let items = list(arg(0)?)?;
            let mut result = Vec::new();
            for item in items {
                match item { Value::Array(items) => result.extend(items), Value::Null => {}, item => result.push(item) }
                if result.len() > MAX_QUERY_VALUES { return Err("Rule flatten exceeded its value limit.".into()); }
            }
            Ok(Value::Array(result))
        },
        "concat" => {
            let mut result = Vec::new();
            for item in args {
                let items = list(eval(model, schema, context, vars, item, depth + 1)?)?;
                result.extend(items);
                if result.len() > MAX_QUERY_VALUES { return Err("Rule concat exceeded its value limit.".into()); }
            }
            Ok(Value::Array(result))
        },
        "merge" => {
            let mut result = Map::new();
            for item in args {
                let value = eval(model, schema, context, vars, item, depth + 1)?;
                if value.is_null() { continue; }
                result.extend(value.as_object().ok_or("Rule merge requires object operands.")?.clone());
            }
            Ok(Value::Object(result))
        },
        "fromEntries" => {
            let entries = list(arg(0)?)?;
            let mut result = Map::new();
            for entry in entries {
                let (key, value) = if let Some(pair) = entry.as_array().filter(|pair| pair.len() == 2) { (&pair[0], &pair[1]) }
                    else if let Some(pair) = entry.as_object() { (pair.get("key").ok_or("Rule fromEntries requires entry keys.")?, pair.get("value").ok_or("Rule fromEntries requires entry values.")?) }
                    else { return Err("Rule fromEntries entries must be [key,value] pairs or key/value objects.".into()); };
                let key = key.as_str().ok_or("Rule fromEntries keys must be strings.")?;
                result.insert(key.to_string(), value.clone());
            }
            Ok(Value::Object(result))
        },
        "canonicalMap" => {
            let value = eval(model, schema, context, vars, required(rule, "value")?, depth + 1)?;
            if value.is_null() { return Ok(Value::Null); }
            let object = value.as_object().ok_or("Rule canonicalMap requires an object.")?;
            let omitted = rule.get("omitValue").map(|value| eval(model, schema, context, vars, value, depth + 1)).transpose()?;
            let allowed = rule.get("allowedKeys").map(|value| eval(model, schema, context, vars, value, depth + 1)).transpose()?.map(list).transpose()?;
            let result = object.iter().filter(|(key, value)| {
                !omitted.as_ref().is_some_and(|omitted| equal(value, omitted))
                    && allowed.as_ref().is_none_or(|keys| keys.iter().any(|allowed| allowed.as_str() == Some(key.as_str())))
            }).map(|(key, value)| (key.clone(), value.clone())).collect();
            Ok(Value::Object(result))
        },
        "matches" => {
            let value = eval(model, schema, context, vars, required(rule, "value")?, depth + 1)?;
            let fragment = eval(model, schema, context, vars, required(rule, "schema")?, depth + 1)?;
            if !fragment.is_object() && !fragment.is_boolean() { return Err("Rule matches requires an object or boolean schema.".into()); }
            Ok(json!(crate::schema::validate_with_root(&value, &fragment, schema).is_empty()))
        },
        "schemaAt" => {
            let path = arg(0)?;
            let parts = path_parts(model, schema, context, vars, &path, depth + 1)?;
            let mut route = Vec::new();
            let mut value = model;
            for part in parts {
                let part = match part {
                    Part::Key(key) => if value.is_array() {
                        json!(key.parse::<usize>().map_err(|_| "Rule schemaAt array path requires integer indexes.")?)
                    } else { json!(key) },
                    Part::Index(index) => json!(index),
                    Part::Wildcard => return Err("Rule schemaAt does not accept wildcard paths.".into()),
                };
                value = if let Some(key) = part.as_str() { value.get(key) } else { part.as_u64().and_then(|index| value.get(index as usize)) }.unwrap_or(&Value::Null);
                route.push(part);
            }
            Ok(crate::navigation::at(model, schema, &route, true)?.unwrap_or(Value::Null))
        },
        "path" => {
            let path = arg(0)?;
            let parts = path_parts(model, schema, context, vars, &path, depth + 1)?;
            Ok(Value::Array(parts.into_iter().map(|part| match part {
                Part::Key(key) => json!(key), Part::Index(index) => json!(index), Part::Wildcard => json!("*"),
            }).collect()))
        },
        _ => Err(format!("Unknown generic rule operation {operation:?}.")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dynamic_catalog_keys_and_scoped_lookup() {
        let model = json!({"category":"memo","selected":"b"});
        let schema = json!({"catalog":{"memo":{"allowed":["draft","published"]}}});
        let mut vars = Map::new();
        vars.insert("records".into(), json!([{"id":"a","title":"First"},{"id":"b","title":"Second"}]));
        let allowed = evaluate(&model, &schema, &Value::Null, &vars, &json!({
            "schema":["catalog",{"model":"/category"},"allowed"],
        })).unwrap();
        assert_eq!(allowed, json!(["draft","published"]));
        let selected = evaluate(&model, &schema, &Value::Null, &vars, &json!({
            "op":"lookup","items":{"var":"records"},"as":"record",
            "where":{"op":"eq","args":[{"var":"record","path":"/id"},{"model":"/selected"}]},
        })).unwrap();
        assert_eq!(selected, json!({"id":"b","title":"Second"}));
        let context = json!({"catalog":{"2":"two"},"key":2});
        assert_eq!(evaluate(&model, &schema, &context, &vars,
            &json!({"context":["catalog",{"context":"/key"}]})).unwrap(), json!("two"));
    }

    #[test]
    fn canonical_maps_preserve_semantic_set_equality() {
        let mut vars = Map::new();
        vars.insert("left".into(), json!({"enabled":1,"omitted":0,"unknown":7}));
        let canonical = evaluate(&Value::Null, &Value::Null, &Value::Null, &vars, &json!({
            "op":"canonicalMap","value":{"var":"left"},"omitValue":0,"allowedKeys":["enabled","omitted"],
        })).unwrap();
        assert_eq!(canonical, json!({"enabled":1}));
        vars.insert("canonical".into(), canonical);
        assert_eq!(evaluate(&Value::Null, &Value::Null, &Value::Null, &vars, &json!({
            "op":"setEqual","args":[[{"var":"canonical"},{"literal":{"other":2}}],
                [{"literal":{"other":2.0}},{"literal":{"enabled":1.0}}]],
        })).unwrap(), json!(true));
    }

    #[test]
    fn nested_tree_selectors_report_absolute_paths() {
        let model = json!({"nodes":[{"children":[{"name":"child"}]}]});
        let schema = json!({"childrenPath":"/children"});
        let mut vars = Map::new();
        let roots = select(&model, &schema, &Value::Null, &vars,
            &json!({"from":"root","path":["nodes","*"]})).unwrap();
        assert_eq!(roots[0].path, vec![json!("nodes"),json!(0)]);
        vars.insert("parent".into(), roots[0].value.clone());
        vars.insert("parentPath".into(), json!(roots[0].path));
        let children = select(&model, &schema, &Value::Null, &vars, &json!({
            "from":"parent","path":{"op":"concat","args":[{"op":"path","args":[{"schema":"/childrenPath"}]},["*"]]},
            "basePath":{"var":"parentPath"},
        })).unwrap();
        assert_eq!(children[0].path, vec![json!("nodes"),json!(0),json!("children"),json!(0)]);
        assert_eq!(children[0].value, json!({"name":"child"}));
        let no_children = select(&model, &schema, &Value::Null, &vars,
            &json!({"when":false,"from":"undefined","path":{"var":"alsoUndefined"}})).unwrap();
        assert!(no_children.is_empty());
    }

    #[test]
    fn unknown_operations_report_the_declared_operation() {
        let error = evaluate(&Value::Null, &Value::Null, &Value::Null, &Map::new(),
            &json!({"op":"notImplemented","args":[]})).unwrap_err();
        assert!(error.contains("Unknown generic rule operation"));
        assert!(error.contains("notImplemented"));
    }
}

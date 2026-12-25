//! Application-neutral validation of explicit quantity rows and numerical rules.
//!
//! Callers supply the rows, symbol tables, function catalogs and sample policy.
//! This module performs no document discovery and knows no application paths.
use fullmeta_core::expression::{AstNode, inspect_expression};
use fullmeta_core::pointwise::{ComplexValue, evaluate_complex_call};
use fullmeta_core::quantity::{Dimension, ZERO_DIMENSION, dimension_from_json, get_unit};
use serde_json::{Map, Value, json};

type Checked<T> = Result<T, String>;

fn strings(request: &Value, key: &str) -> Checked<Vec<String>> {
    match request.get(key) {
        None => Ok(Vec::new()),
        Some(Value::Array(values)) => values.iter().map(|value| value.as_str().map(str::to_owned)
            .ok_or_else(|| format!("Quantity rule {key:?} must contain strings."))).collect(),
        _ => Err(format!("Quantity rule {key:?} must be an array.")),
    }
}

fn tolerance(request: &Value) -> Checked<f64> {
    request.get("dimensionTolerance").and_then(Value::as_f64)
        .filter(|value| value.is_finite() && *value >= 0.0)
        .ok_or_else(|| "Quantity validation requires a finite nonnegative dimensionTolerance.".into())
}

fn same_dimension(left: Dimension, right: Dimension, tolerance: f64) -> bool {
    left.iter().zip(right).all(|(left, right)| (left - right).abs() <= tolerance)
}

/// Apply declared bounds to a resolved number. NaN is a caller-side sentinel for
/// a value awaiting a real sample, so declaration validity is checked first.
pub fn numeric_bounds(value: f64, rules: &Value, path: &str, unit: &str, errors: &mut Vec<String>) -> Checked<()> {
    if !rules.is_object() { return Err(format!("Schema numerical rules for {path} must be an object.")); }
    let mut bounds = Vec::new();
    for (key, legacy, exclusive_key, lower) in [
        ("minimum", "minimumExclusive", "exclusiveMinimum", true),
        ("maximum", "maximumExclusive", "exclusiveMaximum", false),
    ] {
        let legacy_exclusive = match rules.get(legacy) {
            Some(flag) => flag.as_bool().ok_or_else(|| format!("Schema numerical rule {legacy:?} for {path} must be boolean."))?,
            None => false,
        };
        for (key, exclusive) in [(key, legacy_exclusive), (exclusive_key, true)] {
            if let Some(bound) = rules.get(key) {
                let bound = bound.as_f64().filter(|bound| bound.is_finite())
                    .ok_or_else(|| format!("Schema numerical rule {key:?} for {path} must be a finite number."))?;
                bounds.push((bound, exclusive, lower));
            }
        }
    }
    let implemented = match rules.get("implementedValues") {
        Some(values) => {
            let values = values.as_array().ok_or_else(|| format!("Schema numerical rule implementedValues for {path} must be an array of finite numbers."))?;
            for (index, value) in values.iter().enumerate() {
                if value.as_f64().is_none_or(|value| !value.is_finite()) {
                    return Err(format!("Schema numerical rule implementedValues[{index}] for {path} must be a finite number."));
                }
            }
            Some(values)
        }
        None => None,
    };
    if !value.is_finite() { return Ok(()); }
    for (bound, exclusive, lower) in bounds {
        let invalid = if lower { if exclusive { value <= bound } else { value < bound } }
            else if exclusive { value >= bound } else { value > bound };
        if invalid {
            let comparison = if lower { if exclusive { "greater than" } else { "at least" } }
                else if exclusive { "less than" } else { "at most" };
            errors.push(format!("{path} must evaluate to a value {comparison} {bound} {unit}."));
        }
    }
    if let Some(implemented) = implemented {
        if !implemented.iter().any(|allowed| allowed.as_f64() == Some(value)) {
            errors.push(format!("{path}: the implemented model supports only {} {unit}.", Value::Array(implemented.clone())));
        }
    }
    Ok(())
}

/// Validate a value that must already be resolved. This differs from the
/// deferred-sample API: nonfinite sentinels are errors at this boundary.
pub fn validate_resolved_number(value: f64, rules: &Value, path: &str, unit: &str) -> Checked<Vec<String>> {
    let mut errors = Vec::new();
    numeric_bounds(f64::NAN, rules, path, unit, &mut errors)?;
    if !value.is_finite() { errors.push(format!("{path} must be finite.")); }
    else { numeric_bounds(value, rules, path, unit, &mut errors)?; }
    Ok(errors)
}

fn symbols(request: &Value) -> Checked<Map<String, Value>> {
    match request.get("symbols") {
        None => Ok(Map::new()),
        Some(Value::Object(symbols)) => Ok(symbols.clone()),
        _ => Err("Quantity validation symbols must be an object.".into()),
    }
}

fn runtime_names(request: &Value) -> Checked<Vec<String>> {
    let Some(descriptors) = request.get("runtimeSymbols") else { return Ok(Vec::new()); };
    let descriptors = descriptors.as_array().ok_or("Quantity runtimeSymbols must be an array.")?;
    let mut names = Vec::new();
    for descriptor in descriptors {
        let name = descriptor.get("symbol").and_then(Value::as_str).filter(|value| !value.is_empty())
            .ok_or("Each runtime symbol requires a nonempty symbol.")?;
        let sample = descriptor.get("requiresRuntimeSample").and_then(Value::as_bool)
            .ok_or("Each runtime symbol must declare boolean requiresRuntimeSample.")?;
        if sample { names.push(name.to_owned()); }
    }
    Ok(names)
}

fn compatible_unit(actual: &str, expected: Option<&str>, path: &str, tolerance: f64, errors: &mut Vec<String>) {
    let Some(expected) = expected else { return; };
    let left = get_unit(actual);
    let right = get_unit(expected);
    if !matches!((left, right), (Ok(left), Ok(right)) if same_dimension(left.dimension, right.dimension, tolerance)) {
        errors.push(format!("{path}: unit must be compatible with {expected}."));
    }
}

#[derive(Clone, Copy)]
struct ComplexScalar { value: ComplexValue, dimension: Dimension }

/// A compiled, reusable complex quantity. Numerical callers can retain this
/// between samples instead of reparsing the expression for every evaluation.
#[derive(Clone, Debug)]
pub struct CompiledComplexQuantity {
    tree: AstNode,
    unit: fullmeta_core::quantity::Unit,
    unit_name: String,
    imaginary_symbol: String,
    dimension_tolerance: f64,
}

impl CompiledComplexQuantity {
    pub fn compile(quantity: &Value, policy: &Value, path: &str) -> Checked<Self> {
        let source = quantity.get("expression").and_then(Value::as_str).ok_or_else(|| format!("{path}: expected an expression."))?;
        let unit_name = quantity.get("unit").and_then(Value::as_str).ok_or_else(|| format!("{path}: expected a unit."))?;
        let inspected = inspect_expression(source)?;
        let functions = if policy.get("complexFunctions").is_some() { strings(policy, "complexFunctions")? } else { strings(policy, "allowedFunctions")? };
        if let Some(name) = inspected.calls.iter().find(|name| !functions.is_empty() && !functions.contains(name)) {
            return Err(format!("{path}: unsupported function {name:?}."));
        }
        let imaginary_symbol = policy.get("imaginarySymbol").and_then(Value::as_str).filter(|name| !name.is_empty())
            .ok_or("Complex quantity validation requires imaginarySymbol.")?.to_owned();
        Ok(Self { tree: inspected.tree, unit: get_unit(unit_name)?, unit_name: unit_name.to_owned(),
            imaginary_symbol, dimension_tolerance: tolerance(policy)? })
    }

    pub fn evaluate(&self, symbols: &Map<String, Value>, path: &str) -> Checked<ComplexValue> {
        self.evaluate_with(|name| {
            let scalar = symbols.get(name)?;
            Some((scalar.get("value")?.as_f64()?, scalar.get("dimension").and_then(dimension_from_json)?))
        }, path)
    }

    /// Evaluate through a typed lookup without building JSON symbol tables at
    /// each sample. The caller owns symbol storage and sampling coordinates.
    pub fn evaluate_with<F>(&self, symbols: F, path: &str) -> Checked<ComplexValue>
        where F: Fn(&str) -> Option<(f64, Dimension)> {
        let resolved = eval_complex(&self.tree, &symbols, &self.imaginary_symbol, path, self.dimension_tolerance)?;
        let scale = if same_dimension(resolved.dimension, self.unit.dimension, self.dimension_tolerance) { 1.0 }
            else if same_dimension(resolved.dimension, ZERO_DIMENSION, self.dimension_tolerance) { self.unit.scale }
            else { return Err(format!("{path}: expression dimension does not match unit {}.", self.unit_name)); };
        Ok(finite_complex(ComplexValue { re: resolved.value.re * scale, im: resolved.value.im * scale }, self.unit.dimension, path)?.value)
    }
}

pub fn evaluate_complex_quantity(quantity: &Value, symbols: &Map<String, Value>, policy: &Value, path: &str) -> Checked<ComplexValue> {
    CompiledComplexQuantity::compile(quantity, policy, path)?.evaluate(symbols, path)
}

fn finite_complex(value: ComplexValue, dimension: Dimension, path: &str) -> Checked<ComplexScalar> {
    if !value.re.is_finite() || !value.im.is_finite() {
        return Err(format!("{path}: expression evaluated to a non-finite complex value."));
    }
    Ok(ComplexScalar { value, dimension })
}

fn complex_power(left: ComplexScalar, right: ComplexScalar, path: &str, tolerance: f64) -> Checked<ComplexScalar> {
    if !same_dimension(right.dimension, ZERO_DIMENSION, tolerance) { return Err(format!("{path}: exponent must be dimensionless.")); }
    if !same_dimension(left.dimension, ZERO_DIMENSION, tolerance) && (right.value.im != 0.0 || right.value.re.fract() != 0.0) {
        return Err(format!("{path}: a dimensional value can only be raised to a real integer power."));
    }
    // Preserve real integer powers at zero and on the negative real axis; the
    // logarithmic complex-power formula is undefined at a zero base.
    let value = if left.value.im == 0.0 && right.value.im == 0.0 && (left.value.re >= 0.0 || right.value.re.fract() == 0.0) {
        ComplexValue { re: left.value.re.powf(right.value.re), im: 0.0 }
    } else { evaluate_complex_call("pow", &[left.value, right.value]).map_err(|error| format!("{path}: {error}"))? };
    finite_complex(value, left.dimension.map(|power| power * right.value.re), path)
}

fn eval_complex<F>(node: &AstNode, symbols: &F, imaginary_symbol: &str, path: &str, tolerance: f64) -> Checked<ComplexScalar>
    where F: Fn(&str) -> Option<(f64, Dimension)> {
    match node {
        AstNode::Number { value } => finite_complex(ComplexValue { re: *value, im: 0.0 }, ZERO_DIMENSION, path),
        AstNode::Symbol { name } if name == imaginary_symbol => finite_complex(ComplexValue { re: 0.0, im: 1.0 }, ZERO_DIMENSION, path),
        AstNode::Symbol { name } => {
            if name == "pi" || name == "e" {
                let value = if name == "pi" { std::f64::consts::PI } else { std::f64::consts::E };
                return finite_complex(ComplexValue { re: value, im: 0.0 }, ZERO_DIMENSION, path);
            }
            let (value, dimension) = symbols(name).ok_or_else(|| format!("{path}: unknown symbol {name:?} or invalid quantity value."))?;
            finite_complex(ComplexValue { re: value, im: 0.0 }, dimension, path)
        }
        AstNode::Unary { op, value } => {
            let value = eval_complex(value, symbols, imaginary_symbol, path, tolerance)?;
            let sign = if op == "-" { -1.0 } else if op == "+" { 1.0 } else { return Err(format!("{path}: unsupported unary operator {op:?}.")); };
            finite_complex(ComplexValue { re: sign * value.value.re, im: sign * value.value.im }, value.dimension, path)
        }
        AstNode::Binary { op, left, right } => {
            let left = eval_complex(left, symbols, imaginary_symbol, path, tolerance)?;
            let right = eval_complex(right, symbols, imaginary_symbol, path, tolerance)?;
            if op == "^" { return complex_power(left, right, path, tolerance); }
            let (value, dimension) = match op.as_str() {
                "+" | "-" => {
                    if !same_dimension(left.dimension, right.dimension, tolerance) { return Err(format!("{path}: cannot add or subtract quantities with different dimensions.")); }
                    let sign = if op == "+" { 1.0 } else { -1.0 };
                    (ComplexValue { re: left.value.re + sign * right.value.re, im: left.value.im + sign * right.value.im }, left.dimension)
                }
                "*" => (ComplexValue { re: left.value.re * right.value.re - left.value.im * right.value.im, im: left.value.re * right.value.im + left.value.im * right.value.re }, std::array::from_fn(|index| left.dimension[index] + right.dimension[index])),
                "/" => {
                    let denominator = right.value.re * right.value.re + right.value.im * right.value.im;
                    if denominator == 0.0 { return Err(format!("{path}: division by zero.")); }
                    (ComplexValue { re: (left.value.re * right.value.re + left.value.im * right.value.im) / denominator, im: (left.value.im * right.value.re - left.value.re * right.value.im) / denominator }, std::array::from_fn(|index| left.dimension[index] - right.dimension[index]))
                }
                _ => return Err(format!("{path}: unsupported operator {op:?}.")),
            };
            finite_complex(value, dimension, path)
        }
        AstNode::Call { name, args } => {
            let args = args.iter().map(|argument| eval_complex(argument, symbols, imaginary_symbol, path, tolerance)).collect::<Checked<Vec<_>>>()?;
            if name == "pow" {
                if args.len() != 2 { return Err(format!("{path}: pow expects two arguments.")); }
                return complex_power(args[0], args[1], path, tolerance);
            }
            let dimension = match name.as_str() {
                "abs" | "re" | "im" | "conj" | "floor" | "ceil" | "sign" | "sqrt" => {
                    if args.len() != 1 { return Err(format!("{path}: {name} expects one argument.")); }
                    if name == "sqrt" { args[0].dimension.map(|power| power / 2.0) } else { args[0].dimension }
                }
                "min" | "max" => {
                    let first = args.first().ok_or_else(|| format!("{path}: {name} expects at least one argument."))?;
                    if args.iter().any(|argument| !same_dimension(argument.dimension, first.dimension, tolerance)) { return Err(format!("{path}: {name} arguments must have matching units.")); }
                    first.dimension
                }
                _ => {
                    if args.iter().any(|argument| !same_dimension(argument.dimension, ZERO_DIMENSION, tolerance)) { return Err(format!("{path}: {name} expects dimensionless input.")); }
                    ZERO_DIMENSION
                }
            };
            let values = args.iter().map(|argument| argument.value).collect::<Vec<_>>();
            let value = evaluate_complex_call(name, &values).map_err(|error| format!("{path}: {error}"))?;
            finite_complex(value, dimension, path)
        }
    }
}

/// Validate one explicit number or quantity. The returned `value` is in base
/// units. A deferred quantity returns null rather than inventing sample data.
pub fn validate(request: &Value) -> Checked<Value> {
    if request.get("kind").and_then(Value::as_str) == Some("vector") {
        let path = request.get("path").and_then(Value::as_str).unwrap_or("vector");
        let mut errors = Vec::new();
        let mut resolve = |key: &str| -> Checked<Option<Vec<f64>>> {
            let values = request.get(key).and_then(Value::as_array).filter(|values| !values.is_empty() && values.len() <= 64).ok_or("Quantity vectors require 1 to 64 components.")?;
            let mut result = Vec::new();
            for (index, value) in values.iter().enumerate() {
                let mut component = request.clone();
                component["kind"] = json!("quantity"); component["value"] = value.clone();
                component["path"] = json!(format!("{path}.{key}[{index}]"));
                let report = validate(&component)?;
                errors.extend(report["errors"].as_array().into_iter().flatten().cloned());
                if let Some(value) = report["value"].as_f64().filter(|value| value.is_finite()) { result.push(value); }
            }
            Ok((result.len() == values.len()).then_some(result))
        };
        let values = resolve("value")?;
        let reference = if request.get("reference").is_some() { resolve("reference")? } else { None };
        fn summary(values: Vec<f64>) -> Checked<Value> {
            if values.iter().any(|value| !value.is_finite()) { return Err("Vector arithmetic must remain finite.".into()); }
            let norm = values.iter().fold(0.0_f64, |norm, value| norm.hypot(*value));
            if !norm.is_finite() { return Err("Vector norm must remain finite.".into()); }
            let maximum = values.iter().map(|value| value.abs()).fold(0.0_f64, f64::max);
            Ok(json!({"components":values,"norm":norm,"maximum":maximum}))
        }
        let mut report = json!({"errors":errors,"value":null,"difference":null,"cross":null});
        if let Some(values) = values {
            report["value"] = summary(values.clone())?;
            if let Some(reference) = reference {
                if values.len() != reference.len() { return Err("Vector reference must have the same component count.".into()); }
                report["difference"] = summary(values.iter().zip(&reference).map(|(left,right)| left-right).collect())?;
                if values.len() == 3 {
                    report["cross"] = summary(vec![values[1]*reference[2]-values[2]*reference[1], values[2]*reference[0]-values[0]*reference[2], values[0]*reference[1]-values[1]*reference[0]])?;
                }
            }
        }
        return Ok(report);
    }
    let path = request.get("path").and_then(Value::as_str).unwrap_or("quantity");
    let empty_bounds = json!({});
    let bounds = request.get("bounds").unwrap_or(&empty_bounds);
    let mut errors = Vec::new();
    // Always validate declarations, including when value evaluation is deferred.
    numeric_bounds(f64::NAN, bounds, path, "", &mut errors)?;
    let kind = request.get("kind").and_then(Value::as_str).unwrap_or("quantity");
    if let Some(optional) = request.get("optional") {
        let optional = optional.as_bool().ok_or("Quantity optional flag must be boolean.")?;
        if optional && request.get("value").is_none_or(Value::is_null) {
            return Ok(json!({"errors":[],"deferred":true,"value":null,"complexValue":null,"dimension":null}));
        }
    }
    if kind == "number" {
        let unit = request.get("unit").and_then(Value::as_str).unwrap_or("");
        let value = match request.get("value") {
            None | Some(Value::Null) => None,
            Some(value) => Some(value.as_f64().ok_or("Number validation requires a numeric or null value.")?),
        };
        if let Some(value) = value { numeric_bounds(value, bounds, path, unit, &mut errors)?; }
        return Ok(json!({"errors":errors,"deferred":value.is_none(),"value":value,"complexValue":null,"dimension":null}));
    }
    if kind == "unit" {
        let tolerance = tolerance(request)?;
        let value = request.get("value").ok_or("Unit validation requires value.")?;
        let expected = request.get("expectedUnit").and_then(Value::as_str).ok_or("Unit validation requires expectedUnit.")?;
        let actual = value.get("unit").and_then(Value::as_str).unwrap_or("");
        compatible_unit(actual, Some(expected), path, tolerance, &mut errors);
        let dimension = get_unit(actual).ok().map(|unit| unit.dimension);
        return Ok(json!({"errors":errors,"deferred":false,"value":null,"complexValue":null,"dimension":dimension}));
    }
    if kind != "quantity" { return Err(format!("Unknown quantity validation kind {kind:?}.")); }
    let tolerance = tolerance(request)?;
    let quantity = request.get("value").ok_or("Quantity validation requires value.")?;
    let symbols = symbols(request)?;
    let runtime = runtime_names(request)?;
    let allowed_functions = strings(request, "allowedFunctions")?;
    let complex_functions = if request.get("complexFunctions").is_some() { strings(request, "complexFunctions")? } else { allowed_functions.clone() };
    let complex = match request.get("complex") { None => false, Some(value) => value.as_bool().ok_or("Quantity complex flag must be boolean.")? };
    let real_policy = if !complex {
        request.get("evaluationPolicy").map(fullmeta_core::quantity::EvaluationPolicy::from_json).transpose()?
    } else { None };
    let expected = request.get("expectedUnit").map(|value| value.as_str().ok_or("Quantity expectedUnit must be a string.")).transpose()?;
    let unit_name = quantity.get("unit").and_then(Value::as_str).unwrap_or("");
    let source = quantity.get("expression").and_then(Value::as_str).unwrap_or("");
    let inspected = match inspect_expression(source) {
        Ok(inspected) => inspected,
        Err(error) => {
            errors.push(format!("{path}: {error}"));
            return Ok(json!({"errors":errors,"deferred":false,"value":null,"complexValue":null,"dimension":null}));
        }
    };
    let deferred = inspected.symbols.iter().any(|name| runtime.contains(name));
    let mut dimensional_symbols = symbols.clone();
    let imaginary_symbol = if complex {
        request.get("imaginarySymbol").and_then(Value::as_str).filter(|name| !name.is_empty())
            .ok_or("Complex quantity validation requires imaginarySymbol.")?
    } else { "" };
    if complex { dimensional_symbols.insert(imaginary_symbol.to_owned(), json!({"value":1.0,"dimension":ZERO_DIMENSION})); }
    let functions = if complex { &complex_functions } else { &allowed_functions };
    let inferred = match real_policy.as_ref() {
        Some(policy) => fullmeta_core::quantity::infer_quantity_dimension_with_policy(quantity, &dimensional_symbols, path, policy),
        None => fullmeta_core::quantity::infer_quantity_dimension(quantity, &dimensional_symbols, path, functions),
    };
    let dimension = match inferred {
        Ok(dimension) => Some(dimension),
        Err(error) => { errors.push(error); None }
    };
    compatible_unit(unit_name, expected, path, tolerance, &mut errors);
    if deferred {
        return Ok(json!({"errors":errors,"deferred":true,"value":null,"complexValue":null,"dimension":dimension}));
    }
    let mut value = None;
    let mut complex_value = None;
    if complex {
        let evaluated = evaluate_complex_quantity(quantity, &symbols, request, path);
        match evaluated {
            Ok(resolved) => {
                complex_value = Some(json!({"re":resolved.re,"im":resolved.im}));
                if resolved.im == 0.0 { value = Some(resolved.re); numeric_bounds(resolved.re, bounds, path, unit_name, &mut errors)?; }
                else if bounds.as_object().is_some_and(|rules| !rules.is_empty()) { errors.push(format!("{path}: ordered numerical bounds require a real value.")); }
            }
            Err(error) => errors.push(error),
        }
    } else {
        let evaluated = match real_policy {
            Some(policy) => fullmeta_core::quantity::CompiledQuantity::compile(quantity, policy, path)
                .and_then(|compiled| compiled.evaluate(&symbols, path)),
            None => fullmeta_core::quantity::evaluate_quantity(quantity, &symbols, path, &allowed_functions),
        };
        match evaluated {
            Ok(resolved) if resolved.is_finite() => { value = Some(resolved); numeric_bounds(resolved, bounds, path, unit_name, &mut errors)?; }
            Ok(_) => errors.push(format!("{path}: value must be finite.")),
            Err(error) => errors.push(error),
        }
    }
    errors.dedup();
    Ok(json!({"errors":errors,"deferred":false,"value":value,"complexValue":complex_value,"dimension":dimension}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deferred_real_quantity_uses_the_explicit_dimension_policy() {
        let policy = json!({"allowedFunctions":[],"builtinSymbols":["pi","e"],
            "dimensionTolerance":1e-10,"allowDimensionlessZeroAddition":false,
            "requireFiniteIntermediates":true,"signZeroMode":"signedOne"});
        let mut input = json!({"value":{"expression":"x+0","unit":"m"},"expectedUnit":"m",
            "dimensionTolerance":1e-10,"allowedFunctions":[],"evaluationPolicy":policy,
            "symbols":{"x":{"value":0,"dimension":[1,0,0,0,0]}},
            "runtimeSymbols":[{"symbol":"x","requiresRuntimeSample":true}]});
        let strict = validate(&input).unwrap();
        assert!(strict["errors"].as_array().unwrap().iter().any(|error| error.as_str().unwrap().contains("cannot add")));
        input["evaluationPolicy"]["allowDimensionlessZeroAddition"] = json!(true);
        let permissive = validate(&input).unwrap();
        assert_eq!(permissive["errors"], json!([]));
        assert_eq!(permissive["deferred"], json!(true));
    }

    fn policy() -> Value {
        json!({"dimensionTolerance":1e-10,"imaginarySymbol":"j","allowedFunctions":["exp","pow","sqrt"],"complexFunctions":["exp","pow","sqrt"]})
    }

    fn request(fields: Value) -> Value {
        let mut request = policy().as_object().unwrap().clone();
        request.extend(fields.as_object().unwrap().clone());
        Value::Object(request)
    }

    #[test]
    fn complex_quantity_uses_declared_symbol_and_unit_scale() {
        let quantity = json!({"expression":"2*(1+j)","unit":"mm"});
        let compiled = CompiledComplexQuantity::compile(&quantity, &policy(), "signal").unwrap();
        let value = compiled.evaluate_with(|_| None, "signal").unwrap();
        assert!((value.re - 0.002).abs() < 1e-14);
        assert!((value.im - 0.002).abs() < 1e-14);
        let report = validate(&request(json!({"complex":true,"value":quantity,"expectedUnit":"m"}))).unwrap();
        assert_eq!(report["errors"], json!([]));
        assert_eq!(report["complexValue"], json!({"re":0.002,"im":0.002}));
    }

    #[test]
    fn runtime_policy_defers_singular_placeholder_without_evaluating_it() {
        let report = validate(&request(json!({
            "complex":true,
            "value":{"expression":"exp(-j*length/position)","unit":"1"},
            "expectedUnit":"1",
            "symbols":{
                "length":{"value":1.0,"dimension":[1,0,0,0,0]},
                "position":{"value":0.0,"dimension":[1,0,0,0,0]}
            },
            "runtimeSymbols":[{"symbol":"position","requiresRuntimeSample":true}]
        }))).unwrap();
        assert_eq!(report["errors"], json!([]));
        assert_eq!(report["deferred"], true);
        assert!(report["value"].is_null());
        assert!(report["complexValue"].is_null());
    }

    #[test]
    fn deferred_value_still_validates_numerical_rule_metadata() {
        let mut errors = Vec::new();
        let result = numeric_bounds(f64::NAN, &json!({"implementedValues":[0,"invalid"]}), "coefficient", "1", &mut errors);
        assert!(result.unwrap_err().contains("implementedValues[1]"));
        let result = validate(&json!({"kind":"number","value":null,"bounds":{"minimumExclusive":"invalid"}}));
        assert!(result.unwrap_err().contains("must be boolean"));
    }

    #[test]
    fn dimension_mismatch_is_reported_for_real_and_complex_rows() {
        for complex in [false, true] {
            let report = validate(&request(json!({
                "complex":complex,
                "value":{"expression":"distance","unit":"s"},
                "symbols":{"distance":{"value":0.5,"dimension":[1,0,0,0]}}
            }))).unwrap();
            assert!(!report["errors"].as_array().unwrap().is_empty());
        }
    }

    #[test]
    fn compiled_quantity_reuses_ast_for_distinct_typed_samples() {
        let quantity = json!({"expression":"exp(-j*phase)","unit":"1"});
        let compiled = CompiledComplexQuantity::compile(&quantity, &policy(), "signal").unwrap();
        let first = compiled.evaluate_with(|name| (name == "phase").then_some((0.0, ZERO_DIMENSION)), "first").unwrap();
        let second = compiled.evaluate_with(|name| (name == "phase").then_some((std::f64::consts::FRAC_PI_2, ZERO_DIMENSION)), "second").unwrap();
        assert!((first.re - 1.0).abs() < 1e-14 && first.im.abs() < 1e-14);
        assert!(second.re.abs() < 1e-14 && (second.im + 1.0).abs() < 1e-14);
    }

    #[test]
    fn powers_at_zero_preserve_real_arithmetic_and_dimensional_exponents() {
        let quantity = json!({"expression":"pow(0,2)","unit":"1"});
        let value = CompiledComplexQuantity::compile(&quantity, &policy(), "zero").unwrap()
            .evaluate_with(|_| None, "zero").unwrap();
        assert_eq!(value.re, 0.0);
        assert_eq!(value.im, 0.0);
        let quantity = json!({"expression":"distance^j","unit":"m"});
        let error = CompiledComplexQuantity::compile(&quantity, &policy(), "power").unwrap()
            .evaluate_with(|name| (name == "distance").then_some((2.0,[1.0,0.0,0.0,0.0,0.0])), "power").unwrap_err();
        assert!(error.contains("real integer power"));
    }

    #[test]
    fn only_declared_bounds_restrict_signed_numbers() {
        let accepted = validate(&json!({"kind":"number","value":-4,"bounds":{"maximum":-3}})).unwrap();
        assert_eq!(accepted["errors"], json!([]));
        let rejected = validate(&json!({"kind":"number","value":-4,"bounds":{"minimum":-3}})).unwrap();
        assert!(!rejected["errors"].as_array().unwrap().is_empty());
        let rejected = validate(&json!({"kind":"number","value":1,"bounds":{"implementedValues":[0]}})).unwrap();
        assert!(!rejected["errors"].as_array().unwrap().is_empty());
    }

    #[test]
    fn resolved_number_boundary_rejects_nonfinite_sentinels() {
        for value in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            let errors = validate_resolved_number(value, &json!({"minimum":0}), "resolved input", "1").unwrap();
            assert_eq!(errors, vec!["resolved input must be finite."]);
        }
    }

    #[test]
    fn unit_only_policy_does_not_parse_deferred_expression() {
        let accepted = validate(&request(json!({"kind":"unit","value":{"expression":"unparsed(","unit":"mm"},"expectedUnit":"m"}))).unwrap();
        assert_eq!(accepted["errors"], json!([]));
        let rejected = validate(&request(json!({"kind":"unit","value":{"expression":"unparsed(","unit":"s"},"expectedUnit":"m"}))).unwrap();
        assert_eq!(rejected["errors"].as_array().unwrap().len(), 1);
    }
}

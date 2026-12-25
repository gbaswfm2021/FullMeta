use crate::expression::{AstNode, evaluate_function, inspect_expression, node_symbols};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::HashMap;

/// Exponents of length, mass, time, electric current, and thermodynamic temperature.
pub type Dimension = [f64; 5];
pub const ZERO_DIMENSION: Dimension = [0.0; 5];

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Unit {
    pub scale: f64,
    #[serde(deserialize_with = "deserialize_dimension")]
    pub dimension: Dimension,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct QuantityValue {
    pub value: f64,
    #[serde(deserialize_with = "deserialize_dimension")]
    pub dimension: Dimension,
}

fn dimension_from_components(components: &[f64]) -> Option<Dimension> {
    if !matches!(components.len(), 4 | 5) || components.iter().any(|component| !component.is_finite()) {
        return None;
    }
    let mut dimension = ZERO_DIMENSION;
    dimension[..components.len()].copy_from_slice(components);
    Some(dimension)
}

/// Accept legacy electrical/mechanical vectors with an implicit zero temperature exponent.
pub fn dimension_from_json(value: &Value) -> Option<Dimension> {
    let components = value.as_array()?.iter().map(Value::as_f64).collect::<Option<Vec<_>>>()?;
    dimension_from_components(&components)
}

fn deserialize_dimension<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<Dimension, D::Error> {
    let components = Vec::<f64>::deserialize(deserializer)?;
    dimension_from_components(&components)
        .ok_or_else(|| serde::de::Error::custom("dimension must contain four legacy or five finite SI exponents"))
}

fn unit(scale: f64, dimension: Dimension) -> Option<Unit> {
    Some(Unit { scale, dimension })
}

pub fn get_unit(name: &str) -> Result<Unit, String> {
    let value = match name {
        "1" => unit(1.0, ZERO_DIMENSION),
        "m" => unit(1.0, [1.0, 0.0, 0.0, 0.0, 0.0]),
        "cm" => unit(1e-2, [1.0, 0.0, 0.0, 0.0, 0.0]),
        "mm" => unit(1e-3, [1.0, 0.0, 0.0, 0.0, 0.0]),
        "um" => unit(1e-6, [1.0, 0.0, 0.0, 0.0, 0.0]),
        "nm" => unit(1e-9, [1.0, 0.0, 0.0, 0.0, 0.0]),
        "s" => unit(1.0, [0.0, 0.0, 1.0, 0.0, 0.0]),
        "ms" => unit(1e-3, [0.0, 0.0, 1.0, 0.0, 0.0]),
        "kg" => unit(1.0, [0.0, 1.0, 0.0, 0.0, 0.0]),
        "Hz" => unit(1.0, [0.0, 0.0, -1.0, 0.0, 0.0]),
        "kHz" => unit(1e3, [0.0, 0.0, -1.0, 0.0, 0.0]),
        "MHz" => unit(1e6, [0.0, 0.0, -1.0, 0.0, 0.0]),
        "GHz" => unit(1e9, [0.0, 0.0, -1.0, 0.0, 0.0]),
        "Pa" => unit(1.0, [-1.0, 1.0, -2.0, 0.0, 0.0]),
        "kPa" => unit(1e3, [-1.0, 1.0, -2.0, 0.0, 0.0]),
        "kg/m^3" => unit(1.0, [-3.0, 1.0, 0.0, 0.0, 0.0]),
        "m/s" => unit(1.0, [1.0, 0.0, -1.0, 0.0, 0.0]),
        "m/s^2" => unit(1.0, [1.0, 0.0, -2.0, 0.0, 0.0]),
        "Pa*s/m" => unit(1.0, [-2.0, 1.0, -1.0, 0.0, 0.0]),
        "ohm" => unit(1.0, [2.0, 1.0, -3.0, -2.0, 0.0]),
        "V/m^2" => unit(1.0, [-1.0, 1.0, -3.0, -1.0, 0.0]),
        "A/m^2" => unit(1.0, [-2.0, 0.0, 0.0, 1.0, 0.0]),
        "S/m" => unit(1.0, [-3.0, -1.0, 3.0, 2.0, 0.0]),
        "V/m" => unit(1.0, [0.0, 1.0, -3.0, -1.0, 0.0]),
        "A/m" => unit(1.0, [-1.0, 0.0, 0.0, 1.0, 0.0]),
        "rad/m" => unit(1.0, [-1.0, 0.0, 0.0, 0.0, 0.0]),
        "K" => unit(1.0, [0.0, 0.0, 0.0, 0.0, 1.0]),
        "N" => unit(1.0, [1.0, 1.0, -2.0, 0.0, 0.0]),
        "W" => unit(1.0, [2.0, 1.0, -3.0, 0.0, 0.0]),
        "W/(m*K)" => unit(1.0, [1.0, 1.0, -3.0, 0.0, -1.0]),
        "W/m^2" => unit(1.0, [0.0, 1.0, -3.0, 0.0, 0.0]),
        _ => None,
    };
    value.or_else(|| compound_unit(name)).ok_or_else(|| format!("Unsupported unit “{name}”."))
}

/// Interpret products, quotients and integer powers of catalogued atomic
/// units. This lets model and scenario data declare derived units without a
/// new platform build for every combination.
fn compound_unit(text: &str) -> Option<Unit> {
    struct Parser<'a> { bytes: &'a [u8], pos: usize, depth: usize }
    impl Parser<'_> {
        fn factor(&mut self) -> Option<Unit> {
            self.depth += 1;
            if self.depth > 16 { return None; }
            let mut value = if self.bytes.get(self.pos) == Some(&b'(') {
                self.pos += 1;
                let result = self.expression()?;
                if self.bytes.get(self.pos) != Some(&b')') { return None; }
                self.pos += 1;
                result
            } else {
                let start = self.pos;
                while self.bytes.get(self.pos).is_some_and(|b| b.is_ascii_alphabetic() || *b == b'1') { self.pos += 1; }
                if start == self.pos { return None; }
                let atom = std::str::from_utf8(&self.bytes[start..self.pos]).ok()?;
                // Only atoms are passed back to get_unit; this bounds recursion.
                match atom {
                    "1" | "m" | "cm" | "mm" | "um" | "nm" | "s" | "ms" | "kg" | "Hz" | "kHz" | "MHz" | "GHz" | "Pa" | "kPa" | "ohm" | "S" | "V" | "A" | "rad" | "K" | "N" | "W" => atomic_unit(atom)?,
                    _ => return None,
                }
            };
            if self.bytes.get(self.pos) == Some(&b'^') {
                self.pos += 1;
                let start = self.pos;
                if self.bytes.get(self.pos) == Some(&b'-') { self.pos += 1; }
                let digits = self.pos;
                while self.bytes.get(self.pos).is_some_and(u8::is_ascii_digit) { self.pos += 1; }
                if digits == self.pos { return None; }
                let power: i32 = std::str::from_utf8(&self.bytes[start..self.pos]).ok()?.parse().ok()?;
                if !(-32..=32).contains(&power) { return None; }
                value.scale = value.scale.powi(power);
                for x in &mut value.dimension { *x *= f64::from(power); }
            }
            self.depth -= 1;
            (value.scale.is_finite() && value.scale > 0.).then_some(value)
        }
        fn expression(&mut self) -> Option<Unit> {
            let mut result = self.factor()?;
            while let Some(&operator @ (b'*' | b'/')) = self.bytes.get(self.pos) {
                self.pos += 1;
                let rhs = self.factor()?;
                let sign = if operator == b'*' { 1. } else { -1. };
                result.scale *= if sign > 0. { rhs.scale } else { 1. / rhs.scale };
                for (left, right) in result.dimension.iter_mut().zip(rhs.dimension) { *left += sign * right; }
                if !result.scale.is_finite() || result.scale <= 0. { return None; }
            }
            Some(result)
        }
    }
    if text.len() > 128 { return None; }
    let mut parser = Parser { bytes: text.as_bytes(), pos: 0, depth: 0 };
    let result = parser.expression()?;
    (parser.pos == parser.bytes.len()).then_some(result)
}

fn atomic_unit(name: &str) -> Option<Unit> {
    match name {
        "S" => unit(1., [-2., -1., 3., 2., 0.]),
        "V" => unit(1., [2., 1., -3., -1., 0.]),
        "A" => unit(1., [0., 0., 0., 1., 0.]),
        "rad" => unit(1., ZERO_DIMENSION),
        _ => get_unit(name).ok(),
    }
}

pub fn supported_units() -> Vec<&'static str> {
    vec!["1", "m", "cm", "mm", "um", "nm", "s", "ms", "kg", "Hz", "kHz", "MHz", "GHz", "Pa", "kPa", "kg/m^3", "m/s", "m/s^2", "Pa*s/m", "ohm", "S/m", "V/m", "V/m^2", "A/m", "A/m^2", "rad/m", "K", "W/(m*K)", "W/m^2", "W/m^3", "N/m^3"]
}

#[cfg(test)]
mod unit_tests {
    use super::{get_unit, supported_units};

    #[test]
    fn centimeter_is_a_supported_length_unit() {
        let centimeter = get_unit("cm").expect("cm is supported");
        let meter = get_unit("m").expect("m is supported");
        assert_eq!(centimeter.dimension, meter.dimension);
        assert_eq!(centimeter.scale, 1e-2);
        assert!(supported_units().contains(&"cm"));
    }

    #[test]
    fn declared_compound_units_are_dimensioned_without_catalog_entries() {
        assert_eq!(get_unit("W/m^3").unwrap().dimension, [-1., 1., -3., 0., 0.]);
        assert_eq!(get_unit("N/m^3").unwrap().dimension, [-2., 1., -2., 0., 0.]);
        assert_eq!(get_unit("N/(mm^2*m)").unwrap().scale, 1e6);
        assert!(get_unit("W/m^").is_err());
        assert!(get_unit("unknown/m").is_err());
    }

    #[test]
    fn compound_units_reject_malformed_or_unbounded_expressions() {
        for input in ["", "W//m", "W/m^", "W/m^33", "W/m^-33", "W/(m", "W/m)", "W/m^3 extra", "unknown", "N/0"] {
            assert!(get_unit(input).is_err(), "unexpectedly accepted {input:?}");
        }
        assert_eq!(get_unit("W/m^3").unwrap().dimension, get_unit("kg/(m*s^3)").unwrap().dimension);
        assert_eq!(get_unit("N/m^3").unwrap().dimension, get_unit("kg/(m^2*s^2)").unwrap().dimension);
        assert!((get_unit("W/(cm^3)").unwrap().scale / 1e6 - 1.).abs() < 1e-12);
    }
}

fn same_dimension(left: &Dimension, right: &Dimension) -> bool {
    left.iter()
        .zip(right)
        .all(|(left, right)| (left - right).abs() < 1e-10)
}

fn combine_dimension(left: &Dimension, right: &Dimension, sign: f64) -> Dimension {
    std::array::from_fn(|index| left[index] + sign * right[index])
}

fn dimension_label(dimension: &Dimension) -> String {
    let names = ["m", "kg", "s", "A", "K"];
    let parts = dimension
        .iter()
        .enumerate()
        .filter(|(_, power)| power.abs() >= 1e-10)
        .map(|(index, power)| format!("{}^{}", names[index], format_power(*power)))
        .collect::<Vec<_>>();
    if parts.is_empty() { "1".to_string() } else { parts.join("·") }
}

fn format_power(power: f64) -> String {
    if power.fract().abs() < 1e-10 {
        format!("{:.0}", power)
    } else {
        power.to_string()
    }
}

fn scalar(value: f64, dimension: Dimension) -> QuantityValue {
    QuantityValue { value, dimension }
}

fn dimensionless_zero(value: QuantityValue) -> bool {
    value.value == 0.0 && same_dimension(&value.dimension, &ZERO_DIMENSION)
}

fn value_dimension(value: &Value) -> Option<Dimension> {
    dimension_from_json(value.get("dimension")?)
}

fn value_quantity(value: &Value) -> Option<QuantityValue> {
    if let Some(number) = value.as_f64() {
        return Some(scalar(number, ZERO_DIMENSION));
    }
    Some(scalar(value.get("value")?.as_f64()?, value_dimension(value)?))
}

fn allowed(allowed_functions: &[String], name: &str) -> bool {
    allowed_functions.is_empty() || allowed_functions.iter().any(|value| value == name)
}

/// Numeric conventions for a reusable compiled scalar expression. Applications
/// may supply them from their schema; the core has no application policy.
#[derive(Clone, Debug)]
pub struct EvaluationPolicy {
    pub allowed_functions: Vec<String>,
    pub builtin_symbols: Vec<String>,
    pub dimension_tolerance: f64,
    pub allow_dimensionless_zero_addition: bool,
    pub require_finite_intermediates: bool,
    pub sign_zero_mode: SignZeroMode,
}

#[derive(Clone, Copy, Debug)]
pub enum SignZeroMode { PreserveZero, SignedOne }

impl EvaluationPolicy {
    /// Decode an explicit, complete runtime policy. Unknown fields are retained
    /// by callers but ignored here, so parameter-specific policy data can share
    /// the same object. No legacy defaults are applied to explicit policies.
    pub fn from_json(value: &Value) -> Result<Self, String> {
        fn strings(value: &Value, key: &str) -> Result<Vec<String>, String> {
            value.get(key).and_then(Value::as_array)
                .ok_or_else(|| format!("Expression policy requires the {key:?} array."))?
                .iter().map(|name| name.as_str().map(str::to_owned)
                    .ok_or_else(|| format!("Expression policy {key:?} entries must be strings."))).collect()
        }
        fn boolean(value: &Value, key: &str) -> Result<bool, String> {
            value.get(key).and_then(Value::as_bool)
                .ok_or_else(|| format!("Expression policy requires boolean {key:?}."))
        }
        let dimension_tolerance = value.get("dimensionTolerance").and_then(Value::as_f64)
            .filter(|value| value.is_finite() && *value >= 0.0)
            .ok_or("Expression policy requires a finite nonnegative dimensionTolerance.")?;
        let sign_zero_mode = match value.get("signZeroMode").and_then(Value::as_str) {
            Some("preserveZero") => SignZeroMode::PreserveZero,
            Some("signedOne") => SignZeroMode::SignedOne,
            _ => return Err("Expression policy requires signZeroMode preserveZero or signedOne.".into()),
        };
        Ok(Self {
            allowed_functions: strings(value, "allowedFunctions")?,
            builtin_symbols: strings(value, "builtinSymbols")?,
            dimension_tolerance,
            allow_dimensionless_zero_addition: boolean(value, "allowDimensionlessZeroAddition")?,
            require_finite_intermediates: boolean(value, "requireFiniteIntermediates")?,
            sign_zero_mode,
        })
    }
    fn legacy(allowed_functions: &[String]) -> Self {
        Self { allowed_functions: allowed_functions.to_vec(), builtin_symbols: vec!["pi".into(),"e".into()],
            dimension_tolerance:1e-10,allow_dimensionless_zero_addition:true,
            require_finite_intermediates:false,sign_zero_mode:SignZeroMode::PreserveZero }
    }
}

fn policy_same_dimension(left: &Dimension, right: &Dimension, policy: &EvaluationPolicy) -> bool {
    left.iter().zip(right).all(|(left,right)| if policy.dimension_tolerance == 0.0 {
        left == right
    } else { (left-right).abs() < policy.dimension_tolerance })
}

fn policy_require_dimension(value: QuantityValue, expected: Dimension, path: &str, operation: &str, policy: &EvaluationPolicy) -> Result<(),String> {
    if !policy_same_dimension(&value.dimension,&expected,policy) {
        return Err(format!("{path}: {operation} expects {}, received {}.",dimension_label(&expected),dimension_label(&value.dimension)));
    }
    Ok(())
}

fn finite_result(value: QuantityValue, path: &str) -> Result<QuantityValue,String> {
    if !value.value.is_finite() { return Err(format!("{path}: expression evaluated to a non-finite value.")); }
    Ok(value)
}

fn builtin_value(name:&str,policy:&EvaluationPolicy)->Option<QuantityValue> {
    if !policy.builtin_symbols.iter().any(|symbol|symbol==name) {return None;}
    match name {
        "pi"=>Some(scalar(std::f64::consts::PI,ZERO_DIMENSION)),
        "e"=>Some(scalar(std::f64::consts::E,ZERO_DIMENSION)),
        _=>None,
    }
}

fn eval_node_with_policy<F>(node:&AstNode,symbols:&F,path:&str,policy:&EvaluationPolicy)->Result<QuantityValue,String>
    where F:Fn(&str)->Option<QuantityValue> {
    let result=match node {
        AstNode::Number{value}=>Ok(scalar(*value,ZERO_DIMENSION)),
        AstNode::Symbol{name}=>builtin_value(name,policy).or_else(||symbols(name))
            .ok_or_else(||format!("{path}: unknown symbol “{name}”.")),
        AstNode::Unary{op,value}=>{
            let value=eval_node_with_policy(value,symbols,path,policy)?;
            match op.as_str() {
                "+"=>Ok(value),"-"=>Ok(scalar(-value.value,value.dimension)),
                _=>Err(format!("{path}: unsupported unary operator “{op}”.")),
            }
        },
        AstNode::Binary{op,left,right}=>{
            let left=eval_node_with_policy(left,symbols,path,policy)?;
            let right=eval_node_with_policy(right,symbols,path,policy)?;
            match op.as_str() {
                "+"|"-"=>{
                    let result_dimension=if policy_same_dimension(&left.dimension,&right.dimension,policy) {left.dimension}
                        else if policy.allow_dimensionless_zero_addition&&left.value==0.0&&policy_same_dimension(&left.dimension,&ZERO_DIMENSION,policy) {right.dimension}
                        else if policy.allow_dimensionless_zero_addition&&right.value==0.0&&policy_same_dimension(&right.dimension,&ZERO_DIMENSION,policy) {left.dimension}
                        else {return Err(format!("{path}: cannot {} {} and {}.",if op=="+"{"add"}else{"subtract"},dimension_label(&left.dimension),dimension_label(&right.dimension)));};
                    Ok(scalar(if op=="+"{left.value+right.value}else{left.value-right.value},result_dimension))
                },
                "*"=>Ok(scalar(left.value*right.value,combine_dimension(&left.dimension,&right.dimension,1.0))),
                "/"=>{if right.value==0.0{return Err(format!("{path}: division by zero."));}
                    Ok(scalar(left.value/right.value,combine_dimension(&left.dimension,&right.dimension,-1.0)))},
                "^"=>{
                    policy_require_dimension(right,ZERO_DIMENSION,path,"the exponent",policy)?;
                    if !policy_same_dimension(&left.dimension,&ZERO_DIMENSION,policy)&&right.value.fract()!=0.0 {
                        return Err(format!("{path}: a dimensional value can only be raised to an integer power."));
                    }
                    Ok(scalar(left.value.powf(right.value),left.dimension.map(|power|power*right.value)))
                },
                _=>Err(format!("{path}: unsupported operator “{op}”.")),
            }
        },
        AstNode::Call{name,args}=>{
            if !allowed(&policy.allowed_functions,name){return Err(format!("{path}: unsupported function “{name}”."));}
            let args=args.iter().map(|argument|eval_node_with_policy(argument,symbols,path,policy)).collect::<Result<Vec<_>,_>>()?;
            eval_call(name,&args,path,policy)
        },
    }?;
    if policy.require_finite_intermediates {finite_result(result,path)}else{Ok(result)}
}

fn eval_call(name: &str, args: &[QuantityValue], path: &str, policy:&EvaluationPolicy) -> Result<QuantityValue, String> {
    let unary_dimensionless = ["sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh", "exp", "log", "ln", "log10"];
    if unary_dimensionless.contains(&name) {
        if args.len() != 1 { return Err(format!("{path}: {name} expects one argument.")); }
        policy_require_dimension(args[0], ZERO_DIMENSION, path, name,policy)?;
        return Ok(scalar(evaluate_function(name,&[args[0].value])?,ZERO_DIMENSION));
    }
    match name {
        "sqrt"=>{
            if args.len()!=1{return Err(format!("{path}: sqrt expects one argument."));}
            Ok(scalar(args[0].value.sqrt(),args[0].dimension.map(|power|power/2.0)))
        },
        "abs"|"floor"|"ceil"|"sign"=>{
            if args.len()!=1{return Err(format!("{path}: {name} expects one argument."));}
            let value=if name=="sign" {
                match policy.sign_zero_mode {
                    SignZeroMode::SignedOne=>args[0].value.signum(),
                    SignZeroMode::PreserveZero=>if args[0].value>0.0{1.0}else if args[0].value<0.0{-1.0}else{args[0].value},
                }
            }else{evaluate_function(name,&[args[0].value])?};
            Ok(scalar(value,args[0].dimension))
        },
        "min"|"max"=>{
            let first=args.first().ok_or_else(||format!("{path}: {name} expects at least one argument."))?;
            for value in &args[1..]{policy_require_dimension(*value,first.dimension,path,name,policy)?;}
            let values=args.iter().map(|argument|argument.value).collect::<Vec<_>>();
            Ok(scalar(evaluate_function(name,&values)?,first.dimension))
        },
        "pow"=>{
            if args.len()!=2{return Err(format!("{path}: pow expects two arguments."));}
            policy_require_dimension(args[1],ZERO_DIMENSION,path,"pow exponent",policy)?;
            if !policy_same_dimension(&args[0].dimension,&ZERO_DIMENSION,policy)&&args[1].value.fract()!=0.0 {
                return Err(format!("{path}: pow needs an integer exponent for dimensional values."));
            }
            Ok(scalar(args[0].value.powf(args[1].value),args[0].dimension.map(|power|power*args[1].value)))
        },
        _=>Err(format!("{path}: unknown function “{name}”.")),
    }
}

/// Compile once and evaluate through a caller-owned typed symbol lookup.
#[derive(Clone,Debug)]
pub struct CompiledExpression {
    tree:AstNode,
    symbols:std::collections::HashSet<String>,
    policy:EvaluationPolicy,
}

fn finite_literals(node:&AstNode)->bool {
    match node {
        AstNode::Number{value}=>value.is_finite(),
        AstNode::Symbol{..}=>true,
        AstNode::Unary{value,..}=>finite_literals(value),
        AstNode::Binary{left,right,..}=>finite_literals(left)&&finite_literals(right),
        AstNode::Call{args,..}=>args.iter().all(finite_literals),
    }
}

impl CompiledExpression {
    pub fn compile(source:&str,policy:EvaluationPolicy,path:&str)->Result<Self,String> {
        if !policy.dimension_tolerance.is_finite()||policy.dimension_tolerance<0.0 {
            return Err("Expression dimension tolerance must be finite and nonnegative.".into());
        }
        let inspected=inspect_expression(source)?;
        if policy.require_finite_intermediates&&!finite_literals(&inspected.tree) {
            return Err("Expression contains a non-finite number.".into());
        }
        for name in &inspected.calls {
            if !allowed(&policy.allowed_functions,name){return Err(format!("{path}: unsupported function “{name}”."));}
        }
        Ok(Self{tree:inspected.tree,symbols:inspected.symbols.into_iter().collect(),policy})
    }
    pub fn uses_symbol(&self,symbol:&str)->bool {self.symbols.contains(symbol)}
    pub fn evaluate_with<F>(&self,symbols:F,path:&str)->Result<QuantityValue,String>
        where F:Fn(&str)->Option<QuantityValue> {
        finite_result(eval_node_with_policy(&self.tree,&symbols,path,&self.policy)?,path)
    }
    pub fn evaluate(&self,symbols:&Map<String,Value>,path:&str)->Result<QuantityValue,String> {
        self.evaluate_with(|name|symbols.get(name).and_then(value_quantity),path)
    }
}

#[derive(Clone,Debug)]
pub struct CompiledQuantity {
    expression:CompiledExpression,
    unit:Unit,
    unit_name:String,
}

impl CompiledQuantity {
    pub fn compile(quantity:&Value,policy:EvaluationPolicy,path:&str)->Result<Self,String> {
        let (source,unit_name)=quantity_parts(quantity,path)?;
        Ok(Self{expression:CompiledExpression::compile(source,policy,path)?,unit:get_unit(unit_name)?,unit_name:unit_name.to_string()})
    }
    pub fn uses_symbol(&self,symbol:&str)->bool {self.expression.uses_symbol(symbol)}
    pub fn evaluate_with<F>(&self,symbols:F,path:&str)->Result<f64,String>
        where F:Fn(&str)->Option<QuantityValue> {
        let result=self.expression.evaluate_with(symbols,path)?;
        let value=if policy_same_dimension(&result.dimension,&self.unit.dimension,&self.expression.policy){result.value}
            else if policy_same_dimension(&result.dimension,&ZERO_DIMENSION,&self.expression.policy){result.value*self.unit.scale}
            else{return Err(format!("{path}: unit {} expects {}, expression has {}.",self.unit_name,dimension_label(&self.unit.dimension),dimension_label(&result.dimension)));};
        if !value.is_finite(){return Err(format!("{path}: expression evaluated to a non-finite value."));}
        Ok(value)
    }
    pub fn evaluate(&self,symbols:&Map<String,Value>,path:&str)->Result<f64,String>{
        self.evaluate_with(|name|symbols.get(name).and_then(value_quantity),path)
    }
}

pub fn evaluate_model_expression(
    source: &str,
    symbols: &Map<String, Value>,
    path: &str,
    allowed_functions: &[String],
) -> Result<QuantityValue, String> {
    CompiledExpression::compile(source,EvaluationPolicy::legacy(allowed_functions),path)?.evaluate(symbols,path)
}

fn quantity_parts<'a>(quantity: &'a Value, path: &str) -> Result<(&'a str, &'a str), String> {
    let expression = quantity
        .get("expression")
        .and_then(Value::as_str)
        .ok_or_else(|| format!("{path}: expected an expression and unit."))?;
    let unit = quantity
        .get("unit")
        .and_then(Value::as_str)
        .ok_or_else(|| format!("{path}: expected an expression and unit."))?;
    Ok((expression, unit))
}

pub fn evaluate_quantity(
    quantity: &Value,
    symbols: &Map<String, Value>,
    path: &str,
    allowed_functions: &[String],
) -> Result<f64, String> {
    let (expression, unit_name) = quantity_parts(quantity, path)?;
    let unit = get_unit(unit_name)?;
    let result = evaluate_model_expression(expression, symbols, path, allowed_functions)?;
    if same_dimension(&result.dimension, &unit.dimension) {
        return Ok(result.value);
    }
    if same_dimension(&result.dimension, &ZERO_DIMENSION) && !same_dimension(&unit.dimension, &ZERO_DIMENSION) {
        return Ok(result.value * unit.scale);
    }
    Err(format!(
        "{path}: unit {unit_name} expects {}, expression has {}.",
        dimension_label(&unit.dimension),
        dimension_label(&result.dimension)
    ))
}

fn infer_node_dimension(
    node: &AstNode,
    symbols: &Map<String, Value>,
    path: &str,
    policy: &EvaluationPolicy,
) -> Result<Dimension, String> {
    match node {
        AstNode::Number { .. } => Ok(ZERO_DIMENSION),
        AstNode::Symbol { name } => {
            if builtin_value(name, policy).is_some() {
                return Ok(ZERO_DIMENSION);
            }
            symbols
                .get(name)
                .and_then(value_quantity)
                .map(|value| value.dimension)
                .ok_or_else(|| format!("{path}: unknown symbol “{name}”."))
        }
        AstNode::Unary { value, .. } => infer_node_dimension(value, symbols, path, policy),
        AstNode::Binary { op, left, right } => {
            let left_dimension = infer_node_dimension(left, symbols, path, policy)?;
            let right_dimension = infer_node_dimension(right, symbols, path, policy)?;
            match op.as_str() {
                "+" | "-" => {
                    if !policy_same_dimension(&left_dimension, &right_dimension, policy) {
                        let lookup = |name: &str| symbols.get(name).and_then(value_quantity);
                        let left_is_zero = policy.allow_dimensionless_zero_addition && eval_node_with_policy(left, &lookup, path, policy).is_ok_and(dimensionless_zero);
                        let right_is_zero = policy.allow_dimensionless_zero_addition && eval_node_with_policy(right, &lookup, path, policy).is_ok_and(dimensionless_zero);
                        if left_is_zero { return Ok(right_dimension); }
                        if right_is_zero { return Ok(left_dimension); }
                        return Err(format!(
                            "{path}: cannot {} {} and {}.",
                            if op == "+" { "add" } else { "subtract" },
                            dimension_label(&left_dimension),
                            dimension_label(&right_dimension)
                        ));
                    }
                    Ok(left_dimension)
                }
                "*" => Ok(combine_dimension(&left_dimension, &right_dimension, 1.0)),
                "/" => Ok(combine_dimension(&left_dimension, &right_dimension, -1.0)),
                "^" => infer_power_dimension(left, right, left_dimension, right_dimension, symbols, path, policy, "a dimensional value can only be raised to an integer constant power."),
                _ => Err(format!("{path}: unsupported operator “{op}”.")),
            }
        }
        AstNode::Call { name, args } => {
            if !allowed(&policy.allowed_functions, name) {
                return Err(format!("{path}: unsupported function “{name}”."));
            }
            let dimensions = args
                .iter()
                .map(|argument| infer_node_dimension(argument, symbols, path, policy))
                .collect::<Result<Vec<_>, _>>()?;
            let unary_dimensionless = ["sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh", "exp", "log", "ln", "log10"];
            if unary_dimensionless.contains(&name.as_str()) {
                if dimensions.len() != 1 {
                    return Err(format!("{path}: {name} expects one argument."));
                }
                policy_require_dimension(scalar(0.0, dimensions[0]), ZERO_DIMENSION, path, name, policy)?;
                return Ok(ZERO_DIMENSION);
            }
            match name.as_str() {
                "re" | "im" | "conj" => {
                    if dimensions.len() != 1 { return Err(format!("{path}: {name} expects one argument.")); }
                    Ok(dimensions[0])
                }
                "sqrt" => {
                    if dimensions.len() != 1 { return Err(format!("{path}: sqrt expects one argument.")); }
                    Ok(dimensions[0].map(|power| power / 2.0))
                }
                "abs" | "floor" | "ceil" | "sign" => {
                    if dimensions.len() != 1 { return Err(format!("{path}: {name} expects one argument.")); }
                    Ok(dimensions[0])
                }
                "min" | "max" => {
                    let Some(first) = dimensions.first() else { return Err(format!("{path}: {name} expects at least one argument.")); };
                    for dimension in &dimensions[1..] {
                        policy_require_dimension(scalar(0.0, *dimension), *first, path, name, policy)?;
                    }
                    Ok(*first)
                }
                "pow" => {
                    if dimensions.len() != 2 { return Err(format!("{path}: pow expects two arguments.")); }
                    policy_require_dimension(scalar(0.0, dimensions[1]), ZERO_DIMENSION, path, "pow exponent", policy)?;
                    infer_power_dimension(&args[0], &args[1], dimensions[0], dimensions[1], symbols, path, policy, "pow needs an integer constant exponent for dimensional values.")
                }
                _ => Err(format!("{path}: unknown function “{name}”.")),
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn infer_power_dimension(
    base: &AstNode,
    exponent_node: &AstNode,
    base_dimension: Dimension,
    exponent_dimension: Dimension,
    symbols: &Map<String, Value>,
    path: &str,
    policy: &EvaluationPolicy,
    non_integer_error: &str,
) -> Result<Dimension, String> {
    if !policy_same_dimension(&exponent_dimension, &ZERO_DIMENSION, policy) {
        return Err(format!("{path}: the exponent must be dimensionless."));
    }
    // The result is dimensionless for every dimensionless exponent. Inference
    // must not evaluate that exponent at a fabricated coordinate or frequency.
    if policy_same_dimension(&base_dimension, &ZERO_DIMENSION, policy) {
        return Ok(ZERO_DIMENSION);
    }
    let exponent_symbols = node_symbols(exponent_node);
    let exponent = if exponent_symbols.iter().any(|symbol| symbol == "freq") {
        None
    } else {
        let value = eval_node_with_policy(exponent_node, &|name| symbols.get(name).and_then(value_quantity), path, policy)?.value;
        value.is_finite().then_some(value)
    };
    if !exponent.is_some_and(|value| value.fract() == 0.0) {
        return Err(format!("{path}: {non_integer_error}"));
    }
    let power = exponent.unwrap_or(0.0);
    let _ = base;
    Ok(base_dimension.map(|dimension| dimension * power))
}

pub fn infer_quantity_dimension(
    quantity: &Value,
    symbols: &Map<String, Value>,
    path: &str,
    allowed_functions: &[String],
) -> Result<Dimension, String> {
    infer_quantity_dimension_with_policy(quantity, symbols, path, &EvaluationPolicy::legacy(allowed_functions))
}

pub fn infer_quantity_dimension_with_policy(
    quantity: &Value,
    symbols: &Map<String, Value>,
    path: &str,
    policy: &EvaluationPolicy,
) -> Result<Dimension, String> {
    let (expression, unit_name) = quantity_parts(quantity, path)?;
    let unit = get_unit(unit_name)?;
    let tree = inspect_expression(expression)?.tree;
    let expression_dimension = infer_node_dimension(&tree, symbols, path, policy)?;
    if policy_same_dimension(&expression_dimension, &unit.dimension, policy) {
        return Ok(expression_dimension);
    }
    if policy_same_dimension(&expression_dimension, &ZERO_DIMENSION, policy) && !policy_same_dimension(&unit.dimension, &ZERO_DIMENSION, policy) {
        return Ok(unit.dimension);
    }
    Err(format!(
        "{path}: unit {unit_name} expects {}, expression has {}.",
        dimension_label(&unit.dimension),
        dimension_label(&expression_dimension)
    ))
}

fn resolve_parameter(
    symbol: &str,
    by_symbol: &HashMap<String, Value>,
    resolved: &mut Map<String, Value>,
    active: &mut Vec<String>,
    reserved_symbols: &[String],
    policy: &EvaluationPolicy,
) -> Result<Value, String> {
    if let Some(value)=builtin_value(symbol,policy) {return Ok(json!({"value":value.value,"dimension":value.dimension}));}
    if let Some(value) = resolved.get(symbol) {
        return Ok(value.clone());
    }
    let parameter = by_symbol
        .get(symbol)
        .ok_or_else(|| format!("Unknown parameter symbol “{symbol}”."))?;
    if active.iter().any(|entry| entry == symbol) {
        return Err(format!("Parameter dependency cycle includes “{symbol}”."));
    }
    active.push(symbol.to_string());
    let expression = parameter.get("expression").and_then(Value::as_str)
        .ok_or_else(|| format!("Parameter “{symbol}” has no expression."))?;
    let inspected = inspect_expression(expression)?;
    let mut dependencies = Map::new();
    for dependency in inspected.symbols {
        let value = resolve_parameter(&dependency, by_symbol, resolved, active, reserved_symbols, policy)?;
        dependencies.insert(dependency, value);
    }
    let evaluated = CompiledQuantity::compile(
        &json!({ "expression": expression, "unit": parameter.get("unit").and_then(Value::as_str).unwrap_or("") }),
        policy.clone(),
        &format!("parameter {symbol}"),
    )?.evaluate(&dependencies,&format!("parameter {symbol}"))?;
    let unit = get_unit(parameter.get("unit").and_then(Value::as_str).unwrap_or(""))?;
    let value = json!({ "value": evaluated, "dimension": unit.dimension });
    active.pop();
    resolved.insert(symbol.to_string(), value.clone());
    let _ = reserved_symbols;
    Ok(value)
}

pub fn resolve_parameters(
    parameters: &[Value],
    reserved_symbols: &[String],
    allowed_functions: &[String],
    parameter_path: &str,
) -> Result<Map<String, Value>, String> {
    resolve_parameters_with_policy(parameters,reserved_symbols,&EvaluationPolicy::legacy(allowed_functions),parameter_path)
}

pub fn resolve_parameters_with_policy(
    parameters: &[Value],
    reserved_symbols: &[String],
    policy: &EvaluationPolicy,
    parameter_path: &str,
) -> Result<Map<String, Value>, String> {
    let mut by_symbol = HashMap::new();
    for (index, parameter) in parameters.iter().enumerate() {
        let symbol = parameter.get("symbol").and_then(Value::as_str)
            .ok_or_else(||format!("{parameter_path}[{index}].symbol must be a string."))?;
        if reserved_symbols.iter().any(|reserved| reserved == symbol) {
            return Err(format!(
                "{parameter_path}[{index}].symbol “{symbol}” is reserved for a built-in expression value and cannot be redefined."
            ));
        }
        if by_symbol.insert(symbol.to_string(), parameter.clone()).is_some() {
            return Err(format!("Duplicate parameter symbol “{symbol}”."));
        }
    }
    let mut resolved = Map::new();
    let mut active = Vec::new();
    for parameter in parameters {
        if let Some(symbol) = parameter.get("symbol").and_then(Value::as_str) {
            resolve_parameter(symbol, &by_symbol, &mut resolved, &mut active, reserved_symbols, policy)?;
        }
    }
    Ok(resolved)
}

pub fn symbols_from_pairs(values: &[(String, f64)]) -> Map<String, Value> {
    values.iter().map(|(name, value)| (name.clone(), json!(*value))).collect()
}

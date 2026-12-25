use crate::expression::{AstNode, parse_expression};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};

#[repr(C)]
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
pub struct ComplexValue {
    pub re: f64,
    pub im: f64,
}

impl ComplexValue {
    fn add(self, other: Self) -> Self { Self { re: self.re + other.re, im: self.im + other.im } }
    fn sub(self, other: Self) -> Self { Self { re: self.re - other.re, im: self.im - other.im } }
    fn mul(self, other: Self) -> Self { Self { re: self.re * other.re - self.im * other.im, im: self.re * other.im + self.im * other.re } }
    fn scale(self, value: f64) -> Self { Self { re: self.re * value, im: self.im * value } }
    fn div(self, other: Self) -> Self {
        let denominator = other.re * other.re + other.im * other.im;
        Self { re: (self.re * other.re + self.im * other.im) / denominator, im: (self.im * other.re - self.re * other.im) / denominator }
    }
    fn abs(self) -> f64 { self.re.hypot(self.im) }
    fn ln(self) -> Self { Self { re: self.abs().ln(), im: self.im.atan2(self.re) } }
    fn exp(self) -> Self { let radius = self.re.exp(); Self { re: radius * self.im.cos(), im: radius * self.im.sin() } }
    fn pow(self, other: Self) -> Self { self.ln().mul(other).exp() }
    fn sqrt(self) -> Self {
        let magnitude = self.abs();
        Self { re: ((magnitude + self.re) * 0.5).max(0.0).sqrt(), im: self.im.signum() * ((magnitude - self.re) * 0.5).max(0.0).sqrt() }
    }
}

fn real(value: ComplexValue, name: &str) -> Result<f64, String> {
    if value.im.abs() > 1e-12 * value.re.abs().max(1.0) {
        Err(format!("{name} requires a real-valued argument."))
    } else { Ok(value.re) }
}

fn unary<'a>(name: &str, args: &'a [ComplexValue]) -> Result<ComplexValue, String> {
    if args.len() != 1 { return Err(format!("{name} expects one argument.")); }
    Ok(args[0])
}

fn evaluate_call(name: &str, args: &[ComplexValue]) -> Result<ComplexValue, String> {
    let one = || unary(name, args);
    let value = match name {
        "re" => ComplexValue { re: one()?.re, im: 0.0 },
        "im" => ComplexValue { re: one()?.im, im: 0.0 },
        "conj" => { let value = one()?; ComplexValue { re: value.re, im: -value.im } },
        "abs" => ComplexValue { re: one()?.abs(), im: 0.0 },
        "exp" => one()?.exp(),
        "log" | "ln" => one()?.ln(),
        "log10" => one()?.ln().scale(1.0 / 10.0_f64.ln()),
        "sqrt" => one()?.sqrt(),
        "sin" => { let z = one()?; ComplexValue { re: z.re.sin() * z.im.cosh(), im: z.re.cos() * z.im.sinh() } },
        "cos" => { let z = one()?; ComplexValue { re: z.re.cos() * z.im.cosh(), im: -z.re.sin() * z.im.sinh() } },
        "tan" => {
            let z = one()?;
            ComplexValue { re: (2.0 * z.re).sin() / ((2.0 * z.re).cos() + (2.0 * z.im).cosh()), im: (2.0 * z.im).sinh() / ((2.0 * z.re).cos() + (2.0 * z.im).cosh()) }
        }
        "sinh" => { let z = one()?; ComplexValue { re: z.re.sinh() * z.im.cos(), im: z.re.cosh() * z.im.sin() } },
        "cosh" => { let z = one()?; ComplexValue { re: z.re.cosh() * z.im.cos(), im: z.re.sinh() * z.im.sin() } },
        "tanh" => {
            let z = one()?;
            ComplexValue { re: (2.0 * z.re).sinh() / ((2.0 * z.re).cosh() + (2.0 * z.im).cos()), im: (2.0 * z.im).sin() / ((2.0 * z.re).cosh() + (2.0 * z.im).cos()) }
        }
        "asin" => {
            let z = one()?;
            let iz = ComplexValue { re: -z.im, im: z.re };
            let root = ComplexValue { re: 1.0, im: 0.0 }.sub(z.mul(z)).sqrt();
            let value = iz.add(root).ln();
            ComplexValue { re: value.im, im: -value.re }
        }
        "acos" => {
            let z = one()?;
            let asin = evaluate_call("asin", &[z])?;
            ComplexValue { re: std::f64::consts::FRAC_PI_2 - asin.re, im: -asin.im }
        }
        "atan" => {
            let z = one()?;
            let iz = ComplexValue { re: -z.im, im: z.re };
            let top = ComplexValue { re: 1.0, im: 0.0 }.add(iz);
            let bottom = ComplexValue { re: 1.0, im: 0.0 }.sub(iz);
            let value = top.div(bottom).ln();
            ComplexValue { re: value.im * 0.5, im: -value.re * 0.5 }
        }
        "floor" | "ceil" | "sign" => {
            let value = real(one()?, name)?;
            ComplexValue { re: match name { "floor" => value.floor(), "ceil" => value.ceil(), _ => value.signum() }, im: 0.0 }
        }
        "min" | "max" => {
            if args.is_empty() { return Err(format!("{name} expects at least one argument.")); }
            let mut value = real(args[0], name)?;
            for argument in &args[1..] {
                let next = real(*argument, name)?;
                value = if name == "min" { value.min(next) } else { value.max(next) };
            }
            ComplexValue { re: value, im: 0.0 }
        }
        "pow" if args.len() == 2 => args[0].pow(args[1]),
        "pow" => return Err("pow expects two arguments.".into()),
        _ => return Err(format!("Unsupported pointwise expression function {name:?}.")),
    };
    Ok(value)
}

/// Evaluate a function call whose arguments have already been evaluated.
/// Solver expression evaluators use this to share the core's complex
/// function semantics while handling their own field and operator symbols.
pub fn evaluate_complex_call(name: &str, args: &[ComplexValue]) -> Result<ComplexValue, String> {
    evaluate_call(name, args)
}

pub fn evaluate_complex_ast(node: &AstNode, symbols: &HashMap<String, ComplexValue>) -> Result<ComplexValue, String> {
    match node {
        AstNode::Number { value } => Ok(ComplexValue { re: *value, im: 0.0 }),
        AstNode::Symbol { name } if name == "pi" => Ok(ComplexValue { re: std::f64::consts::PI, im: 0.0 }),
        AstNode::Symbol { name } if name == "e" => Ok(ComplexValue { re: std::f64::consts::E, im: 0.0 }),
        AstNode::Symbol { name } => symbols.get(name).copied().ok_or_else(|| format!("Unknown pointwise expression symbol {name:?}.")),
        AstNode::Unary { op, value } => {
            let value = evaluate_complex_ast(value, symbols)?;
            match op.as_str() { "+" => Ok(value), "-" => Ok(value.scale(-1.0)), _ => Err(format!("Unsupported pointwise unary operator {op:?}.")) }
        }
        AstNode::Binary { op, left, right } => {
            let left = evaluate_complex_ast(left, symbols)?;
            let right = evaluate_complex_ast(right, symbols)?;
            match op.as_str() { "+" => Ok(left.add(right)), "-" => Ok(left.sub(right)), "*" => Ok(left.mul(right)), "/" => Ok(left.div(right)), "^" => Ok(left.pow(right)), _ => Err(format!("Unsupported pointwise operator {op:?}.")) }
        }
        AstNode::Call { name, args } => {
            let values = args.iter().map(|argument| evaluate_complex_ast(argument, symbols)).collect::<Result<Vec<_>, _>>()?;
            evaluate_call(name, &values)
        }
    }
}

fn evaluate_named(
    symbol: &str,
    definitions: &HashMap<String, AstNode>,
    symbols: &mut HashMap<String, ComplexValue>,
    active: &mut Vec<String>,
) -> Result<ComplexValue, String> {
    if let Some(value) = symbols.get(symbol) { return Ok(*value); }
    let tree = definitions.get(symbol).ok_or_else(|| format!("Unknown pointwise expression symbol {symbol:?}."))?;
    if let Some(index) = active.iter().position(|entry| entry == symbol) {
        let mut cycle = active[index..].to_vec(); cycle.push(symbol.to_string());
        return Err(format!("Pointwise variable dependency cycle: {}.", cycle.join(" → ")));
    }
    active.push(symbol.to_string());
    let value = evaluate_ast_with_definitions(tree, definitions, symbols, active);
    active.pop();
    let value = value?;
    if !value.re.is_finite() || !value.im.is_finite() { return Err(format!("Pointwise variable {symbol} evaluated to a non-finite value.")); }
    symbols.insert(symbol.to_string(), value);
    Ok(value)
}

fn evaluate_ast_with_definitions(
    node: &AstNode,
    definitions: &HashMap<String, AstNode>,
    symbols: &mut HashMap<String, ComplexValue>,
    active: &mut Vec<String>,
) -> Result<ComplexValue, String> {
    match node {
        AstNode::Symbol { name } if !symbols.contains_key(name) && definitions.contains_key(name) => evaluate_named(name, definitions, symbols, active),
        AstNode::Unary { op, value } => {
            let value = evaluate_ast_with_definitions(value, definitions, symbols, active)?;
            match op.as_str() { "+" => Ok(value), "-" => Ok(value.scale(-1.0)), _ => Err(format!("Unsupported pointwise unary operator {op:?}.")) }
        }
        AstNode::Binary { op, left, right } => {
            let left = evaluate_ast_with_definitions(left, definitions, symbols, active)?;
            let right = evaluate_ast_with_definitions(right, definitions, symbols, active)?;
            match op.as_str() { "+" => Ok(left.add(right)), "-" => Ok(left.sub(right)), "*" => Ok(left.mul(right)), "/" => Ok(left.div(right)), "^" => Ok(left.pow(right)), _ => Err(format!("Unsupported pointwise operator {op:?}.")) }
        }
        AstNode::Call { name, args } => {
            let values = args.iter().map(|argument| evaluate_ast_with_definitions(argument, definitions, symbols, active)).collect::<Result<Vec<_>, _>>()?;
            evaluate_call(name, &values)
        }
        _ => evaluate_complex_ast(node, symbols),
    }
}

pub fn evaluate_complex_definitions(
    definitions: &[(String, AstNode)],
    symbols: &HashMap<String, ComplexValue>,
) -> Result<HashMap<String, ComplexValue>, String> {
    let definitions = definitions.iter().cloned().collect::<HashMap<_, _>>();
    let mut values = symbols.clone();
    let mut output = HashMap::new();
    let mut active = Vec::new();
    for symbol in definitions.keys() {
        output.insert(symbol.clone(), evaluate_named(symbol, &definitions, &mut values, &mut active)?);
    }
    Ok(output)
}

/// Reusable platform-owned definition graph. The host supplies only values for
/// its input slots; same-named values intentionally override definitions.
#[derive(Clone, Debug)]
pub struct CompiledDefinitions {
    definitions: HashMap<String, AstNode>,
    inputs: Vec<String>,
    outputs: Vec<String>,
}
impl CompiledDefinitions {
    pub fn compile(definitions: &[(String, AstNode)]) -> Self {
        let definitions = definitions.iter().cloned().collect::<HashMap<_, _>>();
        let mut outputs = definitions.keys().cloned().collect::<Vec<_>>();
        outputs.sort();
        let mut inputs = outputs.clone();
        for name in &outputs {
            for symbol in crate::expression::node_symbols(&definitions[name]) {
                if !inputs.contains(&symbol) { inputs.push(symbol); }
            }
        }
        Self { definitions, inputs, outputs }
    }
    pub fn inputs(&self) -> &[String] { &self.inputs }
    pub fn outputs(&self) -> &[String] { &self.outputs }
    pub fn evaluate(&self, external: &HashMap<String, ComplexValue>) -> Result<Vec<ComplexValue>, String> {
        let mut values = external.clone();
        self.outputs.iter().map(|name| evaluate_named(name, &self.definitions, &mut values, &mut Vec::new())).collect()
    }
}

pub fn evaluate_pointwise_fields(input: &Value) -> Result<Value, String> {
    let raw_definitions = input.get("definitions").and_then(Value::as_array).ok_or("Pointwise evaluation requires a definitions array.")?;
    let mut definitions = Vec::<(String, AstNode)>::new();
    let mut definition_symbols = HashSet::new();
    for (index, definition) in raw_definitions.iter().enumerate() {
        let symbol = definition.get("symbol").and_then(Value::as_str).ok_or_else(|| format!("definitions[{index}].symbol is required."))?.to_string();
        let expression = definition.get("expression").and_then(Value::as_str).ok_or_else(|| format!("definitions[{index}].expression is required."))?;
        if !definition_symbols.insert(symbol.clone()) { return Err(format!("Duplicate pointwise variable symbol {symbol:?}.")); }
        definitions.push((symbol, parse_expression(expression)?));
    }
    let nodes = input.get("nodes").and_then(Value::as_array).ok_or("Pointwise evaluation requires mesh nodes.")?;
    let fields = input.get("fields").and_then(Value::as_object).ok_or("Pointwise evaluation requires solver field values.")?;
    let parameters = input.get("parameters").and_then(Value::as_object).cloned().unwrap_or_default();
    let frequency_hz = input.get("frequencyHz").and_then(Value::as_f64).unwrap_or(0.0);
    if !frequency_hz.is_finite() { return Err("Pointwise evaluation frequency must be finite.".into()); }
    let raw_cells=input.get("cells").and_then(Value::as_array).cloned().unwrap_or_default();
    let material_fields=input.get("materialFieldsByCell").and_then(Value::as_object).cloned().unwrap_or_default();
    let mut material_nodal=HashMap::<String,(Vec<f64>,Vec<usize>)>::new();
    for (symbol,field) in &material_fields {
        material_nodal.insert(symbol.clone(),(vec![0.0;nodes.len()],vec![0;nodes.len()]));
        let real_cells=field.get("real").and_then(Value::as_array).ok_or_else(||format!("Material field {symbol} has no real cell values."))?;
        for (cell_index,raw_cell) in raw_cells.iter().enumerate() {
            let cell_nodes=raw_cell.as_array().or_else(||raw_cell.get("nodes").and_then(Value::as_array)).ok_or_else(||format!("cells[{cell_index}] must contain node indices."))?;
            let local_values=real_cells.get(cell_index).and_then(Value::as_array).ok_or_else(||format!("Material field {symbol} has no values for cell {cell_index}."))?;
            for (local_index,node) in cell_nodes.iter().enumerate() {
                let node=node.as_u64().ok_or_else(||format!("cells[{cell_index}] contains an invalid node index."))? as usize;
                let value=local_values.get(local_index).and_then(Value::as_f64).ok_or_else(||format!("Material field {symbol} has no value at cell {cell_index}, local node {local_index}."))?;
                let (sums,counts)=material_nodal.get_mut(symbol).expect("material sum allocated");
                let sum=sums.get_mut(node).ok_or_else(||format!("Material field {symbol} references missing node {node}."))?;
                *sum+=value;counts[node]+=1;
            }
        }
        let (sums,counts)=material_nodal.get_mut(symbol).unwrap();
        for (sum,count) in sums.iter_mut().zip(counts.iter()) {
            if *count>0 { *sum/=*count as f64; }
        }
    }
    let mut nodal_output=Map::new();
    let mut real_values = definitions.iter().map(|(symbol, _)| (symbol.clone(), Vec::<f64>::with_capacity(nodes.len()))).collect::<HashMap<_, _>>();
    let mut imaginary_values = real_values.keys().map(|symbol| (symbol.clone(), Vec::<f64>::with_capacity(nodes.len()))).collect::<HashMap<_, _>>();
    for (node_index, node) in nodes.iter().enumerate() {
        let coordinates = node.as_array().ok_or_else(|| format!("nodes[{node_index}] must contain coordinates."))?;
        let mut symbols = HashMap::<String, ComplexValue>::new();
        for (name, parameter) in &parameters {
            let value = parameter.as_f64().or_else(|| parameter.get("value").and_then(Value::as_f64)).ok_or_else(|| format!("Parameter {name} has no finite numeric value."))?;
            symbols.insert(name.clone(), ComplexValue { re: value, im: 0.0 });
        }
        for (index, axis) in ["x", "y", "z"].iter().enumerate() {
            let coordinate = coordinates.get(index).and_then(Value::as_f64).unwrap_or(0.0);
            symbols.insert((*axis).to_string(), ComplexValue { re: coordinate, im: 0.0 });
        }
        symbols.insert("freq".into(), ComplexValue { re: frequency_hz, im: 0.0 });
        symbols.insert("omega".into(), ComplexValue { re: frequency_hz * 2.0 * std::f64::consts::PI, im: 0.0 });
        for (name, field) in fields {
            let real = field.get("real").and_then(Value::as_array).and_then(|values| values.get(node_index)).and_then(Value::as_f64)
                .ok_or_else(|| format!("Field {name} has no real value at node {node_index}."))?;
            let imaginary = field.get("imag").or_else(|| field.get("imaginary")).and_then(Value::as_array).and_then(|values| values.get(node_index)).and_then(Value::as_f64).unwrap_or(0.0);
            symbols.insert(name.clone(), ComplexValue { re: real, im: imaginary });
        }
        for (name,(values,_)) in &material_nodal { symbols.insert(name.clone(),ComplexValue{re:values[node_index],im:0.0}); }
        let values = evaluate_complex_definitions(&definitions, &symbols)?;
        for (symbol, _) in &definitions {
            let value = values.get(symbol).ok_or_else(|| format!("Pointwise variable {symbol} was not evaluated."))?;
            real_values.get_mut(symbol).expect("definition output allocated").push(value.re);
            imaginary_values.get_mut(symbol).expect("definition output allocated").push(value.im);
        }
    }
    for (symbol, _) in &definitions {
        nodal_output.insert(symbol.clone(), json!({"real":real_values.remove(symbol).unwrap_or_default(),"imag":imaginary_values.remove(symbol).unwrap_or_default()}));
    }
    let mut cell_output=Map::new();
    if !raw_cells.is_empty() {
        let mut cell_real=definitions.iter().map(|(symbol,_)|(symbol.clone(),Vec::<Vec<f64>>::with_capacity(raw_cells.len()))).collect::<HashMap<_,_>>();
        let mut cell_imag=cell_real.keys().map(|symbol|(symbol.clone(),Vec::<Vec<f64>>::with_capacity(raw_cells.len()))).collect::<HashMap<_,_>>();
        for (cell_index,raw_cell) in raw_cells.iter().enumerate() {
            let cell_nodes=raw_cell.as_array().or_else(||raw_cell.get("nodes").and_then(Value::as_array)).ok_or_else(||format!("cells[{cell_index}] must contain node indices."))?;
            let mut local_real=definitions.iter().map(|(symbol,_)|(symbol.clone(),Vec::with_capacity(cell_nodes.len()))).collect::<HashMap<_,_>>();
            let mut local_imag=local_real.keys().map(|symbol|(symbol.clone(),Vec::with_capacity(cell_nodes.len()))).collect::<HashMap<_,_>>();
            for (local_index,node) in cell_nodes.iter().enumerate() {
                let node=node.as_u64().ok_or_else(||format!("cells[{cell_index}] contains an invalid node index."))? as usize;
                let coordinates=nodes.get(node).and_then(Value::as_array).ok_or_else(||format!("cells[{cell_index}] references missing node {node}."))?;
                let mut symbols=HashMap::<String,ComplexValue>::new();
                for (name,parameter) in &parameters {
                    let value=parameter.as_f64().or_else(||parameter.get("value").and_then(Value::as_f64)).ok_or_else(||format!("Parameter {name} has no finite numeric value."))?;
                    symbols.insert(name.clone(),ComplexValue{re:value,im:0.0});
                }
                for (axis,coordinate) in ["x","y","z"].iter().zip(coordinates) { symbols.insert((*axis).to_string(),ComplexValue{re:coordinate.as_f64().unwrap_or(0.0),im:0.0}); }
                symbols.insert("freq".into(),ComplexValue{re:frequency_hz,im:0.0});
                symbols.insert("omega".into(),ComplexValue{re:frequency_hz*2.0*std::f64::consts::PI,im:0.0});
                for (name,field) in fields {
                    let real=field.get("real").and_then(Value::as_array).and_then(|values|values.get(node)).and_then(Value::as_f64).ok_or_else(||format!("Field {name} has no real value at node {node}."))?;
                    let imaginary=field.get("imag").or_else(||field.get("imaginary")).and_then(Value::as_array).and_then(|values|values.get(node)).and_then(Value::as_f64).unwrap_or(0.0);
                    symbols.insert(name.clone(),ComplexValue{re:real,im:imaginary});
                }
                for (name,field) in &material_fields {
                    let real=field.get("real").and_then(Value::as_array).and_then(|values|values.get(cell_index)).and_then(Value::as_array).and_then(|values|values.get(local_index)).and_then(Value::as_f64).ok_or_else(||format!("Material field {name} has no value at cell {cell_index}, local node {local_index}."))?;
                    let imaginary=field.get("imag").or_else(||field.get("imaginary")).and_then(Value::as_array).and_then(|values|values.get(cell_index)).and_then(Value::as_array).and_then(|values|values.get(local_index)).and_then(Value::as_f64).unwrap_or(0.0);
                    symbols.insert(name.clone(),ComplexValue{re:real,im:imaginary});
                }
                let values=evaluate_complex_definitions(&definitions,&symbols)?;
                for (symbol,_) in &definitions { let value=values.get(symbol).ok_or_else(||format!("Pointwise variable {symbol} was not evaluated."))?;local_real.get_mut(symbol).unwrap().push(value.re);local_imag.get_mut(symbol).unwrap().push(value.im); }
            }
            for (symbol,_) in &definitions { cell_real.get_mut(symbol).unwrap().push(local_real.remove(symbol).unwrap_or_default());cell_imag.get_mut(symbol).unwrap().push(local_imag.remove(symbol).unwrap_or_default()); }
        }
        for (symbol,_) in &definitions { cell_output.insert(symbol.clone(),json!({"real":cell_real.remove(symbol).unwrap_or_default(),"imag":cell_imag.remove(symbol).unwrap_or_default()})); }
    }
    Ok(json!({"fields":nodal_output,"cellFields":cell_output}))
}

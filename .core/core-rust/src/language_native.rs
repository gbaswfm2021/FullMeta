//! Stable C boundary for compiled language expressions; see core-native.h.
use crate::language::CompiledExpression;
use crate::pointwise::ComplexValue;
use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use crate::quantity::{self, EvaluationPolicy, QuantityValue};
use serde_json::Value;

type CoreComplex = ComplexValue;

thread_local! {
    static HANDLES: RefCell<HashMap<u64, Arc<CompiledExpression>>> = RefCell::new(HashMap::new());
    static ERROR: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static QUANTITIES: RefCell<HashMap<u64, Arc<QuantityProgram>>> = RefCell::new(HashMap::new());
    static DEFINITIONS: RefCell<HashMap<u64, Arc<crate::pointwise::CompiledDefinitions>>> = RefCell::new(HashMap::new());
    static CONTEXTS: RefCell<HashMap<u64, Arc<LanguageContext>>> = RefCell::new(HashMap::new());
}
static NEXT: AtomicU64 = AtomicU64::new(1);

fn next_handle() -> Result<u64, String> {
    let mut handle = NEXT.load(Ordering::Relaxed);
    loop {
        let next = handle.checked_add(1).ok_or("Core handle space exhausted.")?;
        match NEXT.compare_exchange_weak(handle, next, Ordering::Relaxed, Ordering::Relaxed) {
            Ok(_) => return Ok(handle), Err(actual) => handle = actual,
        }
    }
}

fn status(result: Result<(), String>) -> i32 {
    match result {
        Ok(()) => 1,
        Err(message) => { let _ = ERROR.try_with(|error| *error.borrow_mut() = message.into_bytes()); 0 }
    }
}
fn insert(expr: Arc<CompiledExpression>) -> Result<u64, String> {
    let handle = next_handle()?;
    HANDLES.with(|handles| { handles.borrow_mut().insert(handle, expr); });
    Ok(handle)
}
fn lookup(handle: u64) -> Result<Arc<CompiledExpression>, String> {
    HANDLES.with(|handles| handles.borrow().get(&handle).cloned())
        .ok_or_else(|| "Invalid expression handle on this thread.".to_string())
}

enum QuantityKind { Expression(quantity::CompiledExpression), Quantity(quantity::CompiledQuantity) }
struct QuantityProgram { kind: QuantityKind, symbols: Vec<String>, indices: HashMap<String, usize> }
struct LanguageContext {
    expressions: Vec<(String, Arc<CompiledExpression>)>,
    definitions: Option<Arc<crate::pointwise::CompiledDefinitions>>,
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn core_context_compile(request: *const u8, request_len: usize, out: *mut u64) -> i32 {
    status((|| {
        if out.is_null() { return Err("Language context pointer is null.".into()); }
        let input: Value = serde_json::from_slice(unsafe { bytes(request, request_len)? }).map_err(|e| e.to_string())?;
        fn definitions(value:Value, label:&str)->Result<Vec<(String,crate::expression::AstNode)>,String>{
            let rows:Vec<(String,Value)>=serde_json::from_value(value).map_err(|e|format!("Invalid {label}: {e}"))?;
            rows.into_iter().map(|(name,value)| {
                let ast=if let Some(source)=value.as_str(){crate::expression::parse_expression(source)}else{serde_json::from_value(value).map_err(|e|e.to_string())}
                    .map_err(|e|format!("{label} {name}: {e}"))?;
                Ok((name,ast))
            }).collect()
        }
        let variables = definitions(input.get("variables").cloned().ok_or("Context variables missing.")?,"Global variable")?;
        let pointwise = definitions(input.get("pointwise").cloned().ok_or("Context pointwise definitions missing.")?,"Pointwise variable")?;
        let operators: Vec<String> = serde_json::from_value(input.get("operators").cloned().ok_or("Context operators missing.")?).map_err(|e|e.to_string())?;
        let mut definitions = HashMap::new(); let mut declared = Vec::new();
        for (name, ast) in variables {
            if definitions.insert(name.clone(), ast).is_some() { return Err(format!("Duplicate model variable symbol {name:?}.")); }
            declared.push(name);
        }
        fn visit(name:&str, defs:&HashMap<String,crate::expression::AstNode>, done:&mut std::collections::HashSet<String>, active:&mut Vec<String>, order:&mut Vec<String>)->Result<(),String> {
            if done.contains(name) {return Ok(());}
            if let Some(i)=active.iter().position(|item|item==name) { let mut cycle=active[i..].to_vec();cycle.push(name.into());return Err(format!("Global variable dependency cycle: {}.",cycle.join(" → "))); }
            active.push(name.into());
            let ast=defs.get(name).ok_or_else(||format!("Missing global variable definition {name:?}."))?;
            for dep in crate::expression::node_symbols(ast) {if defs.contains_key(&dep){visit(&dep,defs,done,active,order)?;}}
            active.pop();done.insert(name.into());order.push(name.into());Ok(())
        }
        let mut order=Vec::new();let mut done=std::collections::HashSet::new();let mut active=Vec::new();
        for name in &declared {visit(name,&definitions,&mut done,&mut active,&mut order)?;}
        let mut expressions=Vec::with_capacity(order.len());
        for name in order {let program=CompiledExpression::from_ast(&definitions[&name],&operators)
            .map_err(|e|format!("Global variable {name}: {e}"))?;expressions.push((name,Arc::new(program)));}
        let definitions=if pointwise.is_empty(){None}else{Some(Arc::new(crate::pointwise::CompiledDefinitions::compile(&pointwise)))};
        let handle=next_handle()?;CONTEXTS.with(|items|items.borrow_mut().insert(handle,Arc::new(LanguageContext{expressions,definitions})));
        unsafe{out.write(handle);}Ok(())
    })())
}
fn context_lookup(handle:u64)->Result<Arc<LanguageContext>,String>{
    CONTEXTS.with(|items|items.borrow().get(&handle).cloned()).ok_or_else(||"Invalid language context on this thread.".into())
}
#[unsafe(no_mangle)]
pub extern "C" fn core_context_release(handle:u64)->i32{
    status(CONTEXTS.try_with(|items|items.borrow_mut().remove(&handle)).ok().flatten().map(|_|()).ok_or_else(||"Invalid language context on this thread.".into()))
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn core_context_count(handle:u64,out:*mut usize)->i32{
    status((||{if out.is_null(){return Err("Context count pointer is null.".into());}let ctx=context_lookup(handle)?;unsafe{out.write(ctx.expressions.len());}Ok(())})())
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn core_context_expression(handle:u64,index:usize,name:*mut *const u8,len:*mut usize,out:*mut u64)->i32{
    status((||{if name.is_null()||len.is_null()||out.is_null(){return Err("Context expression output is null.".into());}
        let ctx=context_lookup(handle)?;let (symbol,program)=ctx.expressions.get(index).ok_or("Context expression slot out of range.")?;
        let child=insert(program.clone())?;unsafe{name.write(symbol.as_ptr());len.write(symbol.len());out.write(child);}Ok(())})())
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn core_context_definitions(handle:u64,out:*mut u64)->i32{
    status((||{if out.is_null(){return Err("Context definitions output is null.".into());}let ctx=context_lookup(handle)?;
        let child=if let Some(defs)=&ctx.definitions{let id=next_handle()?;DEFINITIONS.with(|items|items.borrow_mut().insert(id,defs.clone()));id}else{0};
        unsafe{out.write(child);}Ok(())})())
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct QuantityInput { value: f64, dimension: [f64; 5], present: i32 }

#[repr(C)]
#[derive(Clone, Copy)]
pub struct QuantityOutput { value: f64, dimension: [f64; 5] }

#[unsafe(no_mangle)]
pub unsafe extern "C" fn core_quantity_compile(request: *const u8, request_len: usize, out: *mut u64) -> i32 {
    status((|| {
        if out.is_null() { return Err("Quantity output handle is null.".into()); }
        let request: Value = serde_json::from_slice(unsafe { bytes(request, request_len)? }).map_err(|e| e.to_string())?;
        let policy = EvaluationPolicy::from_json(request.get("policy").ok_or("Quantity policy missing.")?)?;
        let path = request.get("path").and_then(Value::as_str).unwrap_or("expression");
        let (kind, source) = if let Some(quantity) = request.get("quantity") {
            let source = quantity.get("expression").and_then(Value::as_str).ok_or("Quantity expression missing.")?;
            (QuantityKind::Quantity(quantity::CompiledQuantity::compile(quantity, policy, path)?), source)
        } else {
            let source = request.get("expression").and_then(Value::as_str).ok_or("Expression missing.")?;
            (QuantityKind::Expression(quantity::CompiledExpression::compile(source, policy, path)?), source)
        };
        let symbols = crate::expression::inspect_expression(source)?.symbols;
        let indices = symbols.iter().cloned().enumerate().map(|(index, name)| (name, index)).collect();
        let handle = next_handle()?;
        QUANTITIES.with(|items| items.borrow_mut().insert(handle, Arc::new(QuantityProgram { kind, symbols, indices })));
        unsafe { out.write(handle); }
        Ok(())
    })())
}

fn quantity_lookup(handle: u64) -> Result<Arc<QuantityProgram>, String> {
    QUANTITIES.with(|items| items.borrow().get(&handle).cloned()).ok_or_else(|| "Invalid quantity handle on this thread.".into())
}

#[unsafe(no_mangle)]
pub extern "C" fn core_quantity_release(handle: u64) -> i32 {
    status(QUANTITIES.try_with(|items| items.borrow_mut().remove(&handle)).ok().flatten().map(|_| ()).ok_or_else(|| "Invalid quantity handle on this thread.".into()))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn core_quantity_symbol_count(handle: u64, out: *mut usize) -> i32 {
    status((|| { if out.is_null() { return Err("Quantity symbol count pointer is null.".into()); }
        let program = quantity_lookup(handle)?; unsafe { out.write(program.symbols.len()); } Ok(()) })())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn core_quantity_symbol(handle: u64, index: usize, pointer: *mut *const u8, length: *mut usize) -> i32 {
    status((|| { if pointer.is_null() || length.is_null() { return Err("Quantity symbol pointer is null.".into()); }
        let program = quantity_lookup(handle)?; let name = program.symbols.get(index).ok_or("Quantity symbol index out of range.")?;
        unsafe { pointer.write(name.as_ptr()); length.write(name.len()); } Ok(()) })())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn core_quantity_evaluate_batch(handle: u64, path_pointer: *const u8, path_length: usize,
    rows: usize, values: *const QuantityInput, values_len: usize, output: *mut QuantityOutput, output_len: usize) -> i32 {
    status((|| {
        let program = quantity_lookup(handle)?;
        let path = std::str::from_utf8(unsafe { bytes(path_pointer, path_length)? }).map_err(|e| e.to_string())?;
        let count = program.symbols.len();
        if rows.checked_mul(count) != Some(values_len) || output_len != rows
            || values_len > isize::MAX as usize / std::mem::size_of::<QuantityInput>()
            || output_len > isize::MAX as usize / std::mem::size_of::<QuantityOutput>()
            || (values_len != 0 && values.is_null()) || (output_len != 0 && output.is_null()) {
            return Err("Invalid quantity batch dimensions or buffer.".into());
        }
        let values = if values_len == 0 { &[][..] } else { unsafe { std::slice::from_raw_parts(values, values_len) } };
        let mut result = Vec::with_capacity(rows);
        for row in 0..rows {
            let row_values = &values[row*count..(row+1)*count];
            let lookup = |name: &str| -> Option<QuantityValue> {
                let index = if program.symbols.len() <= 8 {
                    program.symbols.iter().position(|symbol| symbol == name)?
                } else { *program.indices.get(name)? };
                let input = row_values[index];
                (input.present == 1).then_some(QuantityValue { value: input.value, dimension: input.dimension })
            };
            let value = match &program.kind {
                QuantityKind::Expression(expr) => expr.evaluate_with(lookup, path)
                    .map(|v| QuantityOutput { value: v.value, dimension: v.dimension }),
                QuantityKind::Quantity(expr) => expr.evaluate_with(lookup, path)
                    .map(|value| QuantityOutput { value, dimension: [0.; 5] }),
            }.map_err(|error| if rows > 1 { format!("Batch row {row}: {error}") } else { error })?;
            result.push(value);
        }
        for (index, value) in result.into_iter().enumerate() { unsafe { output.add(index).write(value); } }
        Ok(())
    })())
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct ComplexInput { re: f64, im: f64, present: i32 }

fn definitions_lookup(handle: u64) -> Result<Arc<crate::pointwise::CompiledDefinitions>, String> {
    DEFINITIONS.with(|items| items.borrow().get(&handle).cloned()).ok_or_else(|| "Invalid definition context on this thread.".into())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn core_definitions_compile(request: *const u8, request_len: usize, out: *mut u64) -> i32 {
    status((|| {
        if out.is_null() { return Err("Definition context pointer is null.".into()); }
        let definitions: Vec<(String, crate::expression::AstNode)> = serde_json::from_slice(unsafe { bytes(request, request_len)? }).map_err(|e| e.to_string())?;
        let program = crate::pointwise::CompiledDefinitions::compile(&definitions);
        let handle = next_handle()?;
        DEFINITIONS.with(|items| items.borrow_mut().insert(handle, Arc::new(program)));
        unsafe { out.write(handle); } Ok(())
    })())
}
#[unsafe(no_mangle)]
pub extern "C" fn core_definitions_release(handle: u64) -> i32 {
    status(DEFINITIONS.try_with(|items| items.borrow_mut().remove(&handle)).ok().flatten().map(|_| ()).ok_or_else(|| "Invalid definition context on this thread.".into()))
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn core_definitions_counts(handle: u64, inputs: *mut usize, outputs: *mut usize) -> i32 {
    status((|| { if inputs.is_null() || outputs.is_null() { return Err("Definition count pointer is null.".into()); }
        let plan = definitions_lookup(handle)?; unsafe { inputs.write(plan.inputs().len()); outputs.write(plan.outputs().len()); } Ok(()) })())
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn core_definitions_name(handle: u64, output: i32, index: usize, pointer: *mut *const u8, length: *mut usize) -> i32 {
    status((|| { if pointer.is_null() || length.is_null() { return Err("Definition name pointer is null.".into()); }
        let plan = definitions_lookup(handle)?;
        let names = if output == 0 { plan.inputs() } else if output == 1 { plan.outputs() } else { return Err("Invalid definition slot kind.".into()); };
        let name = names.get(index).ok_or("Definition slot index out of range.")?;
        unsafe { pointer.write(name.as_ptr()); length.write(name.len()); } Ok(()) })())
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn core_definitions_evaluate_batch(handle: u64, rows: usize, inputs: *const ComplexInput, input_len: usize,
    outputs: *mut ComplexValue, output_len: usize) -> i32 {
    status((|| {
        let plan = definitions_lookup(handle)?;
        let ni = plan.inputs().len(); let no = plan.outputs().len();
        if rows.checked_mul(ni) != Some(input_len) || rows.checked_mul(no) != Some(output_len)
            || input_len > isize::MAX as usize / std::mem::size_of::<ComplexInput>()
            || output_len > isize::MAX as usize / std::mem::size_of::<ComplexValue>()
            || (input_len != 0 && inputs.is_null()) || (output_len != 0 && outputs.is_null()) {
            return Err("Invalid definition batch dimensions or buffer.".into());
        }
        let inputs = if input_len == 0 { &[][..] } else { unsafe { std::slice::from_raw_parts(inputs, input_len) } };
        let mut result = Vec::with_capacity(output_len);
        for row in 0..rows {
            let mut external = HashMap::new();
            for (index, name) in plan.inputs().iter().enumerate() {
                let value = inputs[row*ni+index];
                if value.present == 1 { external.insert(name.clone(), ComplexValue { re: value.re, im: value.im }); }
                else if value.present != 0 { return Err(format!("Invalid presence flag at row {row}, slot {index}.")); }
            }
            let values = plan.evaluate(&external).map_err(|e| format!("Batch row {row}: {e}"))?;
            result.extend(values);
        }
        for (index, value) in result.into_iter().enumerate() { unsafe { outputs.add(index).write(value); } }
        Ok(())
    })())
}
unsafe fn bytes<'a>(pointer: *const u8, length: usize) -> Result<&'a [u8], String> {
    if length > isize::MAX as usize || (pointer.is_null() && length != 0) {
        return Err("Invalid input buffer.".into());
    }
    Ok(if length == 0 { &[] } else { unsafe { std::slice::from_raw_parts(pointer, length) } })
}

/// ABI version 1. Only the C interface is stable; Rust crate ABI is not.
#[unsafe(no_mangle)]
pub extern "C" fn core_language_abi_version() -> u32 { 1 }

#[unsafe(no_mangle)]
pub unsafe extern "C" fn core_language_compile(source: *const u8, source_len: usize,
    operator_json: *const u8, operator_json_len: usize, out: *mut u64) -> i32 {
    status((|| {
        if out.is_null() { return Err("Output handle is null.".into()); }
        let source = std::str::from_utf8(unsafe { bytes(source, source_len)? }).map_err(|e| e.to_string())?;
        let names: Vec<String> = serde_json::from_slice(unsafe { bytes(operator_json, operator_json_len)? })
            .map_err(|e| format!("Invalid host operator name array: {e}"))?;
        let handle = insert(Arc::new(CompiledExpression::compile(source, &names)?))?;
        unsafe { out.write(handle); }
        Ok(())
    })())
}

/// Compile an already inspected AST without requiring the caller to reproduce
/// the language's expression formatting or parsing rules.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn core_language_compile_ast_json(ast: *const u8, ast_len: usize,
    operator_json: *const u8, operator_json_len: usize, out: *mut u64) -> i32 {
    status((|| {
        if out.is_null() { return Err("Output handle is null.".into()); }
        let ast: crate::expression::AstNode = serde_json::from_slice(unsafe { bytes(ast, ast_len)? })
            .map_err(|e| format!("Invalid expression AST: {e}"))?;
        let names: Vec<String> = serde_json::from_slice(unsafe { bytes(operator_json, operator_json_len)? })
            .map_err(|e| format!("Invalid host operator name array: {e}"))?;
        let handle = insert(Arc::new(CompiledExpression::from_ast(&ast, &names)?))?;
        unsafe { out.write(handle); }
        Ok(())
    })())
}

#[unsafe(no_mangle)]
pub extern "C" fn core_language_release(handle: u64) -> i32 {
    status(HANDLES.try_with(|handles| handles.borrow_mut().remove(&handle)).ok().flatten()
        .map(|_| ()).ok_or_else(|| "Invalid expression handle on this thread.".into()))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn core_language_counts(handle: u64, symbols: *mut usize, operators: *mut usize) -> i32 {
    status((|| {
        if symbols.is_null() || operators.is_null() { return Err("Count output pointer is null.".into()); }
        let expr = lookup(handle)?;
        unsafe { symbols.write(expr.symbols().len()); operators.write(expr.operators().len()); }
        Ok(())
    })())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn core_language_symbol(handle: u64, index: usize,
    pointer: *mut *const u8, length: *mut usize) -> i32 {
    status((|| {
        if pointer.is_null() || length.is_null() { return Err("Symbol output pointer is null.".into()); }
        let expr = lookup(handle)?;
        let name = expr.symbols().get(index).ok_or("Symbol slot is out of range.")?;
        unsafe { pointer.write(name.as_ptr()); length.write(name.len()); }
        Ok(())
    })())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn core_language_operator(handle: u64, index: usize,
    name_pointer: *mut *const u8, name_length: *mut usize, argument: *mut u64) -> i32 {
    status((|| {
        if name_pointer.is_null() || name_length.is_null() || argument.is_null() { return Err("Operator output pointer is null.".into()); }
        let expr = lookup(handle)?;
        let operator = expr.operators().get(index).ok_or("Operator slot is out of range.")?;
        let child = insert(operator.argument.clone())?;
        unsafe { name_pointer.write(operator.name.as_ptr()); name_length.write(operator.name.len()); argument.write(child); }
        Ok(())
    })())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn core_language_evaluate_batch(handle: u64, rows: usize,
    symbol_values: *const CoreComplex, symbol_len: usize,
    operator_values: *const CoreComplex, operator_len: usize,
    output: *mut CoreComplex, output_len: usize) -> i32 {
    status((|| {
        let expr = lookup(handle)?;
        fn valid<T>(pointer: *const T, length: usize) -> bool {
            length <= (isize::MAX as usize / std::mem::size_of::<T>()) && (length == 0 || !pointer.is_null())
        }
        if !valid(symbol_values, symbol_len) || !valid(operator_values, operator_len) || !valid(output, output_len) {
            return Err("Invalid batch buffer.".into());
        }
        if rows.checked_mul(expr.symbols().len()) != Some(symbol_len)
            || rows.checked_mul(expr.operators().len()) != Some(operator_len) || output_len != rows {
            return Err("Batch dimensions do not match expression slots and row count.".into());
        }
        let symbols = if symbol_len == 0 { &[] } else { unsafe { std::slice::from_raw_parts(symbol_values, symbol_len) } };
        let operators = if operator_len == 0 { &[] } else { unsafe { std::slice::from_raw_parts(operator_values, operator_len) } };
        let mut result = Vec::with_capacity(rows);
        let ns = expr.symbols().len();
        let no = expr.operators().len();
        for row in 0..rows {
            result.push(expr.evaluate(&symbols[row*ns..(row+1)*ns], &operators[row*no..(row+1)*no])
                .map_err(|error| format!("Batch row {row}: {error}"))?);
        }
        for (index, value) in result.iter().enumerate() {
            unsafe { output.add(index).write(*value); }
        }
        Ok(())
    })())
}

#[unsafe(no_mangle)]
pub extern "C" fn core_language_error_pointer() -> *const u8 { ERROR.with(|error| error.borrow().as_ptr()) }
#[unsafe(no_mangle)]
pub extern "C" fn core_language_error_length() -> usize { ERROR.with(|error| error.borrow().len()) }

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn compile(source: &str, operators: &str) -> u64 {
        let mut handle = 0;
        assert_eq!(unsafe { core_language_compile(source.as_ptr(), source.len(), operators.as_ptr(), operators.len(), &mut handle) }, 1);
        handle
    }
    #[test]
    fn typed_boundary_supports_integration_and_child_lifetime() {
        let parent = compile("offset + intop(x * E)", "[\"intop\"]");
        let (mut symbols, mut operators) = (0, 0);
        assert_eq!(unsafe { core_language_counts(parent, &mut symbols, &mut operators) }, 1);
        assert_eq!((symbols, operators), (1, 1));
        let (mut name, mut len, mut child) = (std::ptr::null(), 0, 0);
        assert_eq!(unsafe { core_language_operator(parent, 0, &mut name, &mut len, &mut child) }, 1);
        assert_eq!(unsafe { std::slice::from_raw_parts(name, len) }, b"intop");
        assert_eq!(core_language_release(parent), 1);
        assert_eq!(unsafe { core_language_counts(child, &mut symbols, &mut operators) }, 1);
        assert_eq!((symbols, operators), (2, 0));
        assert_eq!(unsafe { core_language_symbol(child, 0, &mut name, &mut len) }, 1);
        assert_eq!(unsafe { std::slice::from_raw_parts(name, len) }, b"x");
        let input = [ComplexValue { re: 1., im: 0. }, ComplexValue { re: 2., im: 1. },
            ComplexValue { re: 3., im: 0. }, ComplexValue { re: 4., im: -1. }];
        let mut result = [ComplexValue::default(); 2];
        assert_eq!(unsafe { core_language_evaluate_batch(child, 2, input.as_ptr(), 4, std::ptr::null(), 0, result.as_mut_ptr(), 2) }, 1);
        assert_eq!((result[0].re, result[0].im, result[1].re, result[1].im), (2., 1., 12., -3.));
        let before = result;
        assert_eq!(unsafe { core_language_evaluate_batch(child, 2, input.as_ptr(), 3, std::ptr::null(), 0, result.as_mut_ptr(), 2) }, 0);
        assert_eq!((result[0].re, result[1].re), (before[0].re, before[1].re));
        assert_eq!(core_language_release(child), 1);
        assert_eq!(core_language_release(child), 0);
    }
    #[test]
    fn handle_is_not_valid_on_a_different_thread() {
        let parent = compile("x", "[]");
        std::thread::spawn(move || {
            let local = compile("y", "[]");
            let (mut symbols, mut operators) = (0, 0);
            assert_eq!(unsafe { core_language_counts(parent, &mut symbols, &mut operators) }, 0);
            assert_eq!(core_language_release(local), 1);
        }).join().unwrap();
        assert_eq!(core_language_release(parent), 1);
    }
    #[test]
    fn ast_setup_preserves_operator_argument_and_rejects_bad_input() {
        let ast = br#"{"kind":"call","name":"intop","args":[{"kind":"symbol","name":"x"}]}"#;
        let names = br#"["intop"]"#;
        let mut handle = 0;
        assert_eq!(unsafe { core_language_compile_ast_json(ast.as_ptr(), ast.len(), names.as_ptr(), names.len(), &mut handle) }, 1);
        let (mut symbols, mut operators) = (0, 0);
        assert_eq!(unsafe { core_language_counts(handle, &mut symbols, &mut operators) }, 1);
        assert_eq!((symbols, operators), (0, 1));
        assert_eq!(core_language_release(handle), 1);
        let invalid = b"{}";
        handle = 99;
        assert_eq!(unsafe { core_language_compile_ast_json(invalid.as_ptr(), invalid.len(), names.as_ptr(), names.len(), &mut handle) }, 0);
        assert_eq!(handle, 99);
    }
    #[test]
    fn typed_quantity_batch_preserves_units_and_failure_atomicity() {
        let request = json!({"quantity":{"expression":"2*x","unit":"m"},"path":"length",
            "policy":{"allowedFunctions":[],"builtinSymbols":["pi","e"],"dimensionTolerance":1e-10,
                "allowDimensionlessZeroAddition":true,"requireFiniteIntermediates":true,"signZeroMode":"preserveZero"}});
        let request = serde_json::to_vec(&request).unwrap(); let mut handle=0;
        assert_eq!(unsafe { core_quantity_compile(request.as_ptr(),request.len(),&mut handle) },1);
        let mut count=0; assert_eq!(unsafe {core_quantity_symbol_count(handle,&mut count)},1); assert_eq!(count,1);
        let input=[QuantityInput {value:2.,dimension:[1.,0.,0.,0.,0.],present:1},
            QuantityInput {value:3.,dimension:[1.,0.,0.,0.,0.],present:1}];
        let mut output=[QuantityOutput {value:77.,dimension:[9.;5]};2];
        assert_eq!(unsafe {core_quantity_evaluate_batch(handle,b"length".as_ptr(),6,2,input.as_ptr(),2,output.as_mut_ptr(),2)},1);
        assert_eq!((output[0].value,output[1].value),(4.,6.));
        let input=[input[0],QuantityInput {present:0,..input[1]}];
        output[0].value=77.;output[1].value=88.;
        assert_eq!(unsafe {core_quantity_evaluate_batch(handle,b"length".as_ptr(),6,2,input.as_ptr(),2,output.as_mut_ptr(),2)},0);
        assert_eq!((output[0].value,output[1].value),(77.,88.));
        assert_eq!(core_quantity_release(handle),1);
    }
    #[test]
    fn definition_context_batches_dependencies_and_overrides() {
        let defs=vec![("q".to_string(),crate::expression::parse_expression("2*x").unwrap()),
            ("r".to_string(),crate::expression::parse_expression("q+1").unwrap())];
        let data=serde_json::to_vec(&defs).unwrap(); let mut handle=0;
        assert_eq!(unsafe{core_definitions_compile(data.as_ptr(),data.len(),&mut handle)},1);
        let (mut ni,mut no)=(0,0); assert_eq!(unsafe{core_definitions_counts(handle,&mut ni,&mut no)},1);
        assert_eq!((ni,no),(3,2)); // q,r,x
        let input=[ComplexInput{re:0.,im:0.,present:0},ComplexInput{re:0.,im:0.,present:0},ComplexInput{re:2.,im:0.,present:1},
            ComplexInput{re:10.,im:1.,present:1},ComplexInput{re:0.,im:0.,present:0},ComplexInput{re:3.,im:0.,present:1}];
        let mut output=[ComplexValue{re:99.,im:0.};4];
        assert_eq!(unsafe{core_definitions_evaluate_batch(handle,2,input.as_ptr(),input.len(),output.as_mut_ptr(),output.len())},1);
        assert_eq!((output[0].re,output[1].re,output[2].re,output[2].im,output[3].re,output[3].im),(4.,5.,10.,1.,11.,1.));
        let mut missing=input;missing[5].present=0;missing[3].present=0;
        output[0].re=99.;output[3].re=99.;
        assert_eq!(unsafe{core_definitions_evaluate_batch(handle,2,missing.as_ptr(),missing.len(),output.as_mut_ptr(),output.len())},0);
        assert_eq!((output[0].re,output[3].re),(99.,99.));
        assert_eq!(core_definitions_release(handle),1);
    }
    #[test]
    fn context_orders_globals_and_retains_owned_children() {
        let a=crate::expression::parse_expression("b+1").unwrap();
        let b=crate::expression::parse_expression("2").unwrap();
        let q=crate::expression::parse_expression("x*2").unwrap();
        let data=serde_json::to_vec(&json!({"variables":[["a",a],["b",b]],"pointwise":[["q",q]],"operators":[]})).unwrap();
        let mut ctx=0;assert_eq!(unsafe{core_context_compile(data.as_ptr(),data.len(),&mut ctx)},1);
        let mut count=0;assert_eq!(unsafe{core_context_count(ctx,&mut count)},1);assert_eq!(count,2);
        let(mut p,mut n,mut expression)=(std::ptr::null(),0,0);
        assert_eq!(unsafe{core_context_expression(ctx,0,&mut p,&mut n,&mut expression)},1);
        assert_eq!(unsafe{std::slice::from_raw_parts(p,n)},b"b");
        let mut defs=0;assert_eq!(unsafe{core_context_definitions(ctx,&mut defs)},1);assert_ne!(defs,0);
        assert_eq!(core_context_release(ctx),1);
        let(mut symbols,mut operators)=(0,0);assert_eq!(unsafe{core_language_counts(expression,&mut symbols,&mut operators)},1);
        assert_eq!(core_language_release(expression),1);assert_eq!(core_definitions_release(defs),1);
        let cycle=serde_json::to_vec(&json!({"variables":[["a",crate::expression::parse_expression("a").unwrap()]],"pointwise":[],"operators":[]})).unwrap();
        assert_eq!(unsafe{core_context_compile(cycle.as_ptr(),cycle.len(),&mut ctx)},0);
    }
}

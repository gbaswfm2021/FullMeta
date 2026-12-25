//! Compiled, slot-based complex expressions, independent of any application.
//!
//! Registered host operators retain their unevaluated argument as a separate
//! compiled expression. The host evaluates that expression in its own context
//! and supplies the result in the operator slot of the enclosing expression.
use crate::expression::{AstNode, parse_expression};
use crate::pointwise::{ComplexValue, evaluate_complex_call};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

#[derive(Clone, Debug)]
enum Node {
    Constant(ComplexValue),
    Symbol(usize),
    Unary(String, Box<Node>),
    Binary(String, Box<Node>, Box<Node>),
    Call(String, Vec<Node>),
    Operator(usize),
}

#[derive(Clone, Debug)]
pub struct HostOperator {
    pub name: String,
    pub argument: Arc<CompiledExpression>,
}

#[derive(Clone, Debug)]
pub struct CompiledExpression {
    root: Node,
    symbols: Vec<String>,
    operators: Vec<HostOperator>,
}

impl CompiledExpression {
    pub fn compile(source: &str, host_operators: &[String]) -> Result<Self, String> {
        Self::from_ast(&parse_expression(source)?, host_operators)
    }

    pub fn from_ast(ast: &AstNode, host_operators: &[String]) -> Result<Self, String> {
        let names: HashSet<&str> = host_operators.iter().map(String::as_str).collect();
        if names.len() != host_operators.len() || names.contains("") {
            return Err("Host operator names must be nonempty and unique.".into());
        }
        fn compile_node(node: &AstNode, names: &HashSet<&str>, symbols: &mut Vec<String>,
            indices: &mut HashMap<String, usize>, operators: &mut Vec<HostOperator>) -> Result<Node, String> {
            Ok(match node {
                AstNode::Number { value } => Node::Constant(ComplexValue { re: *value, im: 0.0 }),
                AstNode::Symbol { name } if name == "pi" || name == "e" => Node::Constant(ComplexValue {
                    re: if name == "pi" { std::f64::consts::PI } else { std::f64::consts::E }, im: 0.0,
                }),
                AstNode::Symbol { name } => {
                    let slot = *indices.entry(name.clone()).or_insert_with(|| {
                        let index = symbols.len(); symbols.push(name.clone()); index
                    });
                    Node::Symbol(slot)
                }
                AstNode::Unary { op, value } => Node::Unary(op.clone(), Box::new(compile_node(value, names, symbols, indices, operators)?)),
                AstNode::Binary { op, left, right } => Node::Binary(op.clone(),
                    Box::new(compile_node(left, names, symbols, indices, operators)?),
                    Box::new(compile_node(right, names, symbols, indices, operators)?)),
                AstNode::Call { name, args } if names.contains(name.as_str()) => {
                    if args.len() != 1 { return Err(format!("Host operator {name:?} expects exactly one expression.")); }
                    let mut child_symbols = Vec::new();
                    let mut child_operators = Vec::new();
                    let root = compile_node(&args[0], names, &mut child_symbols, &mut HashMap::new(), &mut child_operators)?;
                    let index = operators.len();
                    operators.push(HostOperator { name: name.clone(), argument: Arc::new(CompiledExpression {
                        root, symbols: child_symbols, operators: child_operators,
                    }) });
                    Node::Operator(index)
                }
                AstNode::Call { name, args } => Node::Call(name.clone(), args.iter()
                    .map(|arg| compile_node(arg, names, symbols, indices, operators)).collect::<Result<_, _>>()?),
            })
        }
        let mut symbols = Vec::new();
        let mut operators = Vec::new();
        let root = compile_node(ast, &names, &mut symbols, &mut HashMap::new(), &mut operators)?;
        Ok(Self { root, symbols, operators })
    }

    /// Slots are ordered by first occurrence; built-ins and symbols in host
    /// operator arguments are excluded from this expression's own slots.
    pub fn symbols(&self) -> &[String] { &self.symbols }
    pub fn operators(&self) -> &[HostOperator] { &self.operators }

    pub fn evaluate(&self, symbols: &[ComplexValue], operators: &[ComplexValue]) -> Result<ComplexValue, String> {
        if symbols.len() != self.symbols.len() || operators.len() != self.operators.len() {
            return Err(format!("Expected {} symbol and {} operator slots, received {} and {}.",
                self.symbols.len(), self.operators.len(), symbols.len(), operators.len()));
        }
        fn eval(node: &Node, symbols: &[ComplexValue], operators: &[ComplexValue]) -> Result<ComplexValue, String> {
            let complex = |re, im| ComplexValue { re, im };
            match node {
                Node::Constant(value) => Ok(*value),
                Node::Symbol(slot) => Ok(symbols[*slot]),
                Node::Operator(slot) => Ok(operators[*slot]),
                Node::Unary(op, arg) => { let a = eval(arg, symbols, operators)?; match op.as_str() {
                    "+" => Ok(a), "-" => Ok(complex(-a.re, -a.im)),
                    _ => Err(format!("Unsupported unary operator {op:?}.")),
                } },
                Node::Binary(op, left, right) => {
                    let a = eval(left, symbols, operators)?; let b = eval(right, symbols, operators)?;
                    match op.as_str() {
                        "+" => Ok(complex(a.re+b.re, a.im+b.im)),
                        "-" => Ok(complex(a.re-b.re, a.im-b.im)),
                        "*" => Ok(complex(a.re*b.re-a.im*b.im, a.re*b.im+a.im*b.re)),
                        "/" => { let d = b.re*b.re+b.im*b.im; Ok(complex((a.re*b.re+a.im*b.im)/d, (a.im*b.re-a.re*b.im)/d)) },
                        "^" => evaluate_complex_call("pow", &[a,b]),
                        _ => Err(format!("Unsupported binary operator {op:?}.")),
                    }
                }
                Node::Call(name, args) => {
                    match args.as_slice() {
                        [] => evaluate_complex_call(name, &[]),
                        [a] => evaluate_complex_call(name, &[eval(a, symbols, operators)?]),
                        [a, b] => evaluate_complex_call(name, &[eval(a, symbols, operators)?, eval(b, symbols, operators)?]),
                        _ => {
                            let values = args.iter().map(|arg| eval(arg, symbols, operators)).collect::<Result<Vec<_>, _>>()?;
                            evaluate_complex_call(name, &values)
                        }
                    }
                }
            }
        }
        eval(&self.root, symbols, operators)
    }

    /// Input arrays are row-major. A failure leaves the caller's output intact.
    pub fn evaluate_batch(&self, rows: usize, symbols: &[ComplexValue], operators: &[ComplexValue], output: &mut [ComplexValue]) -> Result<(), String> {
        let symbol_count = self.symbols.len();
        let operator_count = self.operators.len();
        if rows.checked_mul(symbol_count) != Some(symbols.len()) || rows.checked_mul(operator_count) != Some(operators.len()) || output.len() != rows {
            return Err("Batch dimensions do not match expression slots and row count.".into());
        }
        let mut results = Vec::with_capacity(rows);
        for row in 0..rows {
            results.push(self.evaluate(&symbols[row*symbol_count..(row+1)*symbol_count],
                &operators[row*operator_count..(row+1)*operator_count]).map_err(|error| format!("Batch row {row}: {error}"))?);
        }
        output.copy_from_slice(&results);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pointwise::evaluate_complex_ast;
    fn c(re: f64, im: f64) -> ComplexValue { ComplexValue { re, im } }
    #[test]
    fn slots_batches_and_complex_semantics_match_existing_evaluator() {
        let source = "exp(x)+conj(y)*x+pi";
        let expr = CompiledExpression::compile(source, &[]).unwrap();
        assert_eq!(expr.symbols(), ["x", "y"]);
        let data = [c(1.,0.2), c(2.,-3.), c(-1.,0.), c(0.,1.)];
        let mut out = [c(0.,0.); 2];
        expr.evaluate_batch(2, &data, &[], &mut out).unwrap();
        for row in 0..2 {
            let map = HashMap::from([("x".into(),data[row*2]),("y".into(),data[row*2+1])]);
            let expected = evaluate_complex_ast(&parse_expression(source).unwrap(), &map).unwrap();
            assert_eq!((out[row].re,out[row].im), (expected.re,expected.im));
        }
        assert!(expr.evaluate_batch(2, &data[..3], &[], &mut out).is_err());
    }
    #[test]
    fn host_operator_keeps_nested_arguments_as_separate_expressions() {
        let expr = CompiledExpression::compile("a + intop(x * E + inner(y))", &["intop".into(), "inner".into()]).unwrap();
        assert_eq!(expr.symbols(), ["a"]);
        let arg = &expr.operators()[0].argument;
        assert_eq!(arg.symbols(), ["x", "E"]);
        assert_eq!(arg.operators()[0].argument.symbols(), ["y"]);
        let inner = arg.operators()[0].argument.evaluate(&[c(3.,0.)], &[]).unwrap();
        let result = arg.evaluate(&[c(2.,0.), c(4.,1.)], &[inner]).unwrap();
        assert_eq!((result.re,result.im), (11.,2.));
        let outer = expr.evaluate(&[c(1.,0.)], &[result]).unwrap();
        assert_eq!((outer.re,outer.im), (12.,2.));
        assert!(CompiledExpression::compile("intop(1,2)", &["intop".into()]).is_err());
    }
    #[test]
    fn failure_does_not_modify_batch_output() {
        let expr = CompiledExpression::compile("max(x, 1)", &[]).unwrap();
        let mut out = [c(23.,42.), c(5.,6.)];
        assert!(expr.evaluate_batch(2, &[c(2.,0.), c(2.,1.)], &[], &mut out).is_err());
        assert_eq!((out[0].re,out[0].im,out[1].re,out[1].im), (23.,42.,5.,6.));
    }
}

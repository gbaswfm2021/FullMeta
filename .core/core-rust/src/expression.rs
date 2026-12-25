use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::HashSet;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind")]
pub enum AstNode {
    #[serde(rename = "number")]
    Number { value: f64 },
    #[serde(rename = "symbol")]
    Symbol { name: String },
    #[serde(rename = "unary")]
    Unary { op: String, value: Box<AstNode> },
    #[serde(rename = "binary")]
    Binary {
        op: String,
        left: Box<AstNode>,
        right: Box<AstNode>,
    },
    #[serde(rename = "call")]
    Call { name: String, args: Vec<AstNode> },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct InspectedExpression {
    pub tree: AstNode,
    pub symbols: Vec<String>,
    pub calls: Vec<String>,
}

#[derive(Clone, Debug, PartialEq)]
enum Token {
    Number(f64),
    Name(String),
    Operator(char),
    LeftParen,
    RightParen,
    Comma,
    End,
}

fn tokenize(source: &str) -> Result<Vec<Token>, String> {
    let characters: Vec<char> = source.chars().collect();
    let mut tokens = Vec::new();
    let mut at = 0;
    while at < characters.len() {
        let current = characters[at];
        if current.is_whitespace() {
            at += 1;
            continue;
        }
        if current.is_ascii_digit()
            || (current == '.' && characters.get(at + 1).is_some_and(char::is_ascii_digit))
        {
            let start = at;
            while characters.get(at).is_some_and(char::is_ascii_digit) {
                at += 1;
            }
            if characters.get(at) == Some(&'.') {
                at += 1;
                while characters.get(at).is_some_and(char::is_ascii_digit) {
                    at += 1;
                }
            }
            if characters.get(at).is_some_and(|character| *character == 'e' || *character == 'E') {
                at += 1;
                if characters.get(at).is_some_and(|character| *character == '+' || *character == '-') {
                    at += 1;
                }
                let exponent_start = at;
                while characters.get(at).is_some_and(char::is_ascii_digit) {
                    at += 1;
                }
                if exponent_start == at {
                    return Err("Invalid number exponent in expression.".to_string());
                }
            }
            let text: String = characters[start..at].iter().collect();
            let number = text
                .parse::<f64>()
                .map_err(|_| format!("Invalid number “{text}” in expression."))?;
            tokens.push(Token::Number(number));
            continue;
        }
        if current.is_ascii_alphabetic() || current == '_' {
            let start = at;
            at += 1;
            while characters
                .get(at)
                .is_some_and(|character| character.is_ascii_alphanumeric() || *character == '_')
            {
                at += 1;
            }
            tokens.push(Token::Name(characters[start..at].iter().collect()));
            continue;
        }
        match current {
            '+' | '-' | '*' | '/' | '^' => {
                tokens.push(Token::Operator(current));
                at += 1;
            }
            '(' => {
                tokens.push(Token::LeftParen);
                at += 1;
            }
            ')' => {
                tokens.push(Token::RightParen);
                at += 1;
            }
            ',' => {
                tokens.push(Token::Comma);
                at += 1;
            }
            _ => {
                return Err(format!(
                    "Unsupported character “{current}”. Use numbers, coordinates, parameters, and basic math operators."
                ));
            }
        }
    }
    tokens.push(Token::End);
    Ok(tokens)
}

struct Parser {
    tokens: Vec<Token>,
    at: usize,
}

impl Parser {
    fn peek(&self) -> &Token {
        &self.tokens[self.at]
    }

    fn take(&mut self, expected: Token, label: &str) -> Result<(), String> {
        if self.peek() != &expected {
            return Err(format!("Expected “{label}” in expression."));
        }
        self.at += 1;
        Ok(())
    }

    fn parse_expression(&mut self, minimum_precedence: u8) -> Result<AstNode, String> {
        let mut left = match self.peek().clone() {
            Token::Operator(operator @ ('+' | '-')) => {
                self.at += 1;
                AstNode::Unary {
                    op: operator.to_string(),
                    value: Box::new(self.parse_expression(3)?),
                }
            }
            Token::Number(value) => {
                self.at += 1;
                AstNode::Number { value }
            }
            Token::LeftParen => {
                self.at += 1;
                let inner = self.parse_expression(0)?;
                self.take(Token::RightParen, ")")?;
                inner
            }
            Token::Name(name) => {
                self.at += 1;
                if self.peek() == &Token::LeftParen {
                    self.at += 1;
                    let mut args = Vec::new();
                    if self.peek() != &Token::RightParen {
                        args.push(self.parse_expression(0)?);
                        while self.peek() == &Token::Comma {
                            self.at += 1;
                            args.push(self.parse_expression(0)?);
                        }
                    }
                    self.take(Token::RightParen, ")")?;
                    AstNode::Call { name, args }
                } else {
                    AstNode::Symbol { name }
                }
            }
            _ => return Err("Enter a number, symbol, or parenthesized expression.".to_string()),
        };

        loop {
            let Token::Operator(operator) = self.peek() else {
                break;
            };
            let precedence = match operator {
                '+' | '-' => 1,
                '*' | '/' => 2,
                '^' => 3,
                _ => break,
            };
            if precedence < minimum_precedence {
                break;
            }
            let operator = *operator;
            self.at += 1;
            let right_minimum = precedence + u8::from(operator != '^');
            let right = self.parse_expression(right_minimum)?;
            left = AstNode::Binary {
                op: operator.to_string(),
                left: Box::new(left),
                right: Box::new(right),
            };
        }
        Ok(left)
    }
}

pub fn parse_expression(source: &str) -> Result<AstNode, String> {
    let source = source.trim();
    let source = if source.is_empty() { "0" } else { source };
    let mut parser = Parser {
        tokens: tokenize(source)?,
        at: 0,
    };
    let tree = parser.parse_expression(0)?;
    if parser.peek() != &Token::End {
        return Err("There is extra text after the expression.".to_string());
    }
    Ok(tree)
}

fn visit(node: &AstNode, symbols: &mut Vec<String>, calls: &mut Vec<String>) {
    match node {
        AstNode::Number { .. } => {}
        AstNode::Symbol { name } => push_unique(symbols, name),
        AstNode::Unary { value, .. } => visit(value, symbols, calls),
        AstNode::Binary { left, right, .. } => {
            visit(left, symbols, calls);
            visit(right, symbols, calls);
        }
        AstNode::Call { name, args } => {
            push_unique(calls, name);
            for argument in args {
                visit(argument, symbols, calls);
            }
        }
    }
}

fn push_unique(values: &mut Vec<String>, value: &str) {
    if !values.iter().any(|existing| existing == value) {
        values.push(value.to_string());
    }
}

pub fn inspect_expression(source: &str) -> Result<InspectedExpression, String> {
    let tree = parse_expression(source)?;
    let mut symbols = Vec::new();
    let mut calls = Vec::new();
    visit(&tree, &mut symbols, &mut calls);
    Ok(InspectedExpression { tree, symbols, calls })
}

pub fn node_symbols(node: &AstNode) -> Vec<String> {
    let mut symbols = Vec::new();
    visit(node, &mut symbols, &mut Vec::new());
    symbols
}

pub fn node_calls(node: &AstNode) -> Vec<String> {
    let mut calls = Vec::new();
    visit(node, &mut Vec::new(), &mut calls);
    calls
}

pub fn references_any(node: &AstNode, symbols: &HashSet<String>) -> bool {
    match node {
        AstNode::Number { .. } => false,
        AstNode::Symbol { name } => symbols.contains(name),
        AstNode::Unary { value, .. } => references_any(value, symbols),
        AstNode::Binary { left, right, .. } => {
            references_any(left, symbols) || references_any(right, symbols)
        }
        AstNode::Call { args, .. } => args.iter().any(|argument| references_any(argument, symbols)),
    }
}

pub fn has_variable_exponent(node: &AstNode, variable_symbols: &HashSet<String>) -> bool {
    match node {
        AstNode::Unary { value, .. } => has_variable_exponent(value, variable_symbols),
        AstNode::Binary { op, left, right } => {
            (op == "^" && references_any(right, variable_symbols))
                || has_variable_exponent(left, variable_symbols)
                || has_variable_exponent(right, variable_symbols)
        }
        AstNode::Call { name, args } => {
            (name == "pow"
                && args
                    .get(1)
                    .is_some_and(|argument| references_any(argument, variable_symbols)))
                || args
                    .iter()
                    .any(|argument| has_variable_exponent(argument, variable_symbols))
        }
        AstNode::Number { .. } | AstNode::Symbol { .. } => false,
    }
}

fn numeric_value(value: &Value) -> Option<f64> {
    if let Some(number) = value.as_f64() {
        return Some(number);
    }
    value
        .get("value")
        .and_then(Value::as_f64)
}

pub fn evaluate_ast(
    node: &AstNode,
    symbols: &Map<String, Value>,
    definitions: &[Value],
    stack: &mut Vec<String>,
) -> Result<f64, String> {
    match node {
        AstNode::Number { value } => Ok(*value),
        AstNode::Symbol { name } => {
            if name == "pi" {
                return Ok(std::f64::consts::PI);
            }
            if name == "e" {
                return Ok(std::f64::consts::E);
            }
            if let Some(value) = symbols.get(name).and_then(numeric_value) {
                return Ok(value);
            }
            if let Some(definition) = definitions.iter().find(|definition| {
                definition.get("symbol").and_then(Value::as_str) == Some(name)
                    || definition.get("name").and_then(Value::as_str) == Some(name)
            }) {
                if stack.iter().any(|symbol| symbol == name) {
                    return Err(format!("Parameter cycle includes “{name}”."));
                }
                let expression = definition
                    .get("expression")
                    .and_then(Value::as_str)
                    .ok_or_else(|| format!("Definition “{name}” has no expression."))?;
                let tree = parse_expression(expression)?;
                stack.push(name.to_string());
                let result = evaluate_ast(&tree, symbols, definitions, stack);
                stack.pop();
                return result;
            }
            if ["u", "ux", "uy", "uz", "ut"].contains(&name.as_str()) {
                return Err(format!("“{name}” depends on the solution. Solution and derivative expressions are not supported in this first solver slice."));
            }
            Err(format!("Unknown symbol “{name}”. Add it as a parameter or use x, y, z, or t."))
        }
        AstNode::Unary { op, value } => {
            let value = evaluate_ast(value, symbols, definitions, stack)?;
            Ok(if op == "-" { -value } else { value })
        }
        AstNode::Binary { op, left, right } => {
            let left = evaluate_ast(left, symbols, definitions, stack)?;
            let right = evaluate_ast(right, symbols, definitions, stack)?;
            match op.as_str() {
                "+" => Ok(left + right),
                "-" => Ok(left - right),
                "*" => Ok(left * right),
                "/" => Ok(left / right),
                "^" => Ok(left.powf(right)),
                _ => Err(format!("Unsupported operator “{op}”.")),
            }
        }
        AstNode::Call { name, args } => {
            let values = args
                .iter()
                .map(|argument| evaluate_ast(argument, symbols, definitions, stack))
                .collect::<Result<Vec<_>, _>>()?;
            evaluate_function(name, &values)
        }
    }
}

pub fn evaluate_function(name: &str, args: &[f64]) -> Result<f64, String> {
    let unary = || {
        args.first()
            .copied()
            .ok_or_else(|| format!("{name} expects one argument."))
    };
    let value = match name {
        "sin" => unary()?.sin(),
        "cos" => unary()?.cos(),
        "tan" => unary()?.tan(),
        "asin" => unary()?.asin(),
        "acos" => unary()?.acos(),
        "atan" => unary()?.atan(),
        "sinh" => unary()?.sinh(),
        "cosh" => unary()?.cosh(),
        "tanh" => unary()?.tanh(),
        "exp" => unary()?.exp(),
        "log" | "ln" => unary()?.ln(),
        "log10" => unary()?.log10(),
        "sqrt" => unary()?.sqrt(),
        "abs" => unary()?.abs(),
        "floor" => unary()?.floor(),
        "ceil" => unary()?.ceil(),
        "sign" => unary()?.signum(),
        "min" if !args.is_empty() => args.iter().copied().fold(f64::INFINITY, f64::min),
        "max" if !args.is_empty() => args.iter().copied().fold(f64::NEG_INFINITY, f64::max),
        "pow" if args.len() == 2 => args[0].powf(args[1]),
        "pow" => return Err("pow expects two arguments.".to_string()),
        "min" | "max" => return Err(format!("{name} expects at least one argument.")),
        _ => return Err(format!("Unknown function “{name}”.")),
    };
    Ok(value)
}

pub fn evaluate_expression(
    source: &str,
    symbols: &Map<String, Value>,
    definitions: &[Value],
    initial_stack: &[String],
) -> Result<f64, String> {
    let tree = parse_expression(source)?;
    let value = evaluate_ast(&tree, symbols, definitions, &mut initial_stack.to_vec())?;
    if !value.is_finite() {
        return Err(format!("Expression “{}” evaluated to a non-finite number.", source.trim()));
    }
    Ok(value)
}

//! Application-neutral schema views for editors and other schema consumers.
//!
//! The caller supplies the model and complete logical schema on each call.
//! These views are for navigation and display; validate against the original
//! schema, whose composition constraints remain authoritative.
use crate::{edit_schema, transactions::Part};
use serde_json::Value;

/// Resolve a fragment's reference chain without selecting alternatives or
/// flattening compositions. Sibling annotations override referenced annotations.
pub fn resolve(fragment: &Value, root: &Value) -> Result<Value, String> {
    edit_schema::presentation_reference(fragment, root)
}

/// Return the effective schema at an absolute model path. Missing draft values
/// are allowed when their schema path is declared. `resolve_variant = false`
/// retains the terminal alternatives for a variant selector.
pub fn at(model: &Value, root: &Value, path: &[Value], resolve_variant: bool) -> Result<Option<Value>, String> {
    let path = path.iter().map(|part| {
        if let Some(key) = part.as_str() { return Ok(Part::Key(key.to_string())); }
        if let Some(index) = part.as_u64() {
            return usize::try_from(index).map(Part::Index).map_err(|_| "Schema navigation path index is too large.".to_string());
        }
        Err("Schema navigation paths must contain object keys or nonnegative integer array indexes.".to_string())
    }).collect::<Result<Vec<_>, _>>()?;
    edit_schema::presentation_at(model, root, &path, resolve_variant)
}

/// Expand the parent with its draft value and return the raw child rule. The
/// child keeps its own alternatives so callers can resolve or inspect it later.
pub fn property(fragment: &Value, root: &Value, value: Option<&Value>, key: &str) -> Result<Option<Value>, String> {
    edit_schema::presentation_property(fragment, root, value, key)
}

/// Array counterpart of [`property`], respecting prefixItems before items.
pub fn item(fragment: &Value, root: &Value, value: Option<&Value>, index: usize) -> Result<Option<Value>, String> {
    edit_schema::presentation_item(fragment, root, value, index)
}

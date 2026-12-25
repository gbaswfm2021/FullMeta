//! An explicit, application-neutral context for one logical JSON Schema.
//! Applications choose schema documents; this module performs no discovery.

use serde_json::Value;
use std::collections::{HashSet, VecDeque};

const MAX_SCHEMA_NODES: usize = 1_000_000;

/// Own a bundled schema for validation/navigation and the original declarations
/// for metadata queries. The original documents are retained in root-first order.
#[derive(Clone, Debug)]
pub struct SchemaContext {
    root: Value,
    documents: Vec<Value>,
    entrypoints: Vec<String>,
}

impl SchemaContext {
    /// Construct a logical schema from a root and its supplied imports. Exact
    /// duplicate documents are coalesced; conflicting resource IDs are errors.
    /// Unresolved references reachable from the root are reported immediately.
    pub fn new(root: Value, documents: Vec<Value>) -> Result<Self, String> {
        Self::new_with_entrypoints(root, documents, Vec::new())
    }

    /// Prepare additional root-local definitions explicitly selected by the caller.
    pub fn new_with_entrypoints(root: Value, documents: Vec<Value>, entrypoints: Vec<String>) -> Result<Self, String> {
        if !root.is_object() && !root.is_boolean() {
            return Err("The root JSON Schema must be an object or boolean.".into());
        }
        let mut originals = vec![root];
        for document in documents {
            if !document.is_object() && !document.is_boolean() {
                return Err("Schema documents must be objects or booleans.".into());
            }
            if !originals.contains(&document) { originals.push(document); }
        }
        // Direct, in-memory callers may supply authored documents without a file loader.
        #[cfg(not(target_arch = "wasm32"))]
        for document in &mut originals {
            crate::validation_source::prepare(document)?;
        }
        let bundled = crate::validation::bundle_schema_with_entrypoints(&originals[0], &originals[1..], &entrypoints)?;
        Ok(Self { root: bundled, documents: originals, entrypoints })
    }

    /// Construct from a root-first document list, such as a file loader result.
    pub fn from_documents(mut documents: Vec<Value>) -> Result<Self, String> {
        if documents.is_empty() { return Err("A schema context requires a root document.".into()); }
        let root = documents.remove(0);
        Self::new(root, documents)
    }

    /// Load the explicit path and its imports without selecting an application.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn from_path(path: &std::path::Path) -> Result<Self, String> {
        Self::from_documents(crate::schema_documents::load_schema_documents(path)?)
    }

    /// The bundled root has local JSON Pointer references and is suitable for
    /// `schema::validate`, edit requests and schema navigation.
    pub fn root(&self) -> &Value { &self.root }

    /// Take the bundled root when the context's original documents are unneeded.
    pub fn into_root(self) -> Value { self.root }

    /// Original root and supplied imports, with their document annotations intact.
    pub fn documents(&self) -> &[Value] { &self.documents }

    /// Read document-level annotation values without interpreting their names.
    pub fn document_annotations(&self, key: &str) -> Vec<&Value> {
        self.documents.iter().filter_map(|document| document.get(key)).collect()
    }

    /// Return whole schema nodes carrying `key`, following root schema structure
    /// and references once per location. Unused definitions are not traversed;
    /// defaults, annotation values and other instance data are never schemas.
    pub fn schema_annotations(&self, key: &str) -> Result<Vec<Value>, String> {
        let mut result = Vec::new();
        let mut pending = VecDeque::from([String::new()]);
        pending.extend(self.entrypoints.iter().cloned());
        let mut visited = HashSet::new();
        while let Some(pointer) = pending.pop_front() {
            if !visited.insert(pointer.clone()) { continue; }
            if visited.len() > MAX_SCHEMA_NODES {
                return Err("Schema annotation traversal exceeded its size limit.".into());
            }
            let node = self.root.pointer(&pointer)
                .ok_or_else(|| format!("Unresolved schema location {pointer:?}."))?;
            if node.get(key).is_some() { result.push(node.clone()); }
            if let Some(reference) = node.get("$ref").and_then(Value::as_str) {
                let target = reference.strip_prefix('#')
                    .ok_or_else(|| format!("Schema context contains an unbundled reference {reference:?}."))?;
                if !target.is_empty() && !target.starts_with('/') {
                    return Err(format!("Unsupported JSON Schema anchor in {reference:?}."));
                }
                pending.push_back(target.to_string());
            }
            for (suffix, _) in crate::validation::children(node, false) {
                pending.push_back(format!("{pointer}{suffix}"));
            }
        }
        Ok(result)
    }

    /// Return actual model values identified by an active `x-fullmeta-role`
    /// annotation. Role names are opaque application strings. An annotation can
    /// declare one string or an array of strings on an object or value schema.
    pub fn model_role_values(&self, model: &Value, role: &str) -> Result<Vec<Value>, String> {
        if role.trim().is_empty() { return Err("A schema role query requires a nonempty role name.".into()); }
        let mut result = Vec::new();
        for (path, schema) in crate::edit_schema::walk(model, &self.root)? {
            let Some(annotation) = schema.get("x-fullmeta-role") else { continue; };
            let matches = match annotation {
                Value::String(name) => name == role,
                Value::Array(names) => {
                    if names.iter().any(|name| !name.is_string()) {
                        return Err("Schema x-fullmeta-role must be a string or an array of strings.".into());
                    }
                    names.iter().any(|name| name.as_str() == Some(role))
                }
                _ => return Err("Schema x-fullmeta-role must be a string or an array of strings.".into()),
            };
            if matches {
                if let Some(value) = crate::transactions::get(model, &path) { result.push(value.clone()); }
            }
        }
        Ok(result)
    }
}

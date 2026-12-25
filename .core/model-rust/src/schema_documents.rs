//! Native, file-backed loading of one logical JSON Schema.
//!
//! The root document's `$ref` graph is the document registry. HTTP(S) schema
//! identifiers are mapped to files beside the root; this loader never performs
//! network requests or consults an application manifest.

use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::path::{Component, Path, PathBuf};

const MAX_SCHEMA_DEPTH: usize = 256;
const MAX_DOCUMENTS: usize = 4096;

#[derive(Clone, Debug, Eq, PartialEq)]
struct DocumentUri {
    origin: String,
    segments: Vec<String>,
}

impl DocumentUri {
    fn text(&self) -> String {
        format!("{}/{}", self.origin, self.segments.join("/"))
    }
}

struct Import {
    uri: DocumentUri,
    path: PathBuf,
    document: Option<Value>,
}

/// Load a root schema and the external documents reached through its `$ref`s.
///
/// Documents retain their annotations and definitions. References are qualified
/// with the source document's identifier so that local references in an imported
/// document resolve against that document, rather than against the root.
///
/// Imports must stay in the root identifier's origin and directory (including
/// descendant directories). Nested `$id` resources are explicitly unsupported.
/// Symlinks, reparse points, URL queries and encoded file paths are rejected.
pub fn load_schema_documents(root_path: &Path) -> Result<Vec<Value>, String> {
    let root_path = checked_absolute_file(root_path)?;
    let root_document = read_document(&root_path)?;
    let root_id = root_document.get("$id").and_then(Value::as_str)
        .filter(|id| !id.trim().is_empty())
        .ok_or_else(|| format!("Root model schema {} requires an absolute HTTP(S) $id.", root_path.display()))?;
    let root_uri = absolute_document_uri(root_id)
        .map_err(|error| format!("Invalid root schema $id {root_id:?}: {error}"))?;
    let root_directory = root_path.parent()
        .ok_or_else(|| format!("Root schema {} has no parent directory.", root_path.display()))?;

    let mut pending = VecDeque::from([Import {
        uri: root_uri.clone(), path: root_path.clone(), document: Some(root_document),
    }]);
    let mut queued = HashSet::from([root_uri.text()]);
    let mut seen_paths: HashMap<String, usize> = HashMap::new();
    let mut seen_ids: HashMap<String, String> = HashMap::new();
    let mut aliases: HashMap<String, String> = HashMap::new();
    let mut documents: Vec<Value> = Vec::new();

    while let Some(import) = pending.pop_front() {
        let path_key = physical_path_key(&import.path);
        let requested_id = import.uri.text();
        if let Some(index) = seen_paths.get(&path_key) {
            let actual_id = documents[*index].get("$id").and_then(Value::as_str).unwrap();
            aliases.insert(requested_id, actual_id.to_string());
            continue;
        }
        if documents.len() >= MAX_DOCUMENTS {
            return Err(format!("Model schema imports more than {MAX_DOCUMENTS} documents."));
        }
        let mut document = match import.document {
            Some(document) => document,
            None => read_document(&checked_absolute_file(&import.path)?)?,
        };
        let document_uri = match document.get("$id") {
            None => import.uri.clone(),
            Some(Value::String(id)) if !id.trim().is_empty() => {
                if id.contains('#') {
                    return Err(format!("Schema document {} $id must not contain a fragment.", import.path.display()));
                }
                resolve_reference(&import.uri, id)
                    .map_err(|error| format!("Invalid schema $id {id:?} in {}: {error}", import.path.display()))?.0
            },
            _ => return Err(format!("Schema document {} $id must be a non-empty string.", import.path.display())),
        };
        let document_id = document_uri.text();
        if let Some(previous_path) = seen_ids.get(&document_id) {
            if previous_path != &path_key {
                return Err(format!("Conflicting schema $id {document_id:?}: more than one file declares it (including {}).", import.path.display()));
            }
        }
        // An identifier may differ only by local filesystem casing. Relocated
        // resource identifiers would need a separate retrieval-to-resource map.
        let declared_path = local_path(&document_uri, &root_uri, &root_path, root_directory)?;
        if physical_path_key(&declared_path) != path_key {
            return Err(format!("Schema document {} declares $id {document_id:?}, which maps to a different file. Relocated schema $ids are unsupported.", import.path.display()));
        }
        document.as_object_mut().unwrap().insert("$id".into(), Value::String(document_id.clone()));

        let mut imports = Vec::new();
        walk_schema_objects(&mut document, true, 0, &mut |object, document_root| {
            if !document_root && object.contains_key("$id") {
                return Err("Nested $id resources are unsupported; put each resource in a separate schema document.".into());
            }
            if let Some(value) = object.get("$ref") {
                let reference = value.as_str().ok_or("Schema $ref must be a string.")?;
                let (uri, fragment) = resolve_reference(&document_uri, reference)?;
                // Validate every document URI, including references to already
                // loaded resources, before making it available to the resolver.
                local_path(&uri, &root_uri, &root_path, root_directory)?;
                let mut qualified = uri.text();
                if let Some(fragment) = fragment { qualified.push('#'); qualified.push_str(&fragment); }
                object.insert("$ref".into(), Value::String(qualified));
                if uri != document_uri { imports.push(uri); }
            }
            Ok(())
        }).map_err(|error| format!("Invalid schema reference graph in {}: {error}", import.path.display()))?;

        seen_ids.insert(document_id.clone(), path_key.clone());
        aliases.insert(requested_id, document_id.clone());
        aliases.insert(document_id, document_uri.text());
        seen_paths.insert(path_key, documents.len());
        documents.push(document);
        for uri in imports {
            if queued.insert(uri.text()) {
                let path = local_path(&uri, &root_uri, &root_path, root_directory)?;
                pending.push_back(Import { uri, path, document: None });
            }
        }
    }

    // On Windows, differently cased retrieval URLs can identify the same file.
    // All references must use the one resource $id retained in the document set.
    for document in &mut documents {
        walk_schema_objects(document, true, 0, &mut |object, _| {
            if let Some(reference) = object.get("$ref").and_then(Value::as_str) {
                let (id, fragment) = split_fragment(reference);
                if let Some(canonical) = aliases.get(id) {
                    let mut qualified = canonical.clone();
                    if let Some(fragment) = fragment { qualified.push('#'); qualified.push_str(fragment); }
                    object.insert("$ref".into(), Value::String(qualified));
                }
            }
            Ok(())
        })?;
    }
    Ok(documents)
}

fn read_document(path: &Path) -> Result<Value, String> {
    let bytes = fs::read(path).map_err(|error| format!("Could not read model schema {}: {error}", path.display()))?;
    let document: Value = serde_json::from_slice(&bytes)
        .map_err(|error| format!("Invalid model schema JSON {}: {error}", path.display()))?;
    if !document.is_object() {
        return Err(format!("Model schema document {} must contain an object.", path.display()));
    }
    Ok(document)
}

fn split_fragment(reference: &str) -> (&str, Option<&str>) {
    match reference.split_once('#') {
        Some((document, fragment)) => (document, Some(fragment)),
        None => (reference, None),
    }
}

fn absolute_document_uri(value: &str) -> Result<DocumentUri, String> {
    if value.contains('#') { return Err("A schema document $id must not contain a fragment.".into()); }
    let (scheme, remainder) = value.split_once("://")
        .ok_or("An absolute HTTP(S) schema identifier is required.")?;
    let scheme = scheme.to_ascii_lowercase();
    if scheme != "https" && scheme != "http" { return Err("Only HTTP(S) schema identifiers are supported; files are read locally.".into()); }
    let (authority, path) = remainder.split_once('/')
        .ok_or("A schema identifier must include a document path.")?;
    validate_authority(authority)?;
    let segments = normalize_segments(Vec::new(), path)?;
    Ok(DocumentUri { origin: format!("{scheme}://{}", authority.to_ascii_lowercase()), segments })
}

fn validate_authority(authority: &str) -> Result<(), String> {
    if authority.is_empty() || !authority.is_ascii() || authority.contains(['@', '\\', '%', '?', '#'])
        || authority.chars().any(|character| character.is_ascii_whitespace() || character.is_ascii_control()) {
        return Err("Schema URL authority must be a plain host with an optional port.".into());
    }
    let (host, port) = if let Some(bracketed) = authority.strip_prefix('[') {
        let (host, suffix) = bracketed.split_once(']').ok_or("Invalid bracketed schema URL host.")?;
        if host.is_empty() || !host.chars().all(|character| character.is_ascii_hexdigit() || character == ':' || character == '.') {
            return Err("Invalid bracketed schema URL host.".into());
        }
        let port = if suffix.is_empty() { None } else { Some(suffix.strip_prefix(':').ok_or("Invalid schema URL port.")?) };
        (host, port)
    } else {
        let (host, port) = match authority.split_once(':') {
            Some((host, port)) => (host, Some(port)),
            None => (authority, None),
        };
        if host.is_empty() || !host.chars().all(|character| character.is_ascii_alphanumeric() || character == '.' || character == '-') {
            return Err("Invalid schema URL host.".into());
        }
        (host, port)
    };
    if host.is_empty() { return Err("A schema URL host is required.".into()); }
    if let Some(port) = port {
        if port.is_empty() || port.parse::<u16>().is_err() { return Err("Invalid schema URL port.".into()); }
    }
    Ok(())
}

fn resolve_reference(base: &DocumentUri, reference: &str) -> Result<(DocumentUri, Option<String>), String> {
    let (document, fragment) = split_fragment(reference);
    let fragment = fragment.map(str::to_string);
    if document.is_empty() { return Ok((base.clone(), fragment)); }
    if document.contains("://") { return Ok((absolute_document_uri(document)?, fragment)); }
    if document.starts_with("//") { return Err("Scheme-relative schema references are unsupported.".into()); }
    let segments = if let Some(path) = document.strip_prefix('/') {
        normalize_segments(Vec::new(), path)?
    } else {
        normalize_segments(base.segments[..base.segments.len() - 1].to_vec(), document)?
    };
    Ok((DocumentUri { origin: base.origin.clone(), segments }, fragment))
}

fn normalize_segments(mut segments: Vec<String>, path: &str) -> Result<Vec<String>, String> {
    if path.is_empty() || path.ends_with('/') { return Err("Schema references must name a document, not a directory.".into()); }
    if path.contains(['\\', '%', '?', ':', '*', '"', '<', '>', '|'])
        || path.chars().any(|character| character.is_whitespace() || character.is_control()) {
        return Err("Schema file paths must not contain backslashes, queries, percent encoding, whitespace or special file characters.".into());
    }
    for segment in path.split('/') {
        match segment {
            "" => return Err("Schema file paths must not contain empty path segments.".into()),
            "." => {},
            ".." => { if segments.pop().is_none() { return Err("Schema reference escapes its URL origin path.".into()); } },
            _ => {
                if segment.ends_with('.') { return Err("Schema path segments must not end in a dot.".into()); }
                let device = segment.split('.').next().unwrap().to_ascii_uppercase();
                if matches!(device.as_str(), "CON" | "PRN" | "AUX" | "NUL")
                    || (device.len() == 4 && (device.starts_with("COM") || device.starts_with("LPT"))
                        && matches!(device.as_bytes()[3], b'1'..=b'9')) {
                    return Err("Schema paths must not name Windows device files.".into());
                }
                segments.push(segment.to_string());
            },
        }
    }
    if segments.is_empty() { return Err("Schema references must name a document.".into()); }
    Ok(segments)
}

fn local_path(uri: &DocumentUri, root_uri: &DocumentUri, root_path: &Path, root_directory: &Path) -> Result<PathBuf, String> {
    if uri.origin != root_uri.origin {
        return Err(format!("External schema origin {} is unsupported; imports must remain in {}.", uri.origin, root_uri.origin));
    }
    let directory_segments = &root_uri.segments[..root_uri.segments.len() - 1];
    if !uri.segments.starts_with(directory_segments) || uri.segments.len() <= directory_segments.len() {
        return Err(format!("Schema reference {} escapes the root schema directory.", uri.text()));
    }
    if uri == root_uri { return Ok(root_path.to_path_buf()); }
    let mut path = root_directory.to_path_buf();
    for segment in &uri.segments[directory_segments.len()..] { path.push(segment); }
    Ok(path)
}

fn checked_absolute_file(path: &Path) -> Result<PathBuf, String> {
    let absolute = if path.is_absolute() { path.to_path_buf() } else {
        std::env::current_dir().map_err(|error| format!("Could not locate the working directory for model schema loading: {error}"))?.join(path)
    };
    let mut normalized = PathBuf::new();
    for component in absolute.components() {
        match component {
            Component::CurDir => {},
            Component::ParentDir => {
                if !normalized.pop() { return Err(format!("Invalid model schema path {}.", path.display())); }
            },
            _ => normalized.push(component.as_os_str()),
        }
    }
    if !normalized.is_absolute() { return Err(format!("Model schema path {} must resolve to an absolute file.", path.display())); }
    let mut inspected = PathBuf::new();
    let count = normalized.components().count();
    for (index, component) in normalized.components().enumerate() {
        inspected.push(component.as_os_str());
        // A Windows drive prefix alone is not an absolute path to inspect.
        if matches!(component, Component::Prefix(_)) { continue; }
        let metadata = fs::symlink_metadata(&inspected)
            .map_err(|error| format!("Could not inspect model schema path {}: {error}", inspected.display()))?;
        if metadata_is_link(&metadata) {
            return Err(format!("Model schema paths must not contain symbolic links or reparse points: {}.", inspected.display()));
        }
        let is_file = index + 1 == count;
        if (is_file && !metadata.is_file()) || (!is_file && !metadata.is_dir()) {
            return Err(format!("Model schema path {} must be a regular {}.", inspected.display(), if is_file { "file" } else { "directory" }));
        }
    }
    Ok(normalized)
}

fn metadata_is_link(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_type().is_symlink() || metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    { metadata.file_type().is_symlink() }
}

fn physical_path_key(path: &Path) -> String {
    let key = path.to_string_lossy().into_owned();
    #[cfg(windows)]
    { key.to_lowercase() }
    #[cfg(not(windows))]
    { key }
}

/// Walk schema positions only, including the explicitly declared reference
/// `targetSchema`. Other annotations, defaults, examples, enums and instance-
/// valued extensions are data, even when they contain `$ref`.
fn walk_schema_objects<F>(schema: &mut Value, document_root: bool, depth: usize, visit: &mut F) -> Result<(), String>
where F: FnMut(&mut Map<String, Value>, bool) -> Result<(), String> {
    if depth > MAX_SCHEMA_DEPTH { return Err(format!("Schema traversal exceeds {MAX_SCHEMA_DEPTH} levels.")); }
    let Some(object) = schema.as_object_mut() else { return Ok(()); };
    visit(object, document_root)?;
    // Direct composition imports come first. In particular, the root allOf
    // order determines the caller's document annotation merge order.
    for keyword in ["allOf", "anyOf", "oneOf", "prefixItems", "items"] {
        if let Some(child) = object.get_mut(keyword) {
            if let Some(schemas) = child.as_array_mut() {
                for schema in schemas { walk_schema_objects(schema, false, depth + 1, visit)?; }
            } else if keyword == "items" {
                walk_schema_objects(child, false, depth + 1, visit)?;
            }
        }
    }
    for keyword in ["additionalProperties", "additionalItems", "contains", "propertyNames", "unevaluatedItems", "unevaluatedProperties", "not", "if", "then", "else", "contentSchema"] {
        if let Some(schema) = object.get_mut(keyword) { walk_schema_objects(schema, false, depth + 1, visit)?; }
    }
    for keyword in ["$defs", "definitions", "properties", "patternProperties", "dependentSchemas", "dependencies"] {
        if let Some(entries) = object.get_mut(keyword).and_then(Value::as_object_mut) {
            for schema in entries.values_mut() { walk_schema_objects(schema, false, depth + 1, visit)?; }
        }
    }
    if let Some(predicate) = object.get_mut("x-fullmeta-modelReference")
        .and_then(|contract| contract.get_mut("targetSchema")) {
        if !predicate.is_object() && !predicate.is_boolean() {
            return Err("Schema x-fullmeta-modelReference.targetSchema must be an object or boolean schema.".into());
        }
        walk_schema_objects(predicate, false, depth + 1, visit)?;
    }
    Ok(())
}

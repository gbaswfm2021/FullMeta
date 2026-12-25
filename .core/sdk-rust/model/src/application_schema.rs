//! Application inheritance shared by the kernel and native adapters. Only physical workspace files supply
//! executable paths. Never accept a client-composed runtime or origin.

use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
};

pub struct RuntimeSchema {
    pub document: Value,
    pub layers: Vec<PathBuf>,
    pub tool_origins: HashMap<String, PathBuf>,
    pub registry_origin: PathBuf,
    pub program_origins: HashMap<String, PathBuf>,
}

fn relative<'a>(root: &Path, path: &'a Path) -> Result<&'a str, String> {
    path.strip_prefix(root)
        .ok()
        .and_then(Path::to_str)
        .ok_or_else(|| "Schema path must stay inside FullMeta.".into())
}

fn read(path: &Path) -> Result<Value, String> {
    let bytes = fs::read(path).map_err(|e| format!("Cannot read {}: {e}", path.display()))?;
    serde_json::from_slice(&bytes).map_err(|e| format!("Invalid JSON in {}: {e}", path.display()))
}

// Check the descriptor and each directory separately. Only missing entries
// allow continuing to a more distant ancestor.
fn catalog_schema(
    root: &Path,
    dir: &Path,
    id: &str,
    global: bool,
) -> Result<Option<PathBuf>, String> {
    let descriptor = dir.join("catalog.json");
    let mut current = root.to_path_buf();
    for part in Path::new(relative(root, &descriptor)?).components() {
        current.push(part);
        match fs::symlink_metadata(&current) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e.to_string()),
            Ok(info) if info.is_symlink() => {
                return Err("Method paths cannot contain symbolic links.".into());
            }
            Ok(_) => {}
        }
    }
    let file = checked_workspace_file(root, relative(root, &descriptor)?, "method catalog")?;
    let catalog = read(&file)?;
    if catalog["format"] != "fullmeta-application/1" || catalog["id"] != id {
        return Err(format!(
            "Invalid application catalog at {}.",
            file.display()
        ));
    }
    let default = if global {
        format!("applications/{id}/{id}.schema.json")
    } else {
        format!("./{id}.schema.json")
    };
    let name = match catalog.get("schema") {
        None => default.as_str(),
        Some(value) => value.as_str().ok_or("Invalid catalog schema path.")?,
    };
    if !name.ends_with(".json")
        || name.contains(['\\', ':', '?', '#', '%'])
        || name.starts_with('/')
        || name.split('/').any(|part| part == "..")
    {
        return Err("Invalid catalog schema path.".into());
    }
    let path = match name.strip_prefix("./") {
        Some(local) => dir.join(local),
        None => root.join(name),
    };
    if !path.starts_with(dir) {
        return Err("Schema must belong to its method folder.".into());
    }
    checked_workspace_file(root, relative(root, &path)?, "registered schema").map(Some)
}

fn parent(root: &Path, schema: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid_model_application(id) {
        return Err("Invalid x-fullmeta-extends method ID.".into());
    }
    if schema.extension().is_some_and(|e|e=="method") {
        let above=schema.parent().and_then(Path::parent).ok_or("Missing parent scope")?;
        let file=nearest(root,above,id)?.ok_or("Missing parent method")?;
        let current=read(schema)?;
        if let Some(pin)=current.get("x-fullmeta-extends").filter(|v|v.is_object()) {
            let parent=read(&file)?;
            if !reference_matches(pin,&parent) {
                return Err("Parent method identity changed".into())
            }
        }
        return Ok(file)
    }
    let rel = Path::new(relative(root, schema)?);
    let mut owner = root.to_path_buf();
    let mut parts = rel.iter();
    loop {
        let part = parts
            .next()
            .ok_or("Only folder methods may extend a parent.")?;
        if part == ".applications" {
            break;
        }
        if part.to_string_lossy().starts_with('.') || (owner == root && part == "applications") {
            return Err("Invalid method extension owner.".into());
        }
        owner.push(part);
    }
    if parts.next() != Some(std::ffi::OsStr::new(id)) {
        return Err("An extension must use its own method ID.".into());
    }
    let package = owner.join(".applications").join(id);
    if catalog_schema(root, &package, id, false)?.as_deref() != Some(schema) {
        return Err("The extension must be the registered schema of its local package.".into());
    }
    owner.pop();
    nearest(root, &owner, id)?.ok_or_else(|| format!("No parent application found for {id}."))
}

pub fn nearest(root: &Path, directory: &Path, id: &str) -> Result<Option<PathBuf>, String> {
    if !valid_model_application(id) || !directory.starts_with(root)
        || directory.components().any(|c| c == std::path::Component::ParentDir) {
        return Err("Invalid method lookup.".into());
    }
    if root.join(".core/runtime-pins.json").is_file(){
        for dir in directory.ancestors().take_while(|d|d.starts_with(root)) {
            let candidate=dir.join(format!("{id}.method"));
            match fs::symlink_metadata(&candidate) {
                Err(e) if e.kind()==std::io::ErrorKind::NotFound=>continue,
                Err(e)=>return Err(e.to_string()),
                Ok(_)=>return checked_workspace_file(root,relative(root,&candidate)?,"schema").map(Some)
            }
        }
        return Ok(None)
    }
    let mut owner = directory.to_owned();
    loop {
        if let Some(file) = catalog_schema(root, &owner.join(".applications").join(id), id, false)?
        {
            return Ok(Some(file));
        }
        if owner == root { break; }
        owner.pop();
    }
    catalog_schema(root, &root.join("applications").join(id), id, true)
}

fn merge(base: &mut Value, child: Value) {
    match (base, child) {
        (Value::Object(object), Value::Object(fields)) => {
            for (key, value) in fields {
                merge(object.entry(key).or_insert(Value::Null), value);
            }
        }
        (slot, value) => *slot = value,
    }
}

pub fn load(root: &Path, selected: &Path) -> Result<RuntimeSchema, String> {
    let mut layers = Vec::new();
    let mut path = selected.to_path_buf();
    let mut ids = HashSet::new();
    let mut application = None;
    loop {
        if layers.len() >= 128 {
            return Err("Too many schema extension layers.".into());
        }
        let mut doc = installed_schema(root,&path)?;
        let directive = doc
            .as_object_mut()
            .and_then(|obj| obj.remove("x-fullmeta-extends"));
        if layers.is_empty() && directive.is_none() {
            return Ok(RuntimeSchema {
                document: doc,
                layers: vec![path.clone()],
                tool_origins: HashMap::new(),
                registry_origin: path,
                program_origins: HashMap::new(),
            });
        }
        let key = doc["$id"]
            .as_str()
            .filter(|s| {
                (s.starts_with("https://") || s.starts_with("http://")) && !s.contains(['?', '#'])
            })
            .ok_or("Method layers require absolute HTTP(S) schema IDs.")?;
        if !ids.insert(key.to_string()) {
            return Err("Duplicate method definition ID.".into());
        }
        layers.push((path.clone(), doc));
        let Some(value) = directive else { break };
        let id = reference_name(&value)
            .ok_or("x-fullmeta-extends must be a method ID.")?;
        if application.get_or_insert_with(|| id.to_owned()) != id {
            return Err("Extension method ID changed.".into());
        }
        path = parent(root, &path, id)?;
    }
    let mut result = RuntimeSchema {
        document: Value::Null,
        layers: Vec::new(),
        tool_origins: HashMap::new(),
        registry_origin: path,
        program_origins: HashMap::new(),
    };
    for (file, doc) in layers.into_iter().rev() {
        result.layers.push(file.clone());
        let runtime = &doc["x-fullmeta-runtime"];
        if let Some(tools) = runtime["tools"].as_object() {
            for (name, tool) in tools {
                if tool.get("executable").is_some() {
                    result.tool_origins.insert(name.clone(), file.clone());
                }
            }
        }
        if runtime.get("operationRegistry").is_some() {
            result.registry_origin = file.clone();
        }
        if let Some(programs) = runtime["externalPrograms"].as_object() {
            for (name, program) in programs {
                if program.get("executable").is_some() {
                    result.program_origins.insert(name.clone(), file.clone());
                }
            }
        }
        merge(&mut result.document, doc);
        if result
            .document
            .pointer("/properties/application/const")
            .and_then(Value::as_str)
            != application.as_deref()
        {
            return Err("The runtime schema must preserve the method ID.".into());
        }
    }
    Ok(result)
}

fn valid_model_application(id: &str) -> bool {
    let mut chars = id.bytes();
    matches!(chars.next(), Some(b'a'..=b'z'))
        && id.len() <= 48
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}

fn checked_workspace_file(root: &Path, relative: &str, kind: &str) -> Result<PathBuf, String> {
    let mut file = root.to_owned();
    for component in Path::new(relative).components() {
        let std::path::Component::Normal(part) = component else {
            return Err(format!("Invalid {kind} path."));
        };
        file.push(part);
        if fs::symlink_metadata(&file)
            .map_err(|e| e.to_string())?
            .is_symlink()
        {
            return Err(format!("The {kind} cannot contain symbolic links."));
        }
    }
    if !file.is_file()
        || !file
            .canonicalize()
            .map_err(|e| e.to_string())?
            .starts_with(root)
    {
        return Err(format!("The {kind} must be a file inside FullMeta."));
    }
    Ok(file)
}

/// Decode the persistent document envelope at the adapter boundary.
/// Existing schema and executable authorization checks still apply.
pub fn project_document(root:&Path,file:&Path,doc:Value)->Result<Value,String>{
 if file.extension().and_then(|v|v.to_str())!=Some("task"){return Ok(doc)}
 let key=reference_name(&doc["x-fullmeta-schema"]).ok_or("Missing interpreter")?;
 if key.is_empty() || !key.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-'||b==b'_'){return Err("Invalid interpreter".into())}
 let dir=file.parent().ok_or("Missing document directory")?;
 let path=dir.ancestors().take_while(|p|p.starts_with(root)).map(|p|p.join(format!("{key}.method")))
  .find(|p|fs::symlink_metadata(p).is_ok()).ok_or("Missing interpreter")?;
 if !fs::symlink_metadata(&path).map_err(|e|e.to_string())?.is_file(){return Err("Invalid interpreter".into())}
 let schema=read(&path)?;
 if let Some(expected)=doc.get("x-fullmeta-schema").filter(|v|v.is_object()){
  if !reference_matches(expected,&schema){return Err("Incompatible interpreter".into())}
 }
 Ok(doc)
}

#[path="sha256.rs"]
mod authority_hash;

pub fn verify_installation(root:&Path,source:&str,doc:&Value)->Result<Value,String>{
 let pins=read(&root.join(".core/runtime-pins.json"))?;
 let pin=&pins[source];
 let fields=[&doc["$id"],&doc["x-fullmeta-runtime"],&doc["x-fullmeta-exports"],&doc["x-fullmeta-ui-graphicsInterfaces"]["catalogs"]];
 let bytes=serde_json::to_vec(&fields).map_err(|e|e.to_string())?;
 if pin["hash"]!=authority_hash::hex_digest(&bytes){
    return Err(format!("Reinstall the package to authorize runtime changes for {source}"))
 }
 Ok(Value::Null)
}

pub fn installed_schema(root:&Path,path:&Path)->Result<Value,String>{
    let doc=read(path)?;
    if path.extension().is_some_and(|e|e=="method") &&
       (doc["x-fullmeta-runtime"].is_object() || doc["x-fullmeta-exports"]["package"].is_string() ||
        doc["x-fullmeta-ui-graphicsInterfaces"]["catalogs"].is_array()) {
        verify_installation(root,&relative(root,path)?.replace('\\',"/"),&doc)?;
    }
    Ok(doc)
}

pub fn reference_name(value:&Value)->Option<&str>{
    value.as_str().or_else(||value.get("name")?.as_str())
}
fn reference_matches(reference:&Value,schema:&Value)->bool{
    reference.get("id").map_or(true,|id|id.is_string() && id==&schema["$id"]) &&
    reference.get("version").map_or(true,|v|v.as_u64().is_some() && v.as_u64()==Some(schema["x-fullmeta-version"].as_u64().unwrap_or(1)))
}

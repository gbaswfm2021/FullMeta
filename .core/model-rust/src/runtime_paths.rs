//! Installation context and schema-authored executable paths for native callers.
#[path = "native_executable.rs"]
mod native_executable;
use serde_json::Value;
use std::{env, fs, path::{Component, Path, PathBuf}};

pub fn installation_root() -> Result<PathBuf, String> {
    if let Ok(value) = env::var("FULLMETA_ROOT") {
        let root = PathBuf::from(value);
        if root.is_absolute() && root.is_dir() { return Ok(root); }
        return Err("FULLMETA_ROOT must name the FullMeta installation directory.".into());
    }
    for location in [env::current_exe(), env::current_dir()].into_iter().flatten() {
        for ancestor in location.ancestors() {
            if ancestor.join("core.module").is_file() && ancestor.join(".core").is_dir() {
                return Ok(ancestor.to_path_buf());
            }
        }
    }
    Err("Could not locate FullMeta. Supply FULLMETA_ROOT or keep the runtime inside the installation.".into())
}

pub fn program_registry(documents: &[Value]) -> Result<Value, String> {
    let mut programs = serde_json::Map::new();
    for document in documents {
        if let Some(declared) = document.pointer("/x-fullmeta-runtime/externalPrograms") {
            for (id, declaration) in declared.as_object().ok_or("externalPrograms must be an object.")? {
                if programs.insert(id.clone(), declaration.clone()).is_some() {
                    return Err(format!("Duplicate external program registration {id:?}."));
                }
            }
        }
    }
    Ok(Value::Object(programs))
}

pub fn external_program_path(documents: &[Value], schema_file: &Path, root: &Path, id: &str) -> Result<PathBuf, String> {
    let registry = program_registry(documents)?;
    let declaration = registry.get(id).ok_or_else(|| format!("No external program {id:?} is registered by the selected schema."))?;
    let configured = declaration.get("executable").and_then(Value::as_str).ok_or("An executable path is required.")?;
    if configured.is_empty() || configured.contains(['\\', ':', '?', '#', '%']) || Path::new(configured).is_absolute() || !configured.ends_with(".exe") {
        return Err(format!("Invalid executable path {configured:?}."));
    }
    let document = documents.iter().find(|document| document.pointer("/x-fullmeta-runtime/externalPrograms").and_then(|programs| programs.get(id)).is_some()).unwrap();
    let base = match declaration.get("pathType").and_then(Value::as_str) {
        Some("absolute") => {
            if configured.split('/').any(|part| part == "..") { return Err("Absolute schema paths must start at FullMeta.".into()); }
            root.to_path_buf()
        },
        Some("relative") => {
            let root_id = documents.first().and_then(|document| document.get("$id")).and_then(Value::as_str).ok_or("Missing root schema identifier.")?;
            let identifier_base = root_id.rsplit_once('/').ok_or("Invalid root schema identifier.")?.0.to_string() + "/";
            let source_id = document.get("$id").and_then(Value::as_str).ok_or("Missing declaring schema identifier.")?;
            let relative = source_id.strip_prefix(&identifier_base).ok_or("The declaring schema must belong to the selected schema graph.")?;
            let folder=if schema_file.extension().is_some_and(|e|e=="method"){schema_file.with_file_name(format!(".{}",schema_file.file_stem().unwrap().to_string_lossy()))}
                else{schema_file.parent().ok_or("The schema has no parent directory.")?.to_owned()};
            folder.join(relative).parent().ok_or("The declaring schema has no directory.")?.to_path_buf()
        },
        _ => return Err("An executable registration requires pathType absolute or relative.".into()),
    };
    let mut path = PathBuf::new();
    for part in base.join(native_executable::for_host(configured).as_ref()).components() {
        match part { Component::ParentDir => { path.pop(); }, Component::CurDir => {}, _ => path.push(part.as_os_str()) }
    }
    if !path.starts_with(root) { return Err("Executable paths must stay inside FullMeta.".into()); }
    if !cfg!(windows) { path.set_extension(""); }
    let relative = path.strip_prefix(root).map_err(|_| "Executable paths must stay inside FullMeta.")?;
    let mut checked = root.to_path_buf();
    for part in relative.components() {
        checked.push(part.as_os_str());
        let info = fs::symlink_metadata(&checked).map_err(|error| format!("Could not access registered executable {}: {error}", checked.display()))?;
        #[cfg(windows)] let link = { use std::os::windows::fs::MetadataExt; info.is_symlink() || info.file_attributes() & 0x400 != 0 };
        #[cfg(not(windows))] let link = info.is_symlink();
        if link { return Err("Executable paths must not contain links or reparse points.".into()); }
    }
    if !path.is_file() { return Err(format!("The registered executable is missing at {}.", path.display())); }
    path.canonicalize().map_err(|e|e.to_string())
}

/// Resolve an application-owned runtime tool declared by the selected schema.
/// Relative tool paths are anchored at the declaring root schema file.
pub fn runtime_tool_path(documents: &[Value], schema_file: &Path, root: &Path, id: &str) -> Result<PathBuf, String> {
    let declaration = documents.first()
        .and_then(|document| document.pointer("/x-fullmeta-runtime/tools"))
        .and_then(|tools| tools.get(id))
        .ok_or_else(|| format!("The selected schema does not register runtime tool {id:?}."))?;
    let configured = declaration.get("executable").and_then(Value::as_str)
        .ok_or_else(|| format!("Runtime tool {id:?} must declare an executable path."))?;
    if configured.trim().is_empty() || configured.contains(['\\', ':', '?', '#', '%']) || configured.starts_with('/') {
        return Err(format!("Runtime tool {id:?} has an invalid executable path {configured:?}."));
    }
    let root = fs::canonicalize(root).map_err(|error| format!("Could not resolve the FullMeta installation directory: {error}"))?;
    let base = match declaration.get("pathType").and_then(Value::as_str) {
        Some("relative") if schema_file.extension().is_some_and(|e|e=="method")=>schema_file.with_file_name(format!(".{}",schema_file.file_stem().unwrap().to_string_lossy())),
        Some("relative") => fs::canonicalize(schema_file)
            .map_err(|error| format!("Could not resolve the selected schema file: {error}"))?
            .parent().ok_or("The selected schema has no parent directory.")?.to_path_buf(),
        Some("absolute") => root.clone(),
        _ => return Err(format!("Runtime tool {id:?} requires pathType absolute or relative.")),
    };
    let mut relative = PathBuf::new();
    for part in Path::new(configured).components() {
        match part {
            Component::Normal(value) => relative.push(value),
            _ => return Err(format!("Runtime tool {id:?} must use a normalized path without dot segments.")),
        }
    }
    let path = base.join(relative);
    if !path.starts_with(&root) {
        return Err(format!("Runtime tool {id:?} must resolve inside the FullMeta installation."));
    }
    let relative = path.strip_prefix(&root).map_err(|_| format!("Runtime tool {id:?} must resolve inside the FullMeta installation."))?;
    let mut checked = root.to_path_buf();
    for part in relative.components() {
        checked.push(part.as_os_str());
        let info = fs::symlink_metadata(&checked).map_err(|error| format!("Could not access runtime tool {}: {error}", checked.display()))?;
        #[cfg(windows)] let link = { use std::os::windows::fs::MetadataExt; info.is_symlink() || info.file_attributes() & 0x400 != 0 };
        #[cfg(not(windows))] let link = info.is_symlink();
        if link { return Err(format!("Runtime tool {id:?} paths must not contain links or reparse points.")); }
    }
    if !path.is_file() {
        return Err(format!("Runtime tool {id:?} is missing at {}.", path.display()));
    }
    path.canonicalize().map_err(|e|e.to_string())
}

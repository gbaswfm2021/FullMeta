//! Resolve scenario declarations from the selected application's registry.
//!
//! Consumers share the same identity and path checks when loading declarations.
use serde_json::Value;
use std::fs;
use std::path::Path;

fn read_regular_json(path: &Path) -> Result<Value, String> {
    let metadata = fs::symlink_metadata(path)
        .map_err(|error| format!("Could not inspect {}: {error}", path.display()))?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err(format!("{} must be a regular file.", path.display()));
    }
    let bytes =
        fs::read(path).map_err(|error| format!("Could not read {}: {error}", path.display()))?;
    serde_json::from_slice(&bytes)
        .map_err(|error| format!("Could not parse {}: {error}", path.display()))
}

pub(crate) fn load_installed(profile_id: &str) -> Result<Value, String> {
    let schema = crate::model_schema::runtime_model_schema_path()?;
    let (owner, _) = registry_entries(&schema)?
        .into_iter()
        .find(|(_, entry)| entry["id"] == profile_id)
        .ok_or_else(|| format!("Unregistered scenario {profile_id}."))?;
    load_from_directory(&scenario_directory(&owner)?, profile_id)
}

pub(crate) fn scenario_directory(schema: &Path) -> Result<std::path::PathBuf, String> {
    if schema.extension().is_some_and(|e|e=="method"){return Ok(schema.with_file_name(format!(".{}",schema.file_stem().unwrap().to_string_lossy())).join("fem-rust/src/scenarios"))}
    Ok(schema.parent().ok_or("Schema has no folder.")?.join("fem-rust/src/scenarios"))
}

// Keep the declaring schema with each entry so relative programs resolve
// from the application contributing the contract.
// Each registry owns its siblings. A nearer package replaces the complete
// earlier contract with that ID, preserving the position of the profile.
pub(crate) fn registry_entries(schema: &Path) -> Result<Vec<(std::path::PathBuf, Value)>, String> {
    let local = [schema.to_owned()];
    let layers = crate::model_schema::extension(schema)?
        .map(|active| active.layers.as_slice())
        .unwrap_or(&local);
    let mut result: Vec<(std::path::PathBuf, Value)> = Vec::new();
    'layers: for (index, path) in layers.iter().enumerate() {
        let mut dir = path.parent().ok_or("Schema has no folder.")?.to_owned();
        if path.extension().is_some_and(|e|e=="method"){dir=path.with_file_name(format!(".{}",path.file_stem().unwrap().to_string_lossy()));}
        for name in ["fem-rust", "src", "scenarios", "registry.json"] {
            dir.push(name);
            match fs::symlink_metadata(&dir) {
                Err(e) if index > 0 && e.kind() == std::io::ErrorKind::NotFound => continue 'layers,
                Err(e) => return Err(format!("Cannot access {}: {e}", dir.display())),
                Ok(info) if info.is_symlink() => {
                    return Err("Scenario registry paths cannot use symbolic links.".into());
                }
                _ => {}
            }
        }
        let registry = read_regular_json(&dir)?;
        if registry["format"] != "fullmeta-fem-scenario-registry/1" {
            return Err("Unsupported scenario registry.".into());
        }
        let entries = registry["packages"]
            .as_array()
            .filter(|v| !v.is_empty())
            .ok_or("Expected scenario packages.")?;
        let mut ids = std::collections::HashSet::new();
        for entry in entries {
            let id = entry["id"].as_str().ok_or("Missing scenario ID.")?;
            if !ids.insert(id) {
                return Err(format!("Duplicate scenario {id} in one registry."));
            }
            let pair = (path.clone(), entry.clone());
            if let Some(existing) = result.iter_mut().find(|(_, v)| v["id"] == id) {
                *existing = pair;
            } else {
                result.push(pair);
            }
        }
    }
    Ok(result)
}

pub(crate) fn load_from_directory(root: &Path, profile_id: &str) -> Result<Value, String> {
    let mut chars = profile_id.bytes();
    if !matches!(chars.next(), Some(b'a'..=b'z'))
        || profile_id.len() > 64
        || !chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
    {
        return Err(format!("Invalid scenario profile ID {profile_id:?}."));
    }
    let registry = read_regular_json(&root.join("registry.json"))?;
    if registry.get("format").and_then(Value::as_str) != Some("fullmeta-fem-scenario-registry/1") {
        return Err("Unsupported scenario registry format.".into());
    }
    let entries = registry
        .get("packages")
        .and_then(Value::as_array)
        .ok_or("Scenario registry packages must be an array.")?;
    let matches = entries
        .iter()
        .filter(|entry| entry.get("id").and_then(Value::as_str) == Some(profile_id))
        .collect::<Vec<_>>();
    if matches.len() != 1 {
        return Err(format!(
            "Scenario registry must contain exactly one entry for {profile_id:?}."
        ));
    }
    let filename = format!("{}.json", profile_id.replace('-', ""));
    if matches[0].get("file").and_then(Value::as_str) != Some(filename.as_str()) {
        return Err(format!(
            "Scenario {profile_id:?} registry filename does not match its ID."
        ));
    }
    let package = read_regular_json(&root.join(filename))?;
    if package.get("contractVersion").and_then(Value::as_str) != Some("fullmeta-fem-scenario/1")
        || package.get("id").and_then(Value::as_str) != Some(profile_id)
        || package
            .get("version")
            .and_then(Value::as_str)
            .is_none_or(|v| v.trim().is_empty())
    {
        return Err(format!(
            "Scenario {profile_id:?} has an invalid contract, identity or version."
        ));
    }
    Ok(package)
}

#[path = "../../.core/sdk-rust/model/src/application_schema.rs"]
mod application_schema;
pub(super) use application_schema::{load,installed_schema,verify_installation,nearest};
use super::checked_workspace_file;
use serde_json::Value;
use std::path::{Path, PathBuf};
#[cfg(test)]
use std::fs;

pub(super) fn executable(
    root: &Path,
    origin: &Path,
    registration: &Value,
) -> Result<PathBuf, String> {
    let raw = registration["executable"]
        .as_str()
        .ok_or("The registered program has no executable path.")?;
    if raw.is_empty() || raw.starts_with('/') || raw.contains(['\0', '\\', ':', '?', '#', '%']) {
        return Err("Invalid registered executable path.".into());
    }
    let relative_mode = match registration.get("pathType") {
        Some(Value::String(mode)) if mode == "absolute" => false,
        Some(Value::String(mode)) if mode == "relative" => true,
        None => raw.starts_with("./") || raw.starts_with("../"),
        _ => return Err("The registered program path type must be absolute or relative.".into()),
    };
    let mut path = if relative_mode {
        if origin.extension().is_some_and(|v|v=="method"){crate::packages::resources(origin)}else{origin
            .parent()
            .ok_or("The declaring schema has no directory.")?
            .to_owned()}
    } else {
        root.to_owned()
    };
    let host = super::native_executable::for_host(raw.strip_prefix("./").unwrap_or(raw));
    for part in Path::new(host.as_ref()).components() {
        match part {
            std::path::Component::CurDir => {}
            std::path::Component::Normal(segment) => path.push(segment),
            std::path::Component::ParentDir if relative_mode && path != root => {
                path.pop();
            }
            _ => return Err("The registered executable must stay inside FullMeta.".into()),
        }
    }
    checked_workspace_file(root, path.strip_prefix(root).ok().and_then(Path::to_str).ok_or("Invalid executable path.")?, "registered executable")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Request, command_request};
    use serde_json::json;

    struct Fixture(PathBuf);
    impl Drop for Fixture {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).unwrap();
        }
    }
    const CHILD: &str = "data/paper/demo/.applications/probe";
    const MIDDLE: &str = "data/paper/.applications/probe";
    const GLOBAL: &str = "applications/probe";

    fn put(dir: &Path, name: &str, data: Value) {
        fs::write(dir.join(name), serde_json::to_vec(&data).unwrap()).unwrap();
    }

    fn fixture() -> Fixture {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root =
            std::env::temp_dir().join(format!("runtime-schema-{}-{nonce}", std::process::id()));
        for folder in [GLOBAL, MIDDLE, CHILD] {
            let dir = root.join(folder);
            fs::create_dir_all(&dir).unwrap();
            put(
                &dir,
                "catalog.json",
                json!({"format":"fullmeta-application/1","id":"probe","schema":"./probe.json"}),
            );
            fs::write(dir.join("worker"), "").unwrap();
        }
        put(
            &root.join(GLOBAL),
            "probe.json",
            json!({"$id":"https://test/base","properties":{"application":{"const":"probe"}},
            "x-fullmeta-runtime":{"operationRegistry":"ops.json","externalPrograms":{
                "engine":{"pathType":"relative","executable":"worker","allowedEntries":["one","two"]},
                "other":{"executable":"applications/probe/worker","allowedEntries":["one"]}}}}),
        );
        put(
            &root.join(MIDDLE),
            "probe.json",
            json!({"$id":"https://test/middle","x-fullmeta-extends":"probe",
            "x-fullmeta-runtime":{"externalPrograms":{"engine":{"executable":"worker"}}}}),
        );
        put(
            &root.join(CHILD),
            "probe.json",
            json!({"$id":"https://test/child","x-fullmeta-extends":"probe",
            "x-fullmeta-runtime":{"externalPrograms":{"engine":{"allowedEntries":["two"]}}}}),
        );
        Fixture(root.canonicalize().unwrap())
    }
    fn resolve(root: &Path, id: &str, entry: &str) -> Result<(PathBuf, PathBuf, PathBuf), String> {
        let request = Request {
            method: "POST".into(),
            target: "/api/kernel/command/run".into(),
            headers: vec![
                format!("x-fullmeta-model-schema: {CHILD}/probe.json"),
                "x-fullmeta-method-id: probe".into(),
            ],
            body: vec![],
        };
        let (schema, origin, program, ..) = command_request(
            root,
            &request,
            &json!({"registryId":id,"entry":entry,"args":[],"cwd":"."}),
        )?;
        Ok((schema, origin, program))
    }
    #[test]
    fn ancestor_paths_survive_partial_overrides_and_entry_restrictions() {
        let Fixture(ref root) = fixture();
        let selected = root.join(CHILD).join("probe.json");
        assert_eq!(
            resolve(root, "engine", "two").unwrap(),
            (
                selected.clone(),
                root.join(MIDDLE).join("probe.json"),
                root.join(MIDDLE).join("worker")
            )
        );
        assert!(
            resolve(root, "engine", "one")
                .unwrap_err()
                .contains("not allowed")
        );
        assert_eq!(
            resolve(root, "other", "one").unwrap().2,
            root.join(GLOBAL).join("worker")
        );
        assert_eq!(
            load(root, &selected).unwrap().registry_origin,
            root.join(GLOBAL).join("probe.json")
        );
        put(
            &root.join(CHILD),
            "probe.json",
            json!({"$id":"https://test/child","x-fullmeta-extends":"probe",
            "x-fullmeta-runtime":{"externalPrograms":{"engine":{"executable":"./worker"}}}}),
        );
        assert_eq!(
            resolve(root, "engine", "one").unwrap().2,
            root.join(CHILD).join("worker")
        );
    }
    #[test]
    fn invalid_nearest_ancestor_never_falls_back() {
        let Fixture(ref root) = fixture();
        let dir = root.join(MIDDLE);
        put(
            &dir,
            "catalog.json",
            json!({"format":"fullmeta-application/1","id":"probe","schema":"applications/probe/probe.json"}),
        );
        assert!(resolve(root, "engine", "two").is_err());
        put(
            &dir,
            "catalog.json",
            json!({"format":"fullmeta-application/1","id":"wrong","schema":"./probe.json"}),
        );
        assert!(resolve(root, "engine", "two").is_err());
        fs::remove_file(dir.join("catalog.json")).unwrap();
        assert_eq!(
            resolve(root, "engine", "two").unwrap().2,
            root.join(GLOBAL).join("worker")
        );
        fs::remove_file(root.join(GLOBAL).join("catalog.json")).unwrap();
        assert!(resolve(root, "engine", "two").is_err());
    }
    #[test]
    fn paths_and_application_identity_are_confined() {
        let Fixture(ref root) = fixture();
        let selected = root.join(CHILD).join("probe.json");
        assert_eq!(
            executable(root, &selected, &json!({"executable":"./worker"})).unwrap(),
            root.join(CHILD).join("worker")
        );
        for text in [
            "/bin/worker",
            "../../../../../../worker",
            "../worker%00",
            "applications/probe/../probe/worker",
        ] {
            assert!(executable(root, &selected, &json!({"executable":text})).is_err());
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(
                root.join(GLOBAL).join("worker"),
                root.join(CHILD).join("link"),
            )
            .unwrap();
            assert!(executable(root, &selected, &json!({"executable":"./link"})).is_err());
        }
        for invalid in [
            json!({"$id":"https://test/child","x-fullmeta-extends":"another"}),
            json!({"$id":"https://test/base","x-fullmeta-extends":"probe"}),
            json!({"$id":"https://test/child","x-fullmeta-extends":"probe","properties":{"application":{"const":"other"}}}),
        ] {
            put(&root.join(CHILD), "probe.json", invalid);
            assert!(resolve(root, "engine", "two").is_err());
        }
    }
}

/// A declaration without its own resources may reuse an identically registered
/// program from one explicitly declared, independently verified dependency.
pub(super) fn program_owner(root: &Path, origin: &Path, id: &str, registration: &Value) -> Result<PathBuf, String> {
    if !origin.extension().is_some_and(|e| e == "method") || crate::packages::resources(origin).try_exists().map_err(|e|e.to_string())? {
        return Ok(origin.to_owned());
    }
    let owner = installed_schema(root, origin)?;
    let mut provider = None;
    for item in owner["x-fullmeta-uses"].as_array().into_iter().flatten() {
        let name = item.as_str().or_else(|| item["name"].as_str()).ok_or("Invalid dependency")?;
        let Some(file) = application_schema::nearest(root, origin.parent().ok_or("Missing owner")?, name)? else { continue };
        if !crate::packages::resources(&file).is_dir() { continue }
        let Ok(doc) = installed_schema(root, &file) else { continue };
        if &doc["x-fullmeta-runtime"]["externalPrograms"][id] == registration && provider.replace(file).is_some() {
            return Err(format!("Ambiguous program provider for {id}"));
        }
    }
    provider.ok_or_else(||format!("No installed provider for {id}"))
}

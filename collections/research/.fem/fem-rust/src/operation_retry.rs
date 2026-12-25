//! Opt-in durable retry identity. Never start another worker for an existing operation ID.
//!
//! The workspace-root index is deliberately retained across application-process restarts so
//! completed IDs remain idempotent. The workspace host must preserve this directory and must
//! not prune a reservation while its owning dispatcher is active. Manual workspace reset may
//! remove it only when the host intentionally gives up retry identity for those operation IDs.
use super::{
    checked_descendant, checked_run_id, is_link, model_schema, process_identity, read_json,
    runtime_root, study_operation_run_id,
};
use crate::operation_contracts as fullmeta_operation_contracts;
use crate::operation_contracts::{ContractIdentity, Diagnostic, digest};
use serde_json::{Value, json};
use std::{
    env, fs,
    fs::{File, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};
const RECEIPT: &str = ".operation-completion.json";
const INDEX_DIRECTORY: &str = ".fullmeta-fem-operation-index";
const INDEX_SCHEMA: &str = "fullmeta-fem-operation-index/1";
static NEXT_INDEX_TEMP: AtomicU64 = AtomicU64::new(0);

#[derive(Debug)]
enum IndexReservation {
    Created,
    Existing(Value),
}

fn issue(code: &str, message: String) -> Diagnostic {
    Diagnostic::new(code, message, None, "retry")
}

fn regular_file(path: &Path, role: &str) -> Result<bool, Diagnostic> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if is_link(&metadata) || !metadata.is_file() => Err(issue(
            "OPERATION_INDEX_INVALID",
            format!("The workspace operation {role} is not a regular file."),
        )),
        Ok(_) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(issue("OPERATION_INDEX_INVALID", error.to_string())),
    }
}

fn index_directory(root: &Path) -> Result<PathBuf, Diagnostic> {
    let metadata = fs::symlink_metadata(root)
        .map_err(|error| issue("OPERATION_CONTEXT_INVALID", error.to_string()))?;
    if is_link(&metadata) || !metadata.is_dir() {
        return Err(issue(
            "OPERATION_CONTEXT_INVALID",
            "The workspace root for the Study operation index is not a regular directory.".into(),
        ));
    }
    let root = fs::canonicalize(root)
        .map_err(|error| issue("OPERATION_CONTEXT_INVALID", error.to_string()))?;
    let directory = root.join(INDEX_DIRECTORY);
    match fs::symlink_metadata(&directory) {
        Ok(metadata) if is_link(&metadata) || !metadata.is_dir() => {
            return Err(issue(
                "OPERATION_INDEX_INVALID",
                "The workspace operation index directory is not a real directory.".into(),
            ));
        }
        Ok(_) => {}
        Err(error) if error.kind() == io::ErrorKind::NotFound => match fs::create_dir(&directory) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(issue("OPERATION_INDEX_INVALID", error.to_string())),
        },
        Err(error) => return Err(issue("OPERATION_INDEX_INVALID", error.to_string())),
    }
    let canonical = fs::canonicalize(&directory)
        .map_err(|error| issue("OPERATION_INDEX_INVALID", error.to_string()))?;
    if !canonical.starts_with(&root) {
        return Err(issue(
            "OPERATION_INDEX_INVALID",
            "The workspace operation index escaped the canonical workspace root.".into(),
        ));
    }
    Ok(canonical)
}

fn lock_index(path: &Path) -> Result<File, Diagnostic> {
    let _ = regular_file(path, "index lock")?;
    let mut options = OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        const OPEN_REPARSE_POINT: u32 = 0x0020_0000;
        options.custom_flags(OPEN_REPARSE_POINT);
    }
    let file = options
        .open(path)
        .map_err(|error| issue("OPERATION_INDEX_INVALID", error.to_string()))?;
    let metadata = file
        .metadata()
        .map_err(|error| issue("OPERATION_INDEX_INVALID", error.to_string()))?;
    if is_link(&metadata) || !metadata.is_file() {
        return Err(issue(
            "OPERATION_INDEX_INVALID",
            "The workspace operation index lock is not a regular file.".into(),
        ));
    }
    file.lock()
        .map_err(|error| issue("OPERATION_INDEX_INVALID", error.to_string()))?;
    Ok(file)
}

fn validate_index(record: &Value, operation_id: &str) -> Result<(), Diagnostic> {
    let owner_pid = record.pointer("/owner/pid").and_then(Value::as_u64);
    let owner_started = record.pointer("/owner/started");
    let valid_owner_started = owner_started
        .is_some_and(|value| value.is_null() || value.as_u64().is_some_and(|started| started > 0));
    let valid = record.get("schema").and_then(Value::as_str) == Some(INDEX_SCHEMA)
        && record.get("operationId").and_then(Value::as_str) == Some(operation_id)
        && record
            .get("document")
            .and_then(Value::as_str)
            .is_some_and(|value| Path::new(value).is_absolute())
        && record
            .get("documentName")
            .and_then(Value::as_str)
            .is_some_and(|value| !value.is_empty())
        && record
            .get("runsDirectory")
            .and_then(Value::as_str)
            .is_some_and(checked_run_id)
        && record
            .get("runId")
            .and_then(Value::as_str)
            .is_some_and(checked_run_id)
        && record
            .get("studyId")
            .and_then(Value::as_str)
            .is_some_and(checked_run_id)
        && record
            .get("modelId")
            .and_then(Value::as_str)
            .is_some_and(|value| !value.is_empty())
        && record
            .get("schemaIdentity")
            .and_then(Value::as_object)
            .is_some()
        && record
            .get("requestFingerprint")
            .and_then(Value::as_object)
            .is_some()
        && record
            .get("operationContract")
            .and_then(Value::as_object)
            .is_some()
        && record.get("state").and_then(Value::as_str) == Some("reserved")
        && owner_pid.is_some_and(|pid| pid > 0)
        && valid_owner_started;
    if !valid {
        return Err(issue(
            "OPERATION_INDEX_INVALID",
            "The workspace operation index record is malformed or incomplete; refusing to launch a worker.".into(),
        ));
    }
    Ok(())
}

fn same_index_identity(left: &Value, right: &Value) -> bool {
    [
        "schema",
        "operationId",
        "document",
        "documentName",
        "runsDirectory",
        "runId",
        "studyId",
        "modelId",
        "schemaIdentity",
        "requestFingerprint",
        "operationContract",
    ]
    .into_iter()
    .all(|key| left.get(key) == right.get(key))
}

fn reserve_index(
    root: &Path,
    operation_id: &str,
    candidate: &Value,
) -> Result<IndexReservation, Diagnostic> {
    let directory = index_directory(root)?;
    let key = crate::mesh::sha256::hex_digest(operation_id.as_bytes());
    let index = directory.join(format!("{key}.json"));
    let lock_path = directory.join(format!("{key}.lock"));
    let _lock = lock_index(&lock_path)?;
    match regular_file(&index, "record")? {
        true => {
            let record = read_json(&index).map_err(|message| {
                issue(
                    "OPERATION_INDEX_INVALID",
                    format!("The workspace operation index could not be read: {message}"),
                )
            })?;
            validate_index(&record, operation_id)?;
            if !same_index_identity(&record, candidate) {
                return Err(issue(
                    "OPERATION_ID_CONFLICT",
                    "This operation ID is already reserved for a different model, Study, document, run storage, schema or native contract.".into(),
                ));
            }
            Ok(IndexReservation::Existing(record))
        }
        false => {
            let serial = NEXT_INDEX_TEMP.fetch_add(1, Ordering::Relaxed);
            let temporary = directory.join(format!(".{key}.{}-{serial}.tmp", std::process::id()));
            let mut file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&temporary)
                .map_err(|error| issue("OPERATION_INDEX_INVALID", error.to_string()))?;
            let result = (|| -> Result<(), Diagnostic> {
                serde_json::to_writer_pretty(&mut file, candidate)
                    .map_err(|error| issue("OPERATION_INDEX_INVALID", error.to_string()))?;
                file.write_all(b"\n")
                    .and_then(|()| file.sync_all())
                    .map_err(|error| issue("OPERATION_INDEX_INVALID", error.to_string()))?;
                fs::rename(&temporary, &index)
                    .map_err(|error| issue("OPERATION_INDEX_INVALID", error.to_string()))?;
                Ok(())
            })();
            if result.is_err() {
                let _ = fs::remove_file(temporary);
            }
            result?;
            Ok(IndexReservation::Created)
        }
    }
}

fn reservation_owner_state(record: &Value) -> Option<bool> {
    let pid = u32::try_from(record.pointer("/owner/pid")?.as_u64()?).ok()?;
    let started = record.pointer("/owner/started")?.as_u64()?;
    match process_identity(pid) {
        Ok(Some(observed)) => Some(observed == started),
        Ok(None) => Some(false),
        Err(()) => None,
    }
}

fn index_candidate(
    model: &Value,
    study: &str,
    id: &str,
    document: &Path,
    document_name: &str,
    identity: &ContractIdentity,
) -> Result<(PathBuf, Value), Diagnostic> {
    let root = runtime_root()
        .map_err(|message| issue("OPERATION_CONTEXT_INVALID", message))?
        .canonicalize()
        .map_err(|error| issue("OPERATION_CONTEXT_INVALID", error.to_string()))?;
    let canonical_document = fs::canonicalize(document)
        .map_err(|error| issue("OPERATION_CONTEXT_INVALID", error.to_string()))?;
    let relative_document = canonical_document
        .strip_prefix(&root)
        .map_err(|_| {
            issue(
                "OPERATION_CONTEXT_INVALID",
                "The canonical Study document is outside the workspace root.".into(),
            )
        })?
        .to_string_lossy()
        .replace('\\', "/");
    if relative_document != document_name {
        return Err(issue(
            "OPERATION_CONTEXT_INVALID",
            "The Study document name does not match its canonical workspace-relative path.".into(),
        ));
    }
    let runs_directory = env::var("FULLMETA_RUNS_DIRECTORY").map_err(|_| {
        issue(
            "OPERATION_CONTEXT_INVALID",
            "The original run-storage context is missing.".into(),
        )
    })?;
    if !checked_run_id(&runs_directory) || !checked_run_id(id) || !checked_run_id(study) {
        return Err(issue(
            "OPERATION_CONTEXT_INVALID",
            "The operation, Study or run-storage ID is invalid.".into(),
        ));
    }
    let model_id = model
        .pointer("/metadata/id")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            issue(
                "OPERATION_CONTEXT_INVALID",
                "The model has no metadata.id.".into(),
            )
        })?;
    let schema_path = model_schema::runtime_model_schema_path()
        .map_err(|message| issue("OPERATION_RECORD_INVALID", message))?;
    let schema_bytes = schema_fingerprint_bytes(&schema_path)
        .map_err(|message| issue("OPERATION_RECORD_INVALID", message))?;
    let request_fingerprint = fingerprint_for(
        model,
        study,
        document_name,
        &schema_path.to_string_lossy(),
        &schema_bytes,
    );
    let owner_pid = std::process::id();
    let owner_started = process_identity(owner_pid).ok().flatten();
    let run_id = study_operation_run_id(id);
    Ok((
        root,
        json!({
            "schema": INDEX_SCHEMA,
            "operationId": id,
            "document": canonical_document.to_string_lossy(),
            "documentName": document_name,
            "runsDirectory": runs_directory,
            "runId": run_id,
            "studyId": study,
            "modelId": model_id,
            "schemaIdentity": {"path":schema_path.to_string_lossy(),"sha256":request_fingerprint["schemaDigest"]},
            "requestFingerprint": request_fingerprint,
            "operationContract": identity.as_json(),
            "state": "reserved",
            "reservedAt": super::utc_timestamp(),
            "owner": {"pid":owner_pid,"started":owner_started},
        }),
    ))
}

pub(super) fn fingerprint_for(
    model: &Value,
    study: &str,
    document: &str,
    schema_path: &str,
    schema_bytes: &[u8],
) -> Value {
    let schema_digest = digest(schema_bytes);
    let request = json!({"model":model,"studyId":study,"document":document,"schemaPath":schema_path,"schemaDigest":schema_digest,"contractDigest":fullmeta_operation_contracts::contract_digest()});
    json!({"version":1,"sha256":digest(&serde_json::to_vec(&request).expect("JSON request")),"schemaDigest":schema_digest,"contractDigest":fullmeta_operation_contracts::contract_digest()})
}
fn schema_fingerprint_bytes(schema: &Path) -> Result<Vec<u8>, String> {
    if model_schema::extension(schema)?.is_some_and(|active| active.layers.len() > 1) {
        return serde_json::to_vec(model_schema::context()?.documents()).map_err(|e| e.to_string());
    }
    fs::read(schema).map_err(|error| format!("Could not fingerprint the interpreting schema: {error}"))
}
pub(super) fn fingerprint(model: &Value, study: &str, document: &str) -> Result<Value, String> {
    let schema = model_schema::runtime_model_schema_path()?;
    let bytes = schema_fingerprint_bytes(&schema)?;
    Ok(fingerprint_for(
        model,
        study,
        document,
        &schema.to_string_lossy(),
        &bytes,
    ))
}
fn run_directory(document: &Path, id: &str) -> Result<PathBuf, Diagnostic> {
    let runs = env::var("FULLMETA_RUNS_DIRECTORY").map_err(|_| {
        issue(
            "OPERATION_CONTEXT_INVALID",
            "The original run-storage context is missing.".into(),
        )
    })?;
    if !checked_run_id(&runs) || !checked_run_id(id) {
        return Err(issue(
            "OPERATION_CONTEXT_INVALID",
            "The operation or run-storage ID is invalid.".into(),
        ));
    }
    Ok(document
        .parent()
        .ok_or_else(|| {
            issue(
                "OPERATION_CONTEXT_INVALID",
                "The original document has no parent directory.".into(),
            )
        })?
        .join(runs)
        .join(id))
}
fn validate_outputs(root: &Path, directory: &Path, event: &Value) -> Result<(), Diagnostic> {
    let directory = fs::canonicalize(directory)
        .map_err(|error| issue("OPERATION_ARTIFACTS_INVALID", error.to_string()))?;
    fullmeta_operation_contracts::validate_event("fem.studyRun", event)
        .map_err(|issues| issues.into_iter().next().expect("schema issue"))?;
    let paths = event["outputFiles"].as_array().ok_or_else(|| {
        issue(
            "OPERATION_ARTIFACTS_INVALID",
            "The saved completion has no output files.".into(),
        )
    })?;
    let declared =
        fullmeta_operation_contracts::descriptor("fem.studyRun").expect("known contract");
    for required in declared["artifacts"]["requiredSuffixes"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
    {
        if !paths
            .iter()
            .filter_map(Value::as_str)
            .any(|path| path.ends_with(required))
        {
            return Err(issue(
                "OPERATION_ARTIFACT_MISSING",
                format!("The saved completion omits required artifact {required}."),
            ));
        }
    }
    for value in paths {
        let path = value.as_str().ok_or_else(|| {
            issue(
                "OPERATION_ARTIFACTS_INVALID",
                "A saved output path is not text.".into(),
            )
        })?;
        let checked = checked_descendant(root, Path::new(path), false)
            .map_err(|message| issue("OPERATION_ARTIFACT_MISSING", message))?;
        let checked = fs::canonicalize(checked)
            .map_err(|error| issue("OPERATION_ARTIFACT_MISSING", error.to_string()))?;
        if !checked.starts_with(&directory) {
            return Err(issue(
                "OPERATION_ARTIFACTS_INVALID",
                "A saved output belongs to a different run.".into(),
            ));
        }
        let empty_allowed = declared["artifacts"]["allowEmptySuffixes"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .any(|suffix| path.ends_with(suffix));
        if !empty_allowed
            && fs::metadata(&checked)
                .map_err(|error| issue("OPERATION_ARTIFACT_MISSING", error.to_string()))?
                .len()
                == 0
        {
            return Err(issue(
                "OPERATION_ARTIFACT_MISSING",
                format!("Saved output {path} is empty."),
            ));
        }
    }
    Ok(())
}
pub(super) fn reuse(
    model: &Value,
    study: &str,
    id: &str,
    document: &Path,
    document_name: &str,
    identity: &ContractIdentity,
) -> Result<Option<(Value, i32)>, Diagnostic> {
    let (root, candidate) = index_candidate(model, study, id, document, document_name, identity)?;
    let operation_run_id = candidate["runId"]
        .as_str()
        .ok_or_else(|| {
            issue(
                "OPERATION_INDEX_INVALID",
                "The reserved Study run ID is missing.".into(),
            )
        })?
        .to_string();
    let reservation = reserve_index(&root, id, &candidate)?;
    let directory = run_directory(document, &operation_run_id)?;
    let directory_exists = directory
        .try_exists()
        .map_err(|error| issue("OPERATION_RECORD_INVALID", error.to_string()))?;
    if !directory_exists {
        return match reservation {
            IndexReservation::Created => Ok(None),
            IndexReservation::Existing(record) => match reservation_owner_state(&record) {
                Some(true) => Err(issue(
                    "OPERATION_ALREADY_RUNNING",
                    "This operation ID is reserved by an active Study dispatcher; observe its existing run instead of launching another worker.".into(),
                )),
                Some(false) => Err(issue(
                    "OPERATION_INDEX_INCOMPLETE",
                    "This operation ID has a stale reservation but no Study run record. Reconcile or inspect the incomplete operation; retry with a new operation ID.".into(),
                )),
                None => Err(issue(
                    "OPERATION_INDEX_INCOMPLETE",
                    "This operation ID has no Study run record and its reservation owner cannot be verified. Refusing to launch another worker.".into(),
                )),
            },
        };
    }
    let project = document.parent().expect("checked document parent");
    let relative = directory
        .strip_prefix(project)
        .map_err(|error| issue("OPERATION_RECORD_INVALID", error.to_string()))?;
    let directory = checked_descendant(project, relative, true)
        .map_err(|message| issue("OPERATION_RECORD_INVALID", message))?;
    let record_path = checked_descendant(&directory, Path::new("run.json"), false)
        .map_err(|message| issue("OPERATION_RECORD_INVALID", message))?;
    if !regular_file(&record_path, "run record")? {
        return match reservation {
            IndexReservation::Existing(record) if reservation_owner_state(&record) == Some(true) => {
                Err(issue(
                    "OPERATION_ALREADY_RUNNING",
                    "This operation ID is reserved by an active Study dispatcher that has not published its run record yet.".into(),
                ))
            }
            _ => Err(issue(
                "OPERATION_INDEX_INCOMPLETE",
                "The reserved Study run directory has no run record. Refusing to launch another worker.".into(),
            )),
        };
    }
    let record =
        read_json(&record_path).map_err(|message| issue("OPERATION_RECORD_INVALID", message))?;
    if record["operationId"].as_str() != Some(id)
        || record["runId"].as_str() != Some(operation_run_id.as_str())
        || record["model"]["file"].as_str() != Some(document_name)
        || record["study"]["id"].as_str() != Some(study)
        || record.get("operationContract") != Some(&identity.as_json())
        || record.get("requestFingerprint") != Some(&candidate["requestFingerprint"])
    {
        return Err(issue(
            "OPERATION_INDEX_INVALID",
            "The reserved operation index and Study run record disagree. Refusing to launch another worker.".into(),
        ));
    }
    let mut event = match record["state"].as_str() {
        Some("completed") => {
            let receipt = directory.join(RECEIPT);
            if !regular_file(&receipt, "completion receipt")? {
                return Err(issue(
                    "OPERATION_ARTIFACT_MISSING",
                    "The saved operation completion receipt is missing.".into(),
                ));
            }
            let receipt = checked_descendant(&directory, Path::new(RECEIPT), false)
                .map_err(|message| issue("OPERATION_ARTIFACT_MISSING", message))?;
            let event = read_json(&receipt)
                .map_err(|message| issue("OPERATION_RECORD_INVALID", message))?;
            let root = env::var_os("FULLMETA_ROOT")
                .map(PathBuf::from)
                .ok_or_else(|| {
                    issue(
                        "OPERATION_CONTEXT_INVALID",
                        "The original workspace root is missing.".into(),
                    )
                })?;
            validate_outputs(&root, &directory, &event)?;
            if event["runId"].as_str() != Some(operation_run_id.as_str()) {
                return Err(issue(
                    "OPERATION_RECORD_INVALID",
                    "The saved completion belongs to a different run.".into(),
                ));
            }
            event
        }
        Some("cancelled") => {
            json!({"type":"cancelled","state":"cancelled","message":"This operation was already cancelled.","runId":id,"operationId":id})
        }
        Some("failed" | "interrupted") => {
            let diagnostic = issue(
                "OPERATION_PREVIOUSLY_FAILED",
                record["error"]
                    .as_str()
                    .unwrap_or("This operation already terminated unsuccessfully.")
                    .into(),
            );
            fullmeta_operation_contracts::error_event(&[diagnostic])
        }
        _ => {
            let owner_active = reservation_owner_state(&candidate) == Some(true);
            let mut diagnostic = if owner_active {
                issue("OPERATION_ALREADY_RUNNING","This operation already has a run. Observe it through the existing run-status operation instead of launching another worker.".into())
            } else {
                issue("OPERATION_INDEX_INCOMPLETE","The operation index points to a nonterminal run whose dispatcher is no longer active. Reconcile the run before retrying; a new worker will not be launched.".into())
            };
            diagnostic.run_id = Some(operation_run_id.clone());
            return Err(diagnostic);
        }
    };
    event["runId"] = json!(operation_run_id);
    event["operationId"] = json!(id);
    event["reused"] = json!(true);
    let code = if event["type"] == "complete" { 0 } else { 1 };
    Ok(Some((event, code)))
}
pub(super) fn save_completion(root: &Path, id: &str, event: &Value) -> Result<(), String> {
    let document = env::var_os("FULLMETA_DOCUMENT")
        .map(PathBuf::from)
        .ok_or("The original document is missing from the completion context.")?;
    let directory = run_directory(&document, id).map_err(|error| error.to_string())?;
    let directory = fs::canonicalize(directory).map_err(|error| error.to_string())?;
    validate_outputs(root, &directory, event).map_err(|error| error.to_string())?;
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(directory.join(RECEIPT))
        .map_err(|error| format!("Could not persist native completion receipt: {error}"))?;
    let bytes = serde_json::to_vec(event).map_err(|error| error.to_string())?;
    file.write_all(&bytes)
        .and_then(|()| file.sync_all())
        .map_err(|error| format!("Could not persist native completion receipt: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        sync::{Arc, Barrier},
        thread,
    };

    fn index_test_root() -> PathBuf {
        let serial = NEXT_INDEX_TEMP.fetch_add(1, Ordering::Relaxed);
        let root = env::temp_dir().join(format!(
            "fullmeta-operation-index-{}-{serial}",
            std::process::id()
        ));
        fs::create_dir_all(&root).unwrap();
        root
    }

    fn index_test_candidate(operation_id: &str, document: &str) -> Value {
        json!({
            "schema": INDEX_SCHEMA,
            "operationId": operation_id,
            "document": document,
            "documentName": "data/spec-derived/fem_model.json",
            "runsDirectory": "fem_runs",
            "runId": "study-test-run",
            "studyId": "stationary",
            "modelId": "SpecDerivedModel",
            "schemaIdentity": {"path":"fem.schema.json","sha256":"a".repeat(64)},
            "requestFingerprint": {"version":1,"sha256":"b".repeat(64),"schemaDigest":"a".repeat(64),"contractDigest":"c".repeat(64)},
            "operationContract": {"id":"fem.studyRun","version":1,"digest":"c".repeat(64)},
            "state": "reserved",
            "reservedAt": "test",
            "owner": {"pid":std::process::id(),"started":null}
        })
    }

    #[test]
    fn exact_retry_identity_includes_unknown_data_schema_and_study() {
        crate::initialize_operation_registry().unwrap();
        let model = json!({"x-unknown":{"order":[2,1],"flag":false}});
        let initial = fingerprint_for(&model, "study", "models/a.json", "schema.json", b"schema1");
        assert_eq!(
            initial,
            fingerprint_for(&model, "study", "models/a.json", "schema.json", b"schema1")
        );
        assert_ne!(
            initial,
            fingerprint_for(&model, "study", "models/a.json", "schema.json", b"schema2")
        );
        assert_ne!(
            initial,
            fingerprint_for(
                &json!({"x-unknown":{"order":[1,2],"flag":false}}),
                "study",
                "models/a.json",
                "schema.json",
                b"schema1"
            )
        );
        assert_ne!(
            initial,
            fingerprint_for(&model, "other", "models/a.json", "schema.json", b"schema1")
        );
    }

    #[test]
    fn concurrent_workspace_reservation_has_one_winner_and_rejects_other_document() {
        let root = index_test_root();
        let operation_id = "f2-07-concurrent-reservation";
        let first_path = root.join("data/first/fem_model.json");
        let second_path = root.join("data/second/fem_model.json");
        let first = index_test_candidate(operation_id, &first_path.to_string_lossy());
        let second = index_test_candidate(operation_id, &second_path.to_string_lossy());
        let barrier = Arc::new(Barrier::new(3));
        let mut workers = Vec::new();
        for candidate in [first, second] {
            let root = root.clone();
            let barrier = Arc::clone(&barrier);
            workers.push(thread::spawn(move || {
                barrier.wait();
                reserve_index(&root, operation_id, &candidate)
            }));
        }
        barrier.wait();
        let outcomes = workers
            .into_iter()
            .map(|worker| worker.join().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(
            outcomes
                .iter()
                .filter(|outcome| matches!(outcome, Ok(IndexReservation::Created)))
                .count(),
            1,
            "exactly one concurrent request must reserve the operation ID"
        );
        assert_eq!(
            outcomes
                .iter()
                .filter(
                    |outcome| matches!(outcome, Err(issue) if issue.code == "OPERATION_ID_CONFLICT")
                )
                .count(),
            1,
            "the losing document must be rejected before it can dispatch"
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn workspace_reservation_rejects_changed_request_schema_and_contract_fingerprints() {
        let root = index_test_root();
        let operation_id = "f2-07-fingerprint-conflict";
        let document = root.join("data/spec-derived/fem_model.json");
        let base = index_test_candidate(operation_id, &document.to_string_lossy());
        assert!(matches!(
            reserve_index(&root, operation_id, &base),
            Ok(IndexReservation::Created)
        ));

        for pointer in [
            "/requestFingerprint/sha256",
            "/schemaIdentity/sha256",
            "/operationContract/digest",
        ] {
            let mut changed = base.clone();
            *changed.pointer_mut(pointer).expect("fingerprint field") =
                Value::String("d".repeat(64));
            let error = reserve_index(&root, operation_id, &changed).unwrap_err();
            assert_eq!(error.code, "OPERATION_ID_CONFLICT", "{pointer}");
        }
        fs::remove_dir_all(root).unwrap();
    }
}

mod layout;
use fullmeta_core::execute_json;
use serde_json::{json, Value};
use std::env;
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::collections::{HashMap, HashSet};
use std::thread;
use std::time::Duration;

mod fmeta;
mod packages;
mod metadata;
#[path = "../../.core/sdk-rust/model/src/sha256.rs"]
mod sha256;
mod static_assets;
mod native_contract;
mod jobs;
mod runtime_schema;
#[path = "../../.core/model-rust/src/native_executable.rs"]
mod native_executable;
mod workspace_files;
mod workspace_examples;
mod github_archive;
#[path = "../compute/client.rs"]
mod compute;

const MAX_HEADER_BYTES: usize = 64 * 1024;
const MAX_BODY_BYTES: usize = 512 * 1024 * 1024;
const MAX_REGISTERED_API_REQUEST_BYTES: usize = 16 * 1024 * 1024;
const MAX_NDJSON_API_REQUEST_BYTES: usize = 8 * 1024 * 1024;
const MAX_NDJSON_EVENT_BYTES: usize = 4 * 1024 * 1024;
static APPLICATIONS_LOCK: Mutex<()> = Mutex::new(());

struct Request {
    method: String,
    target: String,
    headers: Vec<String>,
    body: Vec<u8>,
}

#[derive(Default)]
struct QueueState {
    next_ticket: u64,
    serving: u64,
    active: bool,
    readers: usize,
}

#[derive(Default)]
struct DocumentKernel {
    state: Mutex<QueueState>,
    changed: Condvar,
}

struct KernelQueueGuard<'a> {
    registry: &'a DocumentKernels,
    file_id: String,
    kernel: Arc<DocumentKernel>,
}

impl Drop for KernelQueueGuard<'_> {
    fn drop(&mut self) {
        // Use the same lock order as admission. No request can look up this
        // queue between the idle check and removal.
        let mut contexts = self.registry.by_file_id.lock().unwrap_or_else(|p| p.into_inner());
        let mut state = self.kernel.state.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if state.readers > 0 {
            state.readers -= 1;
            if state.readers > 0 { return; }
        }
        state.active = false;
        state.serving = state.serving.wrapping_add(1);
        if state.serving == state.next_ticket {
            contexts.remove(&self.file_id);
        } else {
            self.kernel.changed.notify_all();
        }
    }
}

#[derive(Default)]
struct DocumentKernels {
    by_file_id: Mutex<HashMap<String, Arc<DocumentKernel>>>,
}

#[derive(Default)]
struct CommandProcesses {
    jobs: jobs::Book,
    by_operation_id: Mutex<HashMap<String, Arc<Mutex<Child>>>>,
    schema_streams: Mutex<HashMap<String, Arc<SchemaStreamOperation>>>,
    storage_operations: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

struct SchemaStreamOperation {
    document: Option<String>,
    child: Mutex<Child>,
    cancelled: AtomicBool,
    run_id: Mutex<Option<String>>,
    cancellation: Option<SchemaCancellationAction>,
    cancellation_pending: AtomicBool,
    cancellation_outcome: Mutex<Option<Value>>,
}

#[derive(Clone)]
struct SchemaCancellationAction {
    executable: PathBuf,
    entry: String,
    run_id_pointer: String,
    working_directory: PathBuf,
    environment: Vec<(String, String)>,
}

struct StorageOperationGuard<'a> {
    processes: &'a CommandProcesses,
    operation_id: String,
}

struct SchemaStreamGuard<'a> {
    processes: &'a CommandProcesses,
    operation_id: String,
}

impl Drop for SchemaStreamGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut operations) = self.processes.schema_streams.lock() {
            operations.remove(&self.operation_id);
        }
    }
}

impl Drop for StorageOperationGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut operations) = self.processes.storage_operations.lock() {
            operations.remove(&self.operation_id);
        }
    }
}

struct ProjectRunLock {
    path: PathBuf,
    contents: String,
}

impl ProjectRunLock {
    fn acquire(project: &Path) -> Result<Self, String> {
        let path = project.join(".fullmeta-run.lock");
        let contents = format!("pid={} operation=storage-cleanup\n", std::process::id());
        let open = || OpenOptions::new().write(true).create_new(true).open(&path);
        let mut file = match open() {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                if !remove_stale_project_run_lock(&path) {
                    return Err("Another FullMeta operation holds this task's run lock.".into());
                }
                open().map_err(|error| {
                    if error.kind() == std::io::ErrorKind::AlreadyExists {
                        "Another FullMeta operation holds this task's run lock.".to_string()
                    } else {
                        format!("Could not create the project run lock: {error}")
                    }
                })?
            }
            Err(error) => return Err(format!("Could not create the project run lock: {error}")),
        };
        if let Err(error) = file.write_all(contents.as_bytes()).and_then(|()| file.sync_all()) {
            drop(file);
            let _ = fs::remove_file(&path);
            return Err(format!("Could not write the project run lock: {error}"));
        }
        drop(file);
        Ok(Self { path, contents })
    }
}

impl Drop for ProjectRunLock {
    fn drop(&mut self) {
        if fs::read_to_string(&self.path).is_ok_and(|contents| contents == self.contents) {
            let _ = fs::remove_file(&self.path);
        }
    }
}

#[derive(Default)]
struct DirectoryRemovalPlan {
    files: Vec<PathBuf>,
    directories: Vec<PathBuf>,
}

fn main() {
    if let Err(error) = run() {
        eprintln!("FullMeta Kernel server failed: {error}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), String> {
    let mut root = env::current_dir().map_err(display_error)?;
    let mut port = env::var("FULLMETA_PORT")
        .ok()
        .and_then(|value| value.parse::<u16>().ok())
        .unwrap_or(8765);
    let mut arguments = env::args_os().skip(1);
    while let Some(argument) = arguments.next() {
        match argument.to_string_lossy().as_ref() {
            "--root" => root = PathBuf::from(arguments.next().ok_or("--root requires a path")?),
            "--port" => {
                port = arguments
                    .next()
                    .ok_or("--port requires a number")?
                    .to_string_lossy()
                    .parse()
                    .map_err(|_| "--port must be between 1 and 65535")?;
            }
            "--help" | "-h" => {
                println!("Usage: fullmeta-kernel [--root PATH] [--port PORT]");
                return Ok(());
            }
            other => return Err(format!("Unknown argument {other:?}.")),
        }
    }
    if port == 0 {
        return Err("--port must be between 1 and 65535".into());
    }
    let root = root.canonicalize().map_err(|error| format!("Could not resolve the FullMeta root {}: {error}", root.display()))?;

    let listener = TcpListener::bind(("127.0.0.1", port))
        .map_err(|error| format!("Could not bind the Kernel listener to 127.0.0.1:{port}: {error}"))?;
    listener.set_nonblocking(true).map_err(|error| format!("Could not configure the Kernel listener: {error}"))?;
    let shutdown_token = env::var("FULLMETA_SERVER_CONTROL_TOKEN").unwrap_or_default();
    let shutdown = Arc::new(AtomicBool::new(false));
    metadata::begin(&root,Arc::clone(&shutdown));
    let kernels = Arc::new(DocumentKernels::default());
    let commands = Arc::new(CommandProcesses::default());

    println!("FullMeta Kernel is running at http://127.0.0.1:{port}/");
    println!("Document identity: canonical opened-file path");

    // Back off when idle, but drain bursts of browser module requests promptly.
    let mut idle_ms = 1;
    while !shutdown.load(Ordering::SeqCst) {
        match listener.accept() {
            Ok((client, _)) => {
                idle_ms = 1;
                let root = root.clone();
                let token = shutdown_token.clone();
                let stop = Arc::clone(&shutdown);
                let kernels = Arc::clone(&kernels);
                let commands = Arc::clone(&commands);
                thread::spawn(move || {
                    if let Err(error) = handle_connection(client, &root, &token, &stop, &kernels, &commands) {
                        eprintln!("Kernel request failed: {error}");
                    }
                });
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(idle_ms));
                idle_ms = (idle_ms * 2).min(20);
            }
            Err(error) => return Err(display_error(error)),
        }
    }

    println!("FullMeta Kernel stopped.");
    Ok(())
}

fn handle_connection(
    mut client: TcpStream,
    root: &Path,
    shutdown_token: &str,
    shutdown: &AtomicBool,
    kernels: &DocumentKernels,
    commands: &CommandProcesses,
) -> Result<(), String> {
    // The listening socket is non-blocking so the accept loop can poll for
    // shutdown. On Windows, accepted sockets may inherit that mode; the HTTP
    // parser expects a blocking client connection.
    client.set_nonblocking(false).map_err(display_error)?;
    client
        .set_read_timeout(Some(Duration::from_secs(30)))
        .map_err(display_error)?;
    let request = match read_request(&mut client)? {
        Some(request) => request,
        None => return Ok(()),
    };
    let port = client.local_addr().map_err(display_error)?.port();
    if !valid_loopback_host(&request.headers, port) {
        return write_json(&mut client, 403, json!({ "error": "Use the local FullMeta address." }));
    }
    let path = request.target.split('?').next().unwrap_or(&request.target);
    let _refresh=metadata::Notify(request.method=="POST" && !matches!(path,"/api/model/action/resolve" | "/api/model/operation/status"));
    if path == "/api/compute" { return compute::dispatch(&mut client, &request); }
    if path == "/api/model/operation/status" && request.method == "GET" {
        if let Err(message)=check_local_origin(&client,&request){return write_json(&mut client,403,json!({"error":message}));}
        let Ok(Some(document))=request_document_id(root,&request) else {
            return write_json(&mut client,400,json!({"error":"A task document is required."}));
        };
        let id=header(&request.headers,"x-fullmeta-operation-id");
        let job=commands.jobs.lookup(&document,id);
        return write_json(&mut client,200,json!({"job":job}));
    }
    if path=="/api/metadata/graph" && request.method=="GET" {
        let query=request.target.split_once('?').map_or("",|v|v.1);
        return match metadata::graph(root,query){
            Ok(result)=>write_json(&mut client,200,result),
            Err(message)=>write_json(&mut client,400,json!({"error":message}))
        };
    }
    let cancellation_route = path == "/api/model/operation/cancel" || path == "/api/model/operation/finish";
    let shared_discovery_route = matches!(path, "/api/models" | "/api/model/file-match" | "/api/workspace/files" | "/api/workspace/file" | "/api/workspace/document-info");
    let read_only_during_operation = request_is_read_only_during_operation(root, &request);
    let kernel_queue = if cancellation_route || shared_discovery_route || read_only_during_operation { None } else { match request_document_id(root, &request) {
        Err(error) => return write_json(&mut client, 400, json!({ "error": error })),
        Ok(Some(file_id)) => {
            let opening = request.method == "GET" || request.method == "HEAD" || header(&request.headers,"x-fullmeta-operation-id").is_some();
            // A static GET/HEAD without an operation context only reads bytes.
            // Explicit document operations keep the existing exclusive policy.
            let static_read = matches!(request.method.as_str(), "GET" | "HEAD")
                && !path.starts_with("/api/") && header(&request.headers, "x-fullmeta-document").is_none()
                && header(&request.headers, "x-fullmeta-operation-id").is_none();
            let admission = if static_read { kernels.enter_static_read(file_id) } else { kernels.enter(file_id, opening) };
            match admission {
                Ok(guard) => Some(guard),
                Err(()) => {
                    return write_json(&mut client, 409, json!({
                        "error": "This file is busy. Open another file or wait for its current operation to finish.",
                        "code": "DOCUMENT_BUSY"
                    }));
                }
            }
        }
        Ok(None) => None,
    }};
    if workspace_files::dispatch(&mut client, root, &request)? { return Ok(()); }
    if workspace_examples::dispatch(&mut client, root, &request)? { return Ok(()); }
    if github_archive::dispatch(&mut client, root, &request)? { return Ok(()); }
    if path == "/api/workspace/projects/delete" {
        if request.method != "POST" { return write_json(&mut client, 405, json!({"error":"Use POST to delete a task folder."})); }
        if let Err(message) = check_local_origin(&client, &request) { return write_json(&mut client, 403, json!({"error":message})); }
        let input: Value = match serde_json::from_slice(&request.body) {
            Ok(Value::Object(object)) => Value::Object(object),
            _ => return write_json(&mut client, 400, json!({"error":"Provide a valid task deletion request."})),
        };
        let schema = json!({"x-fullmeta-runtime":{"storage":{"projectRootFolder":"."}}});
        return match delete_schema_project(root, &schema, &input) {
            Ok((status, value)) => write_json(&mut client, status, value),
            Err((status, message)) => write_json(&mut client, status, json!({"error":message})),
        };
    }
    if request.method == "GET" && path == "/api/server/status" {
        let body = serde_json::to_vec(&json!({
            "application": "FullMeta",
            "processId": std::process::id(),
            "projectRoot": root,
            "port": client.local_addr().map_err(display_error)?.port(),
            "server": "kernel",
            "core": "core-rust"
        }))
        .map_err(display_error)?;
        return write_response(&mut client, 200, "OK", "application/json; charset=utf-8", &body);
    }
    if path == "/api/scoped-applications" {
        if let Err(message) = check_local_origin(&client, &request) {
            return write_json(&mut client, 403, json!({ "error": message }));
        }
        if request.method != "GET" { return write_json(&mut client, 405, json!({"error":"Use GET."})); }
        let query = request.target.split_once('?').map(|(_, query)| query).unwrap_or_default();
        let folder = query_parameter(query, "folder").unwrap_or_else(|| ".".to_string());
        return match discover_scoped_applications(root, &folder) {
            Ok(value) => write_json(&mut client, 200, value),
            Err((status, message)) => write_json(&mut client, status, json!({"error":message})),
        };
    }
    if path == "/api/applications" {
        if request.method == "GET" {
            if let Err(message) = check_local_origin(&client, &request) {
                return write_json(&mut client, 403, json!({ "error": message }));
            }
            let query=request.target.split_once('?').map_or("",|p|p.1);
            let result=match query_parameter(query,"folder") {
                Some(folder)=>workspace_examples::panel(root,&folder),
                None=>discover_applications(root),
            };
            return match result {
                Ok(value) => write_json(&mut client, 200, value),
                Err((status, message)) => write_json(&mut client, status, json!({ "error": message })),
            };
        }
        if request.method != "POST" {
            return write_json(&mut client, 405, json!({ "error": "Use GET to discover components or POST to create one." }));
        }
        if let Err(message) = check_local_origin(&client, &request) {
            return write_json(&mut client, 403, json!({ "error": message }));
        }
        return match create_empty_application(root, &request) {
            Ok(value) => write_json(&mut client, 201, value),
            Err((status, message)) => write_json(&mut client, status, json!({ "error": message })),
        };
    }
    if path == "/api/applications/delete" {
        if request.method != "POST" {
            return write_json(&mut client, 405, json!({ "error": "Use POST to delete a method." }));
        }
        if let Err(message) = check_local_origin(&client, &request) {
            return write_json(&mut client, 403, json!({ "error": message }));
        }
        return match delete_application(root, &request) {
            Ok(value) => write_json(&mut client, 200, value),
            Err((status, message)) => write_json(&mut client, status, json!({ "error": message })),
        };
    }
    if request.method == "POST" && path == "/api/server/shutdown" {
        let provided = header(&request.headers, "x-fullmeta-server-control").unwrap_or_default();
        if shutdown_token.is_empty() || !constant_time_equal(provided.as_bytes(), shutdown_token.as_bytes()) {
            return write_json(&mut client, 403, json!({ "error": "Server shutdown is not authorized." }));
        }
        write_response(&mut client, 202, "Accepted", "application/json; charset=utf-8", b"{}")?;
        shutdown.store(true, Ordering::SeqCst);
        return Ok(());
    }
    if request.method == "POST" && path == "/api/kernel/core" {
        let input: Value = match serde_json::from_slice(&request.body) {
            Ok(input) => input,
            Err(error) => {
                return write_json(
                    &mut client,
                    400,
                    json!({ "ok": false, "error": format!("Invalid core request JSON: {error}") }),
                );
            }
        };
        return match execute_json(&input) {
            Ok(value) => write_json(&mut client, 200, json!({ "ok": true, "value": value })),
            Err(error) => write_json(&mut client, 400, json!({ "ok": false, "error": error })),
        };
    }
    if request.method == "POST" && path == "/api/kernel/command/run" {
        return run_registered_command(&mut client, root, request, commands);
    }
    if request.method == "GET" && path == "/api/kernel/artifact" {
        if let Err(message) = check_local_origin(&client, &request) {
            return write_json(&mut client, 403, json!({ "error": message }));
        }
        let query = request.target.split_once('?').map(|(_, query)| query).unwrap_or_default();
        let Some(relative_path) = query_parameter(query, "path") else {
            return write_json(&mut client, 400, json!({ "error": "An artifact path is required." }));
        };
        let artifact = match checked_workspace_file(root, &relative_path, "artifact") {
            Ok(path) => path,
            Err(message) => return write_json(&mut client, 400, json!({ "error": message })),
        };
        let contents = match fs::read(&artifact) {
            Ok(contents) => contents,
            Err(error) => return write_json(&mut client, 404, json!({ "error": format!("Could not read artifact: {error}") })),
        };
        return write_response(&mut client, 200, "OK", "application/octet-stream", &contents);
    }
    if path == "/api/kernel/storage/remove-matching-directories" {
        if request.method != "POST" {
            return write_json(&mut client, 405, json!({ "error": "Use POST for this storage operation." }));
        }
        return remove_schema_selected_directories(&mut client, root, request, commands);
    }
    if request.method == "POST" && path == "/api/model/operation/cancel" {
        if let Err(message) = check_local_origin(&client, &request) {
            return write_json(&mut client, 403, json!({ "error": message }));
        }
        match cancel_registered_command(root, &request, commands) {
            Ok(_) => return write_json(&mut client, 200, json!({ "operationId": cancellation_id(&request), "stopped": true })),
            Err((status, message)) => {
                write_json(&mut client, status, json!({ "error": message }))?;
                return Ok(());
            }
        }
    }
    if request.method == "POST" && path == "/api/model/operation/finish" {
        if let Err(message) = check_local_origin(&client, &request) {
            return write_json(&mut client, 403, json!({ "error": message }));
        }
        return match finish_registered_operation(&request, commands) {
            Ok(value) => write_json(&mut client, 200, value),
            Err((status, message)) => write_json(&mut client, status, json!({ "error": message })),
        };
    }
    if path == "/api/model-editor/info" {
        return dispatch_model_editor_info(&mut client, root, &request);
    }
    if dispatch_shared_model_api(&mut client, root, &request)? {
        drop(kernel_queue);
        return Ok(());
    }
    if dispatch_program_document_api(&mut client, root, &request)? {
        drop(kernel_queue);
        return Ok(());
    }
    if dispatch_schema_api_workspace(&mut client, root, &request)? {
        drop(kernel_queue);
        return Ok(());
    }
    if dispatch_schema_api_storage(&mut client, root, &request, commands)? {
        drop(kernel_queue);
        return Ok(());
    }
    if dispatch_schema_api_program(&mut client, root, &request, commands)? {
        drop(kernel_queue);
        return Ok(());
    }
    let result = if path.starts_with("/api/") {
        match compatibility_api_dispatch(root, &request) {
            CompatibilityApiDispatch::LegacyHandlerOnly => write_json(
                &mut client,
                404,
                json!({ "error": "No Rust handler is registered for this API request." }),
            ),
            CompatibilityApiDispatch::MethodNotAllowed(allowed) => write_json_with_allow(
                &mut client,
                405,
                &allowed,
                json!({ "error": format!("Use {} for {path}.", allowed.join(" or ")) }),
            ),
            CompatibilityApiDispatch::InvalidSchema(message) => write_json(&mut client, 400, json!({ "error": message })),
            CompatibilityApiDispatch::NotRegistered => write_json(&mut client, 404, json!({ "error": "No API route is registered for this request." })),
        }
    } else {
        serve_static_file(&mut client, root, &request)
    };
    drop(kernel_queue);
    result
}

fn declared_read_only_request(declaration: Option<&Value>, body: &[u8]) -> bool {
    match declaration {
        Some(Value::Bool(value)) => *value,
        Some(Value::Object(condition)) if condition.len() == 2 => {
            let Some(pointer) = condition.get("bodyPointer").and_then(Value::as_str)
                .filter(|pointer| pointer.starts_with('/')) else { return false; };
            // Fail closed on malformed RFC 6901 escapes, absent fields, and
            // invalid JSON. A missing field never equals an explicit null.
            for token in pointer.split('~').skip(1) {
                if !token.starts_with('0') && !token.starts_with('1') { return false; }
            }
            let Some(expected) = condition.get("equals") else { return false; };
            serde_json::from_slice::<Value>(body).ok()
                .and_then(|value| value.pointer(pointer).map(|actual| actual == expected))
                .unwrap_or(false)
        }
        _ => false,
    }
}

fn request_is_read_only_during_operation(root: &Path, request: &Request) -> bool {
    let route = request.target.split('?').next().unwrap_or(&request.target);
    if request.method == "GET"
        && matches!(route, "/api/model" | "/api/model/runs" | "/api/kernel/artifact")
    {
        return true;
    }
    if request.method != "POST" {
        return false;
    }
    let query = request.target.split_once('?').map(|(_, query)| query).unwrap_or_default();
    let Some(schema_relative) = header(&request.headers, "x-fullmeta-model-schema")
        .map(percent_decode)
        .or_else(|| query_parameter(query, "schema")) else {
            return false;
        };
    let Ok(schema_path) = checked_workspace_file(root, &schema_relative, "model schema") else {
        return false;
    };
    let Ok(active) = runtime_schema::load(root, &schema_path) else { return false };
    let schema = active.document;
    let Some(selected_application) = header(&request.headers, "x-fullmeta-method-id") else {
        return false;
    };
    if schema
        .pointer("/properties/application/const")
        .and_then(Value::as_str)
        != Some(selected_application)
    {
        return false;
    }
    schema.pointer("/x-fullmeta-runtime/editorApi")
        .and_then(Value::as_object)
        .is_some_and(|contracts| contracts.values().any(|contract| {
            let declared_route = contract.get("route").and_then(Value::as_str);
            let declared_method = contract.get("method").and_then(Value::as_str);
            declared_route == Some(route)
                && declared_method == Some(request.method.as_str())
                && declared_read_only_request(contract.get("readOnlyDuringOperation"), &request.body)
                && contract.get("handler").and_then(Value::as_str) == Some("kernel.program.json")
                && contract.pointer("/externalProgram/protocol").and_then(Value::as_str) == Some("json-stdio")
        }))
}

#[cfg(test)]
mod document_queue_access_tests {
    use super::{checked_workspace_file, header, list_model_documents, request_is_read_only_during_operation, resolve_model_schema_reference, select_project_model_document, DocumentKernels, Request};
    use serde_json::json;
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temporary_workspace(schema: serde_json::Value) -> (PathBuf, String) {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("fullmeta-read-only-route-{}-{nonce}", std::process::id()));
        fs::create_dir_all(root.join("applications/queue-probe")).unwrap();
        fs::write(root.join("applications/queue-probe/probe.schema.json"), serde_json::to_vec(&schema).unwrap()).unwrap();
        (root.canonicalize().unwrap(), "applications/queue-probe/probe.schema.json".into())
    }

    #[test]
    fn only_the_path_identifies_a_static_document() {
        let root = std::env::temp_dir();
        let id = |target: &str| super::request_document_id(&root, &Request {
            method: "GET".into(), target: target.into(), headers: vec![], body: vec![],
        }).unwrap();
        assert!(id("/loader.html?model=data%2Fa.json").is_none());
        assert!(id("/module.module").is_some());
        assert_eq!(id("/module.module?v=2"), id("/module.module"));
    }

    #[test]
    fn static_reads_share_a_ticket_until_a_writer_queues() {
        let kernels = DocumentKernels::default();
        let read = || kernels.enter_static_read("shared.json".into());
        let first = read().unwrap();
        let second = read().unwrap();
        assert!(kernels.enter("shared.json".into(), true).is_err());
        drop(first);
        assert_eq!(second.kernel.state.lock().unwrap().readers, 1);
        std::thread::scope(|scope| {
            scope.spawn(|| {
                let _writer = kernels.enter("shared.json".into(), false).unwrap();
                assert!(read().is_err());
            });
            let start = std::time::Instant::now();
            while second.kernel.state.lock().unwrap().next_ticket < 2 {
                if start.elapsed().as_secs() >= 5 { drop(second); panic!("writer not queued"); }
                std::thread::yield_now();
            }
            assert!(read().is_err());
            drop(second);
        });
        assert!(kernels.by_file_id.lock().unwrap().is_empty());
    }

    #[test]
    fn releases_idle_documents_without_disturbing_other_projects() {
        let kernels = DocumentKernels::default();
        let active = kernels.enter("a.json".into(), false).unwrap();
        let original = std::sync::Arc::downgrade(&active.kernel);
        for i in 0..10000 {
            drop(kernels.enter(format!("other-{i}.json"), false).unwrap());
        }
        assert_eq!(kernels.by_file_id.lock().unwrap().len(), 1);
        assert!(kernels.enter("a.json".into(), true).is_err());
        drop(active);
        assert!(original.upgrade().is_none());
        assert!(kernels.by_file_id.lock().unwrap().is_empty());
        let fresh = kernels.enter("a.json".into(), true).unwrap();
        assert_eq!(fresh.kernel.state.lock().unwrap().serving, 0);
    }

    #[test]
    fn preserves_waiters_in_order_until_last_guard_drops() {
        let kernels = DocumentKernels::default();
        let active = kernels.enter("a.json".into(), false).unwrap();
        let original = std::sync::Arc::downgrade(&active.kernel);
        std::thread::scope(|scope| {
            for ticket in 1..=3 {
                let registry = &kernels;
                let expected = original.clone();
                scope.spawn(move || {
                    let guard = registry.enter("a.json".into(), false).unwrap();
                    assert!(std::sync::Arc::ptr_eq(&guard.kernel, &expected.upgrade().unwrap()));
                    assert_eq!(guard.kernel.state.lock().unwrap().serving, ticket);
                    assert!(registry.enter("a.json".into(), true).is_err());
                });
                let start = std::time::Instant::now();
                while active.kernel.state.lock().unwrap().next_ticket <= ticket {
                    if start.elapsed().as_secs() >= 5 {
                        drop(active);
                        panic!("waiter failed to reserve ticket");
                    }
                    std::thread::yield_now();
                }
            }
            drop(active);
        });
        assert!(kernels.by_file_id.lock().unwrap().is_empty());
        assert!(original.upgrade().is_none());
    }

    #[test]
    fn checked_read_routes_can_run_while_a_document_operation_is_active() {
        let root = std::env::temp_dir();
        let kernels = DocumentKernels::default();
        let active = kernels.enter("a.json".into(), false).unwrap();
        for route in ["/api/model", "/api/model/runs", "/api/kernel/artifact"] {
            let request = Request { method: "GET".into(), target: route.into(), headers: Vec::new(), body: Vec::new() };
            assert!(request_is_read_only_during_operation(&root, &request), "{route}");
            assert!(kernels.enter("a.json".into(), true).is_err(), "{route} must use the documented read-only bypass");
        }
        let request = Request { method: "POST".into(), target: "/api/model/save".into(), headers: Vec::new(), body: Vec::new() };
        assert!(!request_is_read_only_during_operation(&root, &request));
        drop(active);
    }

    #[test]
    fn only_explicit_json_program_reads_bypass_the_document_queue() {
        let schema = json!({
            "properties": { "application": { "const": "queue-probe" } },
            "x-fullmeta-runtime": { "editorApi": {
                "resultResolve": {
                    "route": "/api/model/action/resolve",
                    "method": "POST",
                    "readOnlyDuringOperation": true,
                    "handler": "kernel.program.json",
                    "externalProgram": { "protocol": "json-stdio", "entry": "--resolve-result" }
                },
                "saveFigure": {
                    "route": "/api/model/action/saveFigure",
                    "method": "POST",
                    "handler": "kernel.program.json",
                    "externalProgram": { "protocol": "json-stdio", "entry": "--save-figure" }
                }
            }}
        });
        let (root, schema_path) = temporary_workspace(schema);
        let result_read = Request {
            method: "POST".into(), target: "/api/model/action/resolve".into(),
            headers: vec![format!("x-fullmeta-model-schema: {schema_path}"), "x-fullmeta-method-id: queue-probe".into()], body: Vec::new(),
        };
        assert_eq!(header(&result_read.headers, "x-fullmeta-model-schema"), Some(schema_path.as_str()));
        assert!(checked_workspace_file(&root, &schema_path, "model schema").is_ok());
        assert!(request_is_read_only_during_operation(&root, &result_read));
        let figure_write = Request {
            method: "POST".into(), target: "/api/model/action/saveFigure".into(),
            headers: result_read.headers.clone(), body: Vec::new(),
        };
        assert!(!request_is_read_only_during_operation(&root, &figure_write));
        let mismatched_application = Request {
            headers: vec![format!("x-fullmeta-model-schema: {schema_path}"), "x-fullmeta-method-id: other".into()],
            ..result_read
        };
        assert!(!request_is_read_only_during_operation(&root, &mismatched_application));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn conditional_program_reads_require_an_explicit_matching_body_value() {
        let schema = json!({"properties":{"application":{"const":"queue-probe"}},
            "x-fullmeta-runtime":{"editorApi":{"observe":{
                "route":"/api/work/status","method":"POST","handler":"kernel.program.json",
                "externalProgram":{"protocol":"json-stdio","entry":"--status"},
                "readOnlyDuringOperation":{"bodyPointer":"/reconcile","equals":false}
            }}}});
        let (root, schema_path) = temporary_workspace(schema);
        for (body, expected) in [
            (r#"{"reconcile":false}"#, true), (r#"{"reconcile":true}"#, false),
            (r#"{}"#, false), (r#"{"reconcile":null}"#, false),
            (r#"{"reconcile":"false"}"#, false), ("invalid", false),
        ] {
            let request = Request { method:"POST".into(), target:"/api/work/status".into(),
                headers:vec![format!("x-fullmeta-model-schema: {schema_path}"),"x-fullmeta-method-id: queue-probe".into()],body:body.as_bytes().to_vec() };
            assert_eq!(request_is_read_only_during_operation(&root,&request),expected,"{body}");
        }
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn conditional_read_declarations_fail_closed_and_support_pointer_escaping() {
        use super::declared_read_only_request;
        let body=br#"{"a/b":{"~key":null}}"#;
        assert!(declared_read_only_request(Some(&json!({"bodyPointer":"/a~1b/~0key","equals":null})),body));
        for condition in [json!({"bodyPointer":"/missing","equals":null}),
            json!({"bodyPointer":"/a~3b","equals":null}),json!({"bodyPointer":"","equals":null}),
            json!({"bodyPointer":"/a~1b/~0key","equals":null,"typo":true}),json!({"bodyPointer":"/a~1b/~0key"})] {
            assert!(!declared_read_only_request(Some(&condition),body),"{condition}");
        }
    }

    #[test]
    fn project_schema_resolution_stays_inside_the_declared_application_package() {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("fullmeta-schema-boundary-{}-{nonce}", std::process::id()));
        let project = root.join("data/demo");
        let fem = root.join("applications/fem");
        let other = root.join("applications/other");
        fs::create_dir_all(&project).unwrap();
        fs::create_dir_all(&fem).unwrap();
        fs::create_dir_all(&other).unwrap();
        let schema = |application: &str| serde_json::json!({
            "properties": { "application": { "const": application } },
            "x-fullmeta-runtime": { "storage": { "modelFile": "fem_model.json" } }
        });
        fs::write(fem.join("model.schema.json"), serde_json::to_vec(&schema("fem")).unwrap()).unwrap();
        fs::write(other.join("model.schema.json"), serde_json::to_vec(&schema("other")).unwrap()).unwrap();
        fs::write(project.join("local.schema.json"), serde_json::to_vec(&schema("fem")).unwrap()).unwrap();
        let write_model = |reference: &str| {
            fs::write(project.join("fem_model.json"), serde_json::to_vec(&serde_json::json!({
                "application": "fem", "x-fullmeta-schema": reference
            })).unwrap()).unwrap();
        };
        let root = root.canonicalize().unwrap();
        let project = root.join("data/demo");

        assert!(resolve_model_schema_reference(&root, &project, "fem", "../../applications/fem/model.schema.json").is_some());
        assert!(resolve_model_schema_reference(&root, &project, "fem", "../../applications/other/model.schema.json").is_none());
        assert!(resolve_model_schema_reference(&root, &project, "fem", "../../platform/foreign.schema.json").is_none());
        assert!(resolve_model_schema_reference(&root, &project, "fem", "local.schema.json").is_none());
        let descriptor = serde_json::json!([{ "file": "fem_model.json", "application": "fem" }]);
        write_model("../../applications/fem/model.schema.json");
        assert_eq!(select_project_model_document(&root, &project, descriptor.as_array().unwrap()), Some(0));
        write_model("../../applications/other/model.schema.json");
        assert_eq!(select_project_model_document(&root, &project, descriptor.as_array().unwrap()), None);
        write_model("local.schema.json");
        assert_eq!(select_project_model_document(&root, &project, descriptor.as_array().unwrap()), None);
        fs::write(fem.join("model.schema.json"), serde_json::to_vec(&schema("other")).unwrap()).unwrap();
        write_model("../../applications/fem/model.schema.json");
        assert_eq!(select_project_model_document(&root, &project, descriptor.as_array().unwrap()), None);

        fs::write(fem.join("primary.schema.json"), serde_json::to_vec(&serde_json::json!({
            "properties": { "application": { "const": "fem" } },
            "x-fullmeta-runtime": { "storage": { "modelFile": "z_valid.json" } }
        })).unwrap()).unwrap();
        fs::write(other.join("foreign.schema.json"), serde_json::to_vec(&serde_json::json!({
            "properties": { "application": { "const": "other" } },
            "x-fullmeta-runtime": { "storage": { "modelFile": "a_foreign.json" } }
        })).unwrap()).unwrap();
        fs::write(project.join("a_foreign.json"), serde_json::to_vec(&serde_json::json!({
            "application": "fem", "modelFormat": "test/1", "metadata": { "id": "foreign-model" },
            "x-fullmeta-schema": "../../applications/other/foreign.schema.json"
        })).unwrap()).unwrap();
        fs::write(project.join("z_valid.json"), serde_json::to_vec(&serde_json::json!({
            "application": "fem", "modelFormat": "test/1", "metadata": { "id": "valid-model" },
            "x-fullmeta-schema": "../../applications/fem/primary.schema.json"
        })).unwrap()).unwrap();
        let (_, listing) = list_model_documents(&root, "/api/model?folder=data&projects=1").unwrap();
        assert_eq!(listing.pointer("/models/0/modelId").and_then(serde_json::Value::as_str), Some("valid-model"));
        let _ = fs::remove_dir_all(root);
    }
}

fn discover_scoped_applications(root: &Path, folder: &str) -> Result<Value, (u16, String)> {
    if packages::enabled(root){return packages::discover(root,Some(folder))}
    let folder = if folder == "." { "" } else { folder };
    let path = Path::new(folder);
    if path.components().any(|part| !matches!(part, Component::Normal(name) if !name.to_string_lossy().starts_with('.'))) {
        return Err((400, "Choose a visible workspace folder.".into()));
    }
    let mut current = root.to_path_buf();
    for part in path.components() {
        current.push(part.as_os_str());
        let info = fs::symlink_metadata(&current).map_err(|_| (404, "Workspace folder not found.".into()))?;
        if !info.is_dir() || info.file_type().is_symlink() { return Err((400, "Invalid workspace folder.".into())); }
    }
    let mut applications = Vec::new();
    loop {
        let base = current.join(".applications");
        if let Ok(info) = fs::symlink_metadata(&base) {
            if info.is_dir() && !info.file_type().is_symlink() {
                for entry in fs::read_dir(&base).map_err(|e| (500, e.to_string()))? {
                    let entry = entry.map_err(|e| (500, e.to_string()))?;
                    let info = entry.file_type().map_err(|e| (500, e.to_string()))?;
                    if !info.is_dir() || info.is_symlink() { continue; }
                    let id = entry.file_name().to_string_lossy().to_string();
                    if !valid_model_application(&id) { continue; }
                    let file = entry.path().join("catalog.json");
                    let info = match fs::symlink_metadata(&file) { Ok(info) => info, Err(_) => continue };
                    if !info.is_file() || info.file_type().is_symlink() || info.len() > 256*1024 { continue; }
                    let mut value: Value = serde_json::from_slice(&fs::read(&file).map_err(|e| (500,e.to_string()))?)
                        .map_err(|e| (500, format!("Invalid local application descriptor: {e}")))?;
                    if value.get("format").and_then(Value::as_str) != Some("fullmeta-application/1") || value.get("id").and_then(Value::as_str) != Some(id.as_str()) || value.get("name").and_then(Value::as_str).is_none_or(str::is_empty) { return Err((500, format!("Invalid local application {id}."))); }
                    let descriptor = file.strip_prefix(root).map_err(|_| (500,"Invalid method path.".to_string()))?.to_string_lossy().replace('\\', "/");
                    let owner = current.strip_prefix(root).map_err(|_| (500,"Invalid method scope.".to_string()))?.to_string_lossy().replace('\\', "/");
                    value["descriptorPath"] = Value::String(descriptor);
                    value["scopeFolder"] = Value::String(owner);
                    applications.push(value);
                    if applications.len() > 4096 { return Err((413,"Too many local methods.".into())); }
                }
            }
        }
        if current == root { break; }
        if !current.pop() || !current.starts_with(root) { return Err((400,"Invalid workspace folder.".into())); }
    }
    Ok(json!({"format":"fullmeta-scoped-application-discovery/1","applications":applications}))
}

#[test]
fn scoped_discovery_follows_ancestors_not_siblings() {
    let root = std::env::temp_dir().join(format!("fullmeta-scoped-discovery-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let nested = root.join("data/paper/ExampleA/child");
    fs::create_dir_all(&nested).unwrap();
    for owner in ["data/paper", "data/paper/ExampleA", "data/paper/ExampleB"] {
        let app = root.join(owner).join(".applications/example");
        fs::create_dir_all(&app).unwrap();
        fs::write(app.join("catalog.json"), r#"{"format":"fullmeta-application/1","id":"example","name":"Example"}"#).unwrap();
    }
    let found = discover_scoped_applications(&root, "data/paper/ExampleA/child").unwrap();
    let scopes = found["applications"].as_array().unwrap().iter().map(|value| value["scopeFolder"].as_str().unwrap()).collect::<Vec<_>>();
    assert_eq!(scopes, ["data/paper/ExampleA", "data/paper"]);
    assert!(discover_scoped_applications(&root, "data/paper/../ExampleB").is_err());
    fs::remove_dir_all(root).unwrap();
}

fn discover_applications(root: &Path) -> Result<Value, (u16, String)> {
    if packages::enabled(root){return packages::discover(root,None)}
    const MAX_APPLICATIONS: usize = 4096;
    const MAX_DESCRIPTOR_BYTES: u64 = 256 * 1024;
    let applications_dir = checked_workspace_path(root, "applications", false, "methods directory")
        .map_err(|message| (500, message))?;
    let mut applications = Vec::new();
    let mut inspected = 0;
    for entry in fs::read_dir(&applications_dir).map_err(|error| (500, format!("Could not scan applications/: {error}")))? {
        inspected += 1;
        if inspected > MAX_APPLICATIONS { return Err((413, "The methods folder has too many entries to discover.".into())); }
        let entry = entry.map_err(|error| (500, format!("Could not scan applications/: {error}")))?;
        let metadata = entry.file_type().map_err(|error| (500, format!("Could not inspect an application folder: {error}")))?;
        if !metadata.is_dir() || metadata.is_symlink() { continue; }
        let Some(id) = entry.file_name().to_str().map(str::to_owned) else { continue };
        if id.len() > 48 || !id.starts_with(|character: char| character.is_ascii_lowercase())
            || !id.chars().all(|character| character.is_ascii_lowercase() || character.is_ascii_digit() || character == '-') { continue; }
        let descriptor_path = entry.path().join("catalog.json");
        let descriptor_metadata = match fs::symlink_metadata(&descriptor_path) {
            Ok(value) => value,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err((500, format!("Could not inspect applications/{id}/catalog.json: {error}"))),
        };
        if !descriptor_metadata.is_file() || descriptor_metadata.file_type().is_symlink() {
            return Err((500, format!("applications/{id}/catalog.json must be a regular file.")));
        }
        if descriptor_metadata.len() > MAX_DESCRIPTOR_BYTES {
            return Err((413, format!("applications/{id}/catalog.json exceeds the 256 KiB descriptor limit.")));
        }
        let value: Value = serde_json::from_slice(&fs::read(&descriptor_path)
            .map_err(|error| (500, format!("Could not read applications/{id}/catalog.json: {error}")))?)
            .map_err(|error| (500, format!("applications/{id}/catalog.json is invalid JSON: {error}")))?;
        if value.get("format").and_then(Value::as_str) != Some("fullmeta-application/1")
            || value.get("id").and_then(Value::as_str) != Some(id.as_str())
            || value.get("name").and_then(Value::as_str).is_none_or(str::is_empty) {
            return Err((500, format!("applications/{id}/catalog.json has an unsupported format or identity.")));
        }
        applications.push(value);
    }
    applications.sort_by(|left, right| left["id"].as_str().cmp(&right["id"].as_str()));
    Ok(json!({"format":"fullmeta-application-discovery/1","applications":applications}))
}

fn delete_scoped_application(root:&Path,input:&Value,scope:&str)->Result<Value,(u16,String)>{
    let id=input.get("id").and_then(Value::as_str).filter(|v|valid_model_application(v)).ok_or((400,"Choose a valid method ID.".into()))?;
    if !crate::layout::visible(scope){return Err((400,"Choose a visible folder.".into()));}
    let _guard=APPLICATIONS_LOCK.lock().map_err(|_|(500,"Method discovery is unavailable.".into()))?;
    let mut parent=root.to_path_buf();for part in scope.split('/') {parent.push(part);let info=fs::symlink_metadata(&parent).map_err(|_|(404,"Scope not found.".into()))?;if !info.is_dir()||info.file_type().is_symlink(){return Err((400,"Invalid scope.".into()));}}
    parent.push(".applications");let info=fs::symlink_metadata(&parent).map_err(|_|(404,"Method folder not found.".into()))?;if !info.is_dir()||info.file_type().is_symlink(){return Err((400,"Invalid method folder.".into()));}
    let directory=parent.join(id);let info=fs::symlink_metadata(&directory).map_err(|_|(404,"Method not found.".into()))?;if !info.is_dir()||info.file_type().is_symlink(){return Err((400,"Invalid method.".into()));}
    let descriptor=directory.join("catalog.json");let info=fs::symlink_metadata(&descriptor).map_err(|_|(404,"Method descriptor not found.".into()))?;if !info.is_file()||info.file_type().is_symlink(){return Err((400,"Invalid method descriptor.".into()));}
    let value:Value=serde_json::from_slice(&fs::read(descriptor).map_err(|e|(500,e.to_string()))?).map_err(|_|(400,"Invalid method descriptor.".into()))?;
    if value["id"].as_str()!=Some(id){return Err((400,"Method identity mismatch.".into()));}
    let nonce=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos();let tombstone=parent.join(format!(".fullmeta-deleting-{}-{nonce}",std::process::id()));
    fs::rename(&directory,&tombstone).map_err(|e|(409,e.to_string()))?;
    fs::remove_dir_all(&tombstone).map_err(|e|(500,format!("Application was claimed but could not be removed: {e}")))?;
    Ok(json!({"id":id,"folder":format!("{scope}/.applications/{id}"),"deleted":true}))
}

fn delete_application(root: &Path, request: &Request) -> Result<Value, (u16, String)> {
    if request.body.len() > 4096 {
        return Err((413, "The method request is too large.".into()));
    }
    if !header(&request.headers, "content-type").is_some_and(|value| value.to_ascii_lowercase().starts_with("application/json")) {
        return Err((415, "The method request must use application/json.".into()));
    }
    let input: Value = serde_json::from_slice(&request.body)
        .map_err(|error| (400, format!("Invalid application request JSON: {error}")))?;
    if packages::enabled(root){return packages::remove(root,&input)}
    if let Some(scope) = input.get("scopeFolder").and_then(Value::as_str) { return delete_scoped_application(root, &input, scope); }
    let id = input.get("id").and_then(Value::as_str)
        .filter(|id| id.len() <= 48 && id.starts_with(|character: char| character.is_ascii_lowercase())
            && id.chars().all(|character| character.is_ascii_lowercase() || character.is_ascii_digit() || character == '-'))
        .ok_or_else(|| (400, "Choose a valid method ID.".to_string()))?;

    let _guard = APPLICATIONS_LOCK.lock()
        .map_err(|_| (500, "Method discovery is unavailable.".to_string()))?;
    let applications_dir = checked_workspace_path(root, "applications", false, "methods directory")
        .map_err(|message| (500, message))?;
    let folder = applications_dir.join(id);
    let info = fs::symlink_metadata(&folder)
        .map_err(|error| (404, format!("Could not inspect applications/{id}: {error}")))?;
    if info.file_type().is_symlink() || !info.is_dir() {
        return Err((400, "The method path is not a regular folder.".into()));
    }
    let directory = folder.canonicalize()
        .map_err(|error| (500, format!("Could not resolve applications/{id}: {error}")))?;
    if directory.parent() != Some(applications_dir.as_path()) {
        return Err((400, "The method folder must stay directly inside methods.".into()));
    }
    let descriptor = directory.join("catalog.json");
    if !descriptor.is_file() { return Err((404, format!("Application {id} has no catalog.json descriptor."))); }
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos();
    let tombstone = applications_dir.join(format!(".fullmeta-deleting-{}-{nonce}", std::process::id()));
    fs::rename(&directory, &tombstone)
        .map_err(|error| (409, format!("Could not claim applications/{id} for deletion: {error}")))?;
    let tombstone_path = match tombstone.canonicalize() {
        Ok(path) if path.parent() == Some(applications_dir.as_path()) && path.is_dir() => path,
        _ => {
            let _ = fs::rename(&tombstone, &directory);
            return Err((500, "The claimed method folder could not be safely resolved inside methods.".into()));
        }
    };
    if let Err(error) = fs::remove_dir_all(&tombstone_path) {
        return Err((500, format!("Application {id} was undiscovered, but its folder could not be fully deleted. Inspect {}: {error}", tombstone.display())));
    }
    Ok(json!({ "id": id, "folder": format!("applications/{id}"), "deleted": true }))
}

fn create_scoped_application(root:&Path,input:&Value,scope:&str)->Result<Value,(u16,String)>{
    if !crate::layout::visible(scope){return Err((400,"Choose a visible folder.".into()));}
    let name=input.get("name").and_then(Value::as_str).map(str::trim).filter(|v|!v.is_empty()&&v.len()<=80).ok_or((400,"Enter a component name of at most 80 characters.".into()))?;
    if !name.starts_with(|c:char|c.is_ascii_alphabetic())||!name.chars().all(|c|c.is_ascii_alphanumeric()||matches!(c,' '|'_'|'-')){return Err((400,"Use a letter first, then letters, numbers, spaces, hyphens, or underscores.".into()));}
    let mut id=String::new();for c in name.chars(){if c.is_ascii_alphanumeric(){id.push(c.to_ascii_lowercase());}else if !id.ends_with('-'){id.push('-');}}while id.ends_with('-'){id.pop();}
    if !valid_model_application(&id){return Err((400,"The component folder name must be at most 48 characters.".into()));}
    let _guard=APPLICATIONS_LOCK.lock().map_err(|_|(500,"Component creation is unavailable.".into()))?;
    let mut owner=root.to_path_buf();for part in scope.split('/') {owner.push(part);let info=fs::symlink_metadata(&owner).map_err(|_|(404,"Selected folder not found.".into()))?;if !info.is_dir()||info.file_type().is_symlink(){return Err((400,"Invalid selected folder.".into()));}}
    if packages::enabled(root){let kind = match input.get("kind") {
        None => "method",
        Some(value) => value.as_str().filter(|v| matches!(*v,"method"|"module"))
            .ok_or((400,"Choose Method or Module.".into()))?,
    };
    return packages::create(root,&owner,scope,&id,name,kind)}
    let applications=owner.join(".applications");match fs::symlink_metadata(&applications){Ok(info) if info.is_dir()&&!info.file_type().is_symlink()=>{},Ok(_)=>return Err((400,"Invalid .applications folder.".into())),Err(e) if e.kind()==std::io::ErrorKind::NotFound=>fs::create_dir(&applications).map_err(|e|(500,e.to_string()))?,Err(e)=>return Err((500,e.to_string()))};
    let target=applications.join(&id);if target.exists(){return Err((409,format!("The application {id} already exists in {scope}.")));}
    let template=checked_workspace_file(root,".method/templates/empty.schema.json","schema template").map_err(|e|(500,e))?;
    let mut schema:Value=serde_json::from_slice(&fs::read(template).map_err(|e|(500,e.to_string()))?).map_err(|e|(500,e.to_string()))?;
    if !schema.is_object()||!schema["properties"].is_object(){return Err((500,"Invalid schema template.".into()));}
    let filename=format!("{id}.schema.json");let schema_relative=format!("{scope}/.applications/{id}/{filename}");
    schema["$id"]=json!(format!("https://fullmeta.local/{schema_relative}"));schema["title"]=json!(name);schema["application"]=json!(id);
    schema["properties"]["application"]=json!({"const":id,"title":"Method"});schema["required"]=json!(["application"]);
    schema["x-fullmeta-schema"]=json!("method");
    let descriptor=json!({"format":"fullmeta-application/1","id":id,"name":name,"description":"Method definition draft.","schema":format!("./{filename}")});
    fs::create_dir(&target).map_err(|e|if e.kind()==std::io::ErrorKind::AlreadyExists{(409,"Method already exists.".into())}else{(500,e.to_string())})?;
    let result=(||{let a=pretty_json_with_newline(&schema).map_err(|e|(500,e))?;let b=pretty_json_with_newline(&descriptor).map_err(|e|(500,e))?;atomic_write(&target.join(&filename),a.as_bytes(),false).map_err(|e|(500,e))?;atomic_write(&target.join("catalog.json"),b.as_bytes(),false).map_err(|e|(500,e))?;Ok(json!({"id":id,"name":name,"folder":format!("{scope}/.applications/{id}"),"schema":schema_relative}))})();
    if result.is_err(){let _=fs::remove_file(target.join(&filename));let _=fs::remove_dir(&target);}result
}

#[test]
fn creates_application_in_selected_scope_without_touching_global(){
    let root=std::env::temp_dir().join(format!("fullmeta-create-scope-{}",std::process::id()));
    let _=fs::remove_dir_all(&root);fs::create_dir_all(root.join(".method/templates")).unwrap();fs::create_dir_all(root.join("data/paper/demo")).unwrap();
    fs::write(root.join(".method/templates/empty.schema.json"),br#"{"properties":{}}"#).unwrap();
    let input=json!({"name":"Local Example"});
    for scope in [".","data/paper/demo"] {
        let result=create_scoped_application(&root,&input,scope).unwrap();
        assert_eq!(result["folder"],format!("{scope}/.applications/local-example"));
        let descriptor:Value=serde_json::from_slice(&fs::read(root.join(scope).join(".applications/local-example/catalog.json")).unwrap()).unwrap();
        assert_eq!(descriptor["schema"],"./local-example.schema.json");
        assert_eq!(create_scoped_application(&root,&input,scope).unwrap_err().0,409);
    }
    assert!(!root.join("applications/local-example").exists());
    assert!(create_scoped_application(&root,&input,"data/../paper").is_err());
    fs::remove_dir_all(root).unwrap();
}

fn create_empty_application(root: &Path, request: &Request) -> Result<Value, (u16, String)> {
    if request.body.len() > 4096 {
        return Err((413, "The method request is too large.".into()));
    }
    if !header(&request.headers, "content-type").is_some_and(|value| value.to_ascii_lowercase().starts_with("application/json")) {
        return Err((415, "The method request must use application/json.".into()));
    }
    let input: Value = serde_json::from_slice(&request.body)
        .map_err(|error| (400, format!("Invalid application request JSON: {error}")))?;
    if let Some(scope) = input.get("scopeFolder").and_then(Value::as_str) { return create_scoped_application(root, &input, scope); }
    if packages::enabled(root){return create_scoped_application(root,&input,".")}
    let name = input.get("name").and_then(Value::as_str)
        .map(str::trim)
        .filter(|name| !name.is_empty() && name.len() <= 80)
        .ok_or_else(|| (400, "Enter a component name of at most 80 characters.".to_string()))?;
    if !name.starts_with(|character: char| character.is_ascii_alphabetic())
        || !name.chars().all(|character| character.is_ascii_alphanumeric() || matches!(character, ' ' | '-' | '_')) {
        return Err((400, "Use a letter first, then letters, numbers, spaces, hyphens, or underscores.".into()));
    }
    let mut id = String::new();
    for character in name.chars() {
        if character.is_ascii_alphanumeric() {
            id.push(character.to_ascii_lowercase());
        } else if !id.ends_with('-') {
            id.push('-');
        }
    }
    while id.ends_with('-') { id.pop(); }
    if id.len() > 48 {
        return Err((400, "The component folder name must be at most 48 characters.".into()));
    }

    let _guard = APPLICATIONS_LOCK.lock()
        .map_err(|_| (500, "Method discovery is unavailable.".to_string()))?;
    let applications_dir = checked_workspace_path(root, "applications", false, "methods directory")
        .map_err(|message| (500, message))?;
    let template_path = checked_workspace_file(root, ".method/templates/empty.schema.json", "schema template")
        .map_err(|message| (500, message))?;
    let editor_host_path = checked_workspace_file(root, "module.module", "editor host configuration")
        .map_err(|message| (500, message))?;
    let editor_host: Value = serde_json::from_slice(&fs::read(&editor_host_path)
        .map_err(|error| (500, format!("Could not read the editor host configuration: {error}")))?)
        .map_err(|error| (500, format!("The editor host configuration is invalid JSON: {error}")))?;
    let default_schema = editor_host["x-fullmeta-host"].get("defaultSchema").and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| (500, "The editor host configuration has no defaultSchema path.".to_string()))?;
    let default_schema_path = validate_relative_file_path(default_schema, "default schema")
        .map_err(|message| (500, message))?;
    let default_schema_relative = default_schema_path.to_string_lossy().replace('\\', "/");
    let platform_schema_path = default_schema_relative;
    checked_workspace_file(root, &platform_schema_path, "default schema editor")
        .map_err(|message| (500, message))?;
    let application_dir = applications_dir.join(&id);
    match fs::symlink_metadata(&application_dir) {
        Ok(_) => return Err((409, format!("The folder applications/{id} already exists."))),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err((500, format!("Could not inspect the application folder: {error}"))),
    }
    let mut schema: Value = serde_json::from_slice(&fs::read(&template_path)
        .map_err(|error| (500, format!("Could not read the application template: {error}")))?)
        .map_err(|error| (500, format!("The application template is invalid JSON: {error}")))?;
    if !schema.is_object() || !schema.get("properties").is_some_and(Value::is_object) {
        return Err((500, "The schema template is missing its properties object.".into()));
    }
    let schema_filename = format!("{id}.schema.json");
    let schema_relative = format!("applications/{id}/{schema_filename}");
    let descriptor = json!({
        "format": "fullmeta-application/1",
        "id": id,
        "name": name,
        "description": "Method definition draft.",
        "schema": schema_relative
    });
    schema["$id"] = json!(format!("https://fullmeta.local/{schema_relative}"));
    schema["title"] = json!(name);
    schema["application"] = json!(id);
    schema["properties"]["application"] = json!({ "const": id, "title": "Method" });
    schema["required"] = json!(["application"]);
    schema["x-fullmeta-schema"] = json!(fmeta::stem(&platform_schema_path).unwrap_or(&platform_schema_path));
    let schema_contents = pretty_json_with_newline(&schema).map_err(|message| (500, message))?;
    let descriptor_contents = pretty_json_with_newline(&descriptor).map_err(|message| (500, message))?;
    fs::create_dir(&application_dir)
        .map_err(|error| (500, format!("Could not create the application folder: {error}")))?;
    let schema_path = application_dir.join(&schema_filename);
    if let Err(message) = atomic_write(&schema_path, schema_contents.as_bytes(), false) {
        let _ = fs::remove_dir(&application_dir);
        return Err((500, message));
    }
    let descriptor_path = application_dir.join("catalog.json");
    if let Err(message) = atomic_write(&descriptor_path, descriptor_contents.as_bytes(), false) {
        let _ = fs::remove_file(&schema_path);
        let _ = fs::remove_dir(&application_dir);
        return Err((500, message));
    }
    Ok(json!({ "id": id, "name": name, "folder": format!("applications/{id}"), "schema": schema_relative }))
}

fn dispatch_model_editor_info(client: &mut TcpStream, root: &Path, request: &Request) -> Result<(), String> {
    if request.method != "GET" {
        return write_json(&mut *client, 405, json!({ "error": "Use GET to inspect the model editor API version." }));
    }
    if let Err(message) = check_local_origin(client, request) {
        return write_json(&mut *client, 403, json!({ "error": message }));
    }

    let query = request.target.split_once('?').map(|(_, query)| query).unwrap_or_default();
    let schema_relative = header(&request.headers, "x-fullmeta-model-schema")
        .map(percent_decode)
        .or_else(|| query_parameter(query, "schema"));
    let selected_application = header(&request.headers, "x-fullmeta-method-id")
        .map(str::to_string)
        .or_else(|| query_parameter(query, "application"));
    let Some(schema_relative) = schema_relative else {
        let mut result = serde_json::Map::new();
        result.insert("nativeOperationContracts".into(),json!({"format":fullmeta_operation_contracts::FORMAT,"digest":null,"operations":[]}));
        if let Some(application) = selected_application.or_else(|| env::var("FULLMETA_APPLICATION").ok()).or_else(|| default_application_id(root)) {
            result.insert("defaultApplication".into(), Value::String(application));
        }
        return write_json(&mut *client, 200, Value::Object(result));
    };

    let schema_path = match checked_workspace_file(root, &schema_relative, "model schema") {
        Ok(path) => path,
        Err(message) => return write_json(&mut *client, 400, json!({ "error": message })),
    };
    let active = match runtime_schema::load(root, &schema_path) {
        Ok(active) => active,
        Err(message) => return write_json(&mut *client, 400, json!({ "error": message })),
    };
    let schema = active.document;
    let schema_application = schema.pointer("/properties/application/const").and_then(Value::as_str);
    if selected_application.as_deref().is_some_and(|selected| schema_application.is_some_and(|declared| selected != declared)) {
        return write_json(&mut *client, 400, json!({ "error": "The selected method does not match the active model schema." }));
    }

    let runtime = schema.get("x-fullmeta-runtime").and_then(Value::as_object);
    let annotation_name = runtime.and_then(|runtime| runtime.get("capabilityAnnotation")).and_then(Value::as_str);
    let capabilities = annotation_name.and_then(|name| schema.get(name));
    let compatibility = runtime.and_then(|runtime| runtime.get("compatibility")).and_then(Value::as_object);
    let mut result = serde_json::Map::new();
    if let Some(application) = schema_application {
        result.insert("defaultApplication".into(), Value::String(application.to_string()));
    }
    let operation_registry=match native_contract::load_registry(&active.registry_origin,&schema){Ok(registry)=>registry,Err(message)=>return write_json(&mut *client,400,json!({"error":message}))};
    result.insert("nativeOperationContracts".into(),match operation_registry{Some(registry)=>json!({"format":fullmeta_operation_contracts::FORMAT,"digest":registry.contract_digest(),"operations":registry.document()["operations"].as_object().map(|operations|operations.keys().collect::<Vec<_>>())}),None=>json!({"format":fullmeta_operation_contracts::FORMAT,"digest":null,"operations":[]})});
    for (key, declaration) in compatibility.into_iter().flatten() {
        let value = declaration.get("value").or_else(|| {
            declaration.get("capabilityPath").and_then(|parts| {
                let parts = parts.as_array()?;
                let mut current = capabilities?;
                for part in parts {
                    current = current.get(part.as_str()?)?;
                }
                Some(current)
            })
        });
        if let Some(value) = value {
            result.insert(key.clone(), value.clone());
        }
    }
    write_json(&mut *client, 200, Value::Object(result))
}

fn default_application_id(root: &Path) -> Option<String> {
    if packages::enabled(root){return packages::discover(root,None).ok()?["applications"][0]["id"].as_str().map(str::to_owned)}
    let applications = root.join("applications");
    let mut entries = fs::read_dir(applications).ok()?.filter_map(Result::ok)
        .filter_map(|entry| {
            let kind = entry.file_type().ok()?;
            if !kind.is_dir() { return None; }
            Some((entry.file_name().to_string_lossy().into_owned(), entry.path()))
        }).collect::<Vec<_>>();
    entries.sort_by(|left, right| left.0.cmp(&right.0));
    entries.into_iter().find_map(|(id, directory)| {
        let entrypoint = directory.join("catalog.json");
        fs::symlink_metadata(entrypoint).ok().filter(|info| info.is_file() && !info.file_type().is_symlink()).map(|_| id)
    })
}

enum CompatibilityApiDispatch {
    LegacyHandlerOnly,
    MethodNotAllowed(Vec<String>),
    InvalidSchema(String),
    NotRegistered,
}

/// Detect schema-declared JavaScript handlers that have not been migrated.
/// They receive 404: the public listener no longer forwards API requests to the
/// compatibility worker, and arbitrary `/api/*` paths are never catch-alls.
fn compatibility_api_dispatch(root: &Path, request: &Request) -> CompatibilityApiDispatch {
    let path = request.target.split('?').next().unwrap_or(&request.target);
    // Rust-owned routes should have been consumed by the direct or schema
    // dispatchers above. Still declare their methods here so a wrong-method
    // request receives 405 instead of being sent to a different handler.
    let kernel_route_methods: Option<&[&str]> = match path {
        "/api/server/status" | "/api/kernel/artifact" | "/api/model-editor/info" => Some(&["GET"]),
        "/api/server/shutdown" | "/api/kernel/core" | "/api/kernel/command/run"
        | "/api/kernel/storage/remove-matching-directories" | "/api/model/operation/cancel"
        | "/api/model/operation/finish" | "/api/program/schema-match"
        | "/api/program/document/save" | "/api/program/document/create"
        | "/api/model/file-match" | "/api/model/document/save-as" | "/api/model/save" => Some(&["POST"]),
        "/api/model" | "/api/models" => Some(&["GET"]),
        _ => None,
    };
    if let Some(methods) = kernel_route_methods {
        if methods.contains(&request.method.as_str()) { return CompatibilityApiDispatch::NotRegistered; }
        return CompatibilityApiDispatch::MethodNotAllowed(methods.iter().map(|method| (*method).to_string()).collect());
    }

    let query = request.target.split_once('?').map(|(_, query)| query).unwrap_or_default();
    let Some(schema_relative) = header(&request.headers, "x-fullmeta-model-schema")
        .map(percent_decode)
        .or_else(|| query_parameter(query, "schema")) else {
            return CompatibilityApiDispatch::NotRegistered;
        };
    let schema_path = match checked_workspace_file(root, &schema_relative, "model schema") {
        Ok(path) => path,
        Err(message) => return CompatibilityApiDispatch::InvalidSchema(message),
    };
    let active = match runtime_schema::load(root, &schema_path) {
        Ok(active) => active,
        Err(message) => return CompatibilityApiDispatch::InvalidSchema(message),
    };
    let schema = active.document;
    if let Some(selected_application) = header(&request.headers, "x-fullmeta-method-id") {
        if schema.pointer("/properties/application/const").and_then(Value::as_str)
            .is_some_and(|schema_application| schema_application != selected_application) {
            return CompatibilityApiDispatch::InvalidSchema("The selected method does not match the active model schema.".into());
        }
    }
    let Some(contracts) = schema.pointer("/x-fullmeta-runtime/editorApi").and_then(Value::as_object) else {
        return CompatibilityApiDispatch::NotRegistered;
    };
    let path_contracts = contracts.values().filter(|contract| {
        let route = if let Some(route) = contract.get("route").and_then(Value::as_str) { Some(route) }
            else { contract.as_str() };
        route == Some(path)
    }).collect::<Vec<_>>();
    if path_contracts.is_empty() { return CompatibilityApiDispatch::NotRegistered; }

    let mut allowed = Vec::new();
    let mut worker_handler = false;
    for contract in path_contracts {
        if let Some(method) = contract.get("method").and_then(Value::as_str) {
            if !allowed.iter().any(|existing| existing == method) { allowed.push(method.to_string()); }
        } else if let Some(methods) = contract.get("method").and_then(Value::as_array) {
            for method in methods.iter().filter_map(Value::as_str) {
                if !allowed.iter().any(|existing| existing == method) { allowed.push(method.to_string()); }
            }
        } else if contract.is_string() {
            // Legacy string declarations did not bind a method.
            worker_handler = true;
        }
        let handler = contract.get("handler").and_then(Value::as_str).unwrap_or_default();
        let rust_handler = contract.get("externalProgram").is_some()
            || contract.get("schemaOperation").is_some()
            || matches!(handler,
                "kernel.workspace.project.create"
                | "kernel.workspace.project.delete"
                | "kernel.workspace.model.create"
                | "kernel.workspace.model.runs");
        if !rust_handler && !handler.is_empty() { worker_handler = true; }
    }
    allowed.sort();
    if !allowed.is_empty() && !allowed.contains(&request.method) {
        return CompatibilityApiDispatch::MethodNotAllowed(allowed);
    }
    if worker_handler { CompatibilityApiDispatch::LegacyHandlerOnly }
    else { CompatibilityApiDispatch::NotRegistered }
}

/// Serve workspace assets directly from the Rust host. API routes without a
/// Rust handler or supported registered-program contract return 404.
// A deployment can share its root with private datasets. Limit static
// downloads to the platform layout when the launcher opts in.
fn public_workspace_asset(root:&Path,path: &Path) -> bool {
    if path==Path::new(".method/templates/empty.schema.json") || path==Path::new(".workspace/js/launcher-webmcp.js"){return true}
    let mut parts = path.components().filter(|c| !matches!(c, Component::CurDir));
    match parts.next().and_then(|c| c.as_os_str().to_str()) {
        Some(name) if fmeta::stem(&name).is_some() && !name.starts_with('.') => parts.next().is_none(),
        Some("index.html" | "loader.html" | "package.json") => parts.next().is_none(),
        Some("components" | "applications") => parts.all(|c| {
            matches!(c, Component::Normal(name) if !name.to_string_lossy().starts_with('.'))
        }),
        Some(".metadata.task") => parts.next().is_none(),
        Some(name) if !name.starts_with('.') && (path.extension().and_then(|e|e.to_str()).is_some_and(|e|fmeta::TYPES.contains(&e))
            || path.ancestors().skip(1).filter(|dir|!dir.as_os_str().is_empty() && *dir!=Path::new("."))
                .any(|dir|fs::symlink_metadata(root.join(dir).join(".metadata.task")).is_ok_and(|m|m.is_file()))) => parts.all(|c| {
            matches!(c, Component::Normal(name) if name == ".applications" || name == ".metadata.task" || !name.to_string_lossy().starts_with('.'))
        }),
        _ => false,
    }
}

#[test]
fn static_assets_exclude_private_siblings_and_builds() {
    let fixture=env::temp_dir().join(format!("static-{}",std::process::id()));
    fs::create_dir_all(fixture.join("data")).unwrap();
    fs::write(fixture.join("data/.metadata.task"),"{}").unwrap();
    for name in ["index.html", "./data/metadata.json", "components/module/runtime/loader.js", "data/demo/file.json", "data/demo/.applications/example/package.js", "applications/README.md"] {
        assert!(public_workspace_asset(&fixture,Path::new(name)));
    }
    for name in ["./private.json", "./experiments/run.json", ".compute/file", ".kernel/.runtime/bin", "data/../data", "data/demo/.private/secret", "data/demo/.applications/example/.secret"] {
        assert!(!public_workspace_asset(&fixture,Path::new(name)));
    }
    fs::remove_dir_all(fixture).unwrap();
}

fn serve_static_file(client: &mut TcpStream, root: &Path, request: &Request) -> Result<(), String> {
    if request.method != "GET" && request.method != "HEAD" {
        return write_static_response(client, 405, "Method Not Allowed", "text/plain; charset=utf-8", b"Method not allowed\n", request.method == "HEAD");
    }
    let encoded_path = request.target.split('?').next().unwrap_or_default();
    let decoded_path = match decode_path(encoded_path) {
        Ok(path) => path,
        Err(message) => return write_static_response(client, 400, "Bad Request", "text/plain; charset=utf-8", message.as_bytes(), request.method == "HEAD"),
    };
    let relative = decoded_path.trim_start_matches('/');
    let path = if relative.is_empty() { "index.html" } else { relative };
    let relative_path = Path::new(path);
    if relative_path.components().any(|component| !matches!(component, Component::Normal(_) | Component::CurDir))
        || path.split('/').any(|part| part.eq_ignore_ascii_case(".server-control") || part.eq_ignore_ascii_case(".git")) {
        return write_static_response(client, 403, "Forbidden", "text/plain; charset=utf-8", b"Forbidden\n", request.method == "HEAD");
    }
    let mapped_relative_path = relative_path;
    if env::var_os("FULLMETA_LIMIT_STATIC_ROOTS").is_some() && !public_workspace_asset(root,mapped_relative_path) {
        return write_static_response(client, 403, "Forbidden", "text/plain; charset=utf-8", b"Forbidden\n", request.method == "HEAD");
    }
    let projected;
    let mapped_relative_path=if packages::enabled(root){
        let raw=mapped_relative_path.to_string_lossy();
        let raw=raw.replace('\\',"/");
        if let Some((scope,id))=raw.strip_suffix("/catalog.json").and_then(|v|v.rsplit_once('/')){
            if scope=="applications"||scope.ends_with("/.applications"){
                let scope=scope.strip_suffix("/.applications").unwrap_or(".");
                if let Some(reg)=packages::entry(root,scope,id){
                    return write_static_response(client,200,"OK","application/json",&serde_json::to_vec(&reg).map_err(display_error)?,request.method=="HEAD")
                }
            }
        }
        if raw.ends_with(".schema.json"){
            if let Some(key)=packages::schema(root,&raw){
                let Ok(file)=checked_workspace_file(root,&key,"interpreter") else{
                    return write_static_response(client,404,"Not Found","text/plain",b"Missing interpreter",false)
                };
                return match runtime_schema::installed_schema(root,&file){
                    Ok(doc)=>write_static_response(client,200,"OK","application/json",&serde_json::to_vec(&doc).map_err(display_error)?,request.method=="HEAD"),
                    Err(e)=>write_static_response(client,409,"Conflict","text/plain",e.as_bytes(),request.method=="HEAD")
                }
            }
        }
        projected=packages::physical(root,&raw);
        Path::new(&projected)
    }else{mapped_relative_path};
    let candidate = root.join(mapped_relative_path);
    let resolved = match candidate.canonicalize() {
        Ok(path) if path.starts_with(root) && path.is_file() => path,
        Ok(_) => return write_static_response(client, 404, "Not Found", "text/plain; charset=utf-8", b"Not found\n", request.method == "HEAD"),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return write_static_response(client, 404, "Not Found", "text/plain; charset=utf-8", b"Not found\n", request.method == "HEAD");
        }
        Err(error) => return Err(display_error(error)),
    };
    // Do not follow workspace symlinks for static requests, even if their
    // resolved target would happen to remain inside the workspace.
    let mut current = root.to_path_buf();
    for component in mapped_relative_path.components() {
        let Component::Normal(name) = component else { continue };
        current.push(name);
        let metadata = match fs::symlink_metadata(&current) {
            Ok(metadata) => metadata,
            Err(error) => return Err(display_error(error)),
        };
        if metadata.file_type().is_symlink() {
            return write_static_response(client, 404, "Not Found", "text/plain; charset=utf-8", b"Not found\n", request.method == "HEAD");
        }
    }
    let body = if mapped_relative_path.extension().and_then(|e|e.to_str()).is_some_and(|e|fmeta::TYPES.contains(&e)){
        match runtime_schema::installed_schema(root,&resolved){
            Ok(doc)=>serde_json::to_vec(&doc).map_err(display_error)?,
            Err(reason)=>return write_static_response(client,409,"Conflict","text/plain; charset=utf-8",reason.as_bytes(),request.method=="HEAD"),
        }
    }else{fs::read(&resolved).map_err(display_error)?};
    let content_type = static_content_type(&resolved);
    if relative_path.starts_with("components") || mapped_relative_path.starts_with("applications") {
        let ext = resolved.extension().and_then(|s| s.to_str()).unwrap_or("");
        let code = matches!(ext, "js" | "mjs" | "css" | "wasm");
        if code || matches!(ext, "json" | "svg" | "html") {
            return static_assets::send(client, request, content_type, &body, code);
        }
    }
    write_static_response(client, 200, "OK", content_type, &body, request.method == "HEAD")
}

fn decode_path(value: &str) -> Result<String, String> {
    let bytes = value.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            if index + 2 >= bytes.len() {
                return Err("The URL path has invalid percent encoding.".into());
            }
            let (Some(high), Some(low)) = (hex_digit(bytes[index + 1]), hex_digit(bytes[index + 2])) else {
                return Err("The URL path has invalid percent encoding.".into());
            };
            decoded.push((high << 4) | low);
            index += 3;
        } else {
            decoded.push(bytes[index]);
            index += 1;
        }
    }
    let value = String::from_utf8(decoded).map_err(display_error)?;
    if value.contains(['\\', '\0']) || value.chars().any(char::is_control) {
        return Err("The URL path contains an unsupported character.".into());
    }
    Ok(value)
}

fn static_content_type(path: &Path) -> &'static str {
    match path.extension().and_then(|extension| extension.to_str()).unwrap_or_default().to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "svg" => "image/svg+xml",
        "json" => "application/json; charset=utf-8",
        "wasm" => "application/wasm",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "ico" => "image/x-icon",
        "txt" => "text/plain; charset=utf-8",
        "csv" => "text/csv; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn write_static_response(
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    content_type: &str,
    body: &[u8],
    head: bool,
) -> Result<(), String> {
    write!(stream,
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n",
        body.len()).map_err(display_error)?;
    if !head { stream.write_all(body).map_err(display_error)?; }
    stream.flush().map_err(display_error)
}

fn dispatch_shared_model_api(client: &mut TcpStream, root: &Path, request: &Request) -> Result<bool, String> {
    let route = request.target.split('?').next().unwrap_or(&request.target);
    if !matches!(route, "/api/models" | "/api/model" | "/api/model/save"
        | "/api/model/document/save-as" | "/api/model/file-match") {
        return Ok(false);
    }
    if let Err(message) = check_local_origin(client, request) {
        write_json(client, 403, json!({ "error": message }))?;
        return Ok(true);
    }
    let expected_method = if matches!(route, "/api/models" | "/api/model") { "GET" } else { "POST" };
    if request.method != expected_method {
        write_json(client, 405, json!({ "error": format!("Use {expected_method} for {route}.") }))?;
        return Ok(true);
    }

    let result = if expected_method == "GET" {
        match route {
            "/api/models" => list_model_documents(root, &request.target),
            _ => read_model_document(root, &request.target),
        }
    } else {
        let limit = if route == "/api/model/file-match" { 1024 } else { 2 * 1024 * 1024 };
        if !header(&request.headers, "content-type").is_some_and(|value| value.to_ascii_lowercase().starts_with("application/json")) {
            write_json(client, 415, json!({ "error": "Send this model operation as JSON." }))?;
            return Ok(true);
        }
        if request.body.len() > limit {
            write_json(client, 413, json!({ "error": "The model request body is too large." }))?;
            return Ok(true);
        }
        let input = match serde_json::from_slice::<Value>(&request.body) {
            Ok(Value::Object(input)) => Value::Object(input),
            Ok(_) => {
                write_json(client, 400, json!({ "error": "The model request must be a JSON object." }))?;
                return Ok(true);
            }
            Err(error) => {
                write_json(client, 400, json!({ "error": format!("The model request is not valid JSON: {error}") }))?;
                return Ok(true);
            }
        };
        match route {
            "/api/model/file-match" => find_model_file_matches(root, &input),
            "/api/model/document/save-as" => save_model_document_as(root, &input),
            _ => save_model_document(root, &input),
        }
    };
    match result {
        Ok((status, value)) => write_json(client, status, value)?,
        Err((status, message)) => write_json(client, status, json!({ "error": message }))?,
    }
    Ok(true)
}

fn list_model_documents(root: &Path, target: &str) -> Result<(u16, Value), (u16, String)> {
    let query = target.split_once('?').map(|(_, query)| query).unwrap_or_default();
    let supplied = query_parameter(query, "folder").unwrap_or_default();
    let (folder, directory) = match checked_model_directory(root, &supplied) {
        Ok(value) => value,
        Err((404, _)) if supplied == "." => return Ok((200, json!({ "folder": supplied, "projects": [], "models": [] }))),
        Err((404, _)) => return Ok((200, json!({ "folder": supplied, "files": [], "documents": [] }))),
        Err(error) => return Err(error),
    };
    let legacy = application_schema_declarations(root).0;
    if folder == "." || query_parameter(query,"projects").as_deref()==Some("1") {
        let mut projects = Vec::new();
        let mut models = Vec::new();
        let entries = fs::read_dir(&directory).map_err(|error| (500, format!("Could not list model projects: {error}")))?;
        for entry in entries.flatten() {
            let Ok(info) = entry.file_type() else { continue };
            let id = entry.file_name().to_string_lossy().into_owned();
            if !info.is_dir() || info.is_symlink() || id.starts_with('.') || !valid_project_directory_name(&id) { continue; }
            let project_directory = entry.path();
            let documents = match read_model_documents(&project_directory, &legacy) {
                Ok(documents) if !documents.is_empty() => documents,
                _ => continue,
            };
            let primary = select_project_model_document(root, &project_directory, &documents).unwrap_or(0);
            let primary_document = &documents[primary];
            projects.push(Value::String(id.clone()));
            let mut project = serde_json::Map::new();
            project.insert("id".into(), Value::String(id.clone()));
            project.insert("name".into(), Value::String(id.clone()));
            project.insert("description".into(), primary_document.get("description").cloned().unwrap_or(Value::String(String::new())));
            project.insert("modelId".into(), primary_document.get("modelId").cloned().unwrap_or(Value::Null));
            let identity_mismatch = primary_document.get("modelId").and_then(Value::as_str)
                .is_none_or(|model_id| !model_id.eq_ignore_ascii_case(&id));
            project.insert("identityMismatch".into(), Value::Bool(identity_mismatch));
            if let Some(model_format) = primary_document.get("modelFormat") { project.insert("modelFormat".into(), model_format.clone()); }
            project.insert("documents".into(), Value::Array(documents));
            models.push(Value::Object(project));
        }
        projects.sort_by(|left, right| left.as_str().unwrap_or_default().cmp(right.as_str().unwrap_or_default()));
        models.sort_by(|left, right| left.get("id").and_then(Value::as_str).unwrap_or_default().cmp(right.get("id").and_then(Value::as_str).unwrap_or_default()));
        return Ok((200, json!({ "folder": folder, "projects": projects, "models": models })));
    }
    let documents = read_model_documents(&directory, &legacy).map_err(|(status, message)| (status, message))?;
    let files = documents.iter().filter_map(|document| document.get("file").cloned()).collect::<Vec<_>>();
    Ok((200, json!({ "folder": folder, "files": files, "documents": documents })))
}

fn read_model_document(root: &Path, target: &str) -> Result<(u16, Value), (u16, String)> {
    let query = target.split_once('?').map(|(_, query)| query).unwrap_or_default();
    let folder = query_parameter(query, "folder").unwrap_or_default();
    let filename = query_parameter(query, "file").unwrap_or_default();
    let (folder, path) = checked_model_file(root, &folder, &filename)?;
    let bytes = fs::read(&path).map_err(|error| (404, format!("Could not read the model: {error}")))?;
    let model: Value = serde_json::from_slice(&bytes).map_err(|error| (500, format!("The model file is not valid JSON: {error}")))?;
    let content_hash = canonical_json_hash(&model).map_err(|message| (500, message))?;
    if fmeta::stem(&filename).is_some() {
        let binding = fmeta::binding(root,&path,&model,query_parameter(query,"interpreter").as_deref()).unwrap_or_else(|error|json!({"error":error}));
        return Ok((200, json!({"folder":folder,"file":filename,"model":model,"binding":binding,"contentHash":content_hash})));
    }
    Ok((200, json!({ "folder": folder, "file": filename, "model": model, "contentHash": content_hash })))
}

fn save_model_document(root: &Path, input: &Value) -> Result<(u16, Value), (u16, String)> {
    let folder_input = input.get("folder").and_then(Value::as_str).ok_or_else(|| (400, "Choose a folder inside FullMeta.".into()))?;
    let filename = input.get("file").and_then(Value::as_str).map(str::trim).unwrap_or_default();
    let model = input.get("model").ok_or_else(|| (400, "Provide the model JSON document.".into()))?;
    let new_descriptor = validate_model_document_envelope(root, model, filename)?;
    let expected = input.get("expectedContentHash").and_then(Value::as_str)
        .filter(|hash| valid_sha256_text(hash)).ok_or_else(|| (409, "Reopen this model before saving so FullMeta can check that the file has not changed on disk.".into()))?;
    let overwrite = input.get("overwrite").and_then(Value::as_bool).unwrap_or(false);
    let (folder, path) = checked_model_file(root, folder_input, filename)?;
    let current_bytes = fs::read(&path).map_err(|error| (409, format!("The model file was removed after it was opened. Nothing was saved; your edits are still open: {error}")))?;
    let current: Value = serde_json::from_slice(&current_bytes).map_err(|_| (409, "The model file changed or is no longer valid JSON. Your edits are still open; copy them before reopening the latest file.".into()))?;
    if canonical_json_hash(&current).map_err(|message| (500, message))? != expected.to_ascii_lowercase() {
        return Err((409, "The model file changed on disk after it was opened. Nothing was saved; your edits are still open. Copy them before reopening the latest file and merging the changes.".into()));
    }
    let current_descriptor = validate_model_document_envelope(root, &current, filename)
        .map_err(|_| (409, "The model file changed identity after it was opened. Reopen it before saving.".into()))?;
    let allow_application_change = input.get("allowApplicationChange").and_then(Value::as_bool).unwrap_or(false);
    if current_descriptor.get("application") != new_descriptor.get("application") && !allow_application_change {
        return Err((400, "A model document cannot change its method while it is open.".into()));
    }
    if !overwrite { return Err((409, format!("{filename} already exists. Set overwrite=true to replace it."))); }
    let project_directory = path.parent().ok_or_else(|| (400, "Choose a model inside a task folder.".into()))?;
    let _project_lock = ProjectRunLock::acquire(project_directory).map_err(|message| (409, message))?;
    let model = &fmeta::persist(root, &path, &path, &current, model)?;
    let contents = pretty_json_with_newline(model).map_err(|message| (400, message))?;
    atomic_write_with_check(&path, contents.as_bytes(), true, || {
        let latest = fs::read(&path).map_err(|error| (409, format!("The model file changed or was removed while saving: {error}")))?;
        let latest: Value = serde_json::from_slice(&latest).map_err(|_| (409, "The model file changed while saving. Nothing was saved.".into()))?;
        if canonical_json_hash(&latest).map_err(|message| (500, message))? != expected.to_ascii_lowercase() {
            return Err((409, "The model file changed on disk while saving. Nothing was saved; copy your edits before reopening and merging the changes.".into()));
        }
        Ok(())
    })?;
    let content_hash = canonical_json_hash(model).map_err(|message| (500, message))?;
    Ok((200, json!({ "folder": folder, "file": filename, "saved": true, "contentHash": content_hash })))
}

fn save_model_document_as(root: &Path, input: &Value) -> Result<(u16, Value), (u16, String)> {
    let folder_input = input.get("folder").and_then(Value::as_str).ok_or_else(|| (400, "Choose a folder inside FullMeta.".into()))?;
    let source_name = input.get("sourceFile").and_then(Value::as_str).map(str::trim).unwrap_or_default();
    let target_name = input.get("file").and_then(Value::as_str).map(str::trim).unwrap_or_default();
    let model = input.get("model").ok_or_else(|| (400, "Provide the model JSON document.".into()))?;
    let target_descriptor = validate_model_document_envelope(root, model, target_name)?;
    let (folder, source_path) = checked_model_file(root, folder_input, source_name)?;
    let source_bytes = fs::read(&source_path).map_err(|error| (404, format!("Could not read the source model: {error}")))?;
    let source_model: Value = serde_json::from_slice(&source_bytes).map_err(|error| (409, format!("The source model is not valid JSON: {error}")))?;
    let source_descriptor = validate_model_document_envelope(root, &source_model, source_name)
        .map_err(|_| (409, "The source file is not a FullMeta model document.".into()))?;
    if source_descriptor.get("application") != target_descriptor.get("application") {
        return Err((400, "A model copy must keep the source document's method.".into()));
    }
    let (_, target_path) = checked_model_target(root, &folder, target_name)?;
    if fs::symlink_metadata(&target_path).is_ok() {
        return Err((409, format!("{target_name} already exists in {folder}. Choose another filename.")));
    }
    let project_directory = target_path.parent().ok_or_else(|| (400, "Choose a model inside a task folder.".into()))?;
    let _project_lock = ProjectRunLock::acquire(project_directory).map_err(|message| (409, message))?;
    let model = &fmeta::persist(root, &source_path, &target_path, &source_model, model)?;
    let contents = pretty_json_with_newline(model).map_err(|message| (400, message))?;
    atomic_write(&target_path, contents.as_bytes(), false).map_err(|message| {
        (if message.contains("already exists") { 409 } else { 500 }, message)
    })?;
    Ok((201, json!({ "folder": folder, "file": target_name })))
}

fn find_model_file_matches(root: &Path, input: &Value) -> Result<(u16, Value), (u16, String)> {
    let name = input.get("name").and_then(Value::as_str)
        .filter(|name| valid_model_filename(name)).ok_or_else(|| (400, "Choose a model JSON file.".into()))?;
    let expected_hash = input.get("sha256").and_then(Value::as_str)
        .filter(|hash| valid_sha256_text(hash)).ok_or_else(|| (400, "Choose a model JSON file.".into()))?;
    let (legacy, generated) = application_schema_declarations(root);
    let mut pending = vec![root.to_path_buf()];
    let excluded = [".git", ".server-control", ".runtime", ".runtime-build", "node_modules", "target"]
        .into_iter().map(str::to_string).chain(generated).map(|name| name.to_ascii_lowercase()).collect::<HashSet<_>>();
    let mut matches = Vec::new();
    while let Some(directory) = pending.pop() {
        let Ok(entries) = fs::read_dir(&directory) else { continue };
        for entry in entries.flatten() {
            let Ok(info) = entry.file_type() else { continue };
            if info.is_symlink() { continue; }
            let path = entry.path();
            let entry_name = entry.file_name().to_string_lossy().into_owned();
            if info.is_dir() {
                if !excluded.contains(&entry_name.to_ascii_lowercase()) { pending.push(path); }
            } else if info.is_file() && entry_name.eq_ignore_ascii_case(name) {
                let Ok(bytes) = fs::read(&path) else { continue };
                if !sha256::hex_digest(&bytes).eq_ignore_ascii_case(expected_hash) { continue; }
                let Ok(model) = serde_json::from_slice::<Value>(&bytes) else { continue };
                if model_document_descriptor(&model, &entry_name, &legacy).is_none() { continue; }
                let Some(relative_parent) = path.parent().and_then(|parent| parent.strip_prefix(root).ok()) else { continue };
                let folder = if relative_parent.as_os_str().is_empty() { ".".to_string() }
                    else { relative_parent.to_string_lossy().replace('\\', "/") };
                matches.push(json!({ "folder": folder, "file": entry_name }));
            }
        }
    }
    matches.sort_by(|left, right| {
        let left_key = format!("{}/{}", left.get("folder").and_then(Value::as_str).unwrap_or_default(), left.get("file").and_then(Value::as_str).unwrap_or_default());
        let right_key = format!("{}/{}", right.get("folder").and_then(Value::as_str).unwrap_or_default(), right.get("file").and_then(Value::as_str).unwrap_or_default());
        left_key.cmp(&right_key)
    });
    Ok((200, json!({ "matches": matches })))
}

fn checked_model_directory(root: &Path, value: &str) -> Result<(String, PathBuf), (u16, String)> {
    let mut folder = value.trim().to_string();
    if folder.is_empty() { return Err((400, "Choose a folder inside FullMeta.".into())); }
    while folder.starts_with("./") { folder.drain(..2); }
    while folder.ends_with('/') { folder.pop(); }
    if folder.is_empty() { folder = ".".into(); }
    if folder.len() > 2048 || folder.contains('\\') || folder.chars().any(char::is_control) {
        return Err((400, "Choose a folder inside FullMeta.".into()));
    }
    let parts = if folder == "." { Vec::new() } else { folder.split('/').collect::<Vec<_>>() };
    if parts.iter().any(|part| part.is_empty() || *part == "." || *part == ".." || part.chars().any(|character| "\\:*?\"<>|".contains(character)))
        || parts.first().is_some_and(|part| part.eq_ignore_ascii_case(".git") || part.eq_ignore_ascii_case(".server-control")) {
        return Err((400, "Choose a folder inside FullMeta.".into()));
    }
    let mut directory = root.to_path_buf();
    for part in &parts {
        directory.push(part);
        match fs::symlink_metadata(&directory) {
            Ok(info) if info.file_type().is_symlink() || !info.is_dir() => return Err((400, "Model folders must be real directories inside FullMeta.".into())),
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Err((404, "The model folder does not exist.".into())),
            Err(error) => return Err((500, format!("Could not inspect the model folder: {error}"))),
        }
    }
    let resolved = directory.canonicalize().map_err(|error| (500, format!("Could not resolve the model folder: {error}")))?;
    if !resolved.starts_with(root) { return Err((400, "The model folder must stay inside FullMeta.".into())); }
    Ok((folder, resolved))
}

fn checked_model_target(root: &Path, folder: &str, filename: &str) -> Result<(String, PathBuf), (u16, String)> {
    if !valid_model_filename(filename) { return Err((400, "Choose a valid model filename.".into())); }
    let (folder, directory) = checked_model_directory(root, folder)?;
    let path = directory.join(filename);
    match fs::symlink_metadata(&path) {
        Ok(info) if info.file_type().is_symlink() => return Err((400, "The model path is a symbolic link.".into())),
        Ok(info) if !info.is_file() => return Err((400, "The selected model path is not a regular file.".into())),
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err((500, format!("Could not inspect the model path: {error}"))),
    }
    Ok((folder, path))
}

fn checked_model_file(root: &Path, folder: &str, filename: &str) -> Result<(String, PathBuf), (u16, String)> {
    let (folder, path) = checked_model_target(root, folder, filename)?;
    let info = fs::symlink_metadata(&path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound { (404, "The selected model file does not exist.".into()) }
        else { (500, format!("Could not inspect the model file: {error}")) }
    })?;
    if info.file_type().is_symlink() || !info.is_file() { return Err((400, "The selected model must be a regular file.".into())); }
    let resolved = path.canonicalize().map_err(|error| (404, format!("Could not resolve the selected model file: {error}")))?;
    if resolved.parent() != path.parent() { return Err((400, "The model must be directly inside the selected folder.".into())); }
    Ok((folder, resolved))
}

fn valid_model_filename(value: &str) -> bool {
    if value == ".metadata.task" { return true; }
    let lower = value.to_ascii_lowercase();
    if !(lower.ends_with(".json") || fmeta::stem(&lower).is_some()) || value.starts_with([' ', '.'])
        || value.chars().count() > 200 || value.chars().count() < 6
        || value.chars().any(|character| character.is_control() || "<>:\"/\\|?*".contains(character)) {
        return false;
    }
    let stem = value.rsplit_once('.').unwrap().0;
    if stem.is_empty() || stem.chars().count() > 195 { return false; }
    !["CON.", "PRN.", "AUX.", "NUL.", "COM1.", "COM2.", "COM3.", "COM4.", "COM5.", "COM6.", "COM7.", "COM8.", "COM9.",
      "LPT1.", "LPT2.", "LPT3.", "LPT4.", "LPT5.", "LPT6.", "LPT7.", "LPT8.", "LPT9."]
        .iter().any(|prefix| lower.starts_with(prefix))
}

fn valid_project_directory_name(value: &str) -> bool {
    let mut chars = value.chars();
    chars.next().is_some_and(|first| first.is_ascii_alphanumeric())
        && chars.all(|character| character.is_ascii_alphanumeric() || matches!(character, '.' | '_' | '-'))
        && value.len() <= 64
}

fn valid_model_application(value: &str) -> bool {
    let mut chars = value.chars();
    chars.next().is_some_and(|first| first.is_ascii_lowercase())
        && chars.all(|character| character.is_ascii_lowercase() || character.is_ascii_digit() || character == '-')
        && value.len() <= 48
}

fn model_document_descriptor(model: &Value, filename: &str, legacy: &HashMap<String, String>) -> Option<Value> {
    if !model.is_object() || !valid_model_filename(filename) { return None; }
    let model_format = model.get("modelFormat").and_then(Value::as_str).filter(|format| !format.trim().is_empty())?;
    let application = if model.as_object()?.contains_key("application") {
        model.get("application").and_then(Value::as_str)?
    } else { legacy.get(model_format)?.as_str() };
    if !valid_model_application(application) { return None; }
    let mut document = serde_json::Map::new();
    document.insert("file".into(), Value::String(filename.to_string()));
    document.insert("application".into(), Value::String(application.to_string()));
    document.insert("modelFormat".into(), Value::String(model_format.to_string()));
    if let Some(metadata) = model.get("metadata") {
        for (key, value) in [("name", metadata.get("name")), ("description", metadata.get("description")), ("modelId", metadata.get("id"))] {
            if let Some(value) = value.and_then(Value::as_str).filter(|value| !value.trim().is_empty()) {
                document.insert(key.into(), Value::String(value.to_string()));
            }
        }
    }
    Some(Value::Object(document))
}

fn validate_model_document_envelope(root: &Path, model: &Value, filename: &str) -> Result<Value, (u16, String)> {
    let legacy = application_schema_declarations(root).0;
    let descriptor = model_document_descriptor(model, filename, &legacy)
        .ok_or_else(|| (400, "The model must be a JSON document with a valid method and schema.".into()))?;
    if model.pointer("/metadata/id").and_then(Value::as_str).is_none_or(|id| !valid_project_directory_name(id)) {
        return Err((400, "The model JSON must contain a valid metadata.id.".into()));
    }
    Ok(descriptor)
}

fn read_model_documents(directory: &Path, legacy: &HashMap<String, String>) -> Result<Vec<Value>, (u16, String)> {
    let entries = fs::read_dir(directory).map_err(|error| (500, format!("Could not list model files: {error}")))?;
    let mut documents = Vec::new();
    for entry in entries.flatten() {
        let Ok(info) = entry.file_type() else { continue };
        let filename = entry.file_name().to_string_lossy().into_owned();
        if !info.is_file() || info.is_symlink() || !valid_model_filename(&filename) { continue; }
        let Ok(bytes) = fs::read(entry.path()) else { continue };
        let Ok(model) = serde_json::from_slice::<Value>(&bytes) else { continue };
        if let Some(document) = model_document_descriptor(&model, &filename, legacy) { documents.push(document); }
    }
    documents.sort_by(|left, right| left.get("file").and_then(Value::as_str).unwrap_or_default().cmp(right.get("file").and_then(Value::as_str).unwrap_or_default()));
    Ok(documents)
}

fn select_project_model_document(root: &Path, directory: &Path, documents: &[Value]) -> Option<usize> {
    for (index, document) in documents.iter().enumerate() {
        let Some(filename) = document.get("file").and_then(Value::as_str) else { continue };
        let Ok(contents) = fs::read(directory.join(filename)) else { continue };
        let Ok(model) = serde_json::from_slice::<Value>(&contents) else { continue };
        let Some(reference) = model.get("x-fullmeta-schema").and_then(Value::as_str) else { continue };
        let Some(application) = document.get("application").and_then(Value::as_str) else { continue };
        let Some(schema_path) = resolve_model_schema_reference(root, directory, application, reference) else { continue };
        let Ok(schema_contents) = fs::read(schema_path) else { continue };
        let Ok(schema) = serde_json::from_slice::<Value>(&schema_contents) else { continue };
        if schema.pointer("/properties/application/const").and_then(Value::as_str) != Some(application) { continue; }
        let primary = schema.pointer("/x-fullmeta-runtime/storage/modelFile").and_then(Value::as_str);
        if primary.is_some_and(|primary| primary.eq_ignore_ascii_case(filename)) { return Some(index); }
    }
    None
}

fn resolve_model_schema_reference(root: &Path, directory: &Path, application: &str, reference: &str) -> Option<PathBuf> {
    if !valid_model_application(application) { return None; }
    if packages::enabled(root) {
        return runtime_schema::nearest(root,directory,reference).ok().flatten()
    }
    let input = Path::new(reference);
    if input.is_absolute() { return None; }
    let mut parts = directory.strip_prefix(root).ok()?.components().filter_map(|component| match component {
        Component::Normal(name) => Some(name.to_string_lossy().into_owned()), _ => None,
    }).collect::<Vec<_>>();
    for component in input.components() {
        match component {
            Component::Normal(name) => parts.push(name.to_string_lossy().into_owned()),
            Component::CurDir => {}
            Component::ParentDir if parts.pop().is_some() => {}
            _ => return None,
        }
    }
    let relative = parts.join("/");
    let schema = checked_workspace_file(root, &relative, "model schema").ok()?;
    let application_root = checked_workspace_path(root, &format!("applications/{application}"), false, "method package").ok()?;
    schema.starts_with(application_root).then_some(schema)
}

fn application_schema_declarations(root: &Path) -> (HashMap<String, String>, HashSet<String>) {
    let mut legacy = HashMap::new();
    let mut generated = HashSet::new();
    let applications = root.join("applications");
    let Ok(app_entries) = fs::read_dir(applications) else { return (legacy, generated) };
    for app_entry in app_entries.flatten() {
        let Ok(app_info) = app_entry.file_type() else { continue };
        if !app_info.is_dir() || app_info.is_symlink() { continue; }
        let schema_root = app_entry.path().join("schema");
        let mut pending = vec![schema_root];
        while let Some(directory) = pending.pop() {
            let Ok(entries) = fs::read_dir(&directory) else { continue };
            for entry in entries.flatten() {
                let Ok(info) = entry.file_type() else { continue };
                if info.is_symlink() { continue; }
                if info.is_dir() { pending.push(entry.path()); continue; }
                if !info.is_file() || !entry.path().extension().is_some_and(|ext| ext.eq_ignore_ascii_case("json")) { continue; }
                let Ok(schema) = fs::read(entry.path()).and_then(|contents| serde_json::from_slice::<Value>(&contents).map_err(std::io::Error::other)) else { continue };
                if let (Some(schema_id), Some(application)) = (
                    schema.pointer("/properties/modelFormat/const").and_then(Value::as_str),
                    schema.pointer("/properties/application/const").and_then(Value::as_str),
                ) { legacy.insert(schema_id.to_string(), application.to_string()); }
                if let Some(storage) = schema.pointer("/x-fullmeta-runtime/storage") {
                    for key in ["runsDirectory", "resultsDirectory"] {
                        if let Some(name) = storage.get(key).and_then(Value::as_str) { generated.insert(name.to_ascii_lowercase()); }
                    }
                    if let Some(names) = storage.get("reservedDirectories").and_then(Value::as_array) {
                        generated.extend(names.iter().filter_map(Value::as_str).map(str::to_ascii_lowercase));
                    }
                }
            }
        }
    }
    (legacy, generated)
}

fn atomic_write_with_check<F>(path: &Path, contents: &[u8], overwrite: bool, before_replace: F) -> Result<(), (u16, String)>
where F: FnOnce() -> Result<(), (u16, String)> {
    let parent = path.parent().ok_or_else(|| (500, "The destination file has no parent folder.".into()))?;
    let temporary = parent.join(format!(".fullmeta-model-{}-{}.tmp", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos()));
    let mut file = OpenOptions::new().write(true).create_new(true).open(&temporary)
        .map_err(|error| (500, format!("Could not create the temporary model file: {error}")))?;
    if let Err(error) = file.write_all(contents).and_then(|()| file.sync_all()) {
        drop(file); let _ = fs::remove_file(&temporary);
        return Err((500, format!("Could not write the temporary model file: {error}")));
    }
    drop(file);
    let outcome = (|| {
        before_replace()?;
        if overwrite {
            replace_file(&temporary, path).map_err(|message| (500, message))
        } else {
            match fs::hard_link(&temporary, path) {
                Ok(()) => fs::remove_file(&temporary).map_err(|error| (500, display_error(error))),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => Err((409, "The selected model file already exists.".into())),
                Err(error) => Err((500, format!("Could not create the model file without replacing another file: {error}"))),
            }
        }
    })();
    if outcome.is_err() { let _ = fs::remove_file(&temporary); }
    outcome
}

fn dispatch_program_document_api(client: &mut TcpStream, root: &Path, request: &Request) -> Result<bool, String> {
    let route = request.target.split('?').next().unwrap_or(&request.target);
    if !matches!(route, "/api/program/schema-match" | "/api/program/document/save" | "/api/program/document/create") {
        return Ok(false);
    }
    if let Err(message) = check_local_origin(client, request) {
        write_json(client, 403, json!({ "error": message }))?;
        return Ok(true);
    }
    let expected_method = if route == "/api/program/schema-match" { "POST" } else { "POST" };
    if request.method != expected_method {
        write_json(client, 405, json!({ "error": format!("Use POST for {route}.") }))?;
        return Ok(true);
    }
    if !header(&request.headers, "content-type").is_some_and(|value| value.to_ascii_lowercase().starts_with("application/json")) {
        write_json(client, 415, json!({ "error": "Send this document operation as JSON." }))?;
        return Ok(true);
    }
    let limit = if route == "/api/program/schema-match" { 1024 } else { 8 * 1024 * 1024 };
    if request.body.len() > limit {
        write_json(client, 413, json!({ "error": "The document request body is too large." }))?;
        return Ok(true);
    }
    let input: Value = match serde_json::from_slice(&request.body) {
        Ok(Value::Object(input)) => Value::Object(input),
        Ok(_) => {
            write_json(client, 400, json!({ "error": "The document request must be a JSON object." }))?;
            return Ok(true);
        }
        Err(error) => {
            write_json(client, 400, json!({ "error": format!("The document request is not valid JSON: {error}") }))?;
            return Ok(true);
        }
    };
    let result = match route {
        "/api/program/schema-match" => match find_named_json_files(root, &input) {
            Ok(files) => write_json(client, 200, json!({ "files": files })),
            Err((status, message)) => write_json(client, status, json!({ "error": message })),
        },
        "/api/program/document/create" => match create_program_document(root, &input) {
            Ok(value) => write_json(client, 201, value),
            Err((status, message)) => write_json(client, status, json!({ "error": message })),
        },
        _ => match save_program_document(root, &input) {
            Ok((status, value)) => write_json(client, status, value),
            Err((status, message)) => write_json(client, status, json!({ "error": message })),
        },
    };
    result?;
    Ok(true)
}

fn find_named_json_files(root: &Path, input: &Value) -> Result<Vec<String>, (u16, String)> {
    let name = input.get("name").and_then(Value::as_str)
        .filter(|name| valid_json_filename(name))
        .ok_or_else(|| (400, "Choose a JSON file.".into()))?;
    let hash = input.get("sha256").and_then(Value::as_str)
        .filter(|hash| valid_sha256_text(hash))
        .ok_or_else(|| (400, "Choose a JSON file.".into()))?;
    let mut pending = vec![root.to_path_buf()];
    let mut matches = Vec::new();
    while let Some(directory) = pending.pop() {
        let entries = match fs::read_dir(&directory) {
            Ok(entries) => entries,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let Ok(info) = entry.file_type() else { continue };
            if info.is_symlink() { continue; }
            let path = entry.path();
            if info.is_dir() {
                let basename = entry.file_name().to_string_lossy().to_ascii_lowercase();
                if ![".git", ".server-control", ".runtime", ".runtime-build", "node_modules", "target"].contains(&basename.as_str()) {
                    pending.push(path);
                }
            } else if info.is_file() && entry.file_name().to_string_lossy().eq_ignore_ascii_case(name) {
                let Ok(bytes) = fs::read(&path) else { continue };
                if !sha256::hex_digest(&bytes).eq_ignore_ascii_case(hash) { continue; }
                let relative = path.strip_prefix(root).unwrap_or(&path).to_string_lossy().replace('\\', "/");
                matches.push(relative);
            }
        }
    }
    matches.sort();
    Ok(matches)
}

fn save_program_document(root: &Path, input: &Value) -> Result<(u16, Value), (u16, String)> {
    let source_name = input.get("file").and_then(Value::as_str).ok_or_else(|| (400, "Choose a JSON document.".into()))?;
    let source = checked_program_document(root, source_name, true)?;
    let expected = input.get("expectedHash").and_then(Value::as_str)
        .filter(|hash| valid_sha256_text(hash))
        .ok_or_else(|| (400, "Reopen this declaration before saving.".into()))?;
    let value = input.get("value").ok_or_else(|| (400, "Provide the JSON document value.".into()))?;
    let current_bytes = fs::read(&source).map_err(|error| (404, format!("Could not read the declaration: {error}")))?;
    let current: Value = serde_json::from_slice(&current_bytes).map_err(|_| (409, "The declaration changed on disk after it was opened. Reopen it before saving.".into()))?;
    if canonical_json_hash(&current).map_err(|message| (500, message))? != expected.to_ascii_lowercase() {
        return Err((409, "The declaration changed on disk after it was opened. Reopen it before saving.".into()));
    }
    let copy_name = input.get("copyName").and_then(Value::as_str);
    if input.get("copyName").is_some() && copy_name.is_none() {
        return Err((400, "Choose a JSON filename without folder separators.".into()));
    }
    let target_name = if let Some(copy_name) = copy_name {
        if !valid_json_filename(copy_name) { return Err((400, "Choose a JSON filename without folder separators.".into())); }
        let parent = source_name.rsplit_once('/').map(|(parent, _)| parent);
        parent.map_or_else(|| copy_name.to_string(), |parent| format!("{parent}/{copy_name}"))
    } else { source_name.to_string() };
    if copy_name.is_some() && target_name.eq_ignore_ascii_case(source_name) {
        return Err((409, "Choose a different filename for Save As.".into()));
    }
    let target = checked_program_document(root, &target_name, copy_name.is_none())?;
    let value = &fmeta::persist(root, &source, &target, &current, value)?;
    let contents = pretty_json_with_newline(value).map_err(|message| (400, message))?;
    if copy_name.is_none() {
        let latest = fs::read(&source).map_err(|error| (409, format!("The declaration changed or was removed while saving: {error}")))?;
        let latest: Value = serde_json::from_slice(&latest).map_err(|_| (409, "The declaration changed on disk while saving. Nothing was saved.".into()))?;
        if canonical_json_hash(&latest).map_err(|message| (500, message))? != expected.to_ascii_lowercase() {
            return Err((409, "The declaration changed on disk while saving. Nothing was saved.".into()));
        }
    }
    atomic_write(&target, contents.as_bytes(), copy_name.is_none()).map_err(|message| {
        (if message.contains("already exists") { 409 } else { 500 }, message)
    })?;
    let content_hash = canonical_json_hash(value).map_err(|message| (500, message))?;
    Ok((if copy_name.is_some() { 201 } else { 200 }, json!({
        "file": target_name,
        "contentHash": content_hash,
        "created": copy_name.is_some()
    })))
}

fn create_program_document(root: &Path, input: &Value) -> Result<Value, (u16, String)> {
    let file = input.get("file").and_then(Value::as_str).ok_or_else(|| (400, "Choose a JSON document.".into()))?;
    let value = input.get("value").ok_or_else(|| (400, "Provide the JSON document value.".into()))?;
    let target = checked_program_document(root, file, false)?;
    let mut value=value.clone();
    let mut file=file.to_owned();
    let mut target=target;
    if value.get("x-fullmeta-schema").is_some(){
        let parent=target.parent().ok_or((400,"Invalid target".to_string()))?;
        let name=fmeta::new_document(root,parent,"",target.file_name().unwrap().to_str().unwrap(),&mut value)?;
        file=if let Some((folder,_))=file.rsplit_once('/') {format!("{folder}/{name}")}else{name};
        target=checked_program_document(root,&file,false)?;
    }
    let value=&value;
    let contents = pretty_json_with_newline(value).map_err(|message| (400, message))?;
    atomic_write(&target, contents.as_bytes(), false).map_err(|message| {
        (if message.contains("already exists") { 409 } else { 500 }, message)
    })?;
    Ok(json!({ "file": file, "contentHash": canonical_json_hash(value).map_err(|message| (500, message))?, "created": true }))
}

fn valid_sha256_text(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn valid_json_filename(value: &str) -> bool {
    if value == ".metadata.task" { return true; }
    value.len() >= 6 && value.len() <= 200 && (value.to_ascii_lowercase().ends_with(".json") || fmeta::stem(&value).is_some())
        && !value.starts_with([' ', '.'])
        && !value.chars().any(|character| character.is_control() || "<>:\"/\\|?*".contains(character))
}

fn checked_program_document(root: &Path, value: &str, must_exist: bool) -> Result<PathBuf, (u16, String)> {
    let components = value.split('/').collect::<Vec<_>>();
    if components.is_empty() || components.iter().any(|part| part.is_empty() || *part == "." || *part == ".."
        || part.chars().any(|character| character.is_control() || "<>:\"\\|?*".contains(character)))
        || components[0].eq_ignore_ascii_case(".git") || components[0].eq_ignore_ascii_case(".server-control")
        || !valid_json_filename(components.last().unwrap_or(&"")) {
        return Err((400, "Choose a JSON file inside the FullMeta workspace.".into()));
    }
    let mut path = root.to_path_buf();
    for (index, component) in components.iter().enumerate() {
        path.push(component);
        match fs::symlink_metadata(&path) {
            Ok(info) if info.file_type().is_symlink() => return Err((400, "JSON documents cannot use symbolic links.".into())),
            Ok(info) if index + 1 < components.len() && !info.is_dir() => return Err((400, "Choose an existing folder inside FullMeta.".into())),
            Ok(info) if index + 1 == components.len() && must_exist && !info.is_file() => return Err((400, "The declaration must be a regular JSON file.".into())),
            Ok(_) if index + 1 == components.len() && !must_exist => return Err((409, "The selected JSON file already exists.".into())),
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound && index + 1 == components.len() && !must_exist => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Err((404, "The selected JSON file or containing folder does not exist.".into())),
            Err(error) => return Err((500, display_error(error))),
        }
    }
    Ok(path)
}

fn canonical_json_hash(value: &Value) -> Result<String, String> {
    let mut text = String::new();
    write_canonical_json(value, &mut text)?;
    Ok(sha256::hex_digest(text.as_bytes()))
}

fn write_canonical_json(value: &Value, output: &mut String) -> Result<(), String> {
    match value {
        Value::Null => output.push_str("null"),
        Value::Bool(value) => output.push_str(if *value { "true" } else { "false" }),
        Value::Number(value) => output.push_str(&javascript_number_string(value)?),
        Value::String(value) => output.push_str(&serde_json::to_string(value).map_err(display_error)?),
        Value::Array(values) => {
            output.push('[');
            for (index, value) in values.iter().enumerate() {
                if index > 0 { output.push(','); }
                write_canonical_json(value, output)?;
            }
            output.push(']');
        }
        Value::Object(values) => {
            output.push('{');
            for (index, (key, value)) in values.iter().enumerate() {
                if index > 0 { output.push(','); }
                output.push_str(&serde_json::to_string(key).map_err(display_error)?);
                output.push(':');
                write_canonical_json(value, output)?;
            }
            output.push('}');
        }
    }
    Ok(())
}

fn javascript_number_string(value: &serde_json::Number) -> Result<String, String> {
    const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;
    if let Some(integer) = value.as_i64().filter(|integer| integer.unsigned_abs() <= MAX_SAFE_INTEGER) {
        return Ok(integer.to_string());
    }
    if let Some(integer) = value.as_u64().filter(|integer| *integer <= MAX_SAFE_INTEGER) {
        return Ok(integer.to_string());
    }
    let number = value.as_f64().ok_or_else(|| "Could not serialize a JSON number.".to_string())?;
    if number == 0.0 { return Ok("0".into()); }
    let raw = number.to_string();
    let (negative, unsigned) = raw.strip_prefix('-').map_or((false, raw.as_str()), |value| (true, value));
    let (mantissa, exponent) = unsigned.split_once(['e', 'E']).map_or((unsigned, 0_i32), |(mantissa, exponent)| {
        (mantissa, exponent.parse::<i32>().unwrap_or(0))
    });
    let decimal_index = mantissa.find('.').unwrap_or(mantissa.len()) as i32;
    let mut digits = mantissa.chars().filter(|character| *character != '.').collect::<String>();
    let mut decimal_position = decimal_index + exponent;
    let leading_zeroes = digits.chars().take_while(|character| *character == '0').count();
    if leading_zeroes == digits.len() { return Ok("0".into()); }
    digits.drain(..leading_zeroes);
    decimal_position -= leading_zeroes as i32;
    while digits.ends_with('0') { digits.pop(); }
    let body = if decimal_position > 0 && decimal_position <= 21 {
        let position = decimal_position as usize;
        if position >= digits.len() {
            format!("{}{}", digits, "0".repeat(position - digits.len()))
        } else {
            format!("{}.{}", &digits[..position], &digits[position..])
        }
    } else if decimal_position <= 0 && decimal_position > -6 {
        format!("0.{}{}", "0".repeat((-decimal_position) as usize), digits)
    } else {
        let exponent = decimal_position - 1;
        let fraction = if digits.len() > 1 { format!(".{}", &digits[1..]) } else { String::new() };
        format!("{}{}e{}{}", &digits[..1], fraction, if exponent >= 0 { "+" } else { "" }, exponent)
    };
    Ok(if negative { format!("-{body}") } else { body })
}

fn pretty_json_with_newline(value: &Value) -> Result<String, String> {
    let mut output = serde_json::to_string_pretty(value).map_err(display_error)?;
    output.push('\n');
    Ok(output)
}

fn atomic_write(path: &Path, contents: &[u8], overwrite: bool) -> Result<(), String> {
    let parent = path.parent().ok_or("The destination file has no parent folder.")?;
    let temporary = parent.join(format!(".fullmeta-{}-{}.tmp", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos()));
    let mut file = OpenOptions::new().write(true).create_new(true).open(&temporary)
        .map_err(|error| format!("Could not create the temporary document: {error}"))?;
    if let Err(error) = file.write_all(contents).and_then(|()| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(&temporary);
        return Err(format!("Could not write the temporary document: {error}"));
    }
    drop(file);
    let outcome = if overwrite {
        replace_file(&temporary, path)
    } else {
        match fs::hard_link(&temporary, path) {
            Ok(()) => fs::remove_file(&temporary).map_err(display_error),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => Err("The selected JSON file already exists.".into()),
            Err(error) => Err(format!("Could not create the JSON document without replacing another file: {error}")),
        }
    };
    if outcome.is_err() { let _ = fs::remove_file(&temporary); }
    outcome
}

#[cfg(windows)]
fn replace_file(source: &Path, destination: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn MoveFileExW(existing: *const u16, new: *const u16, flags: u32) -> i32;
    }
    let existing = source.as_os_str().encode_wide().chain(Some(0)).collect::<Vec<_>>();
    let new = destination.as_os_str().encode_wide().chain(Some(0)).collect::<Vec<_>>();
    // MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH.
    let success = unsafe { MoveFileExW(existing.as_ptr(), new.as_ptr(), 0x1 | 0x8) };
    if success == 0 { return Err(format!("Could not replace the saved JSON document: {}", std::io::Error::last_os_error())); }
    Ok(())
}

#[cfg(not(windows))]
fn replace_file(source: &Path, destination: &Path) -> Result<(), String> {
    fs::rename(source, destination).map_err(|error| format!("Could not replace the saved JSON document: {error}"))
}

/// Dispatch generic workspace file operations selected by a model schema.
/// Application code prepares model JSON; this host validates paths and stores
/// or lists the declared files without interpreting application fields.
fn dispatch_schema_api_workspace(client: &mut TcpStream, root: &Path, request: &Request) -> Result<bool, String> {
    let query = request.target.split_once('?').map(|(_, query)| query).unwrap_or_default();
    let schema_relative = header(&request.headers, "x-fullmeta-model-schema")
        .map(percent_decode)
        .or_else(|| query_parameter(query, "schema"));
    let Some(schema_relative) = schema_relative else { return Ok(false) };
    let schema_path = match checked_workspace_file(root, &schema_relative, "model schema") {
        Ok(path) => path,
        Err(message) => { write_json(client, 400, json!({ "error": message }))?; return Ok(true); }
    };
    let active = match runtime_schema::load(root, &schema_path) {
        Ok(active) => active,
        Err(message) => { write_json(client, 400, json!({ "error": message }))?; return Ok(true); }
    };
    let schema = active.document;
    let route = request.target.split('?').next().unwrap_or(&request.target);
    let contracts = schema.pointer("/x-fullmeta-runtime/editorApi").and_then(Value::as_object);
    let path_contracts = contracts.into_iter().flat_map(|contracts| contracts.values()).filter(|contract| {
        contract.get("route").and_then(Value::as_str) == Some(route)
    }).collect::<Vec<_>>();
    let supported = path_contracts.iter().filter(|contract| {
        matches!(contract.get("handler").and_then(Value::as_str), Some(
            "kernel.workspace.project.create" | "kernel.workspace.project.delete"
            | "kernel.workspace.model.create" | "kernel.workspace.model.runs"
        ))
    }).copied().collect::<Vec<_>>();
    if supported.is_empty() { return Ok(false); }
    let contract = match supported.as_slice() {
        [contract] => *contract,
        _ => { write_json(client, 400, json!({ "error": "The active schema declares this workspace route more than once." }))?; return Ok(true); }
    };
    let mut allowed = match contract.get("method") {
        Some(Value::String(method)) => vec![method.clone()],
        Some(Value::Array(methods)) => methods.iter().filter_map(Value::as_str).map(str::to_string).collect(),
        _ => Vec::new(),
    };
    allowed.sort();
    if !allowed.iter().any(|method| method == &request.method) {
        write_json_with_allow(client, 405, &allowed, json!({ "error": format!("Use {} for {route}.", allowed.join(" or ")) }))?;
        return Ok(true);
    }
    let selected_application = header(&request.headers, "x-fullmeta-method-id")
        .map(str::to_string)
        .or_else(|| query_parameter(query, "application"));
    if let (Some(selected), Some(declared)) = (selected_application.as_deref(), schema.pointer("/properties/application/const").and_then(Value::as_str)) {
        if selected != declared {
            write_json(client, 400, json!({ "error": "The selected method does not match the active model schema." }))?;
            return Ok(true);
        }
    }
    if let Err(message) = check_local_origin(client, request) {
        write_json(client, 403, json!({ "error": message }))?;
        return Ok(true);
    }
    let input = if request.method == "GET" {
        Value::Object(serde_json::Map::new())
    } else {
        if request.body.len() > MAX_REGISTERED_API_REQUEST_BYTES {
            write_json(client, 413, json!({ "error": "The workspace operation request exceeds the 16 MiB limit." }))?;
            return Ok(true);
        }
        if !header(&request.headers, "content-type").is_some_and(|value| value.to_ascii_lowercase().starts_with("application/json")) {
            write_json(client, 415, json!({ "error": "The workspace operation expects an application/json request body." }))?;
            return Ok(true);
        }
        match serde_json::from_slice::<Value>(&request.body) {
            Ok(Value::Object(input)) => Value::Object(input),
            Ok(_) => { write_json(client, 400, json!({ "error": "The workspace operation request must be a JSON object." }))?; return Ok(true); }
            Err(error) => { write_json(client, 400, json!({ "error": format!("The workspace request is not valid JSON: {error}") }))?; return Ok(true); }
        }
    };
    let result = match contract.get("handler").and_then(Value::as_str).unwrap_or_default() {
        "kernel.workspace.project.create" => create_schema_project(root, &schema, &input),
        "kernel.workspace.project.delete" => delete_schema_project(root, &schema, &input),
        "kernel.workspace.model.create" => create_schema_model(root, &schema, &input),
        "kernel.workspace.model.runs" => list_schema_model_runs(root, &schema, &contract, &request.target),
        _ => unreachable!(),
    };
    match result {
        Ok((status, value)) => write_json(client, status, value)?,
        Err((status, message)) => write_json(client, status, json!({ "error": message }))?,
    }
    Ok(true)
}

fn workspace_storage_component(schema: &Value, key: &str) -> Result<String, (u16, String)> {
    if key=="projectRootFolder" && schema.pointer("/x-fullmeta-runtime/storage/projectRootFolder").and_then(Value::as_str)==Some("."){return Ok(".".into())}
    schema.pointer(&format!("/x-fullmeta-runtime/storage/{key}")).and_then(Value::as_str)
        .filter(|value| valid_storage_component(value))
        .map(str::to_string)
        .ok_or_else(|| (400, format!("The active schema does not declare a valid {key} storage location.")))
}

fn workspace_project_root(root: &Path, schema: &Value, create: bool) -> Result<(String, PathBuf), (u16, String)> {
    if schema.pointer("/x-fullmeta-runtime/storage/projectRootFolder").and_then(Value::as_str)==Some("."){return Ok((".".into(),root.to_owned()))}
    let folder = workspace_storage_component(schema, "projectRootFolder")?;
    let path = if create {
        create_workspace_directory(root, &folder, "task root").map_err(|message| (400, message))?
    } else {
        checked_existing_workspace_directory(root, &folder, "task root")?
    };
    Ok((folder, path))
}

fn checked_existing_workspace_directory(root: &Path, value: &str, description: &str) -> Result<PathBuf, (u16, String)> {
    let normalized = value.replace('\\', "/");
    let relative = validate_relative_file_path(&normalized, description).map_err(|message| (400, message))?;
    let mut current = root.to_path_buf();
    for component in relative.components() {
        let Component::Normal(name) = component else { continue };
        let part = name.to_string_lossy();
        if part.eq_ignore_ascii_case(".git") || part.eq_ignore_ascii_case(".server-control") {
            return Err((400, format!("The {description} cannot use a protected workspace directory.")));
        }
        current.push(name);
        let info = fs::symlink_metadata(&current).map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound { (404, format!("The {description} does not exist.")) }
            else { (500, format!("Could not inspect the {description}: {error}")) }
        })?;
        if info.file_type().is_symlink() || !info.is_dir() {
            return Err((400, format!("The {description} must use regular directories without symbolic links.")));
        }
    }
    let resolved = current.canonicalize().map_err(|error| (500, format!("Could not resolve the {description}: {error}")))?;
    if !resolved.starts_with(root) { return Err((400, format!("The {description} must stay inside FullMeta."))); }
    Ok(resolved)
}

fn valid_workspace_identifier(value: &str) -> bool {
    let mut characters = value.chars();
    characters.next().is_some_and(|first| first.is_ascii_alphabetic())
        && characters.all(|character| character.is_ascii_alphanumeric() || character == '_')
        && value.len() <= 64
}

fn validate_workspace_model(schema: &Value, model: &Value, expected_id: &str) -> Result<(), (u16, String)> {
    if !model.is_object() || !model.get("modelFormat").and_then(Value::as_str).is_some_and(|value| !value.trim().is_empty()) {
        return Err((400, "The method package must provide a model JSON document.".into()));
    }
    let metadata = model.get("metadata").and_then(Value::as_object)
        .ok_or_else(|| (400, "The model JSON must contain metadata.".into()))?;
    let model_id = metadata.get("id").and_then(Value::as_str)
        .filter(|value| valid_workspace_identifier(value))
        .ok_or_else(|| (400, "The model JSON must contain a valid metadata ID.".into()))?;
    if model_id != expected_id {
        return Err((400, "The model JSON metadata ID must match the requested ID.".into()));
    }
    if let Some(application) = schema.pointer("/properties/application/const").and_then(Value::as_str) {
        if model.get("application").and_then(Value::as_str) != Some(application) {
            return Err((400, "The model JSON method does not match the selected schema.".into()));
        }
    }
    Ok(())
}

fn model_application_matches(model: &Value, application: Option<&str>) -> bool {
    let Some(application) = application else { return false };
    model.get("application").and_then(Value::as_str) == Some(application)
}

fn project_model_file_name(directory: &Path, base_name: &str) -> Result<String, (u16, String)> {
    if !valid_json_filename(base_name) { return Err((400, "The active schema declares an invalid default model filename.".into())); }
    let stem = &base_name[..base_name.len() - 5];
    for index in 1..=100_000usize {
        let name = if index == 1 { base_name.to_string() } else { format!("{stem}_{index}.json") };
        match fs::symlink_metadata(directory.join(&name)) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(name),
            Ok(_) => continue,
            Err(error) => return Err((500, format!("Could not inspect a project model filename: {error}"))),
        }
    }
    Err((409, "No available model filename remains in this task.".into()))
}

fn create_schema_project(root: &Path, schema: &Value, input: &Value) -> Result<(u16, Value), (u16, String)> {
    let project_id = input.get("projectId").and_then(Value::as_str).map(str::trim)
        .filter(|id| valid_workspace_identifier(id))
        .ok_or_else(|| (400, "Choose a task ID that starts with a letter and contains only letters, numbers, or underscores.".into()))?;
    let model = input.get("model").ok_or_else(|| (400, "The method package must provide the initial model JSON.".into()))?.clone();
    validate_workspace_model(schema, &model, project_id)?;
    let project_root_name = workspace_storage_component(schema, "projectRootFolder")?;
    let base_model_file = workspace_storage_component(schema, "modelFile")?;
    let mut reserved = HashSet::new();
    for key in ["runsDirectory", "resultsDirectory"] {
        reserved.insert(workspace_storage_component(schema, key)?.to_ascii_lowercase());
    }
    if let Some(names) = schema.pointer("/x-fullmeta-runtime/storage/reservedDirectories").and_then(Value::as_array) {
        for name in names.iter().filter_map(Value::as_str) {
            if !valid_storage_component(name) { return Err((400, "The active schema contains an invalid reserved directory name.".into())); }
            reserved.insert(name.to_ascii_lowercase());
        }
    }
    if reserved.contains(&project_id.to_ascii_lowercase()) {
        return Err((400, "That task ID is reserved for generated task data.".into()));
    }
    let (_,projects_root) = workspace_project_root(root,schema,true)?;
    let mut matches = Vec::new();
    for entry in fs::read_dir(&projects_root).map_err(|error| (500, format!("Could not list the project root: {error}")))? {
        let entry = entry.map_err(|error| (500, format!("Could not inspect the project root: {error}")))?;
        if entry.file_name().to_string_lossy().eq_ignore_ascii_case(project_id) {
            matches.push(entry.path());
        }
    }
    if matches.len() > 1 { return Err((409, format!("More than one project folder matches {project_id}."))); }
    let (project_directory, created_project) = if let Some(path) = matches.pop() {
        let info = fs::symlink_metadata(&path).map_err(|error| (500, format!("Could not inspect the project folder: {error}")))?;
        if info.file_type().is_symlink() || !info.is_dir() { return Err((409, "The matching task path is not a regular folder.".into())); }
        (path.canonicalize().map_err(|error| (500, format!("Could not resolve the project folder: {error}")))?, false)
    } else {
        let path = projects_root.join(project_id);
        fs::create_dir(&path).map_err(|error| {
            if error.kind() == std::io::ErrorKind::AlreadyExists { (409, format!("A project folder named {project_id:?} already exists.")) }
            else { (500, format!("Could not create the project folder: {error}")) }
        })?;
        (path.canonicalize().map_err(|error| (500, format!("Could not resolve the new project folder: {error}")))?, true)
    };
    let result = (|| {
        if project_directory.parent() != Some(projects_root.as_path()) {
            return Err((400, "The task folder must remain directly inside its declared task root.".into()));
        }
        let _run_lock = ProjectRunLock::acquire(&project_directory).map_err(|message| (409, message))?;
        let active_application = schema.pointer("/properties/application/const").and_then(Value::as_str);
        for entry in fs::read_dir(&project_directory).map_err(|error| (500, format!("Could not inspect the project folder: {error}")))? {
            let entry = entry.map_err(|error| (500, format!("Could not inspect a project file: {error}")))?;
            if !entry.file_name().to_string_lossy().to_ascii_lowercase().ends_with(".json") { continue; }
            let info = fs::symlink_metadata(entry.path()).map_err(|error| (500, format!("Could not inspect a project JSON file: {error}")))?;
            if info.file_type().is_symlink() { return Err((409, "Task JSON documents cannot be symbolic links.".into())); }
            if !info.is_file() { continue; }
            let bytes = fs::read(entry.path()).map_err(|error| (409, format!("Could not check the application in {}: {error}", entry.file_name().to_string_lossy())))?;
            let Ok(existing) = serde_json::from_slice::<Value>(&bytes) else { continue };
            if model_application_matches(&existing, active_application) {
                return Err((409, "This method already has a model in the selected task folder.".into()));
            }
        }
        let file = project_model_file_name(&project_directory, &base_model_file)?;
        let mut model=model.clone();
        let file=fmeta::new_document(root,&project_directory,active_application.unwrap_or(""),&file,&mut model)?;
        let contents = pretty_json_with_newline(&model).map_err(|message| (400, message))?;
        atomic_write(&project_directory.join(&file), contents.as_bytes(), false).map_err(|message| {
            (if message.contains("already exists") { 409 } else { 500 }, message)
        })?;
        let actual_id = project_directory.file_name().and_then(|name| name.to_str()).unwrap_or(project_id);
        let folder = crate::layout::child(&project_root_name,&actual_id);
        let name = model.pointer("/metadata/name").and_then(Value::as_str).unwrap_or(actual_id);
        Ok((201, json!({
            "id": actual_id,
            "name": name,
            "folder": folder,
            "file": file,
            "createdProject": created_project,
            "reusedProject": !created_project,
            "profileId": input.get("profileId"),
            "draft": false,
            "promotable": false
        })))
    })();
    if result.is_err() && created_project { let _ = fs::remove_dir(&project_directory); }
    result
}

fn create_schema_model(root: &Path, schema: &Value, input: &Value) -> Result<(u16, Value), (u16, String)> {
    let model_id = input.get("modelId").and_then(Value::as_str).map(str::trim)
        .filter(|id| valid_workspace_identifier(id))
        .ok_or_else(|| (400, "Choose a valid model ID.".into()))?;
    let model = input.get("model").ok_or_else(|| (400, "The method package must provide model JSON.".into()))?;
    validate_workspace_model(schema, model, model_id)?;
    let project_root = workspace_storage_component(schema, "projectRootFolder")?;
    let folder = input.get("folder").and_then(Value::as_str).map(str::trim)
        .filter(|folder| !folder.is_empty())
        .ok_or_else(|| (400, "Choose a folder inside the declared task root.".into()))?;
    let normalized_folder = folder.replace('\\', "/").trim_matches('/').to_string();
    let parts = normalized_folder.split('/').collect::<Vec<_>>();
    if !(normalized_folder=="." && project_root==".") && ((project_root!="." && parts.first().is_none_or(|part| !part.eq_ignore_ascii_case(&project_root)))
        || parts.iter().any(|part| !valid_storage_component(part) || part.starts_with('.'))) {
        return Err((400, "Choose a folder under the declared task root.".into()));
    }
    let directory = if normalized_folder=="."{root.to_owned()}else{checked_existing_workspace_directory(root, &normalized_folder, "model folder")?};
    let _run_lock = ProjectRunLock::acquire(&directory).map_err(|message| (409, message))?;
    let filename = input.get("file").and_then(Value::as_str).map(str::trim)
        .filter(|filename| valid_json_filename(filename))
        .ok_or_else(|| (400, "Choose a valid model JSON filename.".into()))?;
    let mut model=model.clone();
    let app=model["application"].as_str().unwrap_or("").to_string();
    let filename=fmeta::new_document(root,&directory,&app,filename,&mut model)?;
    let model=&model;
    let target = directory.join(&filename);
    match fs::symlink_metadata(&target) {
        Ok(_) => return Err((409, format!("{filename} already exists in {normalized_folder}. Choose another filename."))),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err((500, format!("Could not inspect the model destination: {error}"))),
    }
    let contents = pretty_json_with_newline(model).map_err(|message| (400, message))?;
    atomic_write(&target, contents.as_bytes(), false).map_err(|message| {
        (if message.contains("already exists") { 409 } else { 500 }, message)
    })?;
    Ok((201, json!({ "folder": normalized_folder, "file": filename, "modelId": model_id })))
}

fn delete_schema_project(root: &Path, schema: &Value, input: &Value) -> Result<(u16, Value), (u16, String)> {
    let (project_root_name, projects_root) = workspace_project_root(root, schema, false)?;
    let requested_folder = if let Some(folder) = input.get("folder").and_then(Value::as_str) {
        let parts: Vec<_> = folder.split('/').collect();
        if (project_root_name!="." && (parts.len()<2 || parts[0]!=project_root_name)) || parts.iter().any(|part| !valid_storage_component(part) || part.starts_with('.')) {
            return Err((400, "Choose a task folder inside the task root.".into()));
        }
        folder.to_string()
    } else {
        let id = input.get("id").and_then(Value::as_str).map(str::trim)
            .filter(|id| valid_storage_component(id) && !id.starts_with('.'))
            .ok_or_else(|| (400, "Choose a valid task ID.".into()))?;
        crate::layout::child(&project_root_name,id)
    };
    let id = requested_folder.rsplit('/').next().unwrap();
    let parent_folder = requested_folder.rsplit_once('/').map_or(".",|v|v.0);
    let parent = if parent_folder=="." {root.to_owned()} else {checked_existing_workspace_directory(root, parent_folder, "task parent folder")?};
    if !parent.starts_with(&projects_root) { return Err((400, "The task folder must stay inside its declared task root.".into())); }
    let mut matches = Vec::new();
    for entry in fs::read_dir(&parent).map_err(|error| (500, format!("Could not list the project parent folder: {error}")))? {
        let entry = entry.map_err(|error| (500, format!("Could not inspect the project parent folder: {error}")))?;
        if entry.file_name().to_string_lossy().eq_ignore_ascii_case(id) { matches.push(entry.path()); }
    }
    if matches.len() > 1 { return Err((409, format!("More than one project folder matches {id}."))); }
    let path = matches.pop().ok_or_else(|| (404, format!("{project_root_name}/{id} is not a project folder.")))?;
    let info = fs::symlink_metadata(&path).map_err(|error| (404, format!("Could not inspect the project folder: {error}")))?;
    if info.file_type().is_symlink() || !info.is_dir() { return Err((400, "The task path is not a regular folder.".into())); }
    let directory = path.canonicalize().map_err(|error| (500, format!("Could not resolve the project folder: {error}")))?;
    if directory.parent() != Some(parent.as_path()) { return Err((400, "The task folder must stay inside its declared task root.".into())); }
    let mut is_project = false;
    for entry in fs::read_dir(&directory).map_err(|error| (500, format!("Could not inspect the project folder: {error}")))? {
        let entry = entry.map_err(|error| (500, format!("Could not inspect a project file: {error}")))?;
        if !entry.file_name().to_string_lossy().to_ascii_lowercase().ends_with(".json") { continue; }
        let file_info = fs::symlink_metadata(entry.path()).map_err(|error| (500, format!("Could not inspect a project JSON file: {error}")))?;
        if file_info.file_type().is_symlink() || !file_info.is_file() { continue; }
        let Ok(value) = fs::read(entry.path()).map_err(display_error).and_then(|bytes| serde_json::from_slice::<Value>(&bytes).map_err(display_error)) else { continue };
        let model_project = value.get("modelFormat").and_then(Value::as_str).is_some_and(|format| !format.is_empty())
            && value.get("metadata").is_some_and(Value::is_object);
        let schema_project = value.get("application").and_then(Value::as_str).is_some_and(|id| !id.trim().is_empty())
            && value.get("x-fullmeta-schema").and_then(Value::as_str).is_some_and(|schema| schema.ends_with(".json"));
        if model_project || schema_project {
            is_project = true;
            break;
        }
    }
    if !is_project { return Err((404, format!("{requested_folder} is not a FullMeta project folder."))); }
    let mut run_lock = ProjectRunLock::acquire(&directory).map_err(|message| (409, message))?;
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos();
    let tombstone = parent.join(format!(".fullmeta-deleting-{}-{nonce}", std::process::id()));
    fs::rename(&directory, &tombstone).map_err(|error| (409, format!("Could not safely claim the project folder for deletion: {error}")))?;
    run_lock.path = tombstone.join(".fullmeta-run.lock");
    drop(run_lock);
    if let Err(error) = fs::remove_dir_all(&tombstone) {
        let _ = fs::rename(&tombstone, &directory);
        return Err((500, format!("Could not remove the project folder: {error}")));
    }
    let actual_id = directory.file_name().and_then(|name| name.to_str()).unwrap_or(id);
    Ok((200, json!({ "id": actual_id, "folder": format!("{parent_folder}/{actual_id}"), "deleted": true })))
}

fn list_schema_model_runs(root: &Path, schema: &Value, contract: &Value, target: &str) -> Result<(u16, Value), (u16, String)> {
    let query = target.split_once('?').map(|(_, query)| query).unwrap_or_default();
    let folder = query_parameter(query, "folder").ok_or_else(|| (400, "A task folder is required.".into()))?;
    let root_folder = workspace_storage_component(schema, "projectRootFolder")?;
    let normalized = folder.replace('\\', "/").trim_matches('/').to_string();
    let parts = normalized.split('/').collect::<Vec<_>>();
    if !(normalized=="." && root_folder==".") && ((root_folder!="." && parts.first().is_none_or(|part| !part.eq_ignore_ascii_case(&root_folder)))
        || parts.iter().enumerate().any(|(i,part)| {
            if valid_storage_component(part){return false}
            let Some(id)=part.strip_prefix('.') else{return true};
            if !valid_model_application(id) || parts.get(i+1)!=Some(&"examples"){return true}
            packages::entry(root,&parts[..i].join("/"),id).is_none()
        })) {
        return Err((400, "Choose a folder under the declared task root.".into()));
    }
    let directory = if normalized=="."{root.to_owned()}else{checked_existing_workspace_directory(root, &normalized, "model folder")?};
    let runs_name = workspace_storage_component(schema, "runsDirectory")?;
    let runs_path = directory.join(&runs_name);
    let runs_info = match fs::symlink_metadata(&runs_path) {
        Ok(info) => info,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok((200, json!({ "folder": normalized, "runs": [] }))),
        Err(error) => return Err((500, format!("Could not inspect run history: {error}"))),
    };
    if runs_info.file_type().is_symlink() || !runs_info.is_dir() {
        return Err((409, "The declared run-history path is not a regular directory.".into()));
    }
    let runs_path = runs_path.canonicalize().map_err(|error| (500, format!("Could not resolve run history: {error}")))?;
    if runs_path.parent() != Some(directory.as_path()) { return Err((400, "Run history must remain directly beside the model files.".into())); }
    let projection = contract.get("recordProjection").and_then(Value::as_object);
    let sort_pointer = contract.get("sortBy").and_then(Value::as_str);
    let descending = contract.get("sortDescending").and_then(Value::as_bool).unwrap_or(false);
    let mut records = Vec::new();
    for entry in fs::read_dir(&runs_path).map_err(|error| (500, format!("Could not list run history: {error}")))? {
        let entry = entry.map_err(|error| (500, format!("Could not inspect run history: {error}")))?;
        let info = entry.file_type().map_err(|error| (500, format!("Could not inspect a run-history entry: {error}")))?;
        if !info.is_dir() || info.is_symlink() { continue; }
        let manifest_path = entry.path().join("run.json");
        let manifest_info = match fs::symlink_metadata(&manifest_path) {
            Ok(info) if info.is_file() && !info.file_type().is_symlink() => info,
            _ => continue,
        };
        let _ = manifest_info;
        let Ok(bytes) = fs::read(&manifest_path) else { continue };
        let Ok(record) = serde_json::from_slice::<Value>(&bytes) else { continue };
        let sort_value = sort_pointer.and_then(|pointer| record.pointer(pointer))
            .map(|value| value.as_str().map(str::to_string).unwrap_or_else(|| value.to_string())).unwrap_or_default();
        let run_id = entry.file_name().to_string_lossy().to_string();
        let projected = if let Some(projection) = projection {
            let mut output = serde_json::Map::new();
            for (key, source) in projection {
                if source.as_str() == Some("$directoryName") { output.insert(key.clone(), json!(run_id)); }
                else if let Some(value) = source.as_str().and_then(|pointer| record.pointer(pointer)) { output.insert(key.clone(), value.clone()); }
            }
            Value::Object(output)
        } else {
            let mut output = record.as_object().cloned().unwrap_or_default();
            output.insert("runId".into(), json!(run_id));
            Value::Object(output)
        };
        records.push((sort_value, projected));
    }
    records.sort_by(|left, right| if descending { right.0.cmp(&left.0) } else { left.0.cmp(&right.0) });
    Ok((200, json!({ "folder": normalized, "runs": records.into_iter().map(|(_, record)| record).collect::<Vec<_>>() })))
}

/// Execute a schema-declared generic storage API operation without forwarding
/// the application route to the compatibility worker.
fn dispatch_schema_api_storage(
    client: &mut TcpStream,
    root: &Path,
    request: &Request,
    processes: &CommandProcesses,
) -> Result<bool, String> {
    let Some(schema_header) = header(&request.headers, "x-fullmeta-model-schema") else { return Ok(false) };
    let schema_relative = percent_decode(schema_header);
    let schema_path = match checked_workspace_file(root, &schema_relative, "model schema") {
        Ok(path) => path,
        Err(message) => return { write_json(client, 400, json!({ "error": message }))?; Ok(true) },
    };
    let active = match runtime_schema::load(root, &schema_path) {
        Ok(active) => active,
        Err(message) => return { write_json(client, 400, json!({ "error": message }))?; Ok(true) },
    };
    let schema = active.document;
    let route = request.target.split('?').next().unwrap_or(&request.target);
    let contracts = schema.pointer("/x-fullmeta-runtime/editorApi").and_then(Value::as_object);
    let matches = contracts.into_iter().flat_map(|contracts| contracts.values()).filter(|contract| {
        contract.get("route").and_then(Value::as_str) == Some(route)
            && match contract.get("method") {
                Some(Value::String(method)) => method == &request.method,
                Some(Value::Array(methods)) => methods.iter().any(|method| method.as_str() == Some(&request.method)),
                None if contract.get("operationContract").is_some() => request.method == "POST",
                _ => false,
            }
    }).collect::<Vec<_>>();
    let contract = match matches.as_slice() {
        [] => return Ok(false),
        [contract] => *contract,
        _ => {
            write_json(client, 400, json!({ "error": "The active schema declares this route and method more than once." }))?;
            return Ok(true);
        }
    };
    let Some(schema_operation) = contract.get("schemaOperation") else { return Ok(false) };
    if contract.get("operationContract").is_some(){write_json(client,400,native_contract::error("OPERATION_BINDING_CONFLICT","A native operation cannot also select a storage schemaOperation.","binding"))?;return Ok(true)}
    let Some(operation) = schema_operation.as_str()
        .filter(|operation| !operation.is_empty() && operation.len() <= 128 && !operation.contains('\0')) else {
            write_json(client, 400, json!({ "error": "The schema-declared storage route has an invalid operation identifier." }))?;
            return Ok(true);
        };
    if let Err(message) = check_local_origin(client, request) {
        write_json(client, 403, json!({ "error": message }))?;
        return Ok(true);
    }
    if !header(&request.headers, "content-type").is_some_and(|value| value.to_ascii_lowercase().starts_with("application/json")) {
        write_json(client, 415, json!({ "error": "The schema-declared storage operation expects an application/json request body." }))?;
        return Ok(true);
    }
    let input: Value = match serde_json::from_slice(&request.body) {
        Ok(Value::Object(input)) => Value::Object(input),
        Ok(_) => {
            write_json(client, 400, json!({ "error": "The schema-declared storage operation expects a JSON object request body." }))?;
            return Ok(true);
        }
        Err(error) => {
            write_json(client, 400, json!({ "error": format!("The storage request body is not valid JSON: {error}") }))?;
            return Ok(true);
        }
    };
    let Some(operation_id) = input.get("operationId").and_then(Value::as_str)
        .filter(|id| valid_operation_id(id)) else {
            write_json(client, 400, json!({ "error": "The storage request must include a valid operation ID." }))?;
            return Ok(true);
        };
    let body = serde_json::to_vec(&json!({ "operation": operation, "operationId": operation_id })).map_err(display_error)?;
    let operation_request = Request {
        method: request.method.clone(),
        target: request.target.clone(),
        headers: request.headers.clone(),
        body,
    };
    remove_schema_selected_directories(client, root, operation_request, processes)?;
    Ok(true)
}

/// Serve an API contract directly when the active schema delegates it to a
/// registered JSON-over-stdio program. The Kernel knows only the route,
/// program registry and transport protocol; application behavior stays in the
/// registered application executable.
fn dispatch_schema_api_program(client: &mut TcpStream, root: &Path, request: &Request, processes: &CommandProcesses) -> Result<bool, String> {
    let query = request.target.split_once('?').map(|(_, query)| query).unwrap_or_default();
    let schema_relative = header(&request.headers, "x-fullmeta-model-schema")
        .map(percent_decode)
        .or_else(|| query_parameter(query, "schema"));
    let Some(schema_relative) = schema_relative else { return Ok(false) };
    let schema_path = match checked_workspace_file(root, &schema_relative, "model schema") {
        Ok(path) => path,
        Err(message) => return { write_json(client, 400, json!({ "error": message }))?; Ok(true) },
    };
    let active = match runtime_schema::load(root, &schema_path) {
        Ok(active) => active,
        Err(message) => return { write_json(client, 400, json!({ "error": message }))?; Ok(true) },
    };
    let schema = active.document;
    let route = request.target.split('?').next().unwrap_or(&request.target);
    let contracts = schema.pointer("/x-fullmeta-runtime/editorApi").and_then(Value::as_object);
    let matches = contracts.into_iter().flat_map(|contracts| contracts.values()).filter(|contract| {
        contract.get("route").and_then(Value::as_str) == Some(route)
            && match contract.get("method") {
                Some(Value::String(method)) => method == &request.method,
                Some(Value::Array(methods)) => methods.iter().any(|method| method.as_str() == Some(&request.method)),
                None if contract.get("operationContract").is_some() => request.method == "POST",
                _ => false,
            }
    }).collect::<Vec<_>>();
    let contract = match matches.as_slice() {
        [] => return Ok(false),
        [contract] => *contract,
        _ => {
            write_json(client, 400, json!({ "error": "The active schema declares this route and method more than once." }))?;
            return Ok(true);
        }
    };
    let registry = if contract.get("operationContract").is_some() { match native_contract::load_registry(&active.registry_origin,&schema) {
        Ok(registry)=>registry, Err(message)=>{write_json(client,400,native_contract::error("OPERATION_REGISTRY_INVALID",message,"binding"))?;return Ok(true)}
    }} else {None};
    let (normalized_contract, bound_operation) = match native_contract::normalize(contract,registry.as_ref()) {
        Ok(value) => value,
        Err(error) => {write_json(client,400,error)?;return Ok(true)},
    };
    let contract=&normalized_contract;
    let Some(invocation) = contract.get("externalProgram") else { return Ok(false) };
    let Some(protocol) = invocation.get("protocol").and_then(Value::as_str) else { return Ok(false) };
    if protocol == "ndjson-stdio" {
        return dispatch_schema_api_ndjson(client, root, request, processes, &schema_path, &schema, contract, invocation,bound_operation.as_ref());
    }
    if protocol != "json-stdio" {
        write_json(client, 501, json!({ "error": "The active API contract declares an unsupported external-program protocol." }))?;
        return Ok(true);
    }
    if let Err(message) = check_local_origin(client, request) {
        write_json(client, 403, json!({ "error": message }))?;
        return Ok(true);
    }
    if request.body.len() > MAX_REGISTERED_API_REQUEST_BYTES {
        write_json(client, 413, json!({ "error": "The registered API request body exceeds the 16 MiB limit." }))?;
        return Ok(true);
    }
    if !header(&request.headers, "content-type").is_some_and(|value| value.to_ascii_lowercase().starts_with("application/json")) {
        write_json(client, 415, json!({ "error": "The registered API program expects an application/json request body." }))?;
        return Ok(true);
    }
    let input: Value = match serde_json::from_slice(&request.body) {
        Ok(Value::Object(input)) => Value::Object(input),
        Ok(_) => {
            write_json(client, 400, json!({ "error": "The registered API program expects a JSON object request body." }))?;
            return Ok(true);
        }
        Err(error) => {
            write_json(client, 400, json!({ "error": format!("The API request body is not valid JSON: {error}") }))?;
            return Ok(true);
        }
    };
    if let Some(operation)=bound_operation.as_ref(){
        if header(&request.headers,"x-fullmeta-operation-contract-digest").is_some_and(|digest|operation.identity["digest"].as_str()!=Some(digest)){write_json(client,409,native_contract::error("OPERATION_CONTRACT_DIGEST_MISMATCH","The frontend and Kernel operation contract digests differ.","contract"))?;return Ok(true)}
        if let Err(error)=operation.input(&input){write_json(client,400,error)?;return Ok(true)}
    }
    let stdin_text = serde_json::to_string(&input).map_err(display_error)?;
    let registry_id = match invocation.get("registryId").and_then(Value::as_str) {
        Some(id) => id,
        None => {
            write_json(client, 400, json!({ "error": "The API contract does not name its registered program." }))?;
            return Ok(true);
        }
    };
    let entry = match invocation.get("entry").and_then(Value::as_str) {
        Some(entry) => entry,
        None => {
            write_json(client, 400, json!({ "error": "The JSON API protocol requires one registered program entry." }))?;
            return Ok(true);
        }
    };
    let command_input = json!({ "registryId": registry_id, "entry": entry, "args": [], "cwd": ".", "stdin": stdin_text });
    let (selected_schema, program_origin, executable, entry, arguments, working_directory, _, stdin_contents, _) =
        match command_request(root, request, &command_input) {
            Ok(command) => command,
            Err(message) => {
                write_json(client, 400, json!({ "error": message }))?;
                return Ok(true);
            }
        };
    if selected_schema != schema_path {
        write_json(client, 400, json!({ "error": "The selected schema changed while resolving the API contract." }))?;
        return Ok(true);
    }
    let document_value = header(&request.headers, "x-fullmeta-document")
        .map(percent_decode);
    let document_path = match document_value {
        Some(value) => match checked_workspace_file(root, &value, "opened document") {
            Ok(path) => Some(path),
            Err(message) => {
                write_json(client, 400, json!({ "error": message }))?;
                return Ok(true);
            }
        },
        None => None,
    };
    if let Some(operation)=bound_operation.as_ref(){if let Err(error)=operation.verify_program(&executable,&working_directory){write_json(client,409,error)?;return Ok(true)}}
    let mut command = Command::new(executable);
    command.arg(entry).args(arguments).current_dir(&working_directory)
        .env("FULLMETA_ROOT", root)
        .env("FULLMETA_MODEL_SCHEMA_FILE", &schema_path)
        .env("FULLMETA_SCHEMA_ORIGIN", &program_origin)
        .stdin(if stdin_contents.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped()).stderr(Stdio::piped());
    if let Some(operation)=bound_operation.as_ref(){command.env("FULLMETA_OPERATION_CONTRACT",operation.identity.to_string());}
    if let Some(id)=header(&request.headers,"x-fullmeta-operation-id"){command.env("FULLMETA_OPERATION_ID",id);}
    if let Some(runs_directory) = schema.pointer("/x-fullmeta-runtime/storage/runsDirectory").and_then(Value::as_str) {
        command.env("FULLMETA_STORAGE_RUNS_DIRECTORY", runs_directory);
    }
    if let Some(path) = document_path { command.env("FULLMETA_DOCUMENT", path); }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => {
            write_json(client, 503, json!({ "error": format!("Could not start the registered API program: {error}") }))?;
            return Ok(true);
        }
    };
    let input_result = match (child.stdin.take(), stdin_contents) {
        (Some(mut stdin), Some(contents)) => stdin.write_all(&contents),
        (None, Some(_)) => Err(std::io::Error::other("The registered API program has no standard-input pipe.")),
        _ => Ok(()),
    };
    let output = child.wait_with_output().map_err(display_error)?;
    if let Err(error) = input_result {
        write_json(client, 500, json!({ "error": format!("Could not send the API request to its registered program: {error}") }))?;
        return Ok(true);
    }
    if !output.status.success() {
        let diagnostic = String::from_utf8_lossy(&output.stderr).trim().to_string();
        if bound_operation.is_some(){
            let error=serde_json::from_slice::<Value>(&output.stdout).ok().or_else(||serde_json::from_str::<Value>(&diagnostic).ok()).filter(|value|value.get("diagnostics").is_some()&&value.get("error").is_some())
                .unwrap_or_else(||native_contract::error("OPERATION_FAILED",if diagnostic.is_empty(){"The registered native operation failed."}else{&diagnostic},"execution"));
            write_json(client,422,error)?;return Ok(true)
        }
        write_json(client, 422, json!({ "error": if diagnostic.is_empty() { "The registered API program failed.".to_string() } else { diagnostic } }))?;
        return Ok(true);
    }
    if output.stdout.len() > 4 * 1024 * 1024 {
        write_json(client, 502, json!({ "error": "The registered API program returned more than the 4 MiB JSON response limit." }))?;
        return Ok(true);
    }
    let mut response: Value = match serde_json::from_slice(&output.stdout) {
        Ok(value) => value,
        Err(error) => {
            let diagnostic = String::from_utf8_lossy(&output.stderr).trim().to_string();
            write_json(client, 502, json!({ "error": format!("The registered API program did not return valid JSON: {error}. {}", diagnostic) }))?;
            return Ok(true);
        }
    };
    if let Some(operation)=bound_operation.as_ref(){
        if let Err(error)=operation.result(&response).and_then(|_|operation.artifacts(&response,&working_directory,"result")){write_json(client,502,error)?;return Ok(true)}
        response["operationContract"]=operation.identity.clone();
    }
    write_json(client, 200, response)?;
    Ok(true)
}

/// Run a schema-registered program whose stdout is a newline-delimited JSON
/// event stream. The Kernel owns the HTTP transport, process lifecycle and
/// cancellation registry; event meaning and model behavior stay with the
/// registered application program.
fn dispatch_schema_api_ndjson(
    client: &mut TcpStream,
    root: &Path,
    request: &Request,
    processes: &CommandProcesses,
    schema_path: &Path,
    schema: &Value,
    contract: &Value,
    invocation: &Value,
    bound_operation: Option<&native_contract::BoundOperation>,
) -> Result<bool, String> {
    if let Err(message) = check_local_origin(client, request) {
        write_json(client, 403, json!({ "error": message }))?;
        return Ok(true);
    }
    if request.body.len() > MAX_NDJSON_API_REQUEST_BYTES {
        write_json(client, 413, json!({ "error": "The registered streaming API request body exceeds the 8 MiB limit." }))?;
        return Ok(true);
    }
    if !header(&request.headers, "content-type").is_some_and(|value| value.to_ascii_lowercase().starts_with("application/json")) {
        write_json(client, 415, json!({ "error": "The registered streaming API program expects an application/json request body." }))?;
        return Ok(true);
    }
    let input: Value = match serde_json::from_slice(&request.body) {
        Ok(Value::Object(input)) => Value::Object(input),
        Ok(_) => {
            write_json(client, 400, json!({ "error": "The registered streaming API program expects a JSON object request body." }))?;
            return Ok(true);
        }
        Err(error) => {
            write_json(client, 400, json!({ "error": format!("The streaming API request body is not valid JSON: {error}") }))?;
            return Ok(true);
        }
    };
    if let Some(operation)=bound_operation{
        if header(&request.headers,"x-fullmeta-operation-contract-digest").is_some_and(|digest|operation.identity["digest"].as_str()!=Some(digest)){write_json(client,409,native_contract::error("OPERATION_CONTRACT_DIGEST_MISMATCH","The frontend and Kernel operation contract digests differ.","contract"))?;return Ok(true)}
        if let Err(error)=operation.input(&input){write_json(client,400,error)?;return Ok(true)}
    }
    let registry_id = match invocation.get("registryId").and_then(Value::as_str) {
        Some(id) => id,
        None => {
            write_json(client, 400, json!({ "error": "The streaming API contract does not name its registered program." }))?;
            return Ok(true);
        }
    };
    let entry = match invocation.get("entry").and_then(Value::as_str) {
        Some(entry) => entry,
        None => {
            write_json(client, 400, json!({ "error": "The NDJSON API protocol requires one registered program entry." }))?;
            return Ok(true);
        }
    };
    let operation_id = header(&request.headers, "x-fullmeta-operation-id").map(str::to_string);
    if let Some(id) = operation_id.as_deref() {
        if !valid_operation_id(id) {
            write_json(client, 400, json!({ "error": "The operation ID is invalid." }))?;
            return Ok(true);
        }
    }
    let command_input = json!({
        "registryId": registry_id,
        "entry": entry,
        "args": [],
        "cwd": ".",
        "stdin": String::from_utf8_lossy(&request.body).into_owned(),
        "operationId": operation_id,
    });
    let (selected_schema, program_origin, executable, entry, arguments, working_directory, _, stdin_contents, _) =
        match command_request(root, request, &command_input) {
            Ok(command) => command,
            Err(message) => {
                write_json(client, 400, json!({ "error": message }))?;
                return Ok(true);
            }
        };
    if selected_schema != schema_path {
        write_json(client, 400, json!({ "error": "The selected schema changed while resolving the streaming API contract." }))?;
        return Ok(true);
    }
    let document_value = header(&request.headers, "x-fullmeta-document")
        .map(percent_decode);
    let document_path = match document_value {
        Some(value) => match checked_workspace_file(root, &value, "opened document") {
            Ok(path) => Some(path),
            Err(message) => {
                write_json(client, 400, json!({ "error": message }))?;
                return Ok(true);
            }
        },
        None => None,
    };
    let request_environment = match schema_api_request_environment(invocation, schema, request) {
        Ok(environment) => environment,
        Err(message) => {
            write_json(client, 400, json!({ "error": message }))?;
            return Ok(true);
        }
    };
    let mut environment = vec![
        ("FULLMETA_ROOT".to_string(), root.to_string_lossy().into_owned()),
        ("FULLMETA_MODEL_SCHEMA_FILE".to_string(), schema_path.to_string_lossy().into_owned()),
        ("FULLMETA_SCHEMA_ORIGIN".to_string(), program_origin.to_string_lossy().into_owned()),
    ];
    if let Some(runs_directory) = schema.pointer("/x-fullmeta-runtime/storage/runsDirectory").and_then(Value::as_str) {
        environment.push(("FULLMETA_STORAGE_RUNS_DIRECTORY".into(), runs_directory.into()));
    }
    if let Some(path) = document_path.as_ref() {
        environment.push(("FULLMETA_DOCUMENT".into(), path.to_string_lossy().into_owned()));
    }
    environment.extend(request_environment);
    if let Some(operation)=bound_operation{environment.push(("FULLMETA_OPERATION_CONTRACT".into(),operation.identity.to_string()));}
    if let Some(id)=operation_id.as_ref(){environment.push(("FULLMETA_OPERATION_ID".into(),id.clone()));}
    let cancellation = match schema_api_cancellation(invocation, root, request, schema_path, registry_id, &executable, &working_directory, &environment) {
        Ok(cancellation) => cancellation,
        Err(message) => {
            write_json(client, 400, json!({ "error": message }))?;
            return Ok(true);
        }
    };
    if contract.get("output").and_then(|output| output.get("contentType")).and_then(Value::as_str)
        != Some("application/x-ndjson") {
        write_json(client, 400, json!({ "error": "The NDJSON streaming program requires an application/x-ndjson output contract." }))?;
        return Ok(true);
    }
    if cancellation.is_some() && operation_id.is_none() {
        write_json(client, 400, json!({ "error": "The streaming API requires an operation ID for its declared cancellation action." }))?;
        return Ok(true);
    }

    if let Some(operation)=bound_operation{if let Err(error)=operation.verify_program(&executable,&working_directory){write_json(client,409,error)?;return Ok(true)}}
    let mut command = Command::new(executable);
    command.arg(entry).args(arguments).current_dir(&working_directory)
        .stdin(if stdin_contents.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped()).stderr(Stdio::piped());
    for (name, value) in &environment { command.env(name, value); }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let document = request_document_id(root,request)?;
    #[cfg(target_os="linux")]
    { use std::os::unix::process::CommandExt; command.process_group(0); }
    let child = match command.spawn() {
        Ok(child) => child,
        Err(error) => {
            write_json(client, 503, json!({ "error": format!("Could not start the registered streaming API program: {error}") }))?;
            return Ok(true);
        }
    };
    let stream_operation = Arc::new(SchemaStreamOperation {
        document: document.clone(),
        child: Mutex::new(child),
        cancelled: AtomicBool::new(false),
        run_id: Mutex::new(None),
        cancellation,
        cancellation_pending: AtomicBool::new(false),
        cancellation_outcome: Mutex::new(None),
    });
    if let Some(id) = operation_id.as_deref() {
        let commands = match processes.by_operation_id.lock() {
            Ok(commands) => commands,
            Err(_) => {
                if let Ok(mut child) = stream_operation.child.lock() { terminate_command_tree(&mut child); }
                write_json(client, 500, json!({ "error": "Could not register the streaming API operation." }))?;
                return Ok(true);
            }
        };
        let storage_operations = match processes.storage_operations.lock() {
            Ok(operations) => operations,
            Err(_) => {
                if let Ok(mut child) = stream_operation.child.lock() { terminate_command_tree(&mut child); }
                write_json(client, 500, json!({ "error": "Could not register the streaming API operation." }))?;
                return Ok(true);
            }
        };
        let mut streams = match processes.schema_streams.lock() {
            Ok(streams) => streams,
            Err(_) => {
                drop(storage_operations);
                drop(commands);
                if let Ok(mut child) = stream_operation.child.lock() { terminate_command_tree(&mut child); }
                write_json(client, 500, json!({ "error": "Could not register the streaming API operation." }))?;
                return Ok(true);
            }
        };
        if commands.contains_key(id) || storage_operations.contains_key(id) || streams.contains_key(id) {
            drop(streams);
            drop(storage_operations);
            drop(commands);
            if let Ok(mut child) = stream_operation.child.lock() { terminate_command_tree(&mut child); }
            write_json(client, 409, json!({ "error": "An operation is already running for this operation ID." }))?;
            return Ok(true);
        }
        streams.insert(id.to_string(), Arc::clone(&stream_operation));
    }

    let _stream_guard = operation_id.clone().map(|operation_id| SchemaStreamGuard { processes, operation_id });
    let (stdout, stderr, mut stdin) = {
        let mut child = stream_operation.child.lock().map_err(display_error)?;
        (child.stdout.take(), child.stderr.take(), child.stdin.take())
    };
    let (event_sender, event_receiver) = mpsc::sync_channel::<Result<Option<Vec<u8>>, String>>(8);
    let stdout_reader = thread::spawn(move || {
        let Some(stdout) = stdout else {
            let _ = event_sender.send(Ok(None));
            return;
        };
        let mut reader = BufReader::new(stdout);
        loop {
            let mut line = Vec::new();
            match reader.read_until(b'\n', &mut line) {
                Ok(0) => { let _ = event_sender.send(Ok(None)); break; }
                Ok(_) if line.len() > MAX_NDJSON_EVENT_BYTES => {
                    let _ = event_sender.send(Err("The registered program emitted an NDJSON event over the 4 MiB limit.".into()));
                    break;
                }
                Ok(_) => if event_sender.send(Ok(Some(line))).is_err() { break; },
                Err(error) => { let _ = event_sender.send(Err(format!("Could not read the registered program event stream: {error}"))); break; }
            }
        }
    });
    let stderr_reader = thread::spawn(move || read_stream_tail(stderr, 16 * 1024));
    let input_result = match (stdin.take(), stdin_contents) {
        (Some(mut stdin), Some(contents)) => stdin.write_all(&contents).map_err(display_error),
        (None, Some(_)) => Err("The registered streaming program did not accept standard input.".into()),
        (_, None) => Ok(()),
    };
    if let Err(message) = input_result {
        drop(event_receiver); // Unblock a full progress queue before joining the reader.
        if let Ok(mut child) = stream_operation.child.lock() { terminate_command_tree(&mut child); }
        let _ = stdout_reader.join();
        let _ = stderr_reader.join();
        write_json(client, 500, json!({ "error": format!("Could not send the API request to its registered program: {message}") }))?;
        return Ok(true);
    }

    let registration = match (document, operation_id, bound_operation) {
        (Some(path),Some(id),Some(op))=>Some(processes.jobs.start(path,id,op.identity.clone())),
        _=>None,
    };
    let mut observer=jobs::Observer::new(client,registration);
    let mut stdout_done = false;
    let mut exit_status = None;
    let mut saw_error_event = false;
    let mut protocol_error_sent = false;
    let mut checked_stream=native_contract::StreamState::default();
    let mut terminal_forwarded=false;
    while !stdout_done || exit_status.is_none() {
        match event_receiver.recv_timeout(Duration::from_millis(25)) {
            Ok(Ok(Some(line))) => {
                if line.iter().all(|byte| byte.is_ascii_whitespace()) { continue; }
                if bound_operation.is_some()&&protocol_error_sent{continue;}
                let mut event: Value = match serde_json::from_slice(&line) {
                    Ok(Value::Object(event)) => Value::Object(event),
                    _ => {
                        if !protocol_error_sent {
                            let _ = write_bound_ndjson_event(&mut observer,bound_operation, &json!({
                                "type":"error", "state":"error",
                                "message":"The registered program emitted an invalid NDJSON event."
                            }));
                            protocol_error_sent = true;
                            saw_error_event = true;
                            if let Ok(mut child) = stream_operation.child.lock() { terminate_command_tree(&mut child); }
                        }
                        continue;
                    }
                };
                if let Some(operation)=bound_operation{
                    if let Err(mut error)=checked_stream.accept(operation,&event).and_then(|_|operation.artifacts(&event,&working_directory,"event")){
                        error["type"]=json!("error");error["state"]=json!("error");error["message"]=error["error"].clone();
                        let _=write_bound_ndjson_event(&mut observer,bound_operation,&error);protocol_error_sent=true;saw_error_event=true;
                        if let Ok(mut child)=stream_operation.child.lock(){terminate_command_tree(&mut child);}continue;
                    }
                    if checked_stream.terminal==Some(true){continue;}
                    if checked_stream.terminal==Some(false){terminal_forwarded=true;saw_error_event=true;}
                    event["operationContract"]=operation.identity.clone();
                }
                if event.get("type").and_then(Value::as_str) == Some("error") { saw_error_event = true; }
                if let Err(message) = check_schema_api_completion_outputs(contract, &event, &working_directory) {
                    let _ = write_bound_ndjson_event(&mut observer,bound_operation, &json!({ "type":"error", "state":"error", "message":message }));
                    saw_error_event = true;
                    if let Ok(mut child) = stream_operation.child.lock() { terminate_command_tree(&mut child); }
                    continue;
                }
                if let Some(pointer) = stream_operation.cancellation.as_ref().map(|action| action.run_id_pointer.as_str()) {
                    if let Some(run_id) = event.pointer(pointer).and_then(Value::as_str).filter(|value| !value.is_empty()) {
                        if let Ok(mut current) = stream_operation.run_id.lock() { *current = Some(run_id.to_string()); }
                    }
                }
                observer.publish(&event);
            }
            Ok(Ok(None)) => stdout_done = true,
            Ok(Err(message)) => {
                stdout_done = true;
                if !protocol_error_sent {
                    let _ = write_bound_ndjson_event(&mut observer,bound_operation, &json!({ "type":"error", "state":"error", "message":message }));
                    protocol_error_sent = true;
                    saw_error_event = true;
                    if let Ok(mut child) = stream_operation.child.lock() { terminate_command_tree(&mut child); }
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => stdout_done = true,
        }
        if exit_status.is_none() {
            let status = stream_operation.child.lock().map_err(display_error)?.try_wait().map_err(display_error)?;
            if status.is_some() { exit_status = status; }
        }
    }
    let _ = stdout_reader.join();
    let stderr = stderr_reader.join().unwrap_or_default();
    let cancel_wait=std::time::Instant::now();
    while bound_operation.is_some()&&stream_operation.cancellation_pending.load(Ordering::SeqCst)&&cancel_wait.elapsed()<Duration::from_secs(5){thread::sleep(Duration::from_millis(10));}
    let cancellation_outcome=stream_operation.cancellation_outcome.lock().ok().and_then(|value|value.clone());
    let authoritative_state=cancellation_outcome.as_ref().and_then(|value|value.get("state")).and_then(Value::as_str);
    let completed_before_cancel=bound_operation.is_some()&&checked_stream.pending_success.is_some()&&(authoritative_state==Some("completed")||authoritative_state.is_none()&&exit_status.as_ref().is_some_and(|status|status.success()));
    if stream_operation.cancelled.load(Ordering::SeqCst)&&!terminal_forwarded&&!protocol_error_sent&&completed_before_cancel {
        let event=checked_stream.pending_success.take().unwrap();let _=write_bound_ndjson_event(&mut observer,bound_operation,&event);
    } else if stream_operation.cancelled.load(Ordering::SeqCst)&&!terminal_forwarded&&!protocol_error_sent&&bound_operation.is_some()&&(stream_operation.cancellation_pending.load(Ordering::SeqCst)||matches!(authoritative_state,Some("completed"|"failed"|"interrupted"|"unknown"))) {
        let mut event=native_contract::error("OPERATION_STATUS_REQUIRED","Cancellation did not establish a cancelled run. Inspect its authoritative run status before retrying.","cancellation");event["type"]=json!("error");event["state"]=json!("error");event["message"]=event["error"].clone();event["runStatus"]=cancellation_outcome.unwrap_or(Value::Null);let _=write_bound_ndjson_event(&mut observer,bound_operation,&event);
    } else if stream_operation.cancelled.load(Ordering::SeqCst)&&!terminal_forwarded&&!protocol_error_sent {
        let run_id = stream_operation.run_id.lock().ok().and_then(|value| value.clone());
        let mut event = json!({ "type":"cancelled", "state":"cancelled", "message":"Operation cancelled." });
        if let Some(run_id) = run_id { event["runId"] = json!(run_id); }
        let _ = write_bound_ndjson_event(&mut observer,bound_operation, &event);
    } else if exit_status.as_ref().is_some_and(|status| !status.success()) && !saw_error_event {
        let status = exit_status.as_ref().and_then(|value| value.code()).map(|code| format!("The registered program exited with code {code}."))
            .unwrap_or_else(|| "The registered program did not exit successfully.".into());
        let message = if stderr.is_empty() { status } else { String::from_utf8_lossy(&stderr).trim().to_string() };
        let _ = write_bound_ndjson_event(&mut observer,bound_operation, &json!({ "type":"error", "state":"error", "message":message }));
    } else if bound_operation.is_some()&&!saw_error_event&&!stream_operation.cancelled.load(Ordering::SeqCst){
        if let Err(mut error)=checked_stream.require_terminal(){error["type"]=json!("error");error["state"]=json!("error");error["message"]=error["error"].clone();let _=write_bound_ndjson_event(&mut observer,bound_operation,&error);}
        else if let Some(mut event)=checked_stream.pending_success.take(){event["operationContract"]=bound_operation.unwrap().identity.clone();let _=write_bound_ndjson_event(&mut observer,bound_operation,&event);}
    }
    observer.finish();
    Ok(true)
}

fn write_bound_ndjson_event(client:&mut jobs::Observer,operation:Option<&native_contract::BoundOperation>,value:&Value)->std::io::Result<()>{
    if let Some(operation)=operation{let mut event=value.clone();event["operationContract"]=operation.identity.clone();if event["type"]=="error"&&event.get("diagnostics").is_none(){let diagnostic=native_contract::error("OPERATION_STREAM_FAILED",event["message"].as_str().unwrap_or("The native stream failed."),"events");event["diagnostics"]=diagnostic["diagnostics"].clone();}client.publish(&event)}else{client.publish(value)} Ok(())
}
fn schema_api_request_environment(invocation: &Value, schema: &Value, request: &Request) -> Result<Vec<(String, String)>, String> {
    let Some(bindings) = invocation.get("requestEnvironment").and_then(Value::as_array) else { return Ok(Vec::new()) };
    let mut environment = Vec::with_capacity(bindings.len());
    for binding in bindings {
        let name = binding.get("name").and_then(Value::as_str)
            .filter(|name| {
                let bytes = name.as_bytes();
                !bytes.is_empty() && (bytes[0].is_ascii_uppercase() || bytes[0] == b'_')
                    && bytes.iter().all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit() || *byte == b'_')
            })
            .ok_or("The streaming API environment binding has an invalid variable name.")?;
        if matches!(name, "FULLMETA_ROOT" | "FULLMETA_MODEL_SCHEMA_FILE" | "FULLMETA_SCHEMA_ORIGIN" | "FULLMETA_DOCUMENT" | "FULLMETA_STORAGE_RUNS_DIRECTORY" | "FULLMETA_OPERATION_CONTRACT" | "FULLMETA_OPERATION_ID") {
            return Err(format!("The streaming API cannot override reserved environment variable {name:?}."));
        }
        if environment.iter().any(|(existing, _)| existing == name) {
            return Err(format!("The streaming API declares environment variable {name:?} more than once."));
        }
        let source = binding.get("source").and_then(Value::as_str).ok_or("The streaming API environment binding has no source.")?;
        let value = match source {
            "header" => {
                let header_name = binding.get("header").and_then(Value::as_str).ok_or("A header environment binding has no header name.")?;
                let raw = header(&request.headers, header_name);
                match raw {
                    Some(raw) if binding.get("decode").and_then(Value::as_str) == Some("percent") => Some(percent_decode(raw)),
                    Some(raw) => Some(raw.to_string()),
                    None => None,
                }
            }
            "storage" => {
                let property = binding.get("storage").and_then(Value::as_str).ok_or("A storage environment binding has no storage property.")?;
                schema.pointer(&format!("/x-fullmeta-runtime/storage/{property}")).and_then(Value::as_str).map(str::to_string)
            }
            _ => return Err("The streaming API environment binding uses an unsupported source.".into()),
        };
        match value {
            Some(value) if !value.contains('\0') => environment.push((name.to_string(), value)),
            Some(_) => return Err(format!("The value for environment variable {name:?} contains a NUL character.")),
            None if binding.get("required").and_then(Value::as_bool) == Some(true) => {
                return Err(format!("The streaming API requires the request to provide {}.", binding.get("header").and_then(Value::as_str).unwrap_or(name)));
            }
            None => {}
        }
    }
    Ok(environment)
}

fn check_schema_api_completion_outputs(contract: &Value, event: &Value, working_directory: &Path) -> Result<(), String> {
    let Some(validation) = contract.get("completionValidation") else { return Ok(()) };
    let event_type = validation.get("eventType").and_then(Value::as_str)
        .ok_or("The API completion-output contract has no event type.")?;
    if event.get("type").and_then(Value::as_str) != Some(event_type) { return Ok(()); }
    let pointer = validation.get("outputFilesPointer").and_then(Value::as_str)
        .ok_or("The API completion-output contract has no output-files pointer.")?;
    let minimum_bytes = validation.get("minimumBytes").and_then(Value::as_u64).unwrap_or(1);
    let outputs = event.pointer(pointer).and_then(Value::as_array)
        .ok_or("The completion event does not provide the output-file list declared by its schema contract.")?;
    if outputs.is_empty() { return Err("The registered program completed without declaring any output files.".into()); }
    let mut seen = std::collections::HashSet::new();
    for output in outputs {
        let relative = output.as_str().filter(|path| !path.is_empty())
            .ok_or("The completion event contains an invalid output-file path.")?;
        if !seen.insert(relative) { return Err(format!("The completion event declares output file {relative:?} more than once.")); }
        match checked_output_file(working_directory, relative) {
            Ok((_path, bytes)) if bytes >= minimum_bytes => {}
            Ok((_path, bytes)) => return Err(format!("The completed program output {relative:?} is {bytes} bytes; the schema contract requires at least {minimum_bytes}.")),
            Err(error) => return Err(format!("The completed program did not create output {relative:?}: {error}")),
        }
    }
    Ok(())
}

fn schema_api_cancellation(
    invocation: &Value,
    root: &Path,
    request: &Request,
    schema_path: &Path,
    registry_id: &str,
    executable: &Path,
    working_directory: &Path,
    environment: &[(String, String)],
) -> Result<Option<SchemaCancellationAction>, String> {
    let Some(cancellation) = invocation.get("cancellation") else { return Ok(None) };
    let entry = cancellation.get("entry").and_then(Value::as_str)
        .filter(|entry| !entry.is_empty() && entry.len() <= 128 && !entry.contains('\0'))
        .ok_or("The streaming API cancellation action has an invalid program entry.")?;
    let run_id_pointer = cancellation.get("runIdPointer").and_then(Value::as_str)
        .filter(|pointer| pointer.starts_with('/') && pointer.len() <= 256)
        .ok_or("The streaming API cancellation action has an invalid event pointer.")?;
    let command_input = json!({ "registryId":registry_id, "entry":entry, "args":[], "cwd":"." });
    let (selected_schema, _, cancel_executable, _, _, cancel_working_directory, _, _, _) =
        command_request(root, request, &command_input)?;
    if selected_schema != schema_path || cancel_executable != executable || cancel_working_directory != working_directory {
        return Err("The streaming API cancellation action does not use the same registered executable and context.".into());
    }
    Ok(Some(SchemaCancellationAction {
        executable: cancel_executable,
        entry: entry.to_string(),
        run_id_pointer: run_id_pointer.to_string(),
        working_directory: cancel_working_directory,
        environment: environment.to_vec(),
    }))
}

fn begin_ndjson_response(client: &mut TcpStream, tracked:bool) -> Result<(), String> {
    if tracked {client.write_all(b"HTTP/1.1 200 OK\r\nX-FullMeta-Tracked: 1\r\nContent-Type: application/x-ndjson; charset=utf-8\r\nCache-Control: no-store\r\nConnection: close\r\nTransfer-Encoding: chunked\r\n\r\n").map_err(display_error)?;return Ok(());}
    client.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson; charset=utf-8\r\nCache-Control: no-cache, no-transform\r\nConnection: close\r\nTransfer-Encoding: chunked\r\nX-Content-Type-Options: nosniff\r\nX-Accel-Buffering: no\r\n\r\n").map_err(display_error)
}

fn write_chunk(client: &mut TcpStream, bytes: &[u8]) -> std::io::Result<()> {
    write!(client, "{:X}\r\n", bytes.len())?;
    client.write_all(bytes)?;
    client.write_all(b"\r\n")
}

fn write_ndjson_event(client: &mut TcpStream, event: &Value) -> std::io::Result<()> {
    let mut bytes = serde_json::to_vec(event).map_err(std::io::Error::other)?;
    bytes.push(b'\n');
    write_chunk(client, &bytes)
}

fn finish_chunked_response(client: &mut TcpStream) -> std::io::Result<()> {
    client.write_all(b"0\r\n\r\n")
}

fn run_registered_command(
    client: &mut TcpStream,
    root: &Path,
    request: Request,
    processes: &CommandProcesses,
) -> Result<(), String> {
    if let Err(message) = check_local_origin(client, &request) {
        return write_json(client, 403, json!({ "error": message }));
    }
    let input: Value = match serde_json::from_slice(&request.body) {
        Ok(input) => input,
        Err(error) => return write_json(client, 400, json!({ "error": format!("Invalid command request JSON: {error}") })),
    };
    let (schema_path, program_origin, executable, entry, arguments, working_directory, operation_id, stdin_contents, expected_outputs) =
        match command_request(root, &request, &input) {
            Ok(command) => command,
            Err(message) => return write_json(client, 400, json!({ "error": message })),
        };
    let document_path = match header(&request.headers, "x-fullmeta-document") {
        Some(value) => match checked_workspace_file(root, &percent_decode(value), "opened document") {
            Ok(path) => Some(path),
            Err(message) => return write_json(client, 400, json!({ "error": message })),
        },
        None => None,
    };

    let mut command = Command::new(&executable);
    command.arg(&entry).args(&arguments).current_dir(&working_directory)
        .env("FULLMETA_ROOT", root)
        .env("FULLMETA_MODEL_SCHEMA_FILE", &schema_path)
        .env("FULLMETA_SCHEMA_ORIGIN", &program_origin)
        .stdin(if stdin_contents.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped()).stderr(Stdio::piped());
    if let Some(document_path) = document_path.as_ref() {
        command.env("FULLMETA_DOCUMENT", document_path);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let child = match command.spawn() {
        Ok(child) => child,
        Err(error) => return write_json(client, 503, json!({ "error": format!("Could not start the registered program: {error}") })),
    };
    let child = Arc::new(Mutex::new(child));
    if let Some(id) = operation_id.as_ref() {
        let mut active = processes.by_operation_id.lock().map_err(display_error)?;
        if active.contains_key(id) {
            if let Ok(mut child) = child.lock() { terminate_command_tree(&mut child); }
            return write_json(client, 409, json!({ "error": "A command is already running for this operation ID." }));
        }
        let storage_active = processes.storage_operations.lock().map_err(display_error)?;
        if storage_active.contains_key(id) {
            if let Ok(mut child) = child.lock() { terminate_command_tree(&mut child); }
            return write_json(client, 409, json!({ "error": "A storage operation is already running for this operation ID." }));
        }
        active.insert(id.clone(), Arc::clone(&child));
    }

    let (stdout, stderr, stdin) = {
        let mut child = child.lock().map_err(display_error)?;
        (child.stdout.take(), child.stderr.take(), child.stdin.take())
    };
    // Native validation emits a complete JSON report on stdout, which can be
    // much larger than ordinary command diagnostics. Keep enough output for
    // the browser to parse the report while retaining a bounded capture.
    let stdout_reader = thread::spawn(move || read_stream_tail(stdout, 4 * 1024 * 1024));
    let stderr_reader = thread::spawn(move || read_stream_tail(stderr, 16 * 1024));
    let stdin_result = match (stdin, stdin_contents) {
        (Some(mut stdin), Some(contents)) => stdin.write_all(&contents).map_err(display_error),
        (None, Some(_)) => Err("The registered program did not accept standard input.".into()),
        (_, None) => Ok(()),
    };
    let exit_status = loop {
        let status = child.lock().map_err(display_error)?.try_wait().map_err(display_error)?;
        if let Some(status) = status { break status; }
        thread::sleep(Duration::from_millis(25));
    };
    if let Some(id) = operation_id.as_ref() {
        if let Ok(mut active) = processes.by_operation_id.lock() { active.remove(id); }
    }
    let stdout = stdout_reader.join().unwrap_or_default();
    let stderr = stderr_reader.join().unwrap_or_default();
    if let Err(error) = stdin_result {
        return write_json(client, 500, json!({ "error": format!("Could not send input to the registered program: {error}") }));
    }
    let mut outputs = Vec::new();
    if exit_status.success() {
        for (relative, minimum_bytes) in expected_outputs {
            match checked_output_file(&working_directory, &relative) {
                Ok((_path, bytes)) if bytes >= minimum_bytes => outputs.push(json!({ "path": relative, "bytes": bytes })),
                Ok((_path, bytes)) => return write_json(client, 200, json!({
                    "exitCode": exit_status.code(),
                    "success": false,
                    "stdout": String::from_utf8_lossy(&stdout),
                    "stderr": String::from_utf8_lossy(&stderr),
                    "error": format!("Expected output {relative:?} is {bytes} bytes; the contract requires at least {minimum_bytes}.")
                })),
                Err(message) => return write_json(client, 200, json!({
                    "exitCode": exit_status.code(),
                    "success": false,
                    "stdout": String::from_utf8_lossy(&stdout),
                    "stderr": String::from_utf8_lossy(&stderr),
                    "error": message
                })),
            }
        }
    }
    write_json(client, 200, json!({
        "exitCode": exit_status.code(),
        "success": exit_status.success(),
        "stdout": String::from_utf8_lossy(&stdout),
        "stderr": String::from_utf8_lossy(&stderr),
        "outputs": outputs,
    }))
}

fn remove_schema_selected_directories(
    client: &mut TcpStream,
    root: &Path,
    request: Request,
    processes: &CommandProcesses,
) -> Result<(), String> {
    if let Err(message) = check_local_origin(client, &request) {
        return write_json(client, 403, json!({ "error": message }));
    }
    let input: Value = match serde_json::from_slice(&request.body) {
        Ok(input) => input,
        Err(error) => return write_json(client, 400, json!({ "error": format!("Invalid storage-operation JSON: {error}") })),
    };
    let Some(operation) = input.get("operation").and_then(Value::as_str)
        .filter(|operation| !operation.is_empty() && operation.len() <= 128 && !operation.contains('\0')) else {
            return write_json(client, 400, json!({ "error": "The storage request must identify its schema-declared operation." }));
        };
    let Some(operation_id) = input.get("operationId").and_then(Value::as_str)
        .filter(|id| valid_operation_id(id)) else {
            return write_json(client, 400, json!({ "error": "The storage request must include a valid operation ID." }));
        };
    let Some(schema_header) = header(&request.headers, "x-fullmeta-model-schema") else {
        return write_json(client, 400, json!({ "error": "The storage request must identify its active model schema." }));
    };
    let schema_relative = percent_decode(schema_header);
    let schema_path = match checked_workspace_file(root, &schema_relative, "model schema") {
        Ok(path) => path,
        Err(message) => return write_json(client, 400, json!({ "error": message })),
    };
    let active = match runtime_schema::load(root, &schema_path) {
        Ok(active) => active,
        Err(message) => return write_json(client, 400, json!({ "error": message })),
    };
    let schema = active.document;
    let mut matches = Vec::new();
    find_schema_operation(&schema, operation, &mut matches);
    let execution = match matches.as_slice() {
        [execution] => *execution,
        [] => return write_json(client, 400, json!({ "error": "The active schema does not declare this operation." })),
        _ => return write_json(client, 400, json!({ "error": "The active schema declares this operation more than once." })),
    };
    let storage_operation = match execution.get("storageOperation") {
        Some(declaration) => declaration,
        None => return write_json(client, 400, json!({ "error": "The selected schema operation does not declare a storage operation." })),
    };
    if storage_operation.get("kind").and_then(Value::as_str) != Some("removeMatchingDirectories") {
        return write_json(client, 400, json!({ "error": "The selected storage operation kind is not supported." }));
    }
    let Some(storage_key) = storage_operation.get("storage").and_then(Value::as_str) else {
        return write_json(client, 400, json!({ "error": "The storage operation does not name a storage directory." }));
    };
    let Some(storage_name) = schema.get("x-fullmeta-runtime")
        .and_then(|runtime| runtime.get("storage"))
        .and_then(|storage| storage.get(storage_key))
        .and_then(Value::as_str)
        .filter(|name| valid_storage_component(name)) else {
            return write_json(client, 400, json!({ "error": "The storage operation references an invalid or missing schema storage directory." }));
        };
    let Some(manifest_name) = storage_operation.get("manifest").and_then(Value::as_str)
        .filter(|name| valid_storage_component(name)) else {
            return write_json(client, 400, json!({ "error": "The storage operation manifest must be a simple file name." }));
        };
    let Some(selector) = storage_operation.get("match").and_then(Value::as_object)
        .filter(|selector| selector.values().all(|value| value.is_null() || value.is_string() || value.is_boolean() || value.is_number())) else {
                return write_json(client, 400, json!({ "error": "The storage operation must declare scalar manifest match values." }));
            };

    let Some(document_header) = header(&request.headers, "x-fullmeta-document") else {
        return write_json(client, 400, json!({ "error": "The storage request must identify its opened document." }));
    };
    let document_relative = percent_decode(document_header);
    let document_path = match checked_workspace_file(root, &document_relative, "opened document") {
        Ok(path) => path,
        Err(message) => return write_json(client, 400, json!({ "error": message })),
    };
    let Some(project_directory) = document_path.parent() else {
        return write_json(client, 400, json!({ "error": "The opened document has no containing directory." }));
    };

    let cancellation = Arc::new(AtomicBool::new(false));
    {
        let command_operations = processes.by_operation_id.lock().map_err(display_error)?;
        if command_operations.contains_key(operation_id) {
            return write_json(client, 409, json!({ "error": "An operation is already running with this operation ID." }));
        }
        let mut storage_operations = processes.storage_operations.lock().map_err(display_error)?;
        if storage_operations.contains_key(operation_id) {
            return write_json(client, 409, json!({ "error": "A storage operation is already running with this operation ID." }));
        }
        storage_operations.insert(operation_id.to_string(), Arc::clone(&cancellation));
    }
    let _operation_guard = StorageOperationGuard { processes, operation_id: operation_id.to_string() };

    let _project_lock = match ProjectRunLock::acquire(project_directory) {
        Ok(lock) => lock,
        Err(message) => return write_json(client, 409, json!({ "error": message })),
    };
    if cancellation.load(Ordering::SeqCst) {
        return write_json(client, 409, json!({ "error": "The storage operation was cancelled.", "cancelled": true }));
    }
    let runs_directory = project_directory.join(storage_name);
    let runs_info = match fs::symlink_metadata(&runs_directory) {
        Ok(info) => info,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return write_json(client, 200, json!({ "matchedDirectoriesRemoved": 0, "filesDeleted": 0, "directoriesRemoved": 0 }));
        }
        Err(error) => return write_json(client, 500, json!({ "error": format!("Could not inspect the declared storage directory: {error}") })),
    };
    if runs_info.file_type().is_symlink() || !runs_info.is_dir() {
        return write_json(client, 400, json!({ "error": "The declared storage path must be a real directory beside the opened document." }));
    }
    let runs_directory = match runs_directory.canonicalize() {
        Ok(path) if path.parent() == project_directory.canonicalize().ok().as_deref() => path,
        Ok(_) => return write_json(client, 400, json!({ "error": "The declared storage directory resolved outside its document folder." })),
        Err(error) => return write_json(client, 400, json!({ "error": format!("Could not resolve the declared storage directory: {error}") })),
    };

    let entries = match fs::read_dir(&runs_directory) {
        Ok(entries) => entries,
        Err(error) => return write_json(client, 500, json!({ "error": format!("Could not list the declared storage directory: {error}") })),
    };
    let mut plans = Vec::new();
    for entry in entries {
        if cancellation.load(Ordering::SeqCst) {
            return write_json(client, 409, json!({ "error": "The storage operation was cancelled.", "cancelled": true }));
        }
        let entry = match entry {
            Ok(entry) => entry,
            Err(error) => return write_json(client, 500, json!({ "error": format!("Could not inspect a storage entry: {error}") })),
        };
        let run_directory = entry.path();
        let info = match fs::symlink_metadata(&run_directory) {
            Ok(info) => info,
            Err(error) => return write_json(client, 500, json!({ "error": format!("Could not inspect a storage entry: {error}") })),
        };
        if info.file_type().is_symlink() || !info.is_dir() { continue; }
        let manifest_path = run_directory.join(manifest_name);
        let manifest_info = match fs::symlink_metadata(&manifest_path) {
            Ok(info) => info,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return write_json(client, 500, json!({ "error": format!("Could not inspect an operation manifest: {error}") })),
        };
        if manifest_info.file_type().is_symlink() || !manifest_info.is_file() { continue; }
        let manifest: Value = match fs::read(&manifest_path)
            .map_err(display_error)
            .and_then(|contents| serde_json::from_slice(&contents).map_err(|error| format!("Invalid operation manifest: {error}"))) {
            Ok(manifest) => manifest,
            Err(_) => continue,
        };
        if !selector.iter().all(|(key, expected)| manifest.get(key) == Some(expected)) { continue; }
        let mut plan = DirectoryRemovalPlan::default();
        if let Err(message) = plan_directory_removal(&run_directory, &mut plan, &cancellation) {
            if cancellation.load(Ordering::SeqCst) {
                return write_json(client, 409, json!({ "error": "The storage operation was cancelled.", "cancelled": true }));
            }
            return write_json(client, 400, json!({ "error": message }));
        }
        plan.directories.push(run_directory);
        plans.push(plan);
    }

    let matched_directories_removed = plans.len();
    let mut files_deleted = 0usize;
    let mut directories_removed = 0usize;
    for plan in plans {
        for path in plan.files {
            if cancellation.load(Ordering::SeqCst) {
                return write_json(client, 409, json!({ "error": "The storage operation was cancelled.", "cancelled": true }));
            }
            match fs::symlink_metadata(&path) {
                Ok(info) if !info.file_type().is_symlink() && info.is_file() => {}
                _ => return write_json(client, 400, json!({ "error": "A planned file changed type during the storage operation; cleanup stopped." })),
            }
            if let Err(error) = fs::remove_file(&path) {
                return write_json(client, 500, json!({ "error": format!("Could not remove a selected storage file: {error}") }));
            }
            files_deleted += 1;
        }
        for path in plan.directories {
            if cancellation.load(Ordering::SeqCst) {
                return write_json(client, 409, json!({ "error": "The storage operation was cancelled.", "cancelled": true }));
            }
            match fs::symlink_metadata(&path) {
                Ok(info) if !info.file_type().is_symlink() && info.is_dir() => {}
                _ => return write_json(client, 400, json!({ "error": "A planned directory changed type during the storage operation; cleanup stopped." })),
            }
            if let Err(error) = fs::remove_dir(&path) {
                return write_json(client, 500, json!({ "error": format!("Could not remove a selected storage directory: {error}") }));
            }
            directories_removed += 1;
        }
    }
    write_json(client, 200, json!({ "matchedDirectoriesRemoved": matched_directories_removed, "filesDeleted": files_deleted, "directoriesRemoved": directories_removed }))
}

fn find_schema_operation<'a>(value: &'a Value, operation: &str, matches: &mut Vec<&'a Value>) {
    if let Some(execution) = value.get("execution") {
        if execution.get("operation").and_then(Value::as_str) == Some(operation) {
            matches.push(execution);
        }
    }
    match value {
        Value::Object(properties) => {
            for child in properties.values() { find_schema_operation(child, operation, matches); }
        }
        Value::Array(items) => {
            for child in items { find_schema_operation(child, operation, matches); }
        }
        _ => {}
    }
}

fn valid_storage_component(value: &str) -> bool {
    let mut characters = value.chars();
    characters.next().is_some_and(|first| first.is_ascii_alphanumeric())
        && characters.all(|character| character.is_ascii_alphanumeric() || matches!(character, '.' | '_' | '-'))
        && value.len() <= 128
}

fn remove_stale_project_run_lock(path: &Path) -> bool {
    let Ok(info) = fs::symlink_metadata(path) else { return !path.exists() };
    if info.file_type().is_symlink() || !info.is_file() { return false; }
    let Ok(contents) = fs::read_to_string(path) else { return false };
    let Some(pid) = contents.lines().find_map(|line| {
        line.strip_prefix("pid=")?.split_whitespace().next()?.parse::<u32>().ok()
    }) else { return false; };
    if project_process_is_alive(pid) { return false; }
    if fs::read_to_string(path).is_ok_and(|current| current == contents) {
        fs::remove_file(path).is_ok() || !path.exists()
    } else {
        false
    }
}

fn project_process_is_alive(pid: u32) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let Ok(output) = Command::new("tasklist.exe")
            .args(["/FO", "CSV", "/NH", "/FI", &format!("PID eq {pid}")])
            .creation_flags(0x08000000)
            .output()
        else { return true; };
        if !output.status.success() { return true; }
        let listing = String::from_utf8_lossy(&output.stdout);
        return listing.lines().any(|line| {
            line.split(',').nth(1).is_some_and(|field| field.trim().trim_matches('"') == pid.to_string())
        });
    }
    #[cfg(unix)]
    {
        // A process owned by another user can exist even if signalling it is forbidden.
        // Only a definite "no such process" makes a lock stale.
        let Ok(result)=Command::new("kill").env("LC_ALL","C").args(["-0",&pid.to_string()]).output()
            else {return true};
        result.status.success() || !String::from_utf8_lossy(&result.stderr).contains("No such process")
    }
    #[cfg(not(any(windows, unix)))]
    {
        let _ = pid;
        true
    }
}

fn plan_directory_removal(directory: &Path, plan: &mut DirectoryRemovalPlan, cancellation: &AtomicBool) -> Result<(), String> {
    for entry in fs::read_dir(directory).map_err(display_error)? {
        if cancellation.load(Ordering::SeqCst) { return Err("Storage operation was cancelled.".into()); }
        let path = entry.map_err(display_error)?.path();
        let info = fs::symlink_metadata(&path).map_err(display_error)?;
        if info.file_type().is_symlink() {
            return Err("A selected storage directory contains a symbolic link; cleanup refused.".into());
        }
        if info.is_dir() {
            plan_directory_removal(&path, plan, cancellation)?;
            plan.directories.push(path);
        } else if info.is_file() {
            plan.files.push(path);
        } else {
            return Err("A selected storage directory contains an unsupported filesystem entry; cleanup refused.".into());
        }
    }
    Ok(())
}

fn command_request(
    root: &Path,
    request: &Request,
    input: &Value,
) -> Result<(PathBuf, PathBuf, PathBuf, String, Vec<String>, PathBuf, Option<String>, Option<Vec<u8>>, Vec<(String, u64)>), String> {
    let query = request.target.split_once('?').map(|(_, query)| query).unwrap_or_default();
    let schema_relative = header(&request.headers, "x-fullmeta-model-schema")
        .map(percent_decode)
        .or_else(|| query_parameter(query, "schema"))
        .ok_or("The command request must identify its active model schema.")?;
    let schema_path = checked_workspace_file(root, &schema_relative, "model schema")?;
    let active = runtime_schema::load(root, &schema_path)?;
    let schema = active.document;
    if let (Some(expected), Some(actual)) = (header(&request.headers, "x-fullmeta-method-id"),
        schema.pointer("/properties/application/const").and_then(Value::as_str)) {
        if expected != actual { return Err("The selected method does not match the active model schema.".into()); }
    }
    let registry_id = input.get("registryId").and_then(Value::as_str)
        .filter(|value| valid_identifier(value))
        .ok_or("The command must name a registered program ID.")?;
    let entry = input.get("entry").and_then(Value::as_str)
        .filter(|value| !value.is_empty() && value.len() <= 128 && !value.contains('\0'))
        .ok_or("The command must name a registered entry.")?;
    let registration = schema.get("x-fullmeta-runtime")
        .and_then(|runtime| runtime.get("externalPrograms"))
        .and_then(|programs| programs.get(registry_id))
        .ok_or("The selected program is not registered by the active model schema.")?;
    let origin = active.program_origins.get(registry_id).unwrap_or(&schema_path).clone();
    let origin = runtime_schema::program_owner(root, &origin, registry_id, registration)?;
    let executable = runtime_schema::executable(root, &origin, registration)?;
    let allowed = registration.get("allowedEntries").and_then(Value::as_array)
        .ok_or("The registered program has no allowed entries.")?;
    if !allowed.iter().any(|value| value.as_str() == Some(entry)) {
        return Err(format!("Entry {entry:?} is not allowed for registered program {registry_id:?}."));
    }
    let arguments = input.get("args").and_then(Value::as_array)
        .ok_or("The command arguments must be a string array.")?;
    if arguments.len() > 128 { return Err("The command has too many arguments.".into()); }
    let mut total_argument_bytes = entry.len();
    let mut args = Vec::with_capacity(arguments.len());
    for argument in arguments {
        let value = argument.as_str().ok_or("Command arguments must all be strings.")?;
        if value.contains('\0') { return Err("Command arguments cannot contain NUL characters.".into()); }
        total_argument_bytes = total_argument_bytes.saturating_add(value.len());
        if total_argument_bytes > 64 * 1024 { return Err("Command arguments exceed the 64 KiB limit.".into()); }
        args.push(value.to_string());
    }
    let working_text = input.get("cwd").and_then(Value::as_str).ok_or("The command must specify a workspace-relative working directory.")?;
    let create_working_directory = input.get("createCwd").and_then(Value::as_bool).unwrap_or(false);
    let working_directory = if create_working_directory {
        create_workspace_directory(root, working_text, "command working directory")?
    } else {
        checked_workspace_path(root, working_text, false, "command working directory")?
    };
    if !working_directory.is_dir() { return Err("The command working directory must be a directory.".into()); }
    let operation_id = match input.get("operationId") {
        Some(Value::String(id)) if valid_operation_id(id) => Some(id.clone()),
        Some(Value::Null) | None => None,
        _ => return Err("The operation ID is invalid.".into()),
    };
    let stdin_contents = match input.get("stdin") {
        Some(Value::String(contents)) => Some(contents.as_bytes().to_vec()),
        Some(Value::Null) | None => None,
        _ => return Err("Command standard input must be a string.".into()),
    };
    let expected_outputs = match input.get("expectedOutputs") {
        Some(Value::Array(outputs)) if outputs.len() <= 128 => {
            let mut result = Vec::with_capacity(outputs.len());
            for output in outputs {
                let (relative, minimum_bytes) = match output {
                    Value::String(path) => (path.as_str(), 1_u64),
                    Value::Object(specification) => {
                        let path = specification.get("path").and_then(Value::as_str)
                            .ok_or("Expected output objects must include a path.")?;
                        let minimum = specification.get("minBytes").and_then(Value::as_u64).unwrap_or(1);
                        (path, minimum)
                    }
                    _ => return Err("Expected outputs must be paths or path specifications.".into()),
                };
                validate_relative_file_path(relative, "expected output")?;
                if result.iter().any(|(existing, _)| existing == relative) {
                    return Err(format!("Expected output {relative:?} is declared more than once."));
                }
                result.push((relative.to_string(), minimum_bytes));
            }
            result
        }
        Some(Value::Array(_)) => return Err("The command declares too many expected output files.".into()),
        Some(Value::Null) | None => Vec::new(),
        _ => return Err("Expected outputs must be a string array.".into()),
    };
    Ok((schema_path, origin, executable, entry.to_string(), args, working_directory, operation_id, stdin_contents, expected_outputs))
}

fn checked_workspace_path(root: &Path, value: &str, is_file: bool, description: &str) -> Result<PathBuf, String> {
    let normalized = value.replace('\\', "/");
    let relative = Path::new(&normalized);
    if normalized.is_empty() || relative.is_absolute()
        || relative.components().any(|component| !matches!(component, Component::Normal(_) | Component::CurDir))
    {
        return Err(format!("The {description} path must be relative to FullMeta."));
    }
    let candidate = root.join(relative);
    let actual = candidate.canonicalize().map_err(|error| format!("Could not resolve {description} {}: {error}", candidate.display()))?;
    if !actual.starts_with(root) || (is_file && !actual.is_file()) || (!is_file && !actual.is_dir()) {
        return Err(format!("The {description} must be a {} inside FullMeta.", if is_file { "file" } else { "directory" }));
    }
    Ok(actual)
}

fn validate_relative_file_path(value: &str, description: &str) -> Result<PathBuf, String> {
    let normalized = value.replace('\\', "/");
    let relative = Path::new(&normalized);
    if normalized.is_empty() || relative.is_absolute()
        || relative.components().any(|component| !matches!(component, Component::Normal(_) | Component::CurDir))
    {
        return Err(format!("The {description} path must be relative and stay inside its working directory."));
    }
    Ok(relative.to_path_buf())
}

fn create_workspace_directory(root: &Path, value: &str, description: &str) -> Result<PathBuf, String> {
    let relative = validate_relative_file_path(value, description)?;
    let mut current = root.to_path_buf();
    for component in relative.components() {
        let Component::Normal(name) = component else { continue };
        current.push(name);
        match fs::symlink_metadata(&current) {
            Ok(info) if info.file_type().is_symlink() || !info.is_dir() => {
                return Err(format!("The {description} contains a symbolic link or non-directory path."));
            }
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                fs::create_dir(&current).map_err(|error| format!("Could not create {description} {}: {error}", current.display()))?;
            }
            Err(error) => return Err(format!("Could not inspect {description} {}: {error}", current.display())),
        }
        let resolved = current.canonicalize().map_err(|error| format!("Could not resolve {description} {}: {error}", current.display()))?;
        if !resolved.starts_with(root) { return Err(format!("The {description} must stay inside FullMeta.")); }
        current = resolved;
    }
    Ok(current)
}

fn checked_workspace_file(root: &Path, value: &str, description: &str) -> Result<PathBuf, String> {
    let mapped;
    let value=if packages::enabled(root) && matches!(description,"model schema"|"registered executable"){
        mapped=packages::schema(root,value).unwrap_or_else(||packages::physical(root,value));
        &mapped
    }else{value};
    let relative = validate_relative_file_path(value, description)?;
    let mut current = root.to_path_buf();
    let components: Vec<_> = relative.components().collect();
    for (index, component) in components.iter().enumerate() {
        let Component::Normal(name) = component else { continue };
        current.push(name);
        let info = fs::symlink_metadata(&current)
            .map_err(|error| format!("Could not resolve {description} {}: {error}", current.display()))?;
        if info.file_type().is_symlink() || (index + 1 < components.len() && !info.is_dir()) {
            return Err(format!("The {description} must use regular files and directories without symbolic links."));
        }
    }
    let resolved = current.canonicalize().map_err(|error| format!("Could not resolve {description} {}: {error}", current.display()))?;
    if !resolved.starts_with(root) || !resolved.is_file() {
        return Err(format!("The {description} must be a regular file inside FullMeta."));
    }
    Ok(resolved)
}

fn checked_output_file(working_directory: &Path, value: &str) -> Result<(String, u64), String> {
    let relative = validate_relative_file_path(value, "expected output")?;
    let mut current = working_directory.to_path_buf();
    let components: Vec<_> = relative.components().collect();
    for (index, component) in components.iter().enumerate() {
        let Component::Normal(name) = component else { continue };
        current.push(name);
        let info = fs::symlink_metadata(&current)
            .map_err(|error| format!("The registered command did not create expected output {value:?}: {error}"))?;
        if info.file_type().is_symlink() || (index + 1 < components.len() && !info.is_dir()) {
            return Err(format!("Expected output {value:?} must use regular files and directories without symbolic links."));
        }
        if index + 1 == components.len() && !info.is_file() {
            return Err(format!("Expected output {value:?} is not a regular file."));
        }
    }
    let resolved = current.canonicalize().map_err(|error| format!("Could not resolve expected output {value:?}: {error}"))?;
    if !resolved.starts_with(working_directory) { return Err(format!("Expected output {value:?} escaped its working directory.")); }
    let bytes = fs::metadata(&resolved).map_err(display_error)?.len();
    Ok((value.replace('\\', "/"), bytes))
}

fn valid_identifier(value: &str) -> bool {
    let mut characters = value.chars();
    characters.next().is_some_and(|first| first.is_ascii_alphabetic())
        && characters.all(|character| character.is_ascii_alphanumeric())
        && value.len() <= 64
}

fn valid_operation_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 128
        && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
}

fn cancellation_id(request: &Request) -> Option<String> {
    serde_json::from_slice::<Value>(&request.body).ok()?
        .get("operationId")?.as_str().map(str::to_string)
}

fn finish_registered_operation(request: &Request, processes: &CommandProcesses) -> Result<Value, (u16, String)> {
    let input: Value = serde_json::from_slice(&request.body)
        .map_err(|error| (400, format!("Invalid operation completion JSON: {error}")))?;
    let id = input.get("operationId").and_then(Value::as_str)
        .filter(|id| valid_operation_id(id))
        .ok_or_else(|| (400, "A valid operation ID is required.".to_string()))?;
    let command_active = processes.by_operation_id.lock()
        .map_err(|error| (500, display_error(error)))?.contains_key(id);
    let stream_active = processes.schema_streams.lock()
        .map_err(|error| (500, display_error(error)))?.contains_key(id);
    let storage_active = processes.storage_operations.lock()
        .map_err(|error| (500, display_error(error)))?.contains_key(id);
    if command_active || stream_active || storage_active {
        return Err((409, "The operation has not stopped yet.".into()));
    }
    Ok(json!({ "operationId": id, "finished": true }))
}

fn check_local_origin(client: &TcpStream, request: &Request) -> Result<(), String> {
    let Some(origin) = header(&request.headers, "origin") else { return Ok(()) };
    let address = client.local_addr().map_err(display_error)?;
    let expected = format!("http://{address}");
    if origin != expected { return Err("Commands are accepted only from this local FullMeta page.".into()); }
    Ok(())
}

fn cancel_registered_command(root:&Path, request: &Request, processes: &CommandProcesses) -> Result<bool, (u16, String)> {
    let input: Value = serde_json::from_slice(&request.body)
        .map_err(|error| (400, format!("Invalid operation cancellation JSON: {error}")))?;
    let id = input.get("operationId").and_then(Value::as_str)
        .filter(|id| valid_operation_id(id))
        .ok_or_else(|| (400, "A valid operation ID is required.".to_string()))?;
    let child = processes.by_operation_id.lock()
        .map_err(|error| (500, display_error(error)))?
        .get(id).cloned();
    if let Some(child) = child {
        let mut child = child.lock().map_err(|error| (500, display_error(error)))?;
        if !terminate_command_tree(&mut child) {
            return Err((500, "The registered process tree could not be fully stopped.".into()));
        }
        return Ok(true);
    }
    let stream = processes.schema_streams.lock()
        .map_err(|error| (500, display_error(error)))?
        .get(id).cloned();
    if let Some(stream) = stream {
        if stream.document.is_some() && request_document_id(root,request).map_err(|e|(400,e))? != stream.document {
            return Err((409,"The operation belongs to a different document.".into()));
        }
        let mut child = stream.child.lock().map_err(|error| (500, display_error(error)))?;
        stream.cancellation_pending.store(true,Ordering::SeqCst);
        stream.cancelled.store(true, Ordering::SeqCst);
        if !terminate_command_tree(&mut child) {
            stream.cancelled.store(false, Ordering::SeqCst);
            stream.cancellation_pending.store(false, Ordering::SeqCst);
            return Err((500, "The registered process tree could not be fully stopped.".into()));
        }
        drop(child);
        if let (Some(action), Some(run_id)) = (
            stream.cancellation.as_ref(),
            stream.run_id.lock().map_err(|error| (500, display_error(error)))?.clone(),
        ) {
            match run_schema_cancellation_action(action,&run_id){
                Ok(outcome)=>{if let Ok(mut current)=stream.cancellation_outcome.lock(){*current=outcome;}},
                Err(message)=>{if let Ok(mut current)=stream.cancellation_outcome.lock(){*current=Some(json!({"state":"unknown","error":message}));}stream.cancellation_pending.store(false,Ordering::SeqCst);return Err((500,message));}
            }
        }
        stream.cancellation_pending.store(false,Ordering::SeqCst);
        return Ok(true);
    }
    let storage_operation = processes.storage_operations.lock()
        .map_err(|error| (500, display_error(error)))?
        .get(id).cloned();
    if let Some(cancelled) = storage_operation {
        cancelled.store(true, Ordering::SeqCst);
        return Ok(true);
    }
    Ok(false)
}

fn run_schema_cancellation_action(action: &SchemaCancellationAction, run_id: &str) -> Result<Option<Value>, String> {
    let mut command = Command::new(&action.executable);
    command.arg(&action.entry).current_dir(&action.working_directory)
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    for (name, value) in &action.environment { command.env(name, value); }
    command.env_remove("FULLMETA_OPERATION_CONTRACT");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command.spawn().map_err(|error| format!("Could not start the registered cancellation action: {error}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let request = serde_json::to_vec(&json!({ "runId":run_id })).map_err(display_error)?;
        stdin.write_all(&request).map_err(|error| format!("Could not send the cancellation request to its registered program: {error}"))?;
    }
    let output = child.wait_with_output().map_err(display_error)?;
    if !output.status.success() {
        let diagnostic = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if diagnostic.is_empty() { "The registered cancellation action failed.".into() } else { diagnostic });
    }
    if output.stdout.is_empty(){Ok(None)}else{serde_json::from_slice(&output.stdout).map(Some).map_err(|error|format!("The cancellation action returned invalid status JSON: {error}"))}
}

fn terminate_command_tree(child: &mut Child) -> bool {
    let root_pid = child.id();
    // Native streaming jobs get their own process group on Spark. Never
    // signal the shared group of the kernel or unrelated command children.
    #[cfg(target_os="linux")]
    if child.try_wait().ok()==Some(None) {
        unsafe extern "C" { fn getpgid(pid:i32)->i32; fn kill(pid:i32,sig:i32)->i32; }
        let pid=root_pid as i32;
        if pid>1 && unsafe {getpgid(pid)==pid && kill(-pid,9)==0} {return child.wait().is_ok();}
    }
    let root_stopped = match child.try_wait() {
        Ok(Some(_)) => true,
        Ok(None) => match child.kill() {
            Ok(()) => child.wait().is_ok(),
            Err(_) => child.try_wait().ok().flatten().is_some(),
        },
        Err(_) => false,
    };
    if !root_stopped {
        return false;
    }

    #[cfg(windows)]
    {
        terminate_windows_process_descendants(root_pid)
    }
    #[cfg(not(windows))]
    {
        let _ = root_pid;
        true
    }
}

#[cfg(windows)]
fn terminate_windows_process_descendants(root_pid: u32) -> bool {
    use std::ffi::c_void;

    #[repr(C)]
    struct ProcessEntry32W {
        size: u32,
        usage: u32,
        process_id: u32,
        default_heap_id: usize,
        module_id: u32,
        thread_count: u32,
        parent_process_id: u32,
        base_priority: i32,
        flags: u32,
        executable: [u16; 260],
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateToolhelp32Snapshot(flags: u32, process_id: u32) -> *mut c_void;
        fn Process32FirstW(snapshot: *mut c_void, entry: *mut ProcessEntry32W) -> i32;
        fn Process32NextW(snapshot: *mut c_void, entry: *mut ProcessEntry32W) -> i32;
        fn CloseHandle(handle: *mut c_void) -> i32;
        fn OpenProcess(access: u32, inherit_handle: i32, process_id: u32) -> *mut c_void;
        fn TerminateProcess(process: *mut c_void, exit_code: u32) -> i32;
        fn WaitForSingleObject(handle: *mut c_void, milliseconds: u32) -> u32;
        fn GetLastError() -> u32;
    }

    fn process_parents() -> Option<std::collections::HashMap<u32, u32>> {
        const TH32CS_SNAPPROCESS: u32 = 0x0000_0002;
        const INVALID_HANDLE_VALUE: isize = -1;
        const ERROR_NO_MORE_FILES: u32 = 18;

        let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
        if snapshot.is_null() || snapshot as isize == INVALID_HANDLE_VALUE {
            return None;
        }
        let mut entry = ProcessEntry32W {
            size: std::mem::size_of::<ProcessEntry32W>() as u32,
            usage: 0,
            process_id: 0,
            default_heap_id: 0,
            module_id: 0,
            thread_count: 0,
            parent_process_id: 0,
            base_priority: 0,
            flags: 0,
            executable: [0; 260],
        };
        let mut parents = std::collections::HashMap::new();
        let first = unsafe { Process32FirstW(snapshot, &mut entry) } != 0;
        if !first {
            let error = unsafe { GetLastError() };
            unsafe { CloseHandle(snapshot) };
            return (error == ERROR_NO_MORE_FILES).then_some(parents);
        }
        loop {
            parents.insert(entry.process_id, entry.parent_process_id);
            entry.size = std::mem::size_of::<ProcessEntry32W>() as u32;
            if unsafe { Process32NextW(snapshot, &mut entry) } == 0 {
                let error = unsafe { GetLastError() };
                unsafe { CloseHandle(snapshot) };
                return (error == ERROR_NO_MORE_FILES).then_some(parents);
            }
        }
    }

    fn list_descendants(root_pid: u32, parents: &std::collections::HashMap<u32, u32>) -> Vec<(u32, usize)> {
        let mut depth = std::collections::HashMap::from([(root_pid, 0usize)]);
        loop {
            let mut changed = false;
            for (&process_id, &parent_id) in parents {
                if depth.contains_key(&process_id) {
                    continue;
                }
                if let Some(parent_depth) = depth.get(&parent_id).copied() {
                    depth.insert(process_id, parent_depth + 1);
                    changed = true;
                }
            }
            if !changed {
                break;
            }
        }
        let mut result: Vec<_> = depth.into_iter().filter(|(pid, _)| *pid != root_pid).collect();
        result.sort_by_key(|(_, level)| std::cmp::Reverse(*level));
        result
    }

    fn terminate_process(root_pid: u32, process_id: u32) -> bool {
        const PROCESS_TERMINATE: u32 = 0x0001;
        const SYNCHRONIZE: u32 = 0x0010_0000;
        const WAIT_OBJECT_0: u32 = 0;
        const ERROR_INVALID_PARAMETER: u32 = 87;

        let process = unsafe { OpenProcess(PROCESS_TERMINATE | SYNCHRONIZE, 0, process_id) };
        if process.is_null() {
            return unsafe { GetLastError() } == ERROR_INVALID_PARAMETER;
        }
        let Some(parents) = process_parents() else {
            unsafe { CloseHandle(process) };
            return false;
        };
        if !list_descendants(root_pid, &parents)
            .iter()
            .any(|(descendant_id, _)| *descendant_id == process_id)
        {
            unsafe { CloseHandle(process) };
            return true;
        }
        let already_stopped = unsafe { WaitForSingleObject(process, 0) } == WAIT_OBJECT_0;
        if already_stopped {
            unsafe { CloseHandle(process) };
            return true;
        }
        if unsafe { TerminateProcess(process, 1) } == 0 {
            let stopped = unsafe { WaitForSingleObject(process, 0) } == WAIT_OBJECT_0;
            unsafe { CloseHandle(process) };
            return stopped;
        }
        let wait = unsafe { WaitForSingleObject(process, 2000) };
        unsafe { CloseHandle(process) };
        wait == WAIT_OBJECT_0
    }

    let started = std::time::Instant::now();
    loop {
        let Some(parents) = process_parents() else { return false };
        let descendants = list_descendants(root_pid, &parents);
        if descendants.is_empty() {
            return true;
        }
        for (process_id, _) in descendants {
            if !terminate_process(root_pid, process_id) {
                return false;
            }
        }
        if started.elapsed() >= Duration::from_secs(3) {
            let Some(parents) = process_parents() else { return false };
            return list_descendants(root_pid, &parents).is_empty();
        }
        thread::sleep(Duration::from_millis(20));
    }
}

fn read_stream_tail(stream: Option<impl Read>, limit: usize) -> Vec<u8> {
    let Some(mut stream) = stream else { return Vec::new() };
    let mut tail = Vec::new();
    let mut chunk = [0_u8; 4096];
    loop {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(count) => {
                tail.extend_from_slice(&chunk[..count]);
                if tail.len() > limit { tail.drain(..tail.len() - limit); }
            }
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => break,
        }
    }
    tail
}

impl DocumentKernels {
    fn enter(&self, file_id: String, reject_if_busy: bool) -> Result<KernelQueueGuard<'_>, ()> {
        self.reserve(file_id, reject_if_busy, false)
    }

    fn enter_static_read(&self, file_id: String) -> Result<KernelQueueGuard<'_>, ()> {
        self.reserve(file_id, true, true)
    }

    fn reserve(&self, file_id: String, reject_if_busy: bool, shared_read: bool) -> Result<KernelQueueGuard<'_>, ()> {
        // Reserve a ticket before releasing the registry lock so cleanup
        // always sees incoming requests. Never hold the registry while waiting.
        let mut contexts = self.by_file_id.lock().unwrap_or_else(|p| p.into_inner());
        let kernel = Arc::clone(contexts.entry(file_id.clone()).or_default());
        let mut state = kernel.state.lock().unwrap_or_else(|p| p.into_inner());
        // Concurrent readers share one ticket. Once a writer queues, no
        // subsequent reader may overtake it or delay its admission.
        if shared_read && state.readers > 0 && state.next_ticket == state.serving.wrapping_add(1) {
            state.readers += 1;
            drop(state);
            return Ok(KernelQueueGuard { registry: self, file_id, kernel });
        }
        if reject_if_busy && (state.active || state.next_ticket != state.serving) {
            return Err(());
        }
        let ticket = state.next_ticket;
        state.next_ticket = state.next_ticket.wrapping_add(1);
        drop(contexts);
        while ticket != state.serving || state.active {
            state = kernel.changed.wait(state).unwrap_or_else(|p| p.into_inner());
        }
        state.active = true;
        state.readers = usize::from(shared_read);
        drop(state);
        Ok(KernelQueueGuard { registry: self, file_id, kernel })
    }
}

fn request_document_id(root: &Path, request: &Request) -> Result<Option<String>, String> {
    let from_header = header(&request.headers, "x-fullmeta-document").map(percent_decode);
    let query = request.target.split_once('?').map(|(_, query)| query).unwrap_or_default();
    let route = request.target.split('?').next().unwrap_or(&request.target);
    if route == "/api/model" && request.method == "GET" {
        if let (Some(folder), Some(file)) = (query_parameter(query, "folder"), query_parameter(query, "file")) {
            let selected = if folder == "." { file } else { format!("{folder}/{file}") };
            if let Ok(id) = canonical_document_id(root, &selected) { return Ok(Some(id)); }
        }
    }
    let direct_json = if !route.starts_with("/api/") && (route.to_ascii_lowercase().ends_with(".json") || fmeta::stem(&route).is_some()) {
        Some(percent_decode(route.trim_start_matches('/')))
    } else {
        None
    };
    let Some(value) = from_header.or(direct_json) else { return Ok(None) };
    canonical_document_id(root, &value).map(Some)
}

fn canonical_document_id(root: &Path, value: &str) -> Result<String, String> {
    let normalized = value.replace('\\', "/");
    let relative_path = Path::new(&normalized);
    if relative_path.is_absolute() {
        return Err("Choose a document inside FullMeta.".into());
    }
    let mut parts = Vec::<String>::new();
    for component in relative_path.components() {
        match component {
            Component::Normal(part) => parts.push(part.to_string_lossy().into_owned()),
            Component::CurDir => {}
            Component::ParentDir => {
                if parts.pop().is_none() {
                    return Err("Choose a document inside FullMeta.".into());
                }
            }
            Component::RootDir | Component::Prefix(_) => return Err("Choose a document inside FullMeta.".into()),
        }
    }
    if parts.first().is_some_and(|part| part.eq_ignore_ascii_case(".server-control") || part == ".git") {
        return Err("Choose a document inside FullMeta.".into());
    }
    let mut candidate = root.to_path_buf();
    for (index, part) in parts.iter().enumerate() {
        candidate.push(part);
        match fs::symlink_metadata(&candidate) {
            Ok(info) => {
                if info.file_type().is_symlink() || (index + 1 < parts.len() && !info.is_dir()) || (index + 1 == parts.len() && !info.is_file()) {
                    return Err("Opened files must be regular files in real directories without links.".into());
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                if index + 1 < parts.len() {
                    let remaining = parts[index + 1..]
                        .iter()
                        .fold(PathBuf::new(), |mut path, part| { path.push(part); path });
                    candidate.push(remaining);
                }
                break;
            }
            Err(error) => return Err(display_error(error)),
        }
    }
    if candidate.starts_with(root) {
        let id = candidate.to_string_lossy().into_owned();
        Ok(if cfg!(windows) { id.to_lowercase() } else { id })
    } else {
        Err("Choose a document inside FullMeta.".into())
    }
}

fn query_parameter(query: &str, wanted: &str) -> Option<String> {
    query.split('&').find_map(|field| {
        let (key, value) = field.split_once('=').unwrap_or((field, ""));
        (percent_decode(key).eq_ignore_ascii_case(wanted)).then(|| percent_decode(value))
    })
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let (Some(high), Some(low)) = (hex_digit(bytes[index + 1]), hex_digit(bytes[index + 2])) {
                decoded.push((high << 4) | low);
                index += 3;
                continue;
            }
        }
        decoded.push(if bytes[index] == b'+' { b' ' } else { bytes[index] });
        index += 1;
    }
    String::from_utf8_lossy(&decoded).into_owned()
}

fn hex_digit(value: u8) -> Option<u8> {
    match value {
        b'0'..=b'9' => Some(value - b'0'),
        b'a'..=b'f' => Some(value - b'a' + 10),
        b'A'..=b'F' => Some(value - b'A' + 10),
        _ => None,
    }
}

fn read_request(stream: &mut TcpStream) -> Result<Option<Request>, String> {
    let mut reader = BufReader::new(stream.try_clone().map_err(display_error)?);
    let mut request_line = Vec::new();
    if reader.read_until(b'\n', &mut request_line).map_err(display_error)? == 0 {
        return Ok(None);
    }
    let request_line = String::from_utf8_lossy(&request_line).trim_end().to_string();
    let mut parts = request_line.split_whitespace();
    let method = parts.next().ok_or("HTTP request has no method")?.to_string();
    let target = parts.next().ok_or("HTTP request has no target")?.to_string();
    if parts.next().is_none() {
        return Err("HTTP request has no protocol version".into());
    }

    let mut headers = Vec::new();
    let mut header_bytes = request_line.len();
    loop {
        let mut line = Vec::new();
        reader.read_until(b'\n', &mut line).map_err(display_error)?;
        header_bytes = header_bytes.saturating_add(line.len());
        if header_bytes > MAX_HEADER_BYTES {
            return Err("HTTP request headers exceed the 64 KiB limit".into());
        }
        if line == b"\r\n" || line == b"\n" {
            break;
        }
        if line.is_empty() {
            return Err("HTTP request ended before its header block was complete".into());
        }
        headers.push(String::from_utf8_lossy(&line).trim_end().to_string());
    }

    let chunked = header(&headers, "transfer-encoding")
        .is_some_and(|value| value.to_ascii_lowercase().contains("chunked"));
    if header(&headers, "expect").is_some_and(|value| value.eq_ignore_ascii_case("100-continue")) {
        stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").map_err(display_error)?;
        stream.flush().map_err(display_error)?;
    }
    let mut body = Vec::new();
    if chunked {
        read_chunked_body(&mut reader, &mut body)?;
    } else if let Some(length) = header(&headers, "content-length") {
        let length = length
            .parse::<usize>()
            .map_err(|_| "Invalid HTTP Content-Length header")?;
        if length > MAX_BODY_BYTES {
            return Err("HTTP request body exceeds the 512 MiB limit".into());
        }
        body.resize(length, 0);
        reader.read_exact(&mut body).map_err(display_error)?;
    }
    Ok(Some(Request { method, target, headers, body }))
}

fn read_chunked_body(reader: &mut impl BufRead, body: &mut Vec<u8>) -> Result<(), String> {
    loop {
        let mut line = Vec::new();
        reader.read_until(b'\n', &mut line).map_err(display_error)?;
        let text = String::from_utf8_lossy(&line);
        let size_text = text.trim().split(';').next().unwrap_or_default();
        let size = usize::from_str_radix(size_text, 16).map_err(|_| "Invalid HTTP chunk size")?;
        if size == 0 {
            loop {
                line.clear();
                reader.read_until(b'\n', &mut line).map_err(display_error)?;
                if line == b"\r\n" || line == b"\n" || line.is_empty() {
                    return Ok(());
                }
            }
        }
        if body.len().saturating_add(size) > MAX_BODY_BYTES {
            return Err("HTTP request body exceeds the 512 MiB limit".into());
        }
        let start = body.len();
        body.resize(start + size, 0);
        reader.read_exact(&mut body[start..]).map_err(display_error)?;
        let mut ending = [0; 2];
        reader.read_exact(&mut ending).map_err(display_error)?;
        if ending != *b"\r\n" {
            return Err("Malformed HTTP chunk terminator".into());
        }
    }
}

fn write_json(stream: &mut TcpStream, status: u16, value: Value) -> Result<(), String> {
    let body = serde_json::to_vec(&value).map_err(display_error)?;
    let reason = match status {
        201 => "Created",
        400 => "Bad Request",
        413 => "Payload Too Large",
        415 => "Unsupported Media Type",
        405 => "Method Not Allowed",
        403 => "Forbidden",
        409 => "Conflict",
        404 => "Not Found",
        500 => "Internal Server Error",
        503 => "Service Unavailable",
        _ => "OK",
    };
    write_response(stream, status, reason, "application/json; charset=utf-8", &body)
}

fn write_json_with_allow(stream: &mut TcpStream, status: u16, allowed: &[String], value: Value) -> Result<(), String> {
    let body = serde_json::to_vec(&value).map_err(display_error)?;
    write!(stream,
        "HTTP/1.1 {status} Method Not Allowed\r\nContent-Type: application/json; charset=utf-8\r\nAllow: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        allowed.join(", "), body.len()).map_err(display_error)?;
    stream.write_all(&body).map_err(display_error)?;
    stream.flush().map_err(display_error)
}

fn write_response(
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    content_type: &str,
    body: &[u8],
) -> Result<(), String> {
    write!(
        stream,
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    )
    .map_err(display_error)?;
    stream.write_all(body).map_err(display_error)?;
    stream.flush().map_err(display_error)
}

fn header<'a>(headers: &'a [String], name: &str) -> Option<&'a str> {
    headers.iter().find_map(|line| {
        let (candidate, value) = line.split_once(':')?;
        candidate.eq_ignore_ascii_case(name).then(|| value.trim())
    })
}

// Browsers omit Origin on ordinary same-origin GET requests. Checking Host on
// every route prevents a remote domain rebound to loopback from reading files.
fn valid_loopback_host(headers: &[String], port: u16) -> bool {
    let mut hosts = headers.iter().filter_map(|line| {
        let (name, value) = line.split_once(':')?;
        name.eq_ignore_ascii_case("host").then(|| value.trim())
    });
    let Some(host) = hosts.next() else { return false };
    if hosts.next().is_some() { return false; }
    host.eq_ignore_ascii_case(&format!("127.0.0.1:{port}"))
        || host.eq_ignore_ascii_case(&format!("localhost:{port}"))
        || port == 80 && (host == "127.0.0.1" || host.eq_ignore_ascii_case("localhost"))
}

#[cfg(test)]
mod local_host_security_tests {
    use super::valid_loopback_host;
    fn headers(values: &[&str]) -> Vec<String> { values.iter().map(|s| s.to_string()).collect() }
    #[test]
    fn host_must_be_a_unique_local_authority_for_the_listening_port() {
        assert!(valid_loopback_host(&headers(&["Host: 127.0.0.1:8765"]), 8765));
        assert!(valid_loopback_host(&headers(&["hOsT: LOCALHOST:8765"]), 8765));
        assert!(valid_loopback_host(&headers(&["Host: 127.0.0.1"]), 80));
        for values in [vec![], vec!["Host: evil.example:8765"], vec!["Host: 127.0.0.1:8766"],
            vec!["Host: 127.0.0.1:8765", "host: evil.example:8765"], vec!["Host: 127.0.0.1:8765.evil.example"]] {
            assert!(!valid_loopback_host(&headers(&values), 8765));
        }
    }
}

fn constant_time_equal(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    left.iter().zip(right).fold(0_u8, |difference, (a, b)| difference | (a ^ b)) == 0
}

fn display_error(error: impl std::fmt::Display) -> String {
    error.to_string()
}

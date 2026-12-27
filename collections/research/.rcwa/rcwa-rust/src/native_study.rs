use fullmeta_operation_contracts_sdk::{ContractIdentity, Contracts, Diagnostic, Error};
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{self, Write},
    path::{Path, PathBuf},
};

pub const ENTRY: &str = "--operation-study";
const PROGRAM: &str = "rcwa-engine";
const OPERATION: &str = "rcwa.studyRun";
const REGISTRY: &[u8] = include_bytes!("../../native-operations.json");
const FILES: [&str; 4] = ["request.json", "result.json", "spectrum.json", "run.json"];
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

fn contracts() -> Result<Contracts> {
    let executable = env::current_exe()?;
    #[cfg(target_os = "linux")]
    {
        let directory = executable.parent().ok_or("Missing engine directory")?;
        fullmeta_core_sdk::configure_library_path(directory.join("libfullmeta_core.so"))?;
    }
    let dll = env::var_os("FULLMETA_CONTRACTS_DLL")
        .map(PathBuf::from)
        .or_else(|| {
            #[cfg(windows)]
            if let Some(dir) = executable.parent() {
                let local = dir.join("fullmeta_operation_contracts.dll");
                if local.is_file() { return Some(local); }
            }
            #[cfg(target_os = "linux")]
            if let Some(dir) = executable.parent() {
                return Some(dir.join("libfullmeta_operation_contracts.so"));
            }
            executable.ancestors().find_map(|ancestor| {
                let candidate = ancestor
                    .join("platform/operation-contracts-rust/lib/fullmeta_operation_contracts.dll");
                candidate.is_file().then_some(candidate)
            })
        })
        .ok_or("The FullMeta operation-contracts DLL is unavailable.")?;
    Ok(Contracts::open(dll, REGISTRY)?)
}

pub fn describe() -> Result<()> {
    emit(&contracts()?.describe(Some(PROGRAM))?)
}

pub fn run() -> Result<bool> {
    let contracts = contracts()?;
    let identity = contracts
        .binding_from_environment(PROGRAM, ENTRY)?
        .ok_or("This entry requires a checked FullMeta operation binding.")?;
    if identity.id != OPERATION {
        return Err("The supplied operation does not match the RCWA Study entry.".into());
    }
    let result = (|| {
        let input = serde_json::from_reader(io::stdin().lock())?;
        contracts.validate_input(OPERATION, &input)?;
        execute(&contracts, &identity, input)
    })();
    if let Err(error) = result {
        let diagnostics = match error.downcast_ref::<Error>() {
            Some(Error::Validation(issues)) => issues.clone(),
            Some(Error::Diagnostic(issue)) => vec![issue.clone()],
            _ => vec![Diagnostic::new(
                "RCWA_STUDY_FAILED",
                error.to_string(),
                None,
                "study",
            )],
        };
        let mut event = contracts.error_event(&diagnostics)?;
        event["operationContract"] = identity.as_json();
        contracts.validate_event(OPERATION, &event)?;
        emit(&event)?;
        return Ok(false);
    }
    Ok(true)
}

fn context_path(root: &Path, name: &str) -> Result<PathBuf> {
    let value = env::var_os(name).ok_or_else(|| format!("The Kernel did not supply {name}."))?;
    let path = root.join(value).canonicalize()?;
    if !path.starts_with(root) || !path.is_file() {
        return Err(format!("{name} must identify a file inside the FullMeta workspace.").into());
    }
    Ok(path)
}

fn checked_name(value: &str) -> bool {
    !value.is_empty()
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn execute(contracts: &Contracts, identity: &ContractIdentity, input: Value) -> Result<()> {
    let root = PathBuf::from(
        env::var_os("FULLMETA_ROOT").ok_or("The Kernel did not supply the workspace root.")?,
    )
    .canonicalize()?;
    let document = context_path(&root, "FULLMETA_DOCUMENT")?;
    let schema = context_path(&root, "FULLMETA_MODEL_SCHEMA_FILE")?;
    let project = document
        .parent()
        .ok_or("The opened model has no task directory.")?;
    let document_file = document
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or("The model filename is invalid.")?;
    let saved: Value = serde_json::from_reader(fs::File::open(&document)?)?;
    let key = saved["x-fullmeta-schema"].as_str().or_else(||saved["x-fullmeta-schema"]["name"].as_str()).ok_or("Missing interpreter")?;
    if key.is_empty() || !key.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b,b'-'|b'_')) {
        return Err("Invalid interpreter name.".into());
    }
    let expected=project.ancestors().take_while(|p|p.starts_with(&root))
        .map(|p|p.join(format!("{key}.method"))).find(|p|fs::symlink_metadata(p).is_ok());
    if expected.as_ref()!=Some(&schema) {
        return Err("RCWA interpreter mismatch.".into());
    }
    if !same_json_model(&saved, &input["model"]) {
        return Err("The saved model differs from the Study input. Save or reopen the current model before running.".into());
    }
    let operation_id = env::var("FULLMETA_OPERATION_ID")?;
    let runs_name = env::var("FULLMETA_RUNS_DIRECTORY")?;
    if !checked_name(&operation_id) || operation_id.len() > 100 || !checked_name(&runs_name) {
        return Err("The Kernel supplied an invalid RCWA operation or storage name.".into());
    }
    let started_at = utc_timestamp();
    let runs = project.join(runs_name);
    match fs::create_dir(&runs) {
        Ok(()) => {}
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
        Err(error) => return Err(error.into()),
    }
    let metadata = fs::symlink_metadata(&runs)?;
    if !metadata.is_dir() || is_link(&metadata) {
        return Err("RCWA run storage must be a regular directory.".into());
    }
    let directory = runs.join(&operation_id);
    fs::create_dir(&directory)
        .map_err(|error| format!("Could not reserve the RCWA run ID: {error}"))?;
    let mut request = saved;
    let study = if let Some(sweep) = input.get("angleSweep") {
        request["angleSweep"] = sweep.clone();
        json!({"id":"rcwa-angle-sweep","name":"RCWA incidence angle sweep"})
    } else if let Some(sweep) = input.get("parameterSweep") {
        request["parameterSweep"] = sweep.clone();
        if sweep.get("secondParameter").is_some() {
            json!({"id":"rcwa-two-parameter-sweep","name":"RCWA two-parameter sweep"})
        } else if sweep["wavelengthSweep"] == true {
            json!({"id":"rcwa-parameter-wavelength-sweep","name":"RCWA parameter × wavelength sweep"})
        } else {
            json!({"id":"rcwa-parameter-sweep","name":"RCWA parameter sweep"})
        }
    } else if let Some(configuration) = input.get("fieldMap") {
        request["fieldMap"] = configuration.clone();
        json!({"id":"rcwa-field-map","name":"RCWA field map"})
    } else if let Some(configuration) = input.get("convergence") {
        request["convergence"] = configuration.clone();
        json!({"id":"rcwa-convergence","name":"RCWA convergence check"})
    } else {
        json!({"id":"rcwa-spectrum","name":"RCWA spectrum"})
    };
    let start = json!({
        "type":"start", "state":"running", "message":"Calculating the RCWA study…",
        "operationId":operation_id,"runId":operation_id,"operationContract":identity.as_json()
    });
    contracts.validate_event(OPERATION, &start)?;
    emit(&start)?;

    let spectrum = crate::solve_request(&request)?;
    crate::write_study_artifacts(&directory, &request, &spectrum)?;
    let relative = directory
        .strip_prefix(&root)?
        .to_str()
        .ok_or("Invalid RCWA run path.")?
        .replace('\\', "/");
    let output_files: Vec<_> = FILES
        .iter()
        .map(|file| format!("{relative}/{file}"))
        .collect();
    let completed = json!({
        "type":"complete", "state":"success", "message":"RCWA study completed. Open Results to view the spectrum.",
        "operationId":operation_id,"runId":operation_id,"operationContract":identity.as_json(),
        "study":study,"outputFiles":output_files
    });
    contracts.validate_event(OPERATION, &completed)?;
    let manifest = json!({
        "application":"rcwa", "state":"completed", "documentFile":document_file,
        "operationId":operation_id,"runId":operation_id,"operationContract":identity.as_json(),
        "startedAt":started_at,"completedAt":utc_timestamp(),"study":study,"artifacts":&FILES[..3]
    });
    crate::write_artifact(directory.join("run.json.pending"), &manifest)?;
    fs::rename(
        directory.join("run.json.pending"),
        directory.join("run.json"),
    )?;
    emit(&completed)
}

// The editor serializes integral JSON numbers without a decimal point.
fn same_json_model(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(a), Value::Number(b)) => {
            a == b
                || a.to_string() == b.to_string()
                || (a.is_f64() != b.is_f64()
                    && a.as_f64() == b.as_f64()
                    && a.as_f64()
                        .is_some_and(|value| value.abs() <= 9_007_199_254_740_991.0))
        }
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(a, b)| same_json_model(a, b))
        }
        (Value::Object(a), Value::Object(b)) => {
            a.len() == b.len()
                && a.iter()
                    .all(|(key, a)| b.get(key).is_some_and(|b| same_json_model(a, b)))
        }
        _ => a == b,
    }
}

fn emit(event: &Value) -> Result<()> {
    let mut output = io::stdout().lock();
    serde_json::to_writer(&mut output, event)?;
    writeln!(output)?;
    output.flush()?;
    Ok(())
}

fn is_link(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_type().is_symlink() || metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        metadata.file_type().is_symlink()
    }
}

fn utc_timestamp() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let elapsed = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    let days = (elapsed.as_secs() / 86_400) as i64;
    let seconds = elapsed.as_secs() % 86_400;
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = mp + if mp < 10 { 3 } else { -9 };
    let year = y + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        seconds / 3600,
        seconds / 60 % 60,
        seconds % 60,
        elapsed.subsec_millis()
    )
}


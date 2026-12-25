//! Shared run field-artifact handling. Callers select their own output files
//! and attach metadata; this module does not interpret scenario filenames.

#[path = "study_fingerprint.rs"]
mod study_fingerprint;

use serde_json::{Value, json};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

type Result<T> = std::result::Result<T, String>;

pub(super) fn completion_solver_log_files(run_directory: &str) -> [String; 3] {
    [
        "logs/solver.stdout.log",
        "logs/solver.stderr.log",
        "logs/solver-stage-timings.csv",
    ]
    .map(|path| format!("{run_directory}/{path}"))
}

/// Publish the Gmsh log for every prepared geometry case into this Study run.
/// Mesh caches are shared between studies, so their source logs cannot be
/// listed directly in a run's completion output.
pub(super) fn copy_case_mesh_logs(
    mesh_log_sources: &[PathBuf],
    logs_directory: &Path,
    run_directory: &str,
) -> Result<Vec<String>> {
    if mesh_log_sources.is_empty() {
        return Err("A successful Study must include at least one case mesh log.".into());
    }
    let logs_metadata = fs::symlink_metadata(logs_directory).map_err(|error| error.to_string())?;
    if is_link(&logs_metadata) || !logs_metadata.is_dir() {
        return Err("The Study logs directory must be a real directory.".into());
    }

    let mut output_files = Vec::with_capacity(mesh_log_sources.len());
    for (index, source) in mesh_log_sources.iter().enumerate() {
        let source_metadata = fs::symlink_metadata(source).map_err(|error| error.to_string())?;
        if is_link(&source_metadata) || !source_metadata.is_file() || source_metadata.len() == 0 {
            return Err(format!(
                "Case {} Gmsh log is not a nonempty regular file.",
                index + 1
            ));
        }
        let filename = if mesh_log_sources.len() == 1 {
            "gmsh.log".to_string()
        } else {
            format!("case-{:04}-gmsh.log", index + 1)
        };
        let destination = logs_directory.join(&filename);
        match fs::symlink_metadata(&destination) {
            Ok(metadata) if is_link(&metadata) || !metadata.is_file() => {
                return Err(format!(
                    "Study mesh-log destination {} must be a regular file.",
                    destination.display()
                ));
            }
            Ok(_) => fs::remove_file(&destination).map_err(|error| error.to_string())?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.to_string()),
        }
        let copied_bytes = fs::copy(source, &destination).map_err(|error| error.to_string())?;
        let destination_metadata =
            fs::symlink_metadata(&destination).map_err(|error| error.to_string())?;
        if is_link(&destination_metadata)
            || !destination_metadata.is_file()
            || destination_metadata.len() == 0
            || destination_metadata.len() != copied_bytes
            || copied_bytes != source_metadata.len()
        {
            return Err(format!(
                "Published case {} Gmsh log failed its file-integrity check.",
                index + 1
            ));
        }
        output_files.push(format!("{run_directory}/logs/{filename}"));
    }
    Ok(output_files)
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

fn field_filename(name: &str) -> Result<()> {
    if Path::new(name).file_name().and_then(|value| value.to_str()) != Some(name)
        || name.contains('/')
        || name.contains('\\')
        || !name.ends_with(".json")
    {
        return Err(
            "A field artifact must be a JSON filename inside its run output directory.".into(),
        );
    }
    Ok(())
}

fn regular_field_file(path: &Path) -> Result<()> {
    let metadata = fs::symlink_metadata(path).map_err(|error| error.to_string())?;
    #[cfg(windows)]
    let is_link = {
        use std::os::windows::fs::MetadataExt;
        metadata.file_type().is_symlink() || metadata.file_attributes() & 0x400 != 0
    };
    #[cfg(not(windows))]
    let is_link = metadata.file_type().is_symlink();
    if is_link || !metadata.is_file() || metadata.len() == 0 {
        return Err(format!(
            "Field artifact {} is not a nonempty regular file.",
            path.display()
        ));
    }
    Ok(())
}

#[cfg(test)]
mod completion_output_tests {
    use super::{completion_solver_log_files, copy_case_mesh_logs, register_time_field_file};
    use serde_json::json;

    #[test]
    fn completion_log_paths_are_bound_to_the_run_directory() {
        assert_eq!(
            completion_solver_log_files("data/example/fem_runs/run-1"),
            [
                "data/example/fem_runs/run-1/logs/solver.stdout.log",
                "data/example/fem_runs/run-1/logs/solver.stderr.log",
                "data/example/fem_runs/run-1/logs/solver-stage-timings.csv",
            ]
        );
    }

    #[test]
    fn case_mesh_logs_are_copied_into_their_study_run() {
        let name = format!(
            "fullmeta-mesh-logs-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let directory = std::env::temp_dir().join(name);
        let sources = directory.join("shared-mesh");
        let logs = directory.join("run").join("logs");
        std::fs::create_dir_all(&sources).unwrap();
        std::fs::create_dir_all(&logs).unwrap();
        let first = sources.join("first-gmsh.log");
        let second = sources.join("second-gmsh.log");
        std::fs::write(&first, b"first mesh log\n").unwrap();
        std::fs::write(&second, b"second mesh log\n").unwrap();

        let paths = copy_case_mesh_logs(&[first.clone(), second.clone()], &logs, "data/p/run")
            .unwrap();
        assert_eq!(
            paths,
            [
                "data/p/run/logs/case-0001-gmsh.log",
                "data/p/run/logs/case-0002-gmsh.log",
            ]
        );
        assert_eq!(
            std::fs::read(logs.join("case-0001-gmsh.log")).unwrap(),
            std::fs::read(first).unwrap()
        );
        assert_eq!(
            std::fs::read(logs.join("case-0002-gmsh.log")).unwrap(),
            std::fs::read(second).unwrap()
        );
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn one_case_mesh_log_keeps_the_standard_filename_and_rejects_empty_input() {
        let name = format!(
            "fullmeta-single-mesh-log-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let directory = std::env::temp_dir().join(name);
        let logs = directory.join("logs");
        std::fs::create_dir_all(&logs).unwrap();
        let source = directory.join("mesh-gmsh.log");
        std::fs::write(&source, b"gmsh completed\n").unwrap();
        assert_eq!(
            copy_case_mesh_logs(&[source], &logs, "data/p/run").unwrap(),
            ["data/p/run/logs/gmsh.log"]
        );
        let empty = directory.join("empty-gmsh.log");
        std::fs::write(&empty, b"").unwrap();
        assert!(copy_case_mesh_logs(&[empty], &logs, "data/p/run").is_err());
        assert!(copy_case_mesh_logs(&[], &logs, "data/p/run").is_err());
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn time_artifacts_preserve_case_and_physical_sample_identity() {
        let name = format!(
            "fullmeta-transient-artifact-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let directory = std::env::temp_dir().join(name);
        std::fs::create_dir(&directory).unwrap();
        std::fs::write(directory.join("field.json"), "{}").unwrap();
        let registered = register_time_field_file(
            &directory,
            "field.json",
            2,
            3,
            0.25,
            &json!({"studyId":"study-a"}),
        );
        let invalid =
            register_time_field_file(&directory, "field.json", 2, 3, f64::NAN, &json!({}));
        std::fs::remove_file(directory.join("field.json")).unwrap();
        std::fs::remove_dir(directory).unwrap();
        let value = registered.unwrap();
        assert_eq!(value["caseIndex"], 2);
        assert_eq!(value["sampleIndex"], 3);
        assert_eq!(value["timeSeconds"], 0.25);
        assert_eq!(value["studyId"], "study-a");
        assert!(invalid.is_err());
    }
}

pub(super) fn register_case_field_file(
    output_directory: &Path,
    name: &str,
    case_index: usize,
    metadata: &Value,
) -> Result<Value> {
    field_filename(name)?;
    regular_field_file(&output_directory.join(name))?;
    let mut artifact = metadata
        .as_object()
        .ok_or("Field artifact metadata must be an object.")?
        .clone();
    artifact.insert("name".into(), json!(name));
    artifact.insert("caseIndex".into(), json!(case_index));
    Ok(Value::Object(artifact))
}

/// Register one time sample within a parameter-sweep case. The run remains
/// associated with its Study through the existing run manifest; this metadata
/// identifies the independent case and its physical time, not a frequency.
pub(super) fn register_time_field_file(
    output_directory: &Path,
    name: &str,
    case_index: usize,
    sample_index: usize,
    time_seconds: f64,
    metadata: &Value,
) -> Result<Value> {
    if !time_seconds.is_finite() {
        return Err("A time field artifact requires a finite time in seconds.".into());
    }
    let mut artifact = register_case_field_file(output_directory, name, case_index, metadata)?;
    let object = artifact
        .as_object_mut()
        .ok_or("Internal field artifact metadata is invalid.")?;
    object.insert("sampleIndex".into(), json!(sample_index));
    object.insert("timeSeconds".into(), json!(time_seconds));
    Ok(artifact)
}

pub(super) fn collect_case_field_files(
    case_directory: &Path,
    output_directory: &Path,
    case_index: usize,
    metadata: &Value,
    include_filename: impl Fn(&str) -> bool,
) -> Result<Vec<Value>> {
    let mut entries = fs::read_dir(case_directory)
        .map_err(|error| error.to_string())?
        .collect::<std::io::Result<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    entries.sort_by_key(|entry| entry.file_name());
    let mut artifacts = Vec::new();
    for entry in entries {
        let source_name = entry
            .file_name()
            .into_string()
            .map_err(|_| "A field output filename is not valid UTF-8.")?;
        if !include_filename(&source_name) {
            continue;
        }
        field_filename(&source_name)?;
        let source = entry.path();
        regular_field_file(&source)?;
        let source_path = Path::new(&source_name);
        let stem = source_path
            .file_stem()
            .and_then(|value| value.to_str())
            .ok_or("Invalid field output filename.")?;
        let extension = source_path
            .extension()
            .and_then(|value| value.to_str())
            .ok_or("Field output filename has no extension.")?;
        let mut destination_name = source_name.clone();
        let mut destination = output_directory.join(&destination_name);
        if fs::symlink_metadata(&destination).is_ok() {
            destination_name = format!("{stem}_case-{:04}.{extension}", case_index + 1);
            destination = output_directory.join(&destination_name);
            let mut duplicate = 2usize;
            while fs::symlink_metadata(&destination).is_ok() {
                destination_name =
                    format!("{stem}_case-{:04}-{duplicate}.{extension}", case_index + 1);
                destination = output_directory.join(&destination_name);
                duplicate += 1;
            }
        }
        fs::rename(&source, &destination).map_err(|error| error.to_string())?;
        artifacts.push(register_case_field_file(
            output_directory,
            &destination_name,
            case_index,
            metadata,
        )?);
    }
    Ok(artifacts)
}

pub(super) fn case_field_file_names(
    output_directory: &Path,
    artifacts: &[Value],
    expected_cases: usize,
) -> Result<Vec<String>> {
    if artifacts.len() != expected_cases {
        return Err(format!(
            "The solver wrote {} field files for {expected_cases} requested cases.",
            artifacts.len()
        ));
    }
    // Case indices distinguish parameter combinations sharing a frequency.
    // Completion and consumers use this index rather than rediscovering files
    // from any scenario's filename convention.
    let mut names_by_case = vec![None; expected_cases];
    let mut names = HashSet::new();
    for artifact in artifacts {
        let name = artifact
            .get("name")
            .and_then(Value::as_str)
            .ok_or("A field artifact is missing its filename.")?;
        field_filename(name)?;
        let case_index = artifact
            .get("caseIndex")
            .and_then(Value::as_u64)
            .and_then(|value| usize::try_from(value).ok())
            .filter(|value| *value < expected_cases)
            .ok_or("A field artifact has an invalid case index.")?;
        if names_by_case[case_index].is_some() || !names.insert(name.to_string()) {
            return Err("The solver wrote duplicate field artifacts for a requested case.".into());
        }
        regular_field_file(&output_directory.join(name))?;
        names_by_case[case_index] = Some(name.to_string());
    }
    names_by_case
        .into_iter()
        .map(|name| name.ok_or_else(|| "A requested case is missing its field artifact.".into()))
        .collect()
}
pub(crate) fn solver_stage(line: &str) -> Result<Option<(&'static str, &'static str)>> {
    let Some(payload) = line.strip_prefix("FULLMETA_STAGE ") else {
        return Ok(None);
    };
    let event: serde_json::Value = serde_json::from_str(payload)
        .map_err(|error| format!("Invalid solver stage event: {error}"))?;
    if event.get("event").and_then(serde_json::Value::as_str) != Some("stage-start") {
        return Err("Solver stage event has an unknown event type.".into());
    }
    let stage = match event.get("stage").and_then(serde_json::Value::as_str) {
        Some("assembly") => ("assembly", "Assembling the numerical system…"),
        Some("symbolic-analysis") => ("symbolic-analysis", "Analyzing the sparse system…"),
        Some("factorization") => ("factorization", "Factoring the sparse system…"),
        Some("solve") => ("solve", "Solving the numerical system…"),
        Some("output") => ("output", "Writing the numerical results…"),
        _ => return Err("Solver stage event has an unknown stage.".into()),
    };
    Ok(Some(stage))
}

/// Parse the solver's live nonlinear diagnostics without treating them as a
/// completed result. Malformed protocol records fail the operation explicitly.
pub(crate) fn nonlinear_iteration(line: &str) -> Result<Option<(u64, f64, f64, String)>> {
    let Some(payload) = line.strip_prefix("FULLMETA_NONLINEAR_ITERATION ") else {
        return Ok(None);
    };
    let value: serde_json::Value = serde_json::from_str(payload)
        .map_err(|error| format!("Invalid nonlinear iteration event: {error}"))?;
    let iteration = value.get("iteration").and_then(serde_json::Value::as_u64)
        .filter(|value| *value <= 10_000_000).ok_or("Invalid nonlinear iteration number.")?;
    let residual = value.get("scaledResidual").and_then(serde_json::Value::as_f64)
        .filter(|value| value.is_finite() && *value >= 0.).ok_or("Invalid nonlinear residual.")?;
    let step = value.get("step").and_then(serde_json::Value::as_f64)
        .filter(|value| value.is_finite() && (0.0..=1.0).contains(value))
        .ok_or("Invalid nonlinear step.")?;
    let method = value.get("method").and_then(serde_json::Value::as_str)
        .filter(|value| matches!(*value, "initial" | "newton" | "component-limited-newton" | "regularized-least-squares" | "scaled-residual-descent" | "multisecant"))
        .ok_or("Invalid nonlinear iteration method.")?;
    Ok(Some((iteration, residual, step, method.to_owned())))
}

pub(crate) fn stage_message_with_nonlinear(message: &str, progress: &serde_json::Value) -> String {
    let Some(iteration) = progress.pointer("/nonlinearIteration/iteration").and_then(serde_json::Value::as_u64) else {
        return message.to_owned();
    };
    let Some(residual) = progress.pointer("/nonlinearIteration/scaledResidual").and_then(serde_json::Value::as_f64)
        .filter(|value| value.is_finite() && *value >= 0.) else { return message.to_owned(); };
    format!("{message} Nonlinear iteration {iteration}, scaled residual {residual:.3e}.")
}

#[cfg(test)]
mod nonlinear_progress_tests {
    use super::{nonlinear_iteration,stage_message_with_nonlinear};

    #[test]
    fn accepts_only_valid_nonlinear_progress_records() {
        let valid = r#"FULLMETA_NONLINEAR_ITERATION {"iteration":3,"scaledResidual":0.001,"step":0.5,"method":"newton"}"#;
        assert_eq!(nonlinear_iteration(valid).unwrap(), Some((3, 0.001, 0.5, "newton".into())));
        assert!(nonlinear_iteration("ordinary solver output").unwrap().is_none());
        assert!(nonlinear_iteration(r#"FULLMETA_NONLINEAR_ITERATION {"iteration":3,"scaledResidual":-1,"step":0.5,"method":"newton"}"#).is_err());
        assert!(nonlinear_iteration(r#"FULLMETA_NONLINEAR_ITERATION {"iteration":3,"scaledResidual":1,"step":2,"method":"newton"}"#).is_err());
        assert!(nonlinear_iteration(r#"FULLMETA_NONLINEAR_ITERATION {"iteration":3,"scaledResidual":1,"step":0.5,"method":"unknown"}"#).is_err());
    }

    #[test]
    fn stage_message_keeps_the_last_nonlinear_residual_visible() {
        let progress=serde_json::json!({"nonlinearIteration":{"iteration":4,"scaledResidual":0.002}});
        let message=stage_message_with_nonlinear("Analyzing…",&progress);
        assert!(message.contains("iteration 4")&&message.contains("2.000e-3"));
        assert_eq!(stage_message_with_nonlinear("Analyzing…",&serde_json::json!({})),"Analyzing…");
    }
}

pub(crate) fn coordinated_run_id() -> Option<String> {
    std::env::var("FULLMETA_RUN_ID").ok().filter(|id| {
        id.len() <= 160
            && id.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
            && id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
    })
}

pub(crate) fn adopt_server_record(
    path: &std::path::Path,
    record: &mut serde_json::Value,
) -> Result<bool> {
    let Some(run_id) = coordinated_run_id() else {
        if let Some(fingerprint) = record.pointer("/model/snapshot").and_then(|snapshot| {
            study_fingerprint::fingerprint(snapshot, record.pointer("/study/id")?.as_str()?)
        }) {
            record["study"]["inputFingerprint"] = fingerprint;
        }
        return Ok(false);
    };
    let previous: serde_json::Value =
        serde_json::from_slice(&std::fs::read(path).map_err(|error| {
            format!(
                "Could not read the dispatcher Study record {}: {error}",
                path.display()
            )
        })?)
        .map_err(|error| format!("Invalid dispatcher Study record: {error}"))?;
    if previous.get("runId").and_then(serde_json::Value::as_str) != Some(run_id.as_str())
        || previous.get("state").and_then(serde_json::Value::as_str) != Some("running")
        || previous.pointer("/study/id") != record.pointer("/study/id")
        || previous.pointer("/model/file") != record.pointer("/model/file")
    {
        return Err("The dispatcher Study record does not match the prepared run.".into());
    }
    for field in [
        "operationId",
        "startedAt",
        "worker",
        "operationContract",
        "requestFingerprint",
    ] {
        if let Some(value) = previous.get(field) {
            record[field] = value.clone();
        }
    }
    if let Some(fingerprint) = previous.pointer("/study/inputFingerprint") {
        record["study"]["inputFingerprint"] = fingerprint.clone();
    }
    Ok(true)
}

pub(crate) struct SolverStageTimings {
    file: std::fs::File,
    active: Option<(usize, Option<f64>, &'static str, std::time::Instant)>,
}

impl SolverStageTimings {
    pub(crate) fn create(path: &std::path::Path) -> std::io::Result<Self> {
        use std::io::Write;
        let mut file = std::fs::File::create(path)?;
        writeln!(file, "case,frequency_Hz,stage,duration_ms")?;
        Ok(Self { file, active: None })
    }

    pub(crate) fn start(
        &mut self,
        case: usize,
        frequency: Option<f64>,
        stage: &'static str,
    ) -> std::io::Result<()> {
        let now = std::time::Instant::now();
        self.write_active(now)?;
        self.active = Some((case, frequency, stage, now));
        Ok(())
    }

    pub(crate) fn finish(&mut self) -> std::io::Result<()> {
        self.write_active(std::time::Instant::now())
    }

    fn write_active(&mut self, ended: std::time::Instant) -> std::io::Result<()> {
        use std::io::Write;
        if let Some((case, frequency, stage, started)) = self.active.take() {
            let frequency = frequency.map(|hz| hz.to_string()).unwrap_or_default();
            let elapsed_ms = ended.duration_since(started).as_secs_f64() * 1000.0;
            writeln!(self.file, "{case},{frequency},{stage},{elapsed_ms:.6}")?;
            self.file.flush()?;
        }
        Ok(())
    }
}

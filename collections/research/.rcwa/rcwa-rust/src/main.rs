mod definitions;
mod dispersion;
mod materials;
mod native_study;
mod parameter_sweep;
mod solver;

use serde_json::{json, Value};
use solver::{solve, Project, Spectrum};
use std::{
    env,
    fs::{File, OpenOptions},
    io::{self, BufWriter, Write},
    path::Path,
    process::ExitCode,
};

fn run_id() -> Result<String, Box<dyn std::error::Error>> {
    let cwd = env::current_dir()?;
    let id = cwd.file_name().and_then(|name| name.to_str()).unwrap_or("");
    if cwd
        .parent()
        .and_then(Path::file_name)
        .and_then(|name| name.to_str())
        != Some("rcwa_runs")
        || id.is_empty()
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err("Use a dedicated directory under rcwa_runs for this operation.".into());
    }
    Ok(id.to_owned())
}

fn write_artifact(
    path: impl AsRef<Path>,
    data: &impl serde::Serialize,
) -> Result<(), Box<dyn std::error::Error>> {
    let file = OpenOptions::new().create_new(true).write(true).open(path)?;
    let mut writer = BufWriter::new(file);
    serde_json::to_writer(&mut writer, data)?;
    writeln!(writer)?;
    writer.flush()?;
    writer.get_ref().sync_all()?;
    Ok(())
}

fn write_study_artifacts(directory: &Path, request: &Value, spectrum: &Spectrum) -> Result<(), Box<dyn std::error::Error>> {
    write_artifact(directory.join("request.json"), request)?;
    write_artifact(directory.join("result.json"), spectrum)?;
    write_artifact(directory.join("spectrum.json"), &spectrum.summary())?;
    Ok(())
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    if args.len() == 1 && args[0] == "--help" {
        println!("Usage: rcwa-engine --run-study [PROJECT.json]\nRead a FullMeta RCWA task from the file or stdin and write result JSON to stdout.");
        return Ok(());
    }
    if args.len() == 1 && args[0] == "--run-project" {
        run_id()?;
        let request: Value = serde_json::from_reader(io::stdin().lock())?;
        let spectrum = solve_request(&request)?;
        write_study_artifacts(Path::new("."), &request, &spectrum)?;
        return Ok(());
    }
    if args.len() == 1 && args[0] == "--complete-run" {
        let id = run_id()?;
        let mut manifest: Value = serde_json::from_reader(io::stdin().lock())?;
        let fields = manifest
            .as_object_mut()
            .ok_or("Expected a run manifest object.")?;
        for name in ["request.json", "result.json", "spectrum.json"] {
            if !Path::new(name).is_file() {
                return Err(format!("Required run artifact is missing: {name}").into());
            }
        }
        fields.insert("runId".into(), json!(id));
        fields.insert("application".into(), json!("rcwa"));
        fields.insert("state".into(), json!("completed"));
        fields.insert(
            "artifacts".into(),
            json!(["request.json", "result.json", "spectrum.json"]),
        );
        write_artifact("run.json", &manifest)?;
        return Ok(());
    }
    if !matches!(args.len(), 1 | 2) || args[0] != "--run-study" {
        return Err("Expected --run-study [PROJECT.json]. See --help.".into());
    }
    let input = match args.get(1) {
        Some(path) => serde_json::from_reader(File::open(path)?)?,
        None => serde_json::from_reader(io::stdin().lock())?,
    };
    let result = solve_request(&input)?;
    let mut output = BufWriter::new(io::stdout().lock());
    serde_json::to_writer(&mut output, &result)?;
    writeln!(output)?;
    output.flush()?;
    Ok(())
}

fn solve_request(input: &Value) -> Result<Spectrum, Box<dyn std::error::Error>> {
    let mut spectrum = solve_operation(input)?;
    spectrum.name_layers(&layer_names(input));
    Ok(spectrum)
}

fn solve_operation(input: &Value) -> Result<Spectrum, Box<dyn std::error::Error>> {
    if ["parameterSweep", "angleSweep", "convergence", "fieldMap"].iter()
        .filter(|key| input.get(**key).is_some()).count() > 1
    {
        return Err("Choose one of parameter sweep, incidence angle sweep, Fourier convergence or field map.".into());
    }
    if let Some(configuration) = input.get("fieldMap") {
        let request: solver::FieldRequest = serde_json::from_value(configuration.clone())?;
        let project = numerical_project(input.clone())?;
        return Ok(solver::field_map(&project, &request)?);
    }
    if let Some(configuration) = input.get("convergence") {
        let project = numerical_project(input.clone())?;
        return Ok(solver::convergence::run(project, serde_json::from_value(configuration.clone())?)?);
    }
    if let Some(sweep) = input.get("angleSweep") {
        return parameter_sweep::run_angle(input, sweep);
    }
    if let Some(sweep) = input.get("parameterSweep") {
        return parameter_sweep::run(input, sweep);
    }
    let project = numerical_project(input.clone())?;
    let mut spectrum = solve(&project)?;
    parameter_sweep::attach_no_column_reference(input, &mut spectrum)?;
    Ok(spectrum)
}

/// The custom stack's layer names, from the incident side (empty for the preset stack).
fn layer_names(input: &Value) -> Vec<String> {
    input
        .pointer("/model/customGeometry/layers")
        .and_then(Value::as_array)
        .map(|layers| {
            layers
                .iter()
                .enumerate()
                .map(|(i, layer)| {
                    layer.get("name").and_then(Value::as_str).filter(|name| !name.trim().is_empty())
                        .map_or_else(|| format!("Layer {}", i + 1), str::to_owned)
                })
                .collect()
        })
        .unwrap_or_default()
}

fn numerical_project(mut input: Value) -> Result<Project, Box<dyn std::error::Error>> {
    definitions::evaluate(&mut input)?;
    let dispersion = dispersion::Dispersion::prepare(&mut input)?;
    materials::resolve(&mut input)?;
    let mut project: Project = serde_json::from_value(input)?;
    project.dispersion = dispersion;
    Ok(project)
}

fn main() -> ExitCode {
    let args: Vec<_> = env::args_os().skip(1).collect();
    if args.len() == 1 && args[0] == native_study::ENTRY {
        return match native_study::run() {
            Ok(true) => ExitCode::SUCCESS,
            Ok(false) => ExitCode::FAILURE,
            Err(error) => {
                eprintln!("RCWA: {error}");
                ExitCode::FAILURE
            }
        };
    }
    if args.len() == 1 && args[0] == "--describe-operations" {
        return match native_study::describe() {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                eprintln!("RCWA: {error}");
                ExitCode::FAILURE
            }
        };
    }
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("RCWA: {error}");
            ExitCode::FAILURE
        }
    }
}

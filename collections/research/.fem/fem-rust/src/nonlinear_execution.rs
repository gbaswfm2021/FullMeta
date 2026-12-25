//! File-based adapter for a prepared generic nonlinear stationary Study.
use crate::SolverCache;
use crate::prepared_case::{Output, PreparedCase};
use crate::result_contract::ResultPlan;
use serde_json::{Value, json};
use std::{fs, path::Path};

pub(crate) fn run_request(request_path: &Path, expected_profile: &str) -> Result<(), String> {
    let request: Value = serde_json::from_slice(
        &fs::read(request_path)
            .map_err(|e| format!("Could not read nonlinear solver request: {e}"))?,
    )
    .map_err(|e| format!("Could not parse nonlinear solver request: {e}"))?;
    let profile = request
        .get("solver")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or("request.solver is required.")?;
    if profile != expected_profile {
        return Err("Nonlinear request and selected scenario identities differ.".into());
    }
    let profile = expected_profile;
    let package = crate::scenario_package::load_installed(profile)?;
    let preparation = package
        .pointer("/schemaDocument/x-fem-capabilities/study/preparationByProfile")
        .and_then(|v| v.get(profile))
        .ok_or("Nonlinear scenario preparation is missing.")?;
    let case = PreparedCase::from_request(
        request,
        preparation,
        profile,
        request_path.parent().unwrap_or(Path::new(".")),
    )?;
    let Output::Stationary {
        csv,
        field_files,
        field_filename,
    } = &case.output
    else {
        return Err("Nonlinear execution needs a stationary request.".into());
    };
    if case.settings.element_order != 1 {
        return Err("Nonlinear triangle execution supports P1 only.".into());
    }
    let model: Value = serde_json::from_slice(
        &fs::read(&case.model_path).map_err(|e| format!("Could not read nonlinear model: {e}"))?,
    )
    .map_err(|e| format!("Could not parse nonlinear model: {e}"))?;
    crate::preflight_client::validate(&model).map_err(|e| format!("Model validation:\n{e}"))?;
    if model.pointer("/scenario/profileId").and_then(Value::as_str) != Some(profile) {
        return Err("Nonlinear model profile does not match its solver.".into());
    }
    crate::solver_request::validate_study_reference(&model, &case.request)?;
    for key in ["variables", "pointwiseVariables", "integrationOperators"] {
        if model
            .pointer(&format!("/model/{key}"))
            .and_then(Value::as_array)
            .is_some_and(|v| !v.is_empty())
        {
            return Err(format!("Nonlinear Study does not yet support model.{key}."));
        }
    }
    if model
        .pointer("/model/mesh/periodicPairs")
        .and_then(Value::as_array)
        .is_some_and(|pairs| !pairs.is_empty())
    {
        return Err("Nonlinear Study does not yet support periodic mesh pairs.".into());
    }
    let raw_parameters = model
        .pointer("/model/parameters")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    let parameters = crate::model_expression::resolve_parameters(raw_parameters, &model)?;
    let map: Value = serde_json::from_slice(
        &fs::read(&case.map_path).map_err(|e| format!("Could not read nonlinear mesh map: {e}"))?,
    )
    .map_err(|e| format!("Could not parse nonlinear mesh map: {e}"))?;
    let mesh_text = fs::read_to_string(&case.mesh_path)
        .map_err(|e| format!("Could not read nonlinear mesh: {e}"))?;
    crate::prepared_scalar_execution::check_dense_2d_records(&mesh_text)?;
    let mesh = crate::mesh2d::parse_mesh_v2(&mesh_text)?;
    let mut cache = SolverCache::default();
    let mut result = crate::nonlinear_prepared::solve(
        &package,
        &case.settings.formulation,
        &case.settings.quadrature,
        &case.settings.backend,
        &case.settings.ordering,
        case.settings.threads,
        &model,
        &map,
        &mesh.nodes,
        &mesh.triangles,
        &mesh.boundary_edges,
        &parameters,
        &mut cache,
    )?;
    for (key, value) in [
        ("studyId", json!(case.study_id)),
        ("backend", json!(case.settings.backend)),
        ("ordering", json!(case.settings.ordering)),
        ("threads", json!(case.settings.threads)),
        ("quadrature", json!(case.settings.quadrature)),
        ("globalVariables", json!({})),
    ] {
        if result.data.values.insert(key.into(), value).is_some() {
            return Err(format!("Nonlinear result metadata {key:?} is duplicated."));
        }
    }
    let plan = ResultPlan::from_json(
        package
            .get("resultPlans")
            .and_then(|v| v.get(&case.settings.formulation))
            .ok_or("Nonlinear result plan is missing.")?,
    )?;
    // Produce both documents before touching output files.
    let document = plan.document(&result.data)?;
    let csv_data = plan.csv(std::slice::from_ref(&result.data))?;
    let completion = plan.completion(&result.data)?;
    if result.solution.history.is_empty() {
        return Err("Nonlinear convergence history is missing.".into());
    }
    fs::create_dir_all(&case.output_directory)
        .map_err(|e| format!("Could not create nonlinear output directory: {e}"))?;
    crate::solver_common::stage_started("output");
    if *field_files {
        let filename = field_filename
            .as_deref()
            .ok_or("Nonlinear field filename is required.")?;
        let bytes = serde_json::to_vec_pretty(&document)
            .map_err(|e| format!("Could not encode nonlinear result: {e}"))?;
        fs::write(case.output_directory.join(filename), bytes)
            .map_err(|e| format!("Could not write nonlinear result: {e}"))?;
    }
    fs::write(case.output_directory.join(csv), csv_data)
        .map_err(|e| format!("Could not write nonlinear CSV: {e}"))?;
    if let Some(line) = completion {
        println!("{line}");
    }
    Ok(())
}

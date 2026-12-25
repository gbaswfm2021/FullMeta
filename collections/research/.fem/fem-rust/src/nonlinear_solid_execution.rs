//! File lifecycle for a declared stationary finite-strain solid capability.
//! This module is shared across profiles; a package selects its mathematics.
use crate::prepared_case::{Output, PreparedCase};
use serde_json::Value;
use std::{fs, path::Path};

pub(crate) fn run_request(request_path: &Path, expected_profile: &str) -> Result<(), String> {
    let package = crate::scenario_package::load_installed(expected_profile)?;
    run_with_package(
        request_path,
        expected_profile,
        &package,
        &crate::preflight_client::validate,
    )
}

pub(crate) fn run_with_package(
    request_path: &Path,
    expected_profile: &str,
    package: &Value,
    preflight: &dyn Fn(&Value) -> Result<(), String>,
) -> Result<(), String> {
    let request: Value = serde_json::from_slice(
        &fs::read(request_path).map_err(|e| format!("Could not read solid request: {e}"))?,
    )
    .map_err(|e| format!("Could not parse solid request: {e}"))?;
    if request.get("solver").and_then(Value::as_str) != Some(expected_profile) {
        return Err("Solid request and selected scenario identities differ.".into());
    }
    let metadata = package
        .pointer("/schemaDocument/x-fem-scenario/execution/kind")
        .and_then(Value::as_str);
    if !matches!(metadata,Some("nonlinearSolidTetraP1" | "nonlinearSolidTetra")) {
        return Err("Scenario does not declare the solid execution capability.".into());
    }
    let prep = package
        .pointer("/schemaDocument/x-fem-capabilities/study/preparationByStudyTypeByProfile")
        .and_then(|v| v.get(expected_profile))
        .and_then(|v| v.get("stationary"))
        .or_else(|| {
            package
                .pointer("/schemaDocument/x-fem-capabilities/study/preparationByProfile")
                .and_then(|v| v.get(expected_profile))
        })
        .ok_or("Solid stationary preparation declaration is missing.")?;
    if prep.get("kind").and_then(Value::as_str) != Some("stationaryPlan") {
        return Err("Solid execution requires stationaryPlan.".into());
    }
    let case = PreparedCase::from_request(
        request,
        prep,
        expected_profile,
        request_path.parent().unwrap_or(Path::new(".")),
    )?;
    let Output::Stationary {
        csv,
        field_files,
        field_filename,
    } = &case.output
    else {
        return Err("Solid execution needs a stationary request.".into());
    };
    let model: Value = serde_json::from_slice(
        &fs::read(&case.model_path).map_err(|e| format!("Could not read solid model: {e}"))?,
    )
    .map_err(|e| format!("Could not parse solid model: {e}"))?;
    preflight(&model).map_err(|e| format!("Model validation:\n{e}"))?;
    if model.pointer("/scenario/profileId").and_then(Value::as_str) != Some(expected_profile) {
        return Err("Solid model profile does not match its solver.".into());
    }
    crate::solver_request::validate_study_reference(&model, &case.request)?;
    let selected = model
        .pointer("/model/study")
        .and_then(Value::as_array)
        .and_then(|rows| {
            rows.iter()
                .find(|row| row.get("id").and_then(Value::as_str) == Some(&case.study_id))
        })
        .ok_or("Selected solid Study is missing.")?;
    if selected.get("type").and_then(Value::as_str) != Some("stationary") {
        return Err("Solid Study must be stationary.".into());
    }
    if selected.get("parameterSweep").is_some_and(|s| !s.is_null()) {
        return Err("Solid Study does not support parameter sweeps.".into());
    }
    let parameters = crate::model_expression::resolve_parameters(
        model
            .pointer("/model/parameters")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or(&[]),
        &model,
    )?;
    let map: Value = serde_json::from_slice(
        &fs::read(&case.map_path).map_err(|e| format!("Could not read solid mesh map: {e}"))?,
    )
    .map_err(|e| format!("Could not parse solid mesh map: {e}"))?;
    let text = fs::read_to_string(&case.mesh_path)
        .map_err(|e| format!("Could not read solid mesh: {e}"))?;
    let mesh = crate::mesh3d::parse_indexed_v1(&text, crate::mesh3d::DuplicatePolicy::Reject)?;
    let config = package
        .get("preparedNonlinearSolid")
        .and_then(|v| v.get(&case.settings.formulation))
        .ok_or("Solid formulation lacks a preparedNonlinearSolid declaration.")?;
    validate_element_choice(metadata.unwrap(),case.settings.element_order,&case.settings.quadrature,config)?;
    let number = |key: &str| {
        config
            .get(key)
            .and_then(Value::as_f64)
            .filter(|v| v.is_finite())
            .ok_or_else(|| format!("Solid numerical setting {key} must be finite."))
    };
    let iterations = config
        .get("maxIterations")
        .and_then(Value::as_u64)
        .and_then(|v| usize::try_from(v).ok())
        .filter(|v| *v > 0)
        .ok_or("Solid maxIterations must be positive.")?;
    let factors: Vec<f64> = config
        .get("continuationFactors")
        .and_then(Value::as_array)
        .ok_or("Solid continuationFactors are required.")?
        .iter()
        .map(|v| {
            v.as_f64()
                .ok_or("Solid continuation factors must be numbers.".to_string())
        })
        .collect::<Result<_, _>>()?;
    let options = crate::nonlinear_step::Options {
        absolute_tolerance: number("absoluteTolerance")?,
        relative_tolerance: number("relativeTolerance")?,
        max_iterations: iterations,
        armijo: number("armijo")?,
        minimum_step: number("minimumStep")?,
        linear_tolerance: number("linearTolerance")?,
        backend: &case.settings.backend,
        ordering: &case.settings.ordering,
        threads: case.settings.threads,
    };
    crate::solver_common::stage_started("assembly");
    let (field, csv_data) = if let Some(authored) = selected.get("rigidSphereContact") {
        let prepare=if case.settings.element_order==2 {
            crate::contact_solid_pipeline_p2::prepare_run
        } else {
            crate::contact_solid_pipeline::prepare_run
        };
        let run = prepare(
            package,
            &case.settings.formulation,
            &model,
            &map,
            &mesh.nodes,
            &mesh.tetrahedra,
            &mesh.boundary_faces,
            &parameters,
            &case.study_id,
            authored,
            number("forceScaleN")?,
            crate::simplex::DeterminantTolerance::Relative(1e-14),
            &options,
            &mut crate::solver_common::SolverCache::default(),
        )?;
        (run.field, run.csv)
    } else {
        let prepare=if case.settings.element_order==2 {
            crate::nonlinear_solid_pipeline::prepare_run_p2
        } else {
            crate::nonlinear_solid_pipeline::prepare_run
        };
        let run = prepare(
            package,
            &case.settings.formulation,
            &model,
            &map,
            &mesh.nodes,
            &mesh.tetrahedra,
            &mesh.boundary_faces,
            &parameters,
            &case.study_id,
            &factors,
            number("forceScaleN")?,
            number("displacementScaleM")?,
            crate::simplex::DeterminantTolerance::Relative(1e-14),
            &options,
            &mut crate::solver_common::SolverCache::default(),
        )?;
        // The coordinator expects a nonempty CSV and a schema-declared field.
        // Construct both outputs completely before performing any file writes.
        let mut csv_data = String::from(
            "continuation_factor,strain_energy_J,max_free_residual_N,max_constraint_error_m,minimum_det_F,newton_iterations\n",
        );
        for step in &run.steps {
            csv_data.push_str(&format!(
                "{:.17e},{:.17e},{:.17e},{:.17e},{:.17e},{}\n",
                step.factor,
                step.energy,
                step.max_free_residual,
                step.max_constraint_error,
                step.min_det_f,
                step.history.len().saturating_sub(1)
            ));
        }
        (run.field, csv_data)
    };
    let expected_schema = package
        .pointer("/schemaDocument/x-fem-scenario/resultDefaults/stationaryFieldSchema")
        .and_then(Value::as_str)
        .ok_or("Solid stationary field schema declaration is missing.")?;
    if expected_schema != crate::stationary_displacement_output::FIELD_SCHEMA {
        return Err("Solid field schema declaration does not match the emitted field.".into());
    }
    fs::create_dir_all(&case.output_directory)
        .map_err(|e| format!("Could not create solid output directory: {e}"))?;
    crate::solver_common::stage_started("output");
    if *field_files {
        field.write(
            &case.output_directory.join(
                field_filename
                    .as_deref()
                    .ok_or("Solid field filename is required.")?,
            ),
        )?;
    }
    fs::write(case.output_directory.join(csv), csv_data)
        .map_err(|e| format!("Could not write solid CSV: {e}"))?;
    Ok(())
}

/// Quadratic displacement DOFs are constructed on the incoming straight P1
/// geometry; this opt-in must be declared by the selected scenario. Until the
/// shared scenario/UI contracts declare order 2, prepared requests reject it.
fn validate_element_choice(kind:&str,order:u64,quadrature:&str,config:&Value)->Result<(),String> {
    if quadrature!="standard" {return Err("Solid execution requires standard constitutive quadrature.".into());}
    match order {
        1=>Ok(()),
        2 if kind=="nonlinearSolidTetra" && config.get("straightSidedQuadraticTetrahedra").and_then(Value::as_bool)==Some(true)=>Ok(()),
        2=>Err("Scenario does not explicitly enable straight-sided quadratic tetrahedra.".into()),
        _=>Err("Solid execution supports only declared P1 or straight-sided P2 tetrahedra.".into()),
    }
}

#[cfg(test)]
mod quadratic_choice_tests {
    use super::*;use serde_json::json;
    #[test]
    fn quadratic_is_opt_in_and_rejects_unknown_rules() {
        let config=json!({"straightSidedQuadraticTetrahedra":true});
        assert!(validate_element_choice("nonlinearSolidTetraP1",1,"standard",&json!({})).is_ok());
        assert!(validate_element_choice("nonlinearSolidTetra",2,"standard",&json!({})).is_err());
        assert!(validate_element_choice("nonlinearSolidTetraP1",2,"standard",&config).is_err());
        assert!(validate_element_choice("nonlinearSolidTetra",2,"standard",&config).is_ok());
        assert!(validate_element_choice("nonlinearSolidTetra",2,"other",&config).is_err());
        assert!(validate_element_choice("nonlinearSolidTetra",3,"standard",&config).is_err());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn file_lifecycle_writes_stationary_field_and_step_csv_and_rejects_sources() {
        let name = format!(
            "fullmeta-solid-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let root = std::env::temp_dir().join(name);
        fs::create_dir_all(&root).unwrap();
        let q = |expression: &str, unit: &str| json!({"expression":expression,"unit":unit});
        let model = json!({"scenario":{"profileId":"finite-strain-3d"},"model":{
            "study":[{"id":"study","type":"stationary"}],"parameters":[],
            "materials":[{"id":"solid","selectionId":"domain","youngModulus":q("12","Pa"),"poissonRatio":"0.25"}],
            "physics":{"id":"elastic","type":"elasticity","formulation":"displacement",
                "a":{"id":"a","type":"dirichlet","selectionId":"faceA","value":q("0","m"),"fieldValues":[q("0","m"),q("0","m"),q("0.1*x","m")]},
                "b":{"id":"b","type":"dirichlet","selectionId":"faceB","value":q("0","m"),"fieldValues":[q("0","m"),q("0","m"),q("0.1*x","m")]}}
        }});
        let map = json!({"schema":"fullmeta-mesh-map/6","dimension":3,"physicalGroups":[{"selectionId":"domain","physicalTag":1}],
            "boundarySelections":[{"selectionId":"faceA","physicalTag":2},{"selectionId":"faceB","physicalTag":3}],"domainCellSelections":{}});
        let request = json!({"schema":"fem-solver-request/1","solver":"finite-strain-3d","studyType":"stationary","studyId":"study",
            "fieldFormulation":"displacement","elementOrder":1,"constitutiveQuadrature":"standard","solverBackend":"faer","solverOrdering":"default","solverThreads":1,
            "csvFilename":"steps.csv","fieldFiles":true,"fieldFilename":"field.json","modelFile":"model.json","meshFile":"mesh.msh","modelMapFile":"map.json","outputDirectory":"output"});
        let package: Value =
            serde_json::from_str(include_str!("../tests/fixtures/finitestrain3d.json")).unwrap();
        fs::write(root.join("model.json"), serde_json::to_vec(&model).unwrap()).unwrap();
        fs::write(root.join("map.json"), serde_json::to_vec(&map).unwrap()).unwrap();
        fs::write(
            root.join("request.json"),
            serde_json::to_vec(&request).unwrap(),
        )
        .unwrap();
        fs::write(root.join("mesh.msh"),"FULLMETA_MESH/1\nV,0,0,0,0\nV,1,1,0,0\nV,2,0,1,0\nV,3,0,0,1\nT,0,0,1,2,3,1\nF,0,0,1,2,2\nF,1,0,1,3,3\nFULLMETA_MESH_DATA_END").unwrap();
        run_with_package(
            &root.join("request.json"),
            "finite-strain-3d",
            &package,
            &|_| Ok(()),
        )
        .unwrap();
        let field: Value =
            serde_json::from_slice(&fs::read(root.join("output/field.json")).unwrap()).unwrap();
        assert_eq!(
            field["schema"],
            crate::stationary_displacement_output::FIELD_SCHEMA
        );
        assert!((field["fields"]["uz"]["real"][1].as_f64().unwrap() - 0.1).abs() < 1e-10);
        assert_eq!(
            fs::read_to_string(root.join("output/steps.csv"))
                .unwrap()
                .lines()
                .count(),
            11
        );
        let mut unsupported = model;
        unsupported["model"]["physics"]["load"] = json!({"id":"load","type":"domainSource"});
        fs::write(
            root.join("model.json"),
            serde_json::to_vec(&unsupported).unwrap(),
        )
        .unwrap();
        let mut rejected_request = request;
        rejected_request["outputDirectory"] = json!("rejected-output");
        fs::write(
            root.join("request.json"),
            serde_json::to_vec(&rejected_request).unwrap(),
        )
        .unwrap();
        assert!(
            run_with_package(
                &root.join("request.json"),
                "finite-strain-3d",
                &package,
                &|_| Ok(())
            )
            .is_err()
        );
        assert!(!root.join("rejected-output").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn quadratic_contact_file_lifecycle_dispatches_and_emits_p2_field() {
        let name = format!(
            "fullmeta-solid-p2-contact-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let root = std::env::temp_dir().join(name);
        fs::create_dir_all(&root).unwrap();
        let q = |expression: &str, unit: &str| json!({"expression":expression,"unit":unit});
        let contact = json!({
            "schema":"fullmeta-rigid-sphere-contact-authoring/1",
            "selectionId":"contact",
            "surface":{"type":"sphere"},
            "center0":[q("0","m"),q("-1.2","m"),q("0.25","m")],
            "centerIncrement":[q("0","m"),q("0.2","m"),q("0","m")],
            "radius":q("1.1","m"),
            "penalty":q("12","N/m^3"),
            "continuationFactors":[0.5,1.0]
        });
        let model = json!({"scenario":{"profileId":"finite-strain-3d"},"model":{
            "study":[{"id":"study","type":"stationary","rigidSphereContact":contact}],
            "parameters":[],
            "selections":[{"id":"contact","entity":"boundary"}],
            "materials":[{"id":"solid","selectionId":"domain","youngModulus":q("12","Pa"),"poissonRatio":"0.25"}],
            "physics":{"id":"elastic","type":"elasticity","formulation":"displacement",
                "fixed":{"id":"fixed","type":"dirichlet","selectionId":"fixed","value":q("0","m"),
                    "fieldValues":[q("0","m"),q("0","m"),q("0","m")]}}
        }});
        let map = json!({"schema":"fullmeta-mesh-map/6","dimension":3,
            "physicalGroups":[{"selectionId":"domain","physicalTag":1}],
            "boundarySelections":[{"selectionId":"fixed","physicalTag":2},{"selectionId":"contact","physicalTag":3}],
            "domainCellSelections":{}});
        let request = json!({"schema":"fem-solver-request/1","solver":"finite-strain-3d","studyType":"stationary","studyId":"study",
            "fieldFormulation":"displacement","elementOrder":2,"constitutiveQuadrature":"standard","solverBackend":"faer","solverOrdering":"default","solverThreads":1,
            "csvFilename":"contact.csv","fieldFiles":true,"fieldFilename":"field.json","modelFile":"model.json","meshFile":"mesh.msh","modelMapFile":"map.json","outputDirectory":"output"});
        let package: Value =
            serde_json::from_str(include_str!("../tests/fixtures/finitestrain3d.json")).unwrap();
        fs::write(root.join("model.json"), serde_json::to_vec(&model).unwrap()).unwrap();
        fs::write(root.join("map.json"), serde_json::to_vec(&map).unwrap()).unwrap();
        fs::write(root.join("request.json"), serde_json::to_vec(&request).unwrap()).unwrap();
        fs::write(
            root.join("mesh.msh"),
            "FULLMETA_MESH/1\nV,0,0,0,0\nV,1,1,0,0\nV,2,0,1,0\nV,3,0,0,1\nT,0,0,1,2,3,1\nF,0,0,1,2,2\nF,1,0,1,3,3\nFULLMETA_MESH_DATA_END",
        )
        .unwrap();

        run_with_package(
            &root.join("request.json"),
            "finite-strain-3d",
            &package,
            &|_| Ok(()),
        )
        .unwrap();

        let field: Value =
            serde_json::from_slice(&fs::read(root.join("output/field.json")).unwrap()).unwrap();
        assert_eq!(field["sourceElementOrder"], 2);
        assert_eq!(field["nodes"].as_array().unwrap().len(), 10);
        assert_eq!(field["tetrahedra"].as_array().unwrap().len(), 8);
        assert_eq!(
            fs::read_to_string(root.join("output/contact.csv"))
                .unwrap()
                .lines()
                .count(),
            3
        );
        fs::remove_dir_all(root).unwrap();
    }
}


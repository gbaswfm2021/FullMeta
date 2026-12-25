//! Contract checks for the development-only finite-strain scenario.
use serde_json::Value;

fn package() -> Value {
    serde_json::from_str(include_str!("../tests/fixtures/finitestrain3d.json")).unwrap()
}

#[test]
fn scenario_declares_only_supported_stationary_displacement_physics() {
    let package = package();
    assert_eq!(package["id"], "finite-strain-3d");
    let meta = &package["schemaDocument"]["x-fem-scenario"];
    assert_eq!(meta["profile"]["dimension"], 3);
    assert_eq!(meta["execution"]["kind"], "nonlinearSolidTetra");
    assert_eq!(package["weakForms"]["displacement"]["element"]["orders"],serde_json::json!([1,2]));
    assert_eq!(package["preparedNonlinearSolid"]["displacement"]["straightSidedQuadraticTetrahedra"],true);
    assert_eq!(meta["studyType"], "stationary");
    assert_eq!(meta["supportedStudyTypes"], serde_json::json!(["stationary"]));
    assert_eq!(meta["resultDefaults"]["stationaryFieldFilename"], "displacement.json");
    assert_eq!(meta["resultDefaults"]["stationaryFieldSchema"], "fullmeta-stationary-displacement-field/1");
    let physics = &package["schemaDocument"]["x-fem-physics"];
    assert_eq!(physics["supportedBoundaryTypes"], serde_json::json!(["dirichlet"]));
    assert_eq!(physics["supportedFeatureTypes"], serde_json::json!([]));
    assert_eq!(meta["fields"]["formulations"]["displacement"]["derivedFieldVariables"], serde_json::json!([]));
    for option in ["globalVariables", "integrationOperators", "parameterSweep", "periodicPairs", "pointwiseVariables"] {
        assert_eq!(meta["editorOptions"][option], false, "{option}");
    }
    for section in ["domainSources", "transientForms", "tensorRecoveries", "resultPlans"] {
        assert!(package.get(section).is_none(), "unsupported {section}");
    }
    let plan = crate::scenario_plan::ScenarioPlan::from_package(&package, "displacement").unwrap();
    assert_eq!(plan.volume.shape(), (3, 3));
    assert!(plan.essential.contains_key("dirichlet"));
    assert!(plan.selections.is_some());
}

#[test]
fn scenario_has_explicit_finite_solver_settings_and_real_constraints() {
    let package = package();
    let p = &package["preparedNonlinearSolid"]["displacement"];
    let factors = p["continuationFactors"].as_array().unwrap();
    assert!(!factors.is_empty());
    let values: Vec<f64> = factors.iter().map(|x| x.as_f64().unwrap()).collect();
    assert!(values.iter().all(|&v| v.is_finite() && v > 0.0 && v <= 1.0));
    assert!(values.windows(2).all(|w| w[0] < w[1]));
    assert_eq!(values.last(), Some(&1.0));
    for key in ["forceScaleN", "displacementScaleM", "absoluteTolerance", "linearTolerance"] {
        let value = p[key].as_f64().unwrap();
        assert!(value.is_finite() && value > 0.0, "{key}");
    }
    for key in ["relativeTolerance", "armijo", "minimumStep"] {
        let value = p[key].as_f64().unwrap();
        assert!(value.is_finite() && value > 0.0 && value < 1.0, "{key}");
    }
    assert!(p["maxIterations"].as_u64().unwrap() > 0);
    let prescribed = &package["boundaryInputs"]["displacement"]["dirichlet"]["prescribed"];
    assert_eq!(prescribed["scalar"]["number"], "real");
    assert_eq!(prescribed["vector"]["number"], "real");
    assert_eq!(prescribed["vector"]["components"], 3);
    assert_eq!(package["materialBindings"]["displacement"].as_array().unwrap().len(), 2);
}

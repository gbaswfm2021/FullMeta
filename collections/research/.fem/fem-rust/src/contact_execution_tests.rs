use serde_json::{Value, json};
use std::fs;
#[test]
fn contact_lifecycle_publishes_only_completed_path() {
    let root = std::env::temp_dir().join(format!(
        "contact-lifecycle-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::create_dir_all(&root).unwrap();
    let q = |x: &str, u: &str| json!({"expression":x,"unit":u});
    let author = json!({"schema":"fullmeta-rigid-sphere-contact-authoring/1", "selectionId":"contact", "surface":{"type":"sphere"}, "center0":[q("0","m"),q("-1.2","m"),q("0.25","m")], "centerIncrement":[q("0","m"),q("0.2","m"),q("0","m")], "radius":q("1.1","m"), "penalty":q("12","N/m^3"), "continuationFactors":[0.5,1]});
    let mut model = json!({"scenario":{"profileId":"finite-strain-3d"},"model":{
        "study":[{"id":"study","type":"stationary","rigidSphereContact":author}],"parameters":[],
        "selections":[{"id":"contact","entity":"boundary"}],
        "materials":[{"id":"solid","selectionId":"domain","youngModulus":q("12","Pa"),"poissonRatio":"0.25"}],
        "physics":{"id":"elastic","type":"elasticity","formulation":"displacement",
            "a":{"id":"a","type":"dirichlet","selectionId":"fixed","value":q("0","m"),"fieldValues":[q("0","m"),q("0","m"),q("0","m")]}}
    }});
    let map = json!({"schema":"fullmeta-mesh-map/6","dimension":3,"physicalGroups":[{"selectionId":"domain","physicalTag":1}],"boundarySelections":[{"selectionId":"fixed","physicalTag":2},{"selectionId":"contact","physicalTag":3}],"domainCellSelections":{}});
    let mut request = json!({"schema":"fem-solver-request/1","solver":"finite-strain-3d","studyType":"stationary","studyId":"study","fieldFormulation":"displacement","elementOrder":1,"constitutiveQuadrature":"standard","solverBackend":"faer","solverOrdering":"default","solverThreads":1,"csvFilename":"steps.csv","fieldFiles":true,"fieldFilename":"field.json","modelFile":"model.json","meshFile":"mesh.msh","modelMapFile":"map.json","outputDirectory":"output"});
    let mut package: Value =
        serde_json::from_str(include_str!("../tests/fixtures/finitestrain3d.json")).unwrap();
    package["preparedNonlinearSolid"]["displacement"]["rigidSphereContact"] = json!(true);
    fs::write(root.join("map.json"), serde_json::to_vec(&map).unwrap()).unwrap();
    fs::write(root.join("mesh.msh"),"FULLMETA_MESH/1\nV,0,0,0,0\nV,1,1,0,0\nV,2,0,1,0\nV,3,0,0,1\nT,0,0,1,2,3,1\nF,0,0,1,2,2\nF,1,0,1,3,3\nFULLMETA_MESH_DATA_END").unwrap();
    fs::write(
        root.join("request.json"),
        serde_json::to_vec(&request).unwrap(),
    )
    .unwrap();
    fs::write(root.join("model.json"), serde_json::to_vec(&model).unwrap()).unwrap();
    let invoke = |pkg: &Value| {
        crate::nonlinear_solid_execution::run_with_package(
            &root.join("request.json"),
            "finite-strain-3d",
            pkg,
            &|_| Ok(()),
        )
    };
    invoke(&package).unwrap();
    let field: Value =
        serde_json::from_slice(&fs::read(root.join("output/field.json")).unwrap()).unwrap();
    assert_eq!(
        field["schema"],
        crate::stationary_displacement_output::FIELD_SCHEMA
    );
    let csv = fs::read_to_string(root.join("output/steps.csv")).unwrap();
    assert_eq!(csv.lines().count(), 3);
    assert!(csv.contains("contact_penalty_energy_J"));
    // Prescribing every component on a contact face is a valid reaction-only
    // penalty problem. The contact must contribute to support reactions even
    // though those face nodes cannot move.
    let original_model = model.clone();
    model["model"]["selections"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"fixed","entity":"boundary"}));
    let contact = &mut model["model"]["study"][0]["rigidSphereContact"];
    contact["selectionId"] = json!("fixed");
    contact["center0"] = json!([q("0.3", "m"), q("-2", "m"), q("0", "m")]);
    contact["centerIncrement"] = json!([q("0", "m"), q("1.2", "m"), q("0", "m")]);
    contact["radius"] = q("1", "m");
    request["outputDirectory"] = json!("fixed-contact");
    fs::write(
        root.join("request.json"),
        serde_json::to_vec(&request).unwrap(),
    )
    .unwrap();
    fs::write(root.join("model.json"), serde_json::to_vec(&model).unwrap()).unwrap();
    invoke(&package).unwrap();
    let fixed_csv = fs::read_to_string(root.join("fixed-contact/steps.csv")).unwrap();
    let final_row: Vec<_> = fixed_csv.lines().last().unwrap().split(',').collect();
    assert!(
        final_row[5].parse::<f64>().unwrap() > 0.,
        "contact energy missing"
    );
    assert!(
        final_row[15].parse::<usize>().unwrap() > 0,
        "active contact missing"
    );
    for axis in 0..3 {
        let indenter = final_row[8 + axis].parse::<f64>().unwrap();
        let support = final_row[11 + axis].parse::<f64>().unwrap();
        assert!((support - indenter).abs() < 1e-8);
    }
    // A face may also be represented under two distinct physical tags, one
    // for contact and one for the support. Do not confuse duplicate geometry
    // across groups with duplicate faces within the same contact selection.
    model["model"]["study"][0]["rigidSphereContact"]["selectionId"] = json!("contact");
    request["outputDirectory"] = json!("two-tag-contact");
    fs::write(
        root.join("request.json"),
        serde_json::to_vec(&request).unwrap(),
    )
    .unwrap();
    fs::write(root.join("model.json"), serde_json::to_vec(&model).unwrap()).unwrap();
    fs::write(root.join("mesh.msh"),"FULLMETA_MESH/1\nV,0,0,0,0\nV,1,1,0,0\nV,2,0,1,0\nV,3,0,0,1\nT,0,0,1,2,3,1\nF,0,0,1,2,2\nF,1,0,1,2,3\nFULLMETA_MESH_DATA_END").unwrap();
    invoke(&package).unwrap();
    let two_tag = fs::read_to_string(root.join("two-tag-contact/steps.csv")).unwrap();
    let row: Vec<_> = two_tag.lines().last().unwrap().split(',').collect();
    assert!(row[5].parse::<f64>().unwrap() > 0. && row[15].parse::<usize>().unwrap() > 0);
    for axis in 0..3 {
        assert!(
            (row[8 + axis].parse::<f64>().unwrap() - row[11 + axis].parse::<f64>().unwrap()).abs()
                < 1e-8
        );
    }
    fs::write(root.join("mesh.msh"),"FULLMETA_MESH/1\nV,0,0,0,0\nV,1,1,0,0\nV,2,0,1,0\nV,3,0,0,1\nT,0,0,1,2,3,1\nF,0,0,1,2,2\nF,1,0,1,3,3\nFULLMETA_MESH_DATA_END").unwrap();
    model = original_model;
    fs::write(root.join("model.json"), serde_json::to_vec(&model).unwrap()).unwrap();
    // Contact must be explicitly advertised by the active formulation.
    request["outputDirectory"] = json!("not-advertised");
    fs::write(
        root.join("request.json"),
        serde_json::to_vec(&request).unwrap(),
    )
    .unwrap();
    let mut no_capability = package.clone();
    no_capability["preparedNonlinearSolid"]["displacement"]
        .as_object_mut()
        .unwrap()
        .remove("rigidSphereContact");
    assert!(invoke(&no_capability).is_err());
    assert!(!root.join("not-advertised").exists());
    // Invalid contact parameters fail before creating either output artifact.
    request["outputDirectory"] = json!("failed");
    model["model"]["study"][0]["rigidSphereContact"]["penalty"] = q("-1", "N/m^3");
    fs::write(
        root.join("request.json"),
        serde_json::to_vec(&request).unwrap(),
    )
    .unwrap();
    fs::write(root.join("model.json"), serde_json::to_vec(&model).unwrap()).unwrap();
    assert!(invoke(&package).is_err());
    assert!(!root.join("failed").exists());
    // Valid prepared contact with an intentionally exhausted Newton budget
    // must fail without publishing partial results.
    model["model"]["study"][0]["rigidSphereContact"]["penalty"] = q("12", "N/m^3");
    request["outputDirectory"] = json!("failed-nonlinear");
    package["preparedNonlinearSolid"]["displacement"]["maxIterations"] = json!(1);
    fs::write(
        root.join("request.json"),
        serde_json::to_vec(&request).unwrap(),
    )
    .unwrap();
    fs::write(root.join("model.json"), serde_json::to_vec(&model).unwrap()).unwrap();
    let failure = invoke(&package).expect_err("Newton must exhaust its iteration budget");
    assert!(failure.contains("Contact factor"), "{failure}");
    assert!(!root.join("failed-nonlinear").exists());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn native_preflight_accepts_declared_contact_and_rejects_unsupported_profile() {
    let valid: Value = serde_json::from_str(include_str!(
        "../tests/fixtures/finite-strain-contact-preflight-model.json"
    ))
    .unwrap();
    let report = crate::model_validation::validation_report(&valid);
    assert_eq!(
        report["valid"],
        json!(true),
        "native valid contact preflight: {report}"
    );
    // Bind the same authored object through the real unit converter, boundary
    // selection map and exterior tetrahedral topology. This fixture fixes the
    // whole boundary; preparation only is checked, not a meaningful solve.
    let nodes = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [0., 0., 1.]];
    let cells = [[0usize, 1, 2, 3]];
    let material = [crate::finite_strain_tetra::IsotropicMaterial {
        young: 12.,
        poisson: 0.25,
    }];
    let facets = [
        ([0usize, 1, 2], 2usize),
        ([0, 1, 3], 2),
        ([0, 2, 3], 2),
        ([1, 2, 3], 2),
    ];
    let map = json!({"schema":"fullmeta-mesh-map/6","dimension":3,"boundarySelections":[{"selectionId":"boundary","physicalTag":2}]});
    let params = crate::model_expression::resolve_parameters(&[], &valid).unwrap();
    let authored = &valid["model"]["study"][0]["rigidSphereContact"];
    let si = crate::contact_quantity_input::to_prepared_si(authored, &params).unwrap();
    let bound = crate::contact_input::prepare(
        &si,
        &valid,
        &map,
        &nodes,
        &cells,
        &material,
        &facets,
        crate::simplex::DeterminantTolerance::Relative(1e-14),
    )
    .unwrap();
    assert_eq!(bound.faces.len(), 4);
    assert_eq!(bound.factors, vec![0.5, 1.]);
    assert!((bound.indenter_at(1.).unwrap().center[2] + 0.0015).abs() < 1e-14);
    assert!((bound.indenter.radius - 0.0025).abs() < 1e-14);
    assert_eq!(bound.penalty, 1e8);
    let unsupported: Value = serde_json::from_str(include_str!(
        "../tests/fixtures/unsupported-contact-preflight-model.json"
    ))
    .unwrap();
    let report = crate::model_validation::validation_report(&unsupported);
    assert_eq!(
        report["valid"],
        json!(false),
        "native unsupported contact preflight: {report}"
    );
    assert!(
        report["structureErrors"].as_array().unwrap().is_empty(),
        "must reach generic capability rule: {report}"
    );
    assert!(
        report["errors"]
            .to_string()
            .to_lowercase()
            .contains("contact"),
        "must report contact capability: {report}"
    );
}

//! File-based entry point for the prepared scalar stationary runner.
//!
//! The scenario-selected generic dispatcher uses this path for stationary
//! scalar cases; outputs are checked before the coordinator publishes them.
use std::{fs, path::Path};
use serde_json::Value;
use crate::prepared_case::{Output, PreparedCase};
use crate::prepared_scalar::{self, Mesh};
use crate::SolverCache;

pub(crate) fn run_request(request_path: &Path, expected_profile: &str) -> Result<(), String> {
    run_request_with_preflight(request_path, expected_profile, &crate::preflight_client::validate)
}

fn run_request_with_preflight(request_path: &Path, expected_profile: &str, preflight: &dyn Fn(&Value) -> Result<(), String>) -> Result<(), String> {
    let request: Value = serde_json::from_slice(&fs::read(request_path).map_err(|e| format!("Could not read solver request: {e}"))?)
        .map_err(|e| format!("Could not parse solver request: {e}"))?;
    let profile = request.get("solver").and_then(Value::as_str).filter(|s| !s.is_empty()).ok_or("request.solver is required.")?;
    if profile != expected_profile { return Err(format!("request.solver {profile:?} does not match the selected scenario {expected_profile:?}.")); }
    let package = crate::scenario_package::load_installed(profile)?;
    let preparation = package.pointer("/schemaDocument/x-fem-capabilities/study/preparationByProfile")
        .and_then(|v| v.get(profile)).ok_or("Scenario preparation declaration is missing.")?;
    let case = PreparedCase::from_request(request.clone(), preparation, profile, request_path.parent().unwrap_or(Path::new(".")))?;
    let Output::Stationary { csv, field_files, field_filename } = &case.output else { return Err("Prepared scalar execution requires a stationary request.".into()); };
    let model: Value = serde_json::from_slice(&fs::read(&case.model_path).map_err(|e| format!("Could not read model: {e}"))?)
        .map_err(|e| format!("Could not parse model: {e}"))?;
    preflight(&model).map_err(|e| format!("Model validation:\n{e}"))?;
    if model.pointer("/scenario/profileId").and_then(Value::as_str) != Some(profile) {
        return Err("Model scenario profile does not match the selected solver.".into());
    }
    crate::solver_request::validate_study_reference(&model, &case.request)?;
    let symbols = resolve_model_parameters(&package, &model)?;
    let map: Value = serde_json::from_slice(&fs::read(&case.map_path).map_err(|e| format!("Could not read mesh map: {e}"))?)
        .map_err(|e| format!("Could not parse mesh map: {e}"))?;
    let mesh_text = fs::read_to_string(&case.mesh_path).map_err(|e| format!("Could not read mesh: {e}"))?;
    let format = package.pointer("/preparedScalar/meshFormat").and_then(Value::as_str).ok_or("preparedScalar.meshFormat is required.")?;
    let mut cache = SolverCache::default();
    let mut result = match format {
        "fullmeta-v2" => {
            check_dense_2d_records(&mesh_text)?;
            let mesh = crate::mesh2d::parse_mesh_v2(&mesh_text)?;
            crate::solver_common::stage_started("assembly");
            let result = prepared_scalar::solve_with_result(&case, &package, &model, &map,
                Mesh::Triangle { nodes:&mesh.nodes, cells:&mesh.triangles, facets:&mesh.boundary_edges }, &symbols, &mut cache)?;
            let integration_mesh = if model_has_globals(&model) {
                let parsed = crate::transient_execution::MeshData::parse(2, &mesh_text)?;
                check_integration_mesh(&parsed, &mesh.nodes, &mesh.triangles)?;
                Some(parsed)
            } else { None };
            (result, integration_mesh)
        }
        "fullmeta-v1-contiguous" => {
            let mesh = crate::mesh3d::parse_contiguous_v1(&mesh_text)?;
            crate::solver_common::stage_started("assembly");
            let result = prepared_scalar::solve_with_result(&case, &package, &model, &map,
                Mesh::Tetrahedron { nodes:&mesh.nodes, cells:&mesh.tetrahedra, facets:&mesh.boundary_faces }, &symbols, &mut cache)?;
            let integration_mesh = if model_has_globals(&model) {
                let parsed = crate::transient_execution::MeshData::parse(3, &mesh_text)?;
                check_integration_mesh(&parsed, &mesh.nodes, &mesh.tetrahedra)?;
                Some(parsed)
            } else { None };
            (result, integration_mesh)
        }
        other => return Err(format!("Unsupported prepared scalar mesh format {other:?}.")),
    };
    evaluate_stationary_globals(&package, &model, &map, &case, &symbols, result.1.as_ref(), &mut result.0.data)?;
    let plan = crate::scenario_plan::ScenarioPlan::from_package(&package, &case.settings.formulation)?;
    let result_plan = plan.result.as_ref().ok_or("Scenario result plan is required.")?;
    // Evaluate both result products before creating or changing any files.
    let document = result_plan.document(&result.0.data)?;
    let mut variables = csv_variables(&model, &result.0.data)?;
    if let Some(tape)=result.0.adjoint.take(){
        let columns=tape.finish(&case,&model,&map,result.1.as_ref().ok_or("An adjoint requires a global objective")?,&result.0.solution.real,&mut result.0.data,&mut cache)?;
        variables.extend(columns.into_iter().map(|name|crate::result_contract::CsvVariable{name,real_only:true}));
    }
    let csv_data = result_plan.csv_with_variables(std::slice::from_ref(&result.0.data), &variables)?;
    let completion = result_plan.completion(&result.0.data)?;
    fs::create_dir_all(&case.output_directory).map_err(|e| format!("Could not create output directory: {e}"))?;
    crate::solver_common::stage_started("output");
    if *field_files {
        let filename = field_filename.as_deref().ok_or("Field filename is required.")?;
        let data = serde_json::to_vec_pretty(&document).map_err(|e| format!("Could not encode result document: {e}"))?;
        fs::write(case.output_directory.join(filename), data).map_err(|e| format!("Could not write field output: {e}"))?;
    }
    fs::write(case.output_directory.join(csv), csv_data).map_err(|e| format!("Could not write CSV output: {e}"))?;
    if let Some(line) = completion { println!("{line}"); }
    Ok(())
}

fn model_has_globals(model:&Value) -> bool {
    model.pointer("/model/variables").and_then(Value::as_array).is_some_and(|rows| !rows.is_empty())
}

fn check_integration_mesh<const N:usize>(mesh:&crate::transient_execution::MeshData,
    nodes:&[[f64;3]], cells:&[([usize;N],usize)]) -> Result<(),String> {
    if mesh.nodes != nodes || mesh.cells.len() != cells.len() || mesh.cells.iter().zip(cells)
        .any(|(left,(right,tag))| left.nodes.as_slice()!=right.as_slice() || left.tag!=*tag) {
        return Err("Stationary solution and integration mesh indexing differ.".into());
    }
    Ok(())
}

/// Use the same definition/selection evaluator as transient execution, with
/// stationary field and material samplers and no implicit time/frequency.
fn evaluate_stationary_globals(package:&Value, model:&Value, map:&Value, case:&PreparedCase,
    parameters:&std::collections::HashMap<String,crate::model_expression::Scalar>,
    mesh:Option<&crate::transient_execution::MeshData>, data:&mut crate::result_contract::ResultData) -> Result<(),String> {
    use fullmeta_core::pointwise::ComplexValue;
    use std::collections::HashMap;
    let mut global = serde_json::Map::new();
    if let Some(mesh) = mesh {
        let plan = crate::definition_integration::DefinitionIntegration::prepare(model,map,mesh)?
            .ok_or("Stationary global-variable declarations disappeared.")?;
        let primary=data.series.get("primary").ok_or("Stationary primary field is missing.")?;
        if primary.len()!=mesh.nodes.len() {return Err("Stationary field and integration mesh sizes differ.".into());}
        let families=package.pointer("/preparedScalar/fieldFamilies/scalars").and_then(Value::as_object)
            .ok_or("Stationary scalar field-family mappings are required for global variables.")?;
        let mut scalars:HashMap<&str,&[crate::C]>=HashMap::new();
        for (family,source) in families {
            if source.as_str()!=Some("primary") {return Err(format!("Unsupported stationary scalar field source for {family:?}."));}
            scalars.insert(family.as_str(),primary.as_slice());
        }
        let declarations=crate::model_schema::field_variables_for_profile(&case.profile,Some(&case.settings.formulation),false)?;
        let fields=crate::field_output::project_nodal_fields(&crate::field_output::field_projection(&declarations)?,&scalars,&HashMap::new())?;
        let assignments=crate::material::assignments_by_physical_tag(model,map)?;
        let materials=crate::material::CompiledMaterialAssignments::compile_for_study(&case.profile,&assignments,"stationary")?;
        let field=|cell:&crate::integration::Simplex,weights:&[f64],_: [f64;3]| crate::integration::interpolate_fields(&fields,cell,weights);
        let material=|cell:&crate::integration::Simplex,point:[f64;3]| {
            let tag=cell.material_tag.ok_or("Stationary integration material is missing.")?;
            Ok(materials.evaluate(tag,parameters,0.,point,"stationary integration")?.into_iter()
                .map(|(name,value)|(name,ComplexValue{re:value.value,im:0.})).collect())
        };
        global=plan.evaluate_stationary(mesh,parameters,&field,&material)?;
    } else if model_has_globals(model) {return Err("Stationary global variables need an integration mesh.".into());}
    for (name,value) in &global {
        let re=value.get("re").and_then(Value::as_f64).filter(|v|v.is_finite()).ok_or("Stationary global variable has no finite real value.")?;
        let im=value.get("im").and_then(Value::as_f64).filter(|v|v.is_finite()).ok_or("Stationary global variable has no finite imaginary value.")?;
        data.complex.insert(name.clone(),crate::C{re,im});
    }
    data.values.insert("globalVariables".into(),Value::Object(global));
    Ok(())
}

fn csv_variables(model:&Value,data:&crate::result_contract::ResultData) -> Result<Vec<crate::result_contract::CsvVariable>,String> {
    let mut seen=std::collections::HashSet::new();
    model.pointer("/model/variables").and_then(Value::as_array).into_iter().flatten().map(|row| {
        let name=row.get("symbol").and_then(Value::as_str).filter(|value|!value.is_empty()).ok_or("Global-variable symbol is missing.")?;
        if !seen.insert(name) {return Err("Global-variable symbols must be unique.".into());}
        let value=data.complex.get(name).ok_or_else(||format!("Global variable {name:?} was not evaluated."))?;
        if !value.re.is_finite() || !value.im.is_finite() {return Err("Global variable is non-finite.".into());}
        Ok(crate::result_contract::CsvVariable{name:name.to_owned(),real_only:value.im==0.})
    }).collect()
}

fn resolve_model_parameters(package: &Value, model: &Value) -> Result<std::collections::HashMap<String, crate::model_expression::Scalar>, String> {
    if package.pointer("/preparedScalar/parameterResolver").and_then(Value::as_str) != Some("modelValues") {
        return Err("Unsupported prepared scalar parameter resolver.".into());
    }
    let capabilities = crate::model_schema::engine_capabilities()?;
    let allowed = capabilities.pointer("/expressions/modelValueFunctions").and_then(Value::as_array)
        .ok_or("Model expression functions are not declared.")?.iter().map(|value| value.as_str().map(str::to_string)
            .ok_or_else(|| "Model expression function names must be strings.".to_string())).collect::<Result<Vec<_>,_>>()?;
    let mut reserved = crate::model_schema::reserved_symbols_for_model(model)?;
    reserved.extend(["pi","e","i","x","y","z","freq","omega","t"].into_iter().map(str::to_string));
    let parameters = model.pointer("/model/parameters").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
    let resolved = fullmeta_core::quantity::resolve_parameters(parameters, &reserved, &allowed, "model.parameters")?;
    resolved.into_iter().map(|(key,value)| serde_json::from_value(value).map(|value| (key,value)).map_err(|e| e.to_string())).collect()
}

/// The underlying indexed parser allocates by record ID and historically
/// assumes dense edge records. Reject gaps and extreme IDs before allocation.
pub(crate) fn check_dense_2d_records(text: &str) -> Result<(), String> {
    let mut ids = std::collections::HashMap::<&str, std::collections::HashSet<usize>>::new();
    for line in text.lines() {
        let row = line.trim().split(',').collect::<Vec<_>>();
        let Some(kind) = row.first().copied().filter(|v| matches!(*v,"V" | "E" | "C" | "Q")) else { continue; };
        let minimum = match kind { "V" | "E" | "C" => 5, _ => 6 };
        if row.len() < minimum { continue; }
        let id = row[1].parse::<usize>().map_err(|_| "Invalid indexed mesh record ID.")?;
        ids.entry(kind).or_default().insert(id);
    }
    for (kind, ids) in ids {
        if ids.iter().any(|id| *id >= ids.len()) { return Err(format!("Indexed mesh {kind} records are incomplete.")); }
    }
    Ok(())
}

#[cfg(test)]
mod stationary_global_tests {
    use super::*;
    use crate::prepared_case::{CaseKind,Output,SolverSettings};
    use serde_json::json;
    use std::collections::HashMap;
    use std::path::PathBuf;

    fn case(profile:&str)->PreparedCase {
        PreparedCase {request:json!({"studyId":"study"}),profile:profile.into(),study_id:"study".into(),kind:CaseKind::Stationary,
            settings:SolverSettings{formulation:"T".into(),element_order:1,quadrature:"standard".into(),backend:"faer".into(),ordering:"auto".into(),threads:1},
            output:Output::Stationary{csv:"out.csv".into(),field_files:false,field_filename:None},
            model_path:PathBuf::new(),mesh_path:PathBuf::new(),map_path:PathBuf::new(),output_directory:PathBuf::new()}
    }
    fn model(profile:&str,dimension:usize)->Value {
        json!({"scenario":{"profileId":profile,"physics":"thermal","dimension":dimension},"model":{
            "parameters":[],"materials":[{"id":"material","selectionId":"whole","thermalConductivity":{"expression":"1","unit":"W/(m*K)"}}],
            "selections":[{"id":"whole","entity":"domain"},{"id":"probe","entity":"point"}],
            "integrationOperators":[{"id":"operator1","name":"dom","selectionId":"whole"},{"id":"operator2","name":"at","selectionId":"probe"}],
            "pointwiseVariables":[{"symbol":"rise","expression":"T-300"}],
            "variables":[{"symbol":"mean","expression":"dom(T)/dom(1)"},
                {"symbol":"meanRise","expression":"dom(rise)/dom(1)"},
                {"symbol":"probeT","expression":"at(T)"},
                {"symbol":"tinyImag","expression":"1e-15*dom(T)/dom(1)"}],
            "physics":{"formulation":"T"},"study":[{"id":"study","type":"stationary"}]}})
    }
    fn data(primary:&[f64])->crate::result_contract::ResultData {
        crate::result_contract::ResultData::scalar_samples(HashMap::from([
            ("case".into(),json!(0)),("unknowns".into(),json!(primary.len())),("residual".into(),json!(0.)),
            ("minimum".into(),json!(300.)),("maximum".into(),json!(400.))]),primary,&[],&[])
    }

    #[test]
    fn stationary_2d_global_definitions_use_common_integrals_and_preserve_complex_output() {
        let package:Value=serde_json::from_str(include_str!("scenarios/thermal2d.json")).unwrap();
        let model=model("thermal-2d",2);
        let mesh=crate::transient_execution::MeshData::parse(2,"FULLMETA_MESH/2\nV,0,0,0,0\nV,1,1,0,0\nV,2,1,1,0\nV,3,0,1,0\nQ,0,0,1,2,7\nQ,1,0,2,3,7\n").unwrap();
        let map=json!({"physicalGroups":[{"selectionId":"whole","physicalTag":7}],"boundarySelections":[],
            "pointSelections":[{"id":"probe","coordinateM":[0.25,0.4]}],"domainCellSelections":{"whole":[0,1]}});
        let mut output=data(&[300.,400.,400.,300.]);
        evaluate_stationary_globals(&package,&model,&map,&case("thermal-2d"),&HashMap::new(),Some(&mesh),&mut output).unwrap();
        assert!((output.complex["mean"].re-350.).abs()<1e-9);
        assert!((output.complex["meanRise"].re-50.).abs()<1e-9);
        assert!((output.complex["probeT"].re-325.).abs()<1e-9);
        assert!((output.complex["tinyImag"].re-3.5e-13).abs()<1e-22);
        output.complex.insert("tinyImag".into(),crate::C{re:0.,im:3.5e-13});
        let variables=csv_variables(&model,&output).unwrap();
        let plan=crate::scenario_plan::ScenarioPlan::from_package(&package,"T").unwrap().result.unwrap();
        let csv=plan.csv_with_variables(&[output],&variables).unwrap();
        assert!(csv.lines().next().unwrap().contains("mean,meanRise,probeT,tinyImag_re,tinyImag_im"));
    }

    #[test]
    fn stationary_3d_mean_uses_the_same_definition_plan() {
        let package:Value=serde_json::from_str(include_str!("scenarios/thermal3d.json")).unwrap();
        let model=model("thermal-3d",3);
        let mesh=crate::transient_execution::MeshData::parse(3,"FULLMETA_MESH/1\nV,0,0,0,0\nV,1,1,0,0\nV,2,0,1,0\nV,3,0,0,1\nT,0,0,1,2,3,7\nFULLMETA_MESH_DATA_END\n").unwrap();
        let map=json!({"physicalGroups":[{"selectionId":"whole","physicalTag":7}],"boundarySelections":[],
            "pointSelections":[{"id":"probe","coordinateM":[0.2,0.2,0.2]}],"domainCellSelections":{"whole":[0]}});
        let mut output=data(&[300.,400.,300.,300.]);
        evaluate_stationary_globals(&package,&model,&map,&case("thermal-3d"),&HashMap::new(),Some(&mesh),&mut output).unwrap();
        assert!((output.complex["mean"].re-325.).abs()<1e-9);
        assert!((output.complex["probeT"].re-320.).abs()<1e-9);
    }

    #[test]
    fn stationary_models_without_globals_keep_an_empty_output() {
        let package:Value=serde_json::from_str(include_str!("scenarios/thermal2d.json")).unwrap();
        let mut model=model("thermal-2d",2);model["model"]["variables"]=json!([]);
        let mut output=data(&[300.]);
        evaluate_stationary_globals(&package,&model,&json!({}),&case("thermal-2d"),&HashMap::new(),None,&mut output).unwrap();
        assert_eq!(output.values["globalVariables"],json!({}));
        assert!(csv_variables(&model,&output).unwrap().is_empty());
    }
}



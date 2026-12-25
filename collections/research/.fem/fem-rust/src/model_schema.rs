//! FEM caller adapter for application-selected schemas and FEM metadata.
//!
//! The model library receives an explicit schema context. Installation discovery,
//! scenario interpretation, and typed solver declarations remain with this caller.

use fullmeta_model::SchemaContext;
use serde_json::{Value, json};
use std::{
    collections::BTreeSet,
    env, fs,
    path::{Component, Path, PathBuf},
    sync::OnceLock,
};

#[cfg(test)]
mod acoustic_isolation_tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn native_metadata_accepts_independent_packages_and_checks_orders() {
        let app = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let schema_path = app.join("fem.schema.json");
        let original = fullmeta_model::schema_documents::load_schema_documents(&schema_path).unwrap();
        let raw_root = original[0].clone();
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let temporary = env::temp_dir().join(format!("fullmeta-acoustic-isolation-{}-{stamp}",std::process::id()));
        let scenarios = temporary.join("fem-rust/src/scenarios");
        fs::create_dir_all(&scenarios).unwrap();
        for id in ["acoustic-2d","acoustic-3d","em-2d","em-3d","elastic-2d","elastic-3d","thermal-2d","thermal-3d"] {
            let file = format!("{}.json",id.replace('-',""));
            fs::copy(app.join("fem-rust/src/scenarios").join(&file),scenarios.join(&file)).unwrap();
            fs::write(scenarios.join("registry.json"),serde_json::to_vec(&json!({
                "format":"fullmeta-fem-scenario-registry/1","packages":[{"id":id,"file":file,"default":true}]
            })).unwrap()).unwrap();
            let (root, mut scenario_documents) = scenario_runtime::compose(raw_root.clone(),&temporary.join("fem.schema.json")).unwrap();
            let mut documents = original.iter().skip(1).cloned().collect::<Vec<_>>();
            documents.append(&mut scenario_documents);
            let mut entries = vec!["/$defs/solverRequest".to_string()];
            entries.extend(root.pointer("/x-fullmeta-rules/entrypoints").and_then(Value::as_array)
                .into_iter().flatten().map(|v|v.as_str().unwrap().to_owned()));
            let mut broken_root = root.clone();
            let (formulation, wrong_orders, diagnostic) = match id {
                "em-2d" => ("Hz",json!([2]),"Hz formulation must declare element orders 1"),
                "em-3d" => ("electric",json!([3]),"electric formulation must declare element orders 1, 2"),
                "elastic-2d" => ("planeStress",json!([2]),"planeStress formulation must declare element orders 1"),
                "elastic-3d" => ("displacement",json!([2]),"displacement formulation must declare element orders 1"),
                "thermal-2d" | "thermal-3d" => ("T",json!([2]),"T formulation must declare element orders 1"),
                _ => ("pressure",json!([2]),"pressure formulation must declare element orders 1"),
            };
            broken_root["x-fem-capabilities"]["mesh"]["fieldFormulations"][formulation]["elementOrders"] = wrong_orders;
            let context = SchemaContext::new_with_entrypoints(root,documents.clone(),entries.clone()).unwrap();
            let result = validate_metadata_context(&context);
            assert!(result.is_ok(),"{id}: {result:?}");
            let broken = SchemaContext::new_with_entrypoints(broken_root,documents,entries).unwrap();
            let error = validate_metadata_context(&broken).unwrap_err();
            assert!(error.contains(diagnostic),"{id}: {error}");
        }
        fs::remove_dir_all(temporary).unwrap();
    }
}

#[path = "scenario_runtime.rs"]
mod scenario_runtime;

pub(crate) fn scenario_supports_study(scenario:&serde_json::Value, study_type:&str)->bool {
    scenario_runtime::scenario_supports_study(scenario,study_type)
}

static SELECTED_MODEL_SCHEMA_PATH: OnceLock<PathBuf> = OnceLock::new();

// Only folder-owned schemas need the application ancestry resolver.
// The SDK and HTTP server compile the same resolver.
pub(crate) fn extension(path: &Path) -> Result<Option<&'static fullmeta_model::application_schema::RuntimeSchema>,String> {
    if !path.extension().is_some_and(|x|x=="method") && !path.iter().any(|p|p==".applications") { return Ok(None); }
    static ACTIVE: OnceLock<Result<(PathBuf,fullmeta_model::application_schema::RuntimeSchema),String>>=OnceLock::new();
    let (selected,active)=ACTIVE.get_or_init(|| {
        let root=fullmeta_model::runtime_paths::installation_root()?;
        let active=fullmeta_model::application_schema::load(&root,path)?;
        if active.document.pointer("/properties/application/const").and_then(Value::as_str)!=Some("fem") {
            return Err("Expected a FEM schema.".into());
        }
        Ok((path.to_owned(),active))
    }).as_ref().map_err(Clone::clone)?;
    if path!=selected {return Err("A different FEM schema is already active.".into());}
    Ok(Some(active))
}

pub(crate) fn schema_documents(path:&Path)->Result<Vec<Value>,String>{
    let Some(active)=extension(path)? else {return fullmeta_model::schema_documents::load_schema_documents(path)};
    if path.extension().is_some_and(|x|x=="method"){return Ok(vec![active.document.clone()])}
    if active.layers.len()==1 {return fullmeta_model::schema_documents::load_schema_documents(path)}
    // FEM uses a self-contained schema and separate scenario contracts.
    // Never silently discard imports introduced in a future package.
    for layer in &active.layers {
        if fullmeta_model::schema_documents::load_schema_documents(layer)?.len()!=1 {
            return Err("An inherited FEM schema must be self-contained.".into());
        }
    }
    Ok(vec![active.document.clone()])
}

/// The caller selects the installed root; the generic loader follows its refs.
pub(crate) fn context() -> Result<&'static SchemaContext, String> {
    Ok(&runtime_context()?.0)
}

type RuntimeContext = (SchemaContext, std::collections::HashMap<String, PathBuf>);

fn runtime_context() -> Result<&'static RuntimeContext, String> {
    static CONTEXT: OnceLock<Result<RuntimeContext, String>> = OnceLock::new();
    match CONTEXT.get_or_init(|| {
        let schema_path = runtime_model_schema_path()?;
        let mut documents = schema_documents(&schema_path)?;
        if documents.is_empty() {
            return Err("The model schema document is not loaded.".into());
        }
        let root = documents.remove(0);
        let mut origins = extension(&schema_path)?
            .map(|active| active.program_origins.clone()).unwrap_or_default();
        let (root, scenario_documents) =
            scenario_runtime::compose_with_origins(root, &schema_path, &mut origins)?;
        documents.extend(scenario_documents);
        let mut entrypoints = vec!["/$defs/solverRequest".to_string()];
        for pointer in root
            .pointer("/x-fullmeta-rules/entrypoints")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            entrypoints.push(
                pointer
                    .as_str()
                    .ok_or("Validation entrypoints must be JSON Pointer strings.")?
                    .to_string(),
            );
        }
        let context = SchemaContext::new_with_entrypoints(root, documents, entrypoints)?;
        validate_metadata_context(&context)?;
        Ok((context, origins))
    }) {
        Ok(context) => Ok(context),
        Err(error) => Err(error.clone()),
    }
}

pub(crate) fn root() -> Result<&'static Value, String> {
    Ok(context()?.root())
}

/// The model has one Physics object. Its condition entries are keyed by their
/// own IDs alongside the interface settings.
pub(crate) fn physics(component: &Value) -> Option<&Value> {
    component.get("physics").filter(|value| value.is_object())
}

pub(crate) fn physics_conditions(physics: &Value) -> impl Iterator<Item = &Value> {
    physics
        .as_object()
        .into_iter()
        .flat_map(|properties| properties.iter())
        .filter_map(|(key, value)| {
            (value.get("id").and_then(Value::as_str) == Some(key.as_str())
                && value.get("type").and_then(Value::as_str).is_some())
            .then_some(value)
        })
}

pub(crate) fn physics_conditions_mut(physics: &mut Value) -> impl Iterator<Item = &mut Value> {
    physics
        .as_object_mut()
        .into_iter()
        .flat_map(|properties| properties.iter_mut())
        .filter_map(|(key, value)| {
            (value.get("id").and_then(Value::as_str) == Some(key.as_str())
                && value.get("type").and_then(Value::as_str).is_some())
            .then_some(value)
        })
}

fn declared_boundary_condition_types() -> BTreeSet<String> {
    let mut types = BTreeSet::new();
    if let Ok(context) = context() {
        for document in context.documents() {
            if let Some(values) = document
                .pointer("/x-fem-physics/supportedBoundaryTypes")
                .and_then(Value::as_array)
            {
                types.extend(values.iter().filter_map(Value::as_str).map(str::to_string));
            }
        }
    }
    types
}

pub(crate) fn physics_boundary_conditions(physics: &Value) -> impl Iterator<Item = &Value> {
    let supported = declared_boundary_condition_types();
    physics_conditions(physics).filter(move |value| {
        value
            .get("type")
            .and_then(Value::as_str)
            .is_some_and(|condition_type| supported.contains(condition_type))
    })
}

pub(crate) fn physics_periodic_conditions(physics: &Value) -> impl Iterator<Item = &Value> {
    let mut pair_types = BTreeSet::new();
    if let Ok(context) = context() {
        for document in context.documents() {
            if let Some(handling) = document
                .pointer("/x-fem-physics/featureHandlingByType")
                .and_then(Value::as_object)
            {
                pair_types.extend(handling.iter().filter_map(|(condition_type, behavior)| {
                    (behavior.as_str() == Some("periodicPair")).then(|| condition_type.clone())
                }));
            }
        }
    }
    physics_conditions(physics).filter(move |value| {
        value
            .get("type")
            .and_then(Value::as_str)
            .is_some_and(|condition_type| pair_types.contains(condition_type))
    })
}

pub(crate) fn physics_domain_sources(physics: &Value) -> impl Iterator<Item = &Value> {
    let mut types = BTreeSet::new();
    if let Ok(context) = context() {
        for document in context.documents() {
            if let Some(handling) = document.pointer("/x-fem-physics/featureHandlingByType").and_then(Value::as_object) {
                types.extend(handling.iter().filter_map(|(kind, behavior)|
                    (behavior.as_str() == Some("domainSource")).then(|| kind.clone())));
            }
        }
    }
    physics_conditions(physics).filter(move |value| value.get("type").and_then(Value::as_str).is_some_and(|kind| types.contains(kind)))
}

/// Resolve a registered executable name from the selected model schema.
pub(crate) fn external_program_executable(id: &str) -> Result<&'static str, String> {
    let mut found = None;
    for document in context()?.documents() {
        if let Some(program) = document
            .pointer("/x-fullmeta-runtime/externalPrograms")
            .and_then(|programs| programs.get(id))
        {
            if found.is_some() {
                return Err(format!("Duplicate external program {id:?}."));
            }
            found = program
                .get("executable")
                .and_then(Value::as_str)
                .and_then(|path| path.rsplit('/').next());
        }
    }
    found.ok_or_else(|| format!("The model schema does not register external program {id:?}."))
}

pub(crate) fn external_program_path(id: &str) -> Result<PathBuf, String> {
    let selected=runtime_model_schema_path()?;
    let origin = if extension(&selected)?.is_some() {
        runtime_context()?.1.get(id).cloned().unwrap_or(selected)
    } else { env::var("FULLMETA_SCHEMA_ORIGIN")
        .map(PathBuf::from)
        .unwrap_or(selected) };
    fullmeta_model::runtime_paths::external_program_path(
        context()?.documents(),
        &origin,
        &fullmeta_model::runtime_paths::installation_root()?,
        id,
    )
}

pub(crate) fn select_schema_for_model_file(
    model: &Value,
    file: &Path,
) -> Result<(), String> {
    let path = declared_schema_for_model_file(model, file)?;
    if let Some(selected) = SELECTED_MODEL_SCHEMA_PATH.get() {
        if selected != &path {
            return Err("A different model schema was already selected for this dispatcher process.".into());
        }
        return Ok(());
    }
    SELECTED_MODEL_SCHEMA_PATH
        .set(path)
        .map_err(|_| "A different model schema was selected concurrently.".to_string())
}

pub(crate) fn declared_schema_for_model_file(model: &Value, file: &Path) -> Result<PathBuf, String> {
    let registered = runtime_model_schema_path()?;
    let installation = fullmeta_model::runtime_paths::installation_root().ok();
    resolve_declared_schema(model, file, &registered, installation.as_deref())
}

fn resolve_declared_schema(
    model: &Value,
    file: &Path,
    registered: &Path,
    installation: Option<&Path>,
) -> Result<PathBuf, String> {
    let reference = model
        .get("x-fullmeta-schema")
        .and_then(|v|v.as_str().or_else(||v["name"].as_str()))
        .ok_or("The model must declare x-fullmeta-schema as a relative JSON schema path.")?;
    if registered.extension().is_some_and(|x|x=="method") {
        let root=installation.ok_or("Missing installation")?;
        let dir=file.parent().ok_or("Missing model directory")?;
        if fullmeta_model::application_schema::nearest(root,dir,reference)?.as_deref()==Some(registered){
            return Ok(registered.to_owned())
        }
        return Err("The opened model selects a different interpreter.".into())
    }
    let relative = Path::new(reference);
    if !reference.ends_with(".json") || reference.contains(['\\', ':', '?', '#']) || relative.has_root() {
        return Err("x-fullmeta-schema must be a relative JSON schema path.".into());
    }
    let directory = file.parent().ok_or("The model file has no directory.")?;
    let target = std::path::absolute(directory.join(relative))
        .map_err(|error| format!("Could not resolve the model schema path: {error}"))?;
    let mut normalized = PathBuf::new();
    for component in target.components() {
        if component == Component::ParentDir {
            if !normalized.pop() {
                return Err("The model schema path is invalid.".into());
            }
        } else {
            normalized.push(component.as_os_str());
        }
    }

    // An existing model can still name the parent after a local extension is installed.
    if let Some(active) = extension(registered)? {
        if active.layers.len() > 1 {
            let root = installation.ok_or("Missing installation root.")?;
            let folder = directory.canonicalize().map_err(|error| error.to_string())?;
            let nearest = fullmeta_model::application_schema::nearest(root, &folder, "fem")?;
            if nearest.as_deref() == Some(registered) && active.layers.contains(&normalized) {
                return Ok(registered.to_owned());
            }
            return Err("The model must use its nearest FEM schema or one of its parents.".into());
        }
    }

    // Anchor model-supplied paths to the installed application, even when the
    // trusted host is already using an alternate schema within that application.
    let standalone_directory = registered.parent().ok_or("The registered schema has no directory.")?;
    let installed_application = installation.and_then(|root| {
        let applications = root.join("applications");
        let relative = crate::executable_relative_to_root(&applications, registered)?;
        let mut components = relative.iter();
        let application = components.next()?;
        components.next()?;
        Some((root, applications.join(application)))
    });
    let (base, application) = match installed_application.as_ref() {
        Some((root, application)) => (*root, application.as_path()),
        None => (standalone_directory, standalone_directory),
    };
    let outside_application = "The selected FEM schema must stay inside the FEM method.";
    crate::executable_relative_to_root(application, &normalized).ok_or(outside_application)?;
    let relative = crate::executable_relative_to_root(base, &normalized).ok_or(outside_application)?;
    crate::checked_descendant(base, &relative, false)
}

#[cfg(test)]
#[test]
fn selected_model_schema_stays_in_the_registered_application() {
    let application = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let installation = application.parent().unwrap().parent().unwrap();
    let project = installation.join("data/schema-boundary-test/fem_model.json");
    let registered = application.join("fixture/nested/fem.schema.json");
    let resolve = |reference: &str| {
        let model = json!({"x-fullmeta-schema": reference});
        resolve_declared_schema(&model, &project, &registered, Some(installation))
    };
    assert_eq!(
        resolve("../../applications/fem/fem.schema.json").unwrap(),
        application.join("fem.schema.json")
    );
    for reference in [
        "../../applications/fem-neighbor/unused.schema.json",
        "./unused.schema.json",
    ] {
        assert_eq!(
            resolve(reference).unwrap_err(),
            "The selected FEM schema must stay inside the FEM method."
        );
    }
    assert!(resolve("../../applications/fem/unused.schema.json")
        .unwrap_err().contains("Could not inspect"));
}

/// Command declarations are root-local data. Read them without loading runtime
/// registrations or validating scenario metadata so help remains available when
/// those independently configured resources are unavailable.
pub(crate) fn command_schema() -> Result<&'static Value, String> {
    static COMMAND_SCHEMA: OnceLock<Result<Value, String>> = OnceLock::new();
    match COMMAND_SCHEMA.get_or_init(|| {
        let path = runtime_model_schema_path()?;
        if let Some(active)=extension(&path)? {return Ok(active.document.clone());}
        let bytes = std::fs::read(&path).map_err(|error| {
            format!("Could not read command schema {}: {error}", path.display())
        })?;
        serde_json::from_slice(&bytes).map_err(|error| {
            format!(
                "Could not decode command schema {}: {error}",
                path.display()
            )
        })
    }) {
        Ok(schema) => Ok(schema),
        Err(error) => Err(error.clone()),
    }
}

/// Execute an explicitly selected native-input contract from the supplied
/// application schema. The generic interpreter owns its checking algorithms.
pub(crate) fn validate_declaration(annotation: &str, input: &Value) -> Result<(), String> {
    validate_declaration_in_context(context()?, annotation, input)
}

fn validate_declaration_in_context(
    context: &SchemaContext,
    annotation: &str,
    input: &Value,
) -> Result<(), String> {
    let declaration = context
        .root()
        .get(annotation)
        .ok_or_else(|| format!("The model schema must declare {annotation}."))?;
    let errors = context.validate_declaration(input, &json!({}), declaration)?;
    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors.join("\n"))
    }
}

fn validate_metadata_context(context: &SchemaContext) -> Result<(), String> {
    let mut capabilities = json!({"schema":"fem-engine-capabilities/2"});
    for declared in context.document_annotations("x-fem-capabilities") {
        merge_capabilities(&mut capabilities, declared.clone());
    }
    let parts = context
        .schema_annotations("x-fullmeta-role")?
        .into_iter()
        .filter(|declaration| has_role(declaration, "field.plot.parts"))
        .collect::<Vec<_>>();
    validate_declaration_in_context(
        context,
        "x-fullmeta-metadataValidation",
        &json!({
            "documents":context.documents(),
            "fieldPlotPartDeclarations":parts,
            "capabilities":capabilities,
        }),
    )
}

pub(crate) fn runtime_model_schema_path() -> Result<PathBuf, String> {
    if let Some(path) = SELECTED_MODEL_SCHEMA_PATH.get() {
        return Ok(path.clone());
    }
    if let Ok(configured) = env::var("FULLMETA_MODEL_SCHEMA_FILE") {
        let path = PathBuf::from(&configured);
        if !path.is_absolute() {
            return Err(
                "FULLMETA_MODEL_SCHEMA_FILE must be an absolute path to the model's schema.".into(),
            );
        }
        let metadata = fs::symlink_metadata(&path).map_err(|error| {
            format!(
                "Could not read the selected model schema {}: {error}",
                path.display()
            )
        })?;
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err(format!(
                "The selected model schema {} must be a regular file.",
                path.display()
            ));
        }
        return Ok(path);
    }
    if let Ok(root)=fullmeta_model::runtime_paths::installation_root(){
        let f=env::current_exe().ok().and_then(|p|p.ancestors().find_map(|a|{let name=a.file_name()?.to_str()?.strip_prefix('.')?;let schema=a.with_file_name(format!("{name}.method"));schema.is_file().then_some(schema)})).unwrap_or_else(||root.join("missing.method"));
        if f.is_file(){return Ok(f)}
    }
    let executable = env::current_exe()
        .map_err(|error| format!("Could not locate the native executable: {error}"))?;
    if let Some(application_dir) = executable.ancestors().find(|ancestor| {
        ancestor
            .parent()
            .and_then(|parent| parent.file_name())
            .and_then(|name| name.to_str())
            == Some("applications")
    }) {
        if let Some(schema) = schema_in_application_directory(application_dir) {
            return Ok(schema);
        }
    }
    // Cargo may place development binaries outside the application directory.
    let directory = env::current_dir()
        .map_err(|error| format!("Could not locate the native working directory: {error}"))?;
    for root in directory.ancestors() {
        let applications = root.join("applications");
        let Ok(entries) = fs::read_dir(&applications) else {
            continue;
        };
        let mut schemas = entries
            .flatten()
            .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
            .filter_map(|entry| schema_in_application_directory(&entry.path()))
            .collect::<Vec<_>>();
        schemas.sort();
        schemas.dedup();
        match schemas.as_slice() {
            [schema] => return Ok(schema.clone()),
            [] => continue,
            _ => {
                return Err(format!(
                    "Could not select an application schema near {}: found multiple application schemas. Set FULLMETA_MODEL_SCHEMA_FILE or select a project model first.",
                    applications.display()
                ));
            }
        }
    }
    Err("Could not locate a method definition above the native executable or working directory. Native schema operations require the model schema and its referenced documents.".into())
}

fn schema_in_application_directory(application_dir: &std::path::Path) -> Option<PathBuf> {
    let application_id = application_dir.file_name()?.to_str()?;
    let path = application_dir.join(format!("{application_id}.schema.json"));
    let schema: Value = serde_json::from_slice(&fs::read(&path).ok()?).ok()?;
    let declared_id = schema
        .pointer("/properties/application/const")
        .and_then(Value::as_str)?;
    (declared_id == application_id).then_some(path)
}

fn has_role(schema: &Value, role: &str) -> bool {
    match schema.get("x-fullmeta-role") {
        Some(Value::String(value)) => value == role,
        Some(Value::Array(values)) => values.iter().any(|value| value.as_str() == Some(role)),
        _ => false,
    }
}

fn merge_capabilities(target: &mut Value, source: Value) {
    if let (Some(target), Some(source)) = (target.as_object_mut(), source.as_object()) {
        for (key, value) in source {
            if let Some(existing) = target.get_mut(key) {
                merge_capabilities(existing, value.clone());
            } else {
                target.insert(key.clone(), value.clone());
            }
        }
    } else {
        *target = source;
    }
}

fn metadata_string<'a>(value: &'a Value, key: &str, context: &str) -> Result<&'a str, String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("Could not read {context}.{key} as a string."))
}

fn metadata_strings<'a>(value: Option<&'a Value>, context: &str) -> Result<Vec<&'a str>, String> {
    value
        .and_then(Value::as_array)
        .ok_or_else(|| format!("Could not read {context} as an array."))?
        .iter()
        .enumerate()
        .map(|(index, value)| {
            value
                .as_str()
                .ok_or_else(|| format!("Could not read {context}[{index}] as a string."))
        })
        .collect()
}

/// Read scenario annotations from the registered root-first schema documents.
/// Embedded profile definitions are exposed as in-memory documents by the FEM caller.
pub fn scenario_metadata_for_profile(profile_id: &str) -> Result<&'static Value, String> {
    context()?
        .document_annotations("x-fem-scenario")
        .into_iter()
        .find(|metadata| {
            metadata.pointer("/profile/id").and_then(Value::as_str) == Some(profile_id)
        })
        .ok_or_else(|| format!("Could not read schema metadata for profile {profile_id:?}."))
}

/// Material declarations are application data, read from the selected schema.
pub fn material_properties_for_profile(profile_id: &str) -> Result<&'static [Value], String> {
    let metadata = scenario_metadata_for_profile(profile_id)?;
    let properties = metadata
        .pointer("/materials/properties")
        .and_then(Value::as_array)
        .ok_or_else(|| format!("Could not read material properties for profile {profile_id:?}."))?;
    Ok(properties.as_slice())
}

fn model_profile_id(model: &Value) -> Result<String, String> {
    let values = context()?.model_role_values(model, "profile.id")?;
    values
        .into_iter()
        .find_map(|value| value.as_str().map(str::to_string))
        .ok_or_else(|| "Could not read the model profile.id value declared by its schema.".into())
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FieldVariable {
    pub symbol: String,
    pub unit: String,
    pub role: String,
    pub identically_zero: bool,
    pub zero_in_studies: Vec<String>,
    pub solver_family: Option<String>,
    pub axis: Option<String>,
}

pub fn field_symbol_for_solver_component<'a>(
    variables: &'a [FieldVariable],
    family: &str,
    axis: Option<&str>,
) -> Option<&'a str> {
    variables
        .iter()
        .find(|variable| {
            variable.solver_family.as_deref() == Some(family) && variable.axis.as_deref() == axis
        })
        .map(|variable| variable.symbol.as_str())
}

/// A model may reserve all formulations, while outputs use its selected one.
/// A single supported formulation is unambiguous even without a selection.
pub fn field_variables_for_profile(
    profile_id: &str,
    formulation: Option<&str>,
    all_formulations: bool,
) -> Result<Vec<FieldVariable>, String> {
    let metadata = scenario_metadata_for_profile(profile_id)?;
    let allowed = metadata_strings(
        metadata.pointer("/profile/formulations"),
        &format!("Scenario {profile_id:?} metadata.profile.formulations"),
    )?;
    let fields = metadata
        .pointer("/fields/formulations")
        .and_then(Value::as_object)
        .ok_or_else(|| {
            format!("Scenario {profile_id:?} metadata.fields.formulations must be an object.")
        })?;
    let dimension = metadata
        .pointer("/profile/dimension")
        .and_then(Value::as_u64)
        .ok_or_else(|| {
            format!("Could not read the schema dimension for profile {profile_id:?}.")
        })?;
    let selected = formulation
        .filter(|selected| allowed.contains(selected))
        .or_else(|| {
            if allowed.len() == 1 {
                Some(allowed[0])
            } else {
                None
            }
        });
    let mut output = Vec::new();
    for formulation in allowed {
        let definition = fields.get(formulation).ok_or_else(|| {
            format!("Could not read the field catalog for {profile_id:?} {formulation:?}.")
        })?;
        for (key, role) in [
            ("fieldVariables", "primary"),
            ("derivedFieldVariables", "derived"),
            ("zeroFieldVariables", "zero"),
        ] {
            let context = format!("Scenario {profile_id:?} formulation {formulation:?} {key}");
            let variables = definition
                .get(key)
                .and_then(Value::as_array)
                .ok_or_else(|| format!("{context} must be an array."))?;
            for (index, variable) in variables.iter().enumerate() {
                let context = format!("{context}[{index}]");
                let symbol = metadata_string(variable, "symbol", &context)?;
                let unit = metadata_string(variable, "unit", &context)?;
                let mut zero_in_dimension = false;
                if let Some(dimensions) = variable.get("zeroInDimensions") {
                    let dimensions = dimensions.as_array().ok_or_else(|| {
                        format!("{context}.zeroInDimensions must be an integer array.")
                    })?;
                    for value in dimensions {
                        let value = value.as_u64().ok_or_else(|| {
                            format!(
                                "Could not read {context}.zeroInDimensions as integer dimensions."
                            )
                        })?;
                        zero_in_dimension |= value == dimension;
                    }
                }
                let mut solver_family = None;
                let mut axis = None;
                let mut zero_in_studies = Vec::new();
                if let Some(studies) = variable.get("zeroInStudies") {
                    let studies = studies.as_array().ok_or_else(|| {
                        format!("{context}.zeroInStudies must be a string array.")
                    })?;
                    for study in studies {
                        let study = study.as_str().filter(|value| !value.is_empty()).ok_or_else(|| {
                            format!("{context}.zeroInStudies entries must be nonempty strings.")
                        })?;
                        if zero_in_studies.iter().any(|value| value == study) {
                            return Err(format!("{context}.zeroInStudies cannot repeat {study:?}."));
                        }
                        zero_in_studies.push(study.to_owned());
                    }
                }
                if let Some(component) = variable.get("solverComponent") {
                    if component.get("family").is_some() {
                        solver_family = Some(
                            metadata_string(
                                component,
                                "family",
                                &format!("{context}.solverComponent"),
                            )?
                            .to_string(),
                        );
                    }
                    if component.get("axis").is_some() {
                        axis = Some(
                            metadata_string(
                                component,
                                "axis",
                                &format!("{context}.solverComponent"),
                            )?
                            .to_string(),
                        );
                    }
                }
                if all_formulations || selected == Some(formulation) {
                    output.push(FieldVariable {
                        symbol: symbol.to_string(),
                        unit: unit.to_string(),
                        role: if zero_in_dimension {
                            "zero".into()
                        } else {
                            role.into()
                        },
                        identically_zero: zero_in_dimension || role == "zero",
                        zero_in_studies,
                        solver_family,
                        axis,
                    });
                }
            }
        }
    }
    Ok(output)
}

fn selected_formulation(model: &Value) -> Result<Option<String>, String> {
    for role in [
        "profile.formulation.primary",
        "profile.formulation.fallback",
    ] {
        let values = context()?.model_role_values(model, role)?;
        if let Some(value) = values
            .into_iter()
            .find_map(|value| value.as_str().map(str::to_string))
        {
            return Ok(Some(value));
        }
    }
    Ok(None)
}

pub fn field_variables_for_model(
    model: &Value,
    all_formulations: bool,
) -> Result<Vec<FieldVariable>, String> {
    field_variables_for_profile(
        &model_profile_id(model)?,
        selected_formulation(model)?.as_deref(),
        all_formulations,
    )
}

pub fn field_plot_symbols_for_model(model: &Value) -> Result<Vec<String>, String> {
    Ok(field_variables_for_model(model, false)?
        .into_iter()
        .filter(|field| {
            !field.identically_zero && matches!(field.role.as_str(), "primary" | "derived")
        })
        .map(|field| field.symbol)
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect())
}

pub fn field_plot_parts() -> Result<Vec<String>, String> {
    let declarations = context()?.schema_annotations("x-fullmeta-role")?;
    let declaration = declarations
        .iter()
        .find(|node| has_role(node, "field.plot.parts"))
        .ok_or("Could not read the field.plot.parts schema declaration.")?;
    Ok(
        metadata_strings(declaration.get("enum"), "Shared field plot parts")?
            .into_iter()
            .map(str::to_string)
            .collect(),
    )
}

pub fn material_symbols_for_model(model: &Value) -> Result<Vec<String>, String> {
    material_properties_for_profile(&model_profile_id(model)?)?
        .iter()
        .map(|property| {
            metadata_string(property, "symbol", "Material schema declaration").map(str::to_string)
        })
        .collect()
}

/// Reserve every declared field formulation so parameter names remain valid
/// when a model changes formulation. Expression built-ins are owned by callers.
pub fn reserved_symbols_for_model(model: &Value) -> Result<Vec<String>, String> {
    let mut symbols = field_variables_for_model(model, true)?
        .into_iter()
        .map(|field| field.symbol)
        .collect::<BTreeSet<_>>();
    symbols.extend(material_symbols_for_model(model)?);
    Ok(symbols.into_iter().collect())
}

pub fn scenario_profile_ids() -> Result<Vec<String>, String> {
    let mut profiles = BTreeSet::new();
    for metadata in context()?.document_annotations("x-fem-scenario") {
        let profile = metadata
            .get("profile")
            .ok_or("Scenario schema x-fem-scenario metadata requires a profile.")?;
        let id = metadata_string(profile, "id", "Schema x-fem-scenario.profile")?;
        profiles.insert(id.to_string());
    }
    Ok(profiles.into_iter().collect())
}

pub fn sweep_result_quantities_for_profile(profile_id: &str) -> Result<Vec<String>, String> {
    let metadata = scenario_metadata_for_profile(profile_id)?;
    let context = format!("Scenario {profile_id:?} metadata.sweepResultQuantities");
    Ok(
        metadata_strings(metadata.get("sweepResultQuantities"), &context)?
            .into_iter()
            .map(str::to_string)
            .collect(),
    )
}

/// Validate installed declarations once at native command boundaries.
pub fn ensure_scenario_metadata() -> Result<(), String> {
    context().map(|_| ())
}

/// Compose the application capability view from the metadata declared by its schemas.
/// The schemas remain the source of truth; this assembled value is only a runtime adapter.
pub fn engine_capabilities() -> Result<Value, String> {
    let mut capabilities = serde_json::json!({ "schema": "fem-engine-capabilities/2" });
    for declared in context()?.document_annotations("x-fem-capabilities") {
        merge_capabilities(&mut capabilities, declared.clone());
    }
    Ok(capabilities)
}

pub fn geometry_feature_dimensions(feature_type: &str) -> Option<Vec<usize>> {
    let context = context().ok()?;
    for key in [
        "x-fullmeta-geometryDimensions",
        "x-fullmeta-geometryDimension",
    ] {
        for declaration in context.schema_annotations(key).ok()? {
            if declaration
                .pointer("/properties/type/const")
                .and_then(Value::as_str)
                != Some(feature_type)
            {
                continue;
            }
            if let Some(dimensions) = declaration
                .get("x-fullmeta-geometryDimensions")
                .and_then(Value::as_array)
            {
                return Some(
                    dimensions
                        .iter()
                        .filter_map(Value::as_u64)
                        .map(|value| value as usize)
                        .collect(),
                );
            }
            if let Some(dimension) = declaration
                .get("x-fullmeta-geometryDimension")
                .and_then(Value::as_u64)
            {
                return Some(vec![dimension as usize]);
            }
        }
    }
    None
}

pub fn integration_kind_for_selection(selection: &Value) -> Option<String> {
    integration_kind_for_selection_in_context(selection, context().ok()?)
}

pub fn integration_kind_for_selection_with_schema(
    selection: &Value,
    schema: &Value,
) -> Option<String> {
    let context = SchemaContext::new(schema.clone(), Vec::new()).ok()?;
    integration_kind_for_selection_in_context(selection, &context)
}

fn integration_kind_for_selection_in_context(
    selection: &Value,
    context: &SchemaContext,
) -> Option<String> {
    context
        .schema_annotations("x-fullmeta-role")
        .ok()?
        .iter()
        .filter(|schema| has_role(schema, "integration.selection"))
        .find_map(|schema| {
            let contracts = schema
                .pointer("/x-fullmeta-modelReference/targetSchema/oneOf")?
                .as_array()?;
            contracts.iter().find_map(|contract| {
                let kind = contract.get("x-fullmeta-role")?.as_str()?;
                context.validate_fragment(selection, contract)
                    .is_empty()
                    .then(|| kind.to_string())
            })
        })
}

pub(crate) fn validate(value: &Value, schema: &Value) -> Vec<String> {
    fullmeta_model::schema::validate(value, schema)
}

pub(crate) fn validate_with_root(value: &Value, schema: &Value, root: &Value) -> Vec<String> {
    fullmeta_model::schema::validate_with_root(value, schema, root)
}

/// Every child receives the same selected schema and installation context.
pub(crate) fn command(
    executable: impl AsRef<std::ffi::OsStr>,
) -> Result<std::process::Command, String> {
    let mut command = std::process::Command::new(executable);
    command.env("FULLMETA_MODEL_SCHEMA_FILE", runtime_model_schema_path()?);
    command.env(
        "FULLMETA_ROOT",
        fullmeta_model::runtime_paths::installation_root()?,
    );
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    Ok(command)
}

#[cfg(test)]
#[test]
fn all_in_process_programs_resolve_to_the_fem_dispatcher() {
    let dispatcher = external_program_path("fem").unwrap();
    let capabilities = engine_capabilities().unwrap();
    let profiles = capabilities.pointer("/study/solverRuntimesByProfile").unwrap().as_object().unwrap();
    let mut checked = 0;
    for (id, backends) in profiles {
        let metadata = scenario_metadata_for_profile(id).unwrap();
        if metadata.get("execution").is_none() { continue; }
        for runtime in backends.as_object().unwrap().values() {
            let program = runtime["programId"].as_str().unwrap();
            assert_eq!(external_program_path(program).unwrap(), dispatcher, "{id}: {program}");
            checked += 1;
        }
    }
    assert!(checked > 0);
}

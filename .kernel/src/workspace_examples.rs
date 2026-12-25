//! Bundled application examples and copies into the user's project directory.
use crate::{check_local_origin, header, query_parameter, sha256, write_json, Request};
use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

type Failure = (u16, String);
static COPY_LOCK: Mutex<()> = Mutex::new(());

pub fn dispatch(client: &mut TcpStream, root: &Path, request: &Request) -> Result<bool, String> {
    let (route, query) = request.target.split_once('?').unwrap_or((&request.target, ""));
    if !matches!(route, "/api/workspace/examples" | "/api/workspace/projects/create") { return Ok(false); }
    if let Err(error) = check_local_origin(client, request) { write_json(client, 403, json!({"error":error}))?; return Ok(true); }
    if request.method == "POST" && (request.body.len() > 16 * 1024 * 1024 || !header(&request.headers,"content-type").is_some_and(|value| value.to_ascii_lowercase().starts_with("application/json"))) {
        write_json(client, 400, json!({"error":"Use an application/json request of at most 16 MiB."}))?; return Ok(true);
    }
    let result = match (route, request.method.as_str()) {
        ("/api/workspace/examples", "GET") => query_parameter(query, "application").ok_or((400, "Choose a method.".into())).and_then(|app| { let parent=query_parameter(query, "parentFolder"); let scope=query_parameter(query, "scopeFolder"); list_scoped(root, &app, parent.as_deref(), scope.as_deref()) }),
        ("/api/workspace/examples", "POST") => serde_json::from_slice::<Value>(&request.body).map_err(|_| (400, "Provide a valid example copy request.".into())).and_then(|input| copy_example(root, &input)),
        ("/api/workspace/projects/create", "POST") => serde_json::from_slice::<Value>(&request.body).map_err(|_| (400, "Provide a valid task creation request.".into())).and_then(|input| create_project(root, &input)),
        _ => Err((405, "Use GET to list examples or POST to create a task.".into())),
    };
    match result { Ok(value) => write_json(client, 200, value)?, Err((status, message)) => write_json(client, status, json!({"error":message}))? }
    Ok(true)
}

// Workspace discovery and actions share the document resolver. Module URLs
// describe how to load verified code, never where an application is visible.
fn panel_folder(root:&Path, folder:&str)->Result<PathBuf,Failure>{
    let mut dir=root.to_path_buf();
    if folder!="." {
        for part in folder.split('/') {
            if part.is_empty() || part=="." || part==".." || part.contains(['\\',':','\0']) {
                return Err((400,"Invalid folder.".into()))
            }
            dir.push(part);
            if !fs::symlink_metadata(&dir).is_ok_and(|m|m.is_dir()) {
                return Err((400,"Invalid folder.".into()))
            }
        }
    }
    Ok(dir)
}

fn panel_entry(root:&Path,dir:&Path,id:&str)->Option<(PathBuf,Value)> {
    if !crate::valid_model_application(id){return None}
    let (file,doc)=crate::fmeta::find(root,dir,id,None).ok()?;
    let key=file.strip_prefix(root).ok()?.to_str()?.replace('\\',"/");
    let mut reg=crate::packages::describe(root,&key,&doc)?;
    reg["documentPath"]=json!(key);
    reg["scopeFolder"]=json!(key.rsplit_once('/').map_or(".",|p|p.0));
    reg["moduleUrl"]=json!(crate::packages::module_url(&key,&doc));
    Some((file,reg))
}

pub(super) fn panel(root:&Path, folder:&str)->Result<Value,Failure>{
    let start=panel_folder(root,folder)?;
    let mut seen=std::collections::HashSet::new();
    let mut apps=vec![];
    for dir in start.ancestors().take_while(|d|d.starts_with(root)) {
        let mut ids=vec![];
        for item in fs::read_dir(dir).map_err(|e|(400,e.to_string()))? {
            let name=item.map_err(|e|(400,e.to_string()))?.file_name();
            if let Some(id)=name.to_str().and_then(|s|s.strip_suffix(".method").or_else(||s.strip_suffix(".module"))) {
                if seen.insert(id.to_owned()) {
                    ids.push(id.to_owned());
                }
            }
        }
        ids.sort();
        for id in ids {
            if let Some((file,mut reg))=panel_entry(root,&start,&id) {
                let resources=crate::packages::resources(&file);
                if resources.exists(){match regular_dir(&resources).and_then(|app|list_from(&app,&id)) {
                    Ok(list)=>reg["examples"]=list["examples"].clone(),
                    Err((_,error))=>reg["exampleError"]=json!(error),
                }
                }
                apps.push(reg);
            }
        }
    }
    Ok(json!({"applications":apps}))
}

pub(super) fn selected(root:&Path,input:&Value,id:&str)->Result<(PathBuf,Value),Failure>{
    let dir=panel_folder(root,input["parentFolder"].as_str().ok_or((400,"Choose a folder.".to_string()))?)?;
    let (file,reg)=panel_entry(root,&dir,id).ok_or((409,"Method is no longer available.".to_string()))?;
    if reg["documentPath"]!=input["documentPath"] {return Err((409,"Method has changed. Refresh the folder.".into()))}
    Ok((file,reg))
}

fn create_project(root: &Path, input: &Value) -> Result<Value, Failure> {
    if input.get("documentPath").is_some() || input.get("parentFolder").is_some() && input["scopeFolder"]!="." { return create_local_project(root,input); }
    let app_id = input.get("application").and_then(Value::as_str).filter(|v| component(v)).ok_or((400, "Choose a valid method.".into()))?;
    let project_id = input.get("projectName").and_then(Value::as_str).filter(|v| component(v)).ok_or((400, "Choose a valid task name.".into()))?;
    let mut model = input.get("model").filter(|v| v.is_object()).cloned().ok_or((400, "The task model must be a JSON object.".into()))?;
    let _guard = COPY_LOCK.lock().map_err(|_| (500, "Task creation is unavailable.".into()))?;
    let parent=match input.get("parentFolder"){None=>".",Some(v)=>v.as_str().ok_or((400,"Invalid folder.".to_string()))?};
    let (app, catalog) = if parent=="." {application(root,app_id)?} else {scoped_application(root,app_id,parent,".")?};
    let schema_path = catalog.get("schema").and_then(Value::as_str).ok_or((400, "The method definition is not declared.".into()))?;
    let prefix = format!("applications/{app_id}/");
    if !schema_path.starts_with(&prefix) || !schema_path.ends_with(".json") || schema_path.split('/').any(|part| part.is_empty() || part == "." || part == "..") { return Err((400, "The method definition path is invalid.".into())); }
    let schema_file = if crate::packages::enabled(root){root.join(crate::packages::document(root,".",app_id))}else{root.join(schema_path)}; let schema_meta=fs::symlink_metadata(&schema_file).map_err(|_| (404, "The method definition is missing.".into()))?;
    if !schema_meta.is_file() || schema_meta.file_type().is_symlink() || !crate::packages::enabled(root) && !schema_file.canonicalize().map_err(|e| (500,e.to_string()))?.starts_with(&app) { return Err((400, "The method definition must be inside its method folder.".into())); }
    let schema: Value = serde_json::from_slice(&fs::read(schema_file).map_err(|e| (500,e.to_string()))?).map_err(|_| (400, "The method definition is invalid JSON.".into()))?;
    if schema.pointer("/properties/application/const").and_then(Value::as_str) != Some(app_id) || model.get("application").and_then(Value::as_str) != Some(app_id) { return Err((400, "The task and schema must identify the selected method.".into())); }
    model["x-fullmeta-schema"] = json!(format!("{}{schema_path}", "../".repeat(parent.split('/').filter(|v|*v!=".").count()+1)));
    let model_file = schema.pointer("/x-fullmeta-runtime/storage/modelFile").and_then(Value::as_str).map(str::to_owned).unwrap_or_else(|| format!("{app_id}.json"));
    if !model_file.ends_with(".json") || !component(model_file.trim_end_matches(".json")) { return Err((400, "The method model filename is invalid.".into())); }
    let projects = project_dir(root,parent)?;
    let model_file=crate::fmeta::new_document(root,&projects,app_id,&model_file,&mut model)?;
    if fs::read_dir(&projects).map_err(|e| (500,e.to_string()))?.filter_map(Result::ok).any(|e| e.file_name().to_string_lossy().eq_ignore_ascii_case(project_id)) { return Err((409, format!("A project named {project_id} already exists. Choose another name."))); }
    let destination = projects.join(project_id); fs::create_dir(&destination).map_err(|e| if e.kind()==std::io::ErrorKind::AlreadyExists {(409, format!("A project named {project_id} already exists. Choose another name."))} else {(500,e.to_string())})?;
    let result = (|| { let mut bytes=serde_json::to_vec_pretty(&model).map_err(|e| (500,e.to_string()))?; bytes.push(b'\n'); fs::write(destination.join(&model_file),bytes).map_err(|e| (500,e.to_string()))?; Ok(json!({"folder":crate::layout::child(parent,project_id),"file":model_file})) })();
    if result.is_err() { let _=fs::remove_dir_all(&destination); } result
}

fn create_local_project(root: &Path, input: &Value) -> Result<Value, Failure> {
    let id=input.get("application").and_then(Value::as_str).filter(|v| component(v)).ok_or((400,"Choose a method ID.".into()))?;
    let name=input.get("projectName").and_then(Value::as_str).filter(|v| component(v)).ok_or((400,"Choose a task name.".into()))?;
    let parent=input.get("parentFolder").and_then(Value::as_str).ok_or((400,"Choose a parent folder.".into()))?;
    if !crate::layout::visible(parent) { return Err((400,"Choose a visible folder inside FullMeta.".into())); }
    let _guard=COPY_LOCK.lock().map_err(|_| (500,"Task creation is unavailable.".into()))?;
    let mut parent_path=root.to_path_buf();
    for part in parent.split('/') {parent_path.push(part);let meta=fs::symlink_metadata(&parent_path).map_err(|_| (404,"Parent folder not found.".into()))?;if !meta.is_dir()||meta.file_type().is_symlink(){return Err((400,"Invalid parent folder.".into()));}}
    let (schema_path,entry,schema_relative)=if input.get("documentPath").is_some() {
        let (file,reg)=selected(root,input,id)?;
        (file.clone(),reg,file.strip_prefix(root).unwrap().to_path_buf())
    }else{
    let discovery=crate::discover_scoped_applications(root,parent)?;
    let entry=discovery["applications"].as_array().and_then(|v|v.iter().find(|entry|entry["id"].as_str()==Some(id))).ok_or((404,"No local method with that ID is available here.".into()))?;
    let descriptor=entry["descriptorPath"].as_str().ok_or((400,"Invalid method descriptor.".into()))?;
    let schema_name=entry["schema"].as_str().and_then(|v|v.strip_prefix("./")).filter(|v|v.ends_with(".json")&&v.split(".").all(component)).ok_or((400,"Invalid local method definition.".into()))?;
    let app_relative=Path::new(descriptor).parent().ok_or((400,"Invalid method folder.".into()))?;
    let schema_relative=app_relative.join(schema_name);
    let schema_path=if crate::packages::enabled(root){root.join(crate::packages::document(root,entry["scopeFolder"].as_str().unwrap(),id))}else{root.join(&schema_relative)};
    (schema_path,entry.clone(),schema_relative)
    };
    let info=fs::symlink_metadata(&schema_path).map_err(|_| (404,"Method definition missing.".into()))?;
    if !info.is_file()||info.file_type().is_symlink(){return Err((400,"Invalid method definition.".into()));}
    let schema=crate::runtime_schema::load(root,&schema_path).map_err(|e|(400,e))?.document;
    if input.get("scopeFolder").is_some_and(|scope|scope!=&entry["scopeFolder"]) {
        return Err((400,"A nearer method with this ID owns the selected folder.".into()));
    }
    let mut model=input.get("model").filter(|v|v.is_object()).cloned().ok_or((400,"A task model is required.".into()))?;
    if schema.pointer("/properties/application/const").and_then(Value::as_str)!=Some(id)||model["application"].as_str()!=Some(id){return Err((400,"Method IDs do not match.".into()));}
    let model_file=schema.pointer("/x-fullmeta-runtime/storage/modelFile").and_then(Value::as_str).unwrap_or("model.json");
    if !model_file.ends_with(".json")||!component(model_file.trim_end_matches(".json")){return Err((400,"Invalid model filename.".into()));}
    let destination=parent_path.join(name);
    if destination.exists(){return Err((409,"That task folder already exists.".into()));}
    let from=Path::new(parent).join(name);let a:Vec<_>=from.components().collect();let b:Vec<_>=schema_relative.components().collect();
    let common=a.iter().zip(&b).take_while(|(x,y)|x==y).count();let mut relative=PathBuf::new();for _ in common..a.len(){relative.push("..");}for part in &b[common..]{relative.push(part.as_os_str());}
    model["x-fullmeta-schema"]=json!(relative.to_string_lossy().replace('\\',"/"));
    let model_file=crate::fmeta::new_document(root,&parent_path,id,model_file,&mut model)?;
    fs::create_dir(&destination).map_err(|e|(409,e.to_string()))?;
    let write=(||{let mut bytes=serde_json::to_vec_pretty(&model).map_err(|e|(500,e.to_string()))?;bytes.push(b'\n');fs::write(destination.join(&model_file),bytes).map_err(|e|(500,e.to_string()))?;Ok(json!({"folder":crate::layout::child(parent,name),"file":model_file}))})();
    if write.is_err(){let _=fs::remove_dir_all(&destination);}write
}

fn component(value: &str) -> bool {
    !value.is_empty() && value.len() <= 64 && value.as_bytes()[0].is_ascii_alphanumeric()
        && value.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}
fn project_dir(root:&Path,name:&str)->Result<PathBuf,Failure>{
    if name=="." {return Ok(root.to_owned())}
    if !crate::layout::visible(name) {return Err((400,"Invalid folder.".into()))}
    let mut path=root.to_path_buf();
    for part in name.split('/') {
        if !component(part) {return Err((400,"Invalid folder.".into()))}
        path=regular_dir(&path.join(part))?;
    }
    Ok(path)
}
fn regular_dir(path: &Path) -> Result<PathBuf, Failure> {
    let meta = fs::symlink_metadata(path).map_err(|_| (404, "The method example folder no longer exists.".into()))?;
    if !meta.is_dir() || meta.file_type().is_symlink() { return Err((400, "Example folders must be regular directories.".into())); }
    path.canonicalize().map_err(|e| (500, e.to_string()))
}
fn application(root: &Path, id: &str) -> Result<(PathBuf, Value), Failure> {
    if !component(id) { return Err((400, "Choose a valid method.".into())); }
    if crate::packages::enabled(root){
        let catalog=crate::packages::entry(root,".",id).ok_or((404,"Method unavailable".to_string()))?;
        let dir=regular_dir(&crate::packages::resources(&root.join(crate::packages::document(root,".",id))))?;
        if !dir.starts_with(root){return Err((400,"Invalid method directory".into()))}
        return Ok((dir,catalog))
    }
    let apps = regular_dir(&root.join("applications"))?;
    let dir = regular_dir(&apps.join(id))?;
    if dir.parent() != Some(apps.as_path()) { return Err((400, "Invalid method folder.".into())); }
    let catalog: Value = serde_json::from_slice(&fs::read(dir.join("catalog.json")).map_err(|_| (404, "The method descriptor is missing.".into()))?).map_err(|_| (400, "The method descriptor is invalid.".into()))?;
    if catalog.get("id").and_then(Value::as_str) != Some(id) { return Err((400, "The method descriptor does not match its folder.".into())); }
    Ok((dir, catalog))
}
// The selected parent determines lookup; a scope cannot bypass a nearer same-ID application.
fn scoped_application(root: &Path, id: &str, parent: &str, scope: &str) -> Result<(PathBuf, Value), Failure> {
    if !component(id) || !crate::layout::visible(parent) {
        return Err((400, "Choose a visible folder inside FullMeta.".into()));
    }
    let found=crate::discover_scoped_applications(root,parent)?;
    let nearest=found["applications"].as_array().and_then(|a|a.iter().find(|v|v["id"].as_str()==Some(id)));
    if scope=="." && nearest.is_none(){
        let app=application(root,id)?;
        if let Some(owner)=app.1["ownerFolder"].as_str(){
            if !Path::new(parent).starts_with(owner){return Err((409,"Method is outside this collection.".into()))}
        }
        return Ok(app)
    }
    let entry=nearest.ok_or((404,"This method is not available in the selected folder.".into()))?;
    if entry["scopeFolder"].as_str()!=Some(scope) { return Err((400,"A nearer method with this ID takes precedence in the selected folder.".into())); }
    let descriptor=entry["descriptorPath"].as_str().ok_or((400,"Invalid method descriptor.".into()))?;
    let app_path=root.join(if crate::packages::enabled(root){crate::packages::physical(root,descriptor)}else{descriptor.to_owned()}).parent().ok_or((400,"Invalid method folder.".into()))?.to_path_buf();
    let app=regular_dir(&app_path)?;
    let canonical_root=root.canonicalize().map_err(|e|(500,e.to_string()))?;
    if !app.starts_with(&canonical_root) {return Err((400,"Invalid method folder.".into()));}
    Ok((app,entry.clone()))
}
fn list_scoped(root:&Path,id:&str,parent:Option<&str>,scope:Option<&str>)->Result<Value,Failure>{
    match (parent,scope) {
        (None,None)=>list(root,id),
        (Some(parent),Some(scope))=>{let (app,_)=scoped_application(root,id,parent,scope)?;list_from(&example_owner(root,&app)?,id)},
        _=>Err((400,"Choose both a parent and method scope.".into())),
    }
}
fn example_owner(root:&Path,app:&Path)->Result<PathBuf,Failure>{
    let Some(owner)=app.parent() else {return Ok(app.to_owned())};
    let Some(id)=app.file_name() else {return Ok(app.to_owned())};
    let scope=if owner==root.join("applications"){root.join(".")}else if owner.ends_with(".applications"){
        owner.parent().ok_or((400,"Invalid method owner".into()))?.to_owned()
    }else{return Ok(app.to_owned())};
    let candidate=scope.join(id);
    if !scope.join(id).with_extension("method").is_file() || !candidate.join("examples").exists(){return Ok(app.to_owned())}
    let directory=regular_dir(&candidate)?;
    if !directory.starts_with(root){return Err((400,"Unsafe examples directory".into()))}
    Ok(directory)
}
fn examples_dir(app: &Path) -> Result<Option<PathBuf>, Failure> {
    let path = app.join("examples");
    if !path.exists() { return Ok(None); }
    let dir = regular_dir(&path)?;
    if dir.parent() != Some(app) { return Err((400, "Invalid examples folder.".into())); }
    Ok(Some(dir))
}
fn model_for(dir: &Path, app: &str) -> Result<Option<(String, String)>, Failure> {
    let mut files = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| (500, e.to_string()))? {
        let entry = entry.map_err(|e| (500, e.to_string()))?;
        let meta = fs::symlink_metadata(entry.path()).map_err(|e| (500, e.to_string()))?;
        if !meta.is_file() || meta.file_type().is_symlink() { continue; }
        let name = entry.file_name().to_string_lossy().to_string();
        if !(name.to_ascii_lowercase().ends_with(".json") || name.ends_with(".task")) || meta.len() > 16 * 1024 * 1024 { continue; }
        let Ok(data) = fs::read(entry.path()) else { continue }; let Ok(model) = serde_json::from_slice::<Value>(&data) else { continue };
        if model.get("application").and_then(Value::as_str) == Some(app) && model.get("x-fullmeta-schema").and_then(crate::fmeta::ref_name).is_some() {
            let title = model.pointer("/metadata/name").and_then(Value::as_str).or_else(|| model.get("title").and_then(Value::as_str)).unwrap_or(&name).to_string(); files.push((name, title));
        }
    }
    files.sort_by(|a,b| a.0.cmp(&b.0));
    if files.len() > 1 { return Err((400, format!("Example {} contains multiple model documents; select one entry document.", dir.display()))); }
    Ok(files.pop())
}
fn list(root: &Path, app_id: &str) -> Result<Value, Failure> {
    let (app, _) = application(root, app_id)?; list_from(&example_owner(root,&app)?,app_id)
}
fn list_from(app:&Path,app_id:&str)->Result<Value,Failure>{
    let mut items = Vec::new();
    if let Some(examples) = examples_dir(app)? {
        for entry in fs::read_dir(&examples).map_err(|e| (500, e.to_string()))? {
            let entry = entry.map_err(|e| (500, e.to_string()))?; let id = entry.file_name().to_string_lossy().to_string();
            if !component(&id) { continue; } let Ok(dir) = regular_dir(&entry.path()) else { continue }; if dir.parent() != Some(examples.as_path()) { continue; }
            if let Some((file, title)) = model_for(&dir, app_id)? { items.push(json!({"id":id,"title":title,"file":file})); }
        }
    }
    items.sort_by(|a,b| a["id"].as_str().cmp(&b["id"].as_str()));
    Ok(json!({"format":"fullmeta-application-examples/1","application":app_id,"examples":items}))
}
fn copy_tree(source: &Path, target: &Path, is_root: bool) -> Result<(), Failure> {
    for entry in fs::read_dir(source).map_err(|e| (500, e.to_string()))? {
        let entry = entry.map_err(|e| (500, e.to_string()))?; let name = entry.file_name();
        if is_root && (name == "fullmeta-example-origin.json" || name == ".fullmeta-run.lock") { continue; }
        let meta = fs::symlink_metadata(entry.path()).map_err(|e| (500, e.to_string()))?;
        if meta.file_type().is_symlink() { return Err((400, "Example folders cannot contain symbolic links.".into())); }
        let destination = target.join(&name);
        if meta.is_dir() { fs::create_dir(&destination).map_err(|e| (500, e.to_string()))?; copy_tree(&entry.path(), &destination, false)?; }
        else if meta.is_file() { fs::copy(entry.path(), destination).map_err(|e| (500, e.to_string()))?; }
        else { return Err((400, "Example contains an unsupported file type.".into())); }
    }
    Ok(())
}
fn file_fingerprint(path: &Path) -> Result<String, Failure> {
    let mut file = fs::File::open(path).map_err(|e| (500, e.to_string()))?;
    let mut buffer = vec![0u8; 4 * 1024 * 1024]; let mut chunks = Vec::new();
    loop { let count = file.read(&mut buffer).map_err(|e| (500, e.to_string()))?; if count == 0 { break; } chunks.push(format!("{count}:{}", sha256::hex_digest(&buffer[..count]))); }
    Ok(sha256::hex_digest(chunks.join("\n").as_bytes()))
}
fn fingerprint(dir: &Path, root: &Path, rows: &mut Vec<String>) -> Result<(), Failure> {
    for entry in fs::read_dir(dir).map_err(|e| (500, e.to_string()))? {
        let entry = entry.map_err(|e| (500, e.to_string()))?; let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || matches!(name.as_str(), "examples" | "target" | "node_modules") { continue; }
        let meta = fs::symlink_metadata(entry.path()).map_err(|e| (500, e.to_string()))?;
        if meta.file_type().is_symlink() { return Err((400, "Method version cannot include symbolic links.".into())); }
        if meta.is_dir() { fingerprint(&entry.path(), root, rows)?; }
        else if meta.is_file() { rows.push(format!("{}\0{}", entry.path().strip_prefix(root).map_err(|e| (500, e.to_string()))?.to_string_lossy().replace('\\', "/"), file_fingerprint(&entry.path())?)); }
    }
    Ok(())
}
fn copy_example(root: &Path, input: &Value) -> Result<Value, Failure> {
    let get = |key| input.get(key).and_then(Value::as_str).filter(|v| component(v)).ok_or((400, format!("Choose a valid {key}.")));
    let app_id = get("application")?; let example_id = get("example")?; let project_id = get("projectName")?;
    let _guard = COPY_LOCK.lock().map_err(|_| (500, "Example copying is unavailable.".into()))?;
    let parent=input.get("parentFolder").and_then(Value::as_str);
    let scope=input.get("scopeFolder").and_then(Value::as_str);
    let (app,catalog)=if input.get("documentPath").is_some(){
        let (file,entry)=selected(root,input,app_id)?;
        (regular_dir(&crate::packages::resources(&file))?,entry)
    }else{match (parent,scope) {(None,None)=>application(root,app_id)?,(Some(p),Some(s))=>scoped_application(root,app_id,p,s)?,_=>return Err((400,"Choose both a parent and method scope.".into()))}};
    let examples = examples_dir(&example_owner(root,&app)?)?.ok_or((404, "This method has no examples.".into()))?;
    let source = regular_dir(&examples.join(example_id))?; if source.parent() != Some(examples.as_path()) { return Err((400, "Invalid example folder.".into())); }
    let (model_file, _) = model_for(&source, app_id)?.ok_or((404, "The example model is missing.".into()))?;
    let projects = project_dir(root,parent.unwrap_or("."))?;
    if fs::read_dir(&projects).map_err(|e| (500, e.to_string()))?.filter_map(Result::ok).any(|e| e.file_name().to_string_lossy().eq_ignore_ascii_case(project_id)) { return Err((409, format!("A project named {project_id} already exists. Choose another name."))); }
    let mut rows = Vec::new(); fingerprint(&app, &app, &mut rows)?; rows.sort(); let digest = sha256::hex_digest(rows.join("\n").as_bytes());
    let destination = projects.join(project_id);
    fs::create_dir(&destination).map_err(|e| if e.kind()==std::io::ErrorKind::AlreadyExists {(409, format!("A project named {project_id} already exists. Choose another name."))} else {(500, e.to_string())})?;
    let result = (|| {
        copy_tree(&source, &destination, true)?;
        if model_file.ends_with(".task") {
            let file=destination.join(&model_file);
            let doc:Value=serde_json::from_slice(&fs::read(&file).map_err(|e|(500,e.to_string()))?).map_err(|e|(400,e.to_string()))?;
            crate::fmeta::resolve(root,&file,&doc).map_err(|e|(409,e))?;
        } else if let Some(parent)=parent {
            let schema=catalog["schema"].as_str().and_then(|v|v.strip_prefix("./")).filter(|v|v.ends_with(".json")&&v.split('.').all(component)).ok_or((400,"Invalid local method definition.".into()))?;
            let schema_path=app.join(schema);
            let meta=fs::symlink_metadata(&schema_path).map_err(|_|(404,"Method definition missing.".into()))?;
            if !meta.is_file()||meta.file_type().is_symlink(){return Err((400,"Invalid method definition.".into()));}
            let schema_rel=schema_path.strip_prefix(root.canonicalize().map_err(|e|(500,e.to_string()))?).map_err(|_|(400,"Invalid method definition path.".into()))?;
            let from=Path::new(parent).join(project_id); let a:Vec<_>=from.components().collect(); let b:Vec<_>=schema_rel.components().collect();
            let common=a.iter().zip(&b).take_while(|(x,y)|x==y).count(); let mut relative=PathBuf::new();
            for _ in common..a.len(){relative.push("..");} for part in &b[common..]{relative.push(part.as_os_str());}
            let path=destination.join(&model_file);let mut model:Value=serde_json::from_slice(&fs::read(&path).map_err(|e|(500,e.to_string()))?).map_err(|_|(400,"Invalid example model.".into()))?;
            model["x-fullmeta-schema"]=json!(relative.to_string_lossy().replace('\\',"/"));
            let mut bytes=serde_json::to_vec_pretty(&model).map_err(|e|(500,e.to_string()))?;bytes.push(b'\n');fs::write(path,bytes).map_err(|e|(500,e.to_string()))?;
        }
        let origin = json!({"format":"fullmeta-example-origin/1","application":app_id,"example":example_id,"applicationVersion":catalog.get("version").and_then(Value::as_str).map(str::to_owned).unwrap_or_else(|| format!("sha256-tree-v1:{digest}")),"applicationFingerprint":format!("sha256-tree-v1:{digest}")});
        let mut origin_file=fs::OpenOptions::new().write(true).create_new(true).open(destination.join("fullmeta-example-origin.json")).map_err(|e| (409,format!("Could not record example origin: {e}")))?;
        origin_file.write_all(&serde_json::to_vec_pretty(&origin).map_err(|e| (500,e.to_string()))?).map_err(|e| (500,e.to_string()))?;
        Ok(json!({"folder":crate::layout::child(parent.unwrap_or("."),project_id),"file":model_file,"origin":origin}))
    })();
    if result.is_err() { let _ = fs::remove_dir_all(&destination); }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> PathBuf {
        let root=std::env::temp_dir().join(format!("fullmeta-examples-{}-{}",std::process::id(),std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        fs::create_dir_all(root.join("data")).unwrap();
        fs::create_dir_all(root.join("applications/demo/examples/sample")).unwrap();
        fs::write(root.join("applications/demo/catalog.json"),r#"{"id":"demo","schema":"applications/demo/demo.schema.json","version":"v1"}"#).unwrap();
        fs::write(root.join("applications/demo/demo.schema.json"),r#"{"properties":{"application":{"const":"demo"}}}"#).unwrap();
        fs::write(root.join("applications/demo/examples/sample/model.json"),r#"{"application":"demo","metadata":{"name":"Sample"},"model":{},"x-fullmeta-schema":"../../applications/demo/demo.schema.json"}"#).unwrap();
        fs::write(root.join("applications/demo/examples/sample/asset.txt"),"original").unwrap();
        root.canonicalize().unwrap()
    }
    #[test]
    fn scoped_project_uses_inherited_identity_and_storage() {
        let root=fixture();
        let app=root.join("data/group/.applications/demo");
        fs::create_dir_all(&app).unwrap();
        fs::write(root.join("applications/demo/catalog.json"),r#"{"format":"fullmeta-application/1","id":"demo","schema":"applications/demo/demo.schema.json"}"#).unwrap();
        fs::write(root.join("applications/demo/demo.schema.json"),r#"{"$id":"https://example.com/demo","properties":{"application":{"const":"demo"}},"x-fullmeta-runtime":{"storage":{"modelFile":"inherited.json"}}}"#).unwrap();
        fs::write(app.join("catalog.json"),r#"{"format":"fullmeta-application/1","id":"demo","name":"Demo","schema":"./demo.schema.json"}"#).unwrap();
        fs::write(app.join("demo.schema.json"),r#"{"$id":"https://example.com/group","x-fullmeta-extends":"demo"}"#).unwrap();
        let mut request=json!({"application":"demo","projectName":"Test","parentFolder":"data/group","scopeFolder":"data/group","model":{"application":"demo"}});
        assert_eq!(create_project(&root,&request).unwrap()["file"],"inherited.json");
        let model:Value=serde_json::from_slice(&fs::read(root.join("data/group/Test/inherited.json")).unwrap()).unwrap();
        assert_eq!(model["x-fullmeta-schema"],"../.applications/demo/demo.schema.json");
        request["scopeFolder"]=json!(".");
        assert_eq!(create_project(&root,&request).unwrap_err().0,400);
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn scoped_examples_follow_nearest_application_and_copy_into_selected_folder() {
        let root=fixture();
        let app=root.join("data/group/.applications/demo");
        fs::create_dir_all(app.join("examples/sample")).unwrap();
        fs::create_dir_all(root.join("data/group/nested")).unwrap();
        fs::write(app.join("catalog.json"),r#"{"format":"fullmeta-application/1","id":"demo","name":"Local Demo","schema":"./demo.schema.json"}"#).unwrap();
        fs::write(app.join("demo.schema.json"),r#"{}"#).unwrap();
        fs::write(app.join("examples/sample/model.json"),r#"{"application":"demo","metadata":{"name":"Local sample"},"x-fullmeta-schema":"../../demo.schema.json"}"#).unwrap();
        assert_eq!(list_scoped(&root,"demo",Some("data/group/nested"),Some("data/group")).unwrap()["examples"][0]["title"],"Local sample");
        let request=json!({"application":"demo","example":"sample","projectName":"Example","parentFolder":"data/group/nested","scopeFolder":"data/group"});
        let result=copy_example(&root,&request).unwrap();
        assert_eq!(result["folder"],"data/group/nested/Example");
        let model:Value=serde_json::from_slice(&fs::read(root.join("data/group/nested/Example/model.json")).unwrap()).unwrap();
        assert_eq!(model["x-fullmeta-schema"],"../../.applications/demo/demo.schema.json");
        let nearer=root.join("data/group/nested/.applications/demo");fs::create_dir_all(&nearer).unwrap();
        fs::write(nearer.join("catalog.json"),r#"{"format":"fullmeta-application/1","id":"demo","name":"Nearer","schema":"./demo.schema.json"}"#).unwrap();
        assert_eq!(list_scoped(&root,"demo",Some("data/group/nested"),Some("data/group")).unwrap_err().0,400);
        assert!(list_scoped(&root,"demo",Some("data/../group"),Some("data/group")).is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn example_copy_preserves_source_and_rejects_name_collisions() {
        let root=fixture();
        let listed=list(&root,"demo").unwrap(); assert_eq!(listed["examples"].as_array().unwrap().len(),1);
        let request=json!({"application":"demo","example":"sample","projectName":"MyProject"});
        let result=copy_example(&root,&request).unwrap(); assert_eq!(result["origin"]["applicationVersion"],"v1");
        assert_eq!(fs::read_to_string(root.join("MyProject/asset.txt")).unwrap(),"original");
        assert_eq!(fs::read_to_string(root.join("applications/demo/examples/sample/asset.txt")).unwrap(),"original");
        assert_eq!(copy_example(&root,&json!({"application":"demo","example":"sample","projectName":"myproject"})).unwrap_err().0,409);
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn schema_project_creation_is_application_neutral_and_never_overwrites() {
        let root=fixture(); let request=json!({"application":"demo","projectName":"NewProject","model":{"application":"demo","model":{}}});
        let result=create_project(&root,&request).unwrap(); assert_eq!(result["file"],"demo.json");
        let model:Value=serde_json::from_slice(&fs::read(root.join("NewProject/demo.json")).unwrap()).unwrap();
        assert_eq!(model["x-fullmeta-schema"],"../applications/demo/demo.schema.json");
        assert_eq!(create_project(&root,&request).unwrap_err().0,409);
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn orphaned_schema_project_can_be_deleted_without_its_application() {
        let root=fixture(); let folder=root.join("data/retired"); fs::create_dir(&folder).unwrap();
        fs::write(folder.join("model.json"),r#"{"application":"retired","x-fullmeta-schema":"../../applications/retired/model.schema.json"}"#).unwrap();
        let schema=json!({"x-fullmeta-runtime":{"storage":{"projectRootFolder":"data"}}});
        assert!(crate::delete_schema_project(&root,&schema,&json!({"id":"retired"})).is_ok());
        assert!(!folder.exists()); assert!(root.join("applications/demo/examples/sample").exists());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn nested_project_deletion_stays_within_projects() {
        let root=fixture();
        let folder=root.join("data/group/nested"); fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("model.json"),r#"{"application":"retired","x-fullmeta-schema":"../../schema.json"}"#).unwrap();
        fs::write(folder.join("extra.txt"),"example").unwrap();
        let schema=json!({"x-fullmeta-runtime":{"storage":{"projectRootFolder":"data"}}});
        for path in [".", "data/../applications/demo", "applications/demo", "data/group/../../applications/demo"] {
            assert!(crate::delete_schema_project(&root,&schema,&json!({"folder":path})).is_err(), "{path}");
        }
        let (_, result)=crate::delete_schema_project(&root,&schema,&json!({"folder":"data/group/nested"})).unwrap();
        assert_eq!(result["folder"],"data/group/nested");
        assert!(!folder.exists()); assert!(root.join("data/group").exists()); assert!(root.join("applications/demo/examples/sample").exists());
        fs::remove_dir_all(root).unwrap();
    }
}

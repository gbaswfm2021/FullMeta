//! The on-disk declaration and its sibling directory are the package.
//! Legacy URLs are projections only. Do not materialize adapter documents.
use super::*;
pub type Failure=(u16,String);
pub fn enabled(root:&Path)->bool {root.join(".core/runtime-pins.json").is_file()}

pub fn resources(schema:&Path)->PathBuf {
    schema.with_file_name(format!(".{}",schema.file_stem().unwrap_or_default().to_string_lossy()))
}

fn projection(path:&str)->String{
    let rel=path.replace('\\',"/");
    let mapped=if let Some(rest)=rel.strip_prefix("applications/"){
        format!("{}/.{rest}",".")
    }else if rel.contains("/.applications/"){rel.replacen("/.applications/","/.",1)}
    else{rel};
    if let Some(prefix)=mapped.strip_suffix("/ui/widgets/catalog.json"){return format!("{prefix}/ui/widgets/widgets.json")}
    mapped
}

// These are asset namespaces for installed code. They never choose an interpreter.
pub fn module_url(key:&str,doc:&Value)->Option<String>{
    let stem=Path::new(key).file_stem()?.to_str()?;
    let exports=&doc["x-fullmeta-exports"];
    let package=exports["package"].as_str();
    let extension=doc.get("x-fullmeta-extends").is_some();
    if !key.ends_with(".method"){return None}
    if package.is_none() && !extension && !doc["x-fullmeta-runtime"].is_object(){return None}
    let id=if package.is_some() || extension {stem} else {doc["application"].as_str()?};
    if !valid_model_application(id){return None}
    if extension || package.is_some_and(|s|s.starts_with("./")){
        if let Some((owner,_))=key.rsplit_once('/'){
            return Some(format!("{owner}/.applications/{id}/{id}.schema.json"))
        }
    }
    Some(format!("applications/{id}/{stem}.schema.json"))
}

// Adapt the declaration to the transport used by the package loader.
pub fn describe(root:&Path,key:&str,doc:&Value)->Option<Value>{
    let id=Path::new(key).file_stem()?.to_str()?;
    let role=fmeta::default_name(Path::new(key))?;
    if !matches!(role,"module"|"method") || !doc["$id"].is_string() || !doc["$schema"].is_string(){return None}
    let exports=&doc["x-fullmeta-exports"];
    let package=exports["package"].is_string() || doc.get("x-fullmeta-extends").is_some();
    let create=role=="method" && (package || doc["properties"]["application"]["const"]==id);
    let url=module_url(key,doc);
    let base=if url.as_deref().is_some_and(|p|p.starts_with("applications/")){format!("applications/{id}/")}else{"./".into()};
    let mut reg=json!({"format":"fullmeta-application/1","id":id,"role":role,"canCreate":create,
      "name":doc["title"].as_str().unwrap_or(id),"description":doc["description"].as_str().unwrap_or(""),
      "schema":format!("{base}{id}.schema.json")});
    if package{
        runtime_schema::verify_installation(root,key,doc).ok()?;
        reg["runtimePackage"]=json!(true);
        for field in ["package","schemaLoader"]{
            if let Some(file)=exports[field].as_str(){
                reg[field]=json!(format!("{base}{}",file.trim_start_matches("./")));
            }
        }
        if resources(&root.join(key)).join("runtime-build.json").is_file(){reg["runtimeBuild"]=json!(format!("{base}runtime-build.json"))}
    }
    if doc["x-fullmeta-release"].is_string(){reg["version"]=doc["x-fullmeta-release"].clone()}
    Some(reg)
}

fn globals(root:&Path)->Vec<(String,String)> {
    // Only authorized modules can be served from the public asset namespace.
    use std::sync::Mutex;
    static CACHE:Mutex<Option<(PathBuf,std::time::SystemTime,Vec<(String,String)>)>>=Mutex::new(None);
    let file=root.join(".core/runtime-pins.json");
    let Ok(stamp)=file.metadata().and_then(|m|m.modified()) else{return vec![]};
    let mut cache=CACHE.lock().unwrap();
    if let Some((dir,t,entries))=&*cache {
        if dir==root && *t==stamp{return entries.clone()}
    }
    let pins:Value=fs::read(file).ok().and_then(|b|serde_json::from_slice(&b).ok()).unwrap_or_default();
    let mut entries=vec![];
    for key in pins.as_object().into_iter().flat_map(|m|m.keys()){
        let Ok(path)=checked_workspace_file(root,key,"module owner") else{continue};
        let Some(doc)=fs::read(path).ok().and_then(|b|serde_json::from_slice::<Value>(&b).ok()) else{continue};
        if let Some(url)=module_url(key,&doc).filter(|u|u.starts_with("applications/")){
            if runtime_schema::verify_installation(root,key,&doc).is_ok(){entries.push((key.clone(),url))}
        }
    }
    *cache=Some((root.to_owned(),stamp,entries.clone()));
    entries
}
pub fn document(root:&Path,scope:&str,id:&str)->String {
    if scope=="."{
        let name=format!("applications/{id}/{id}.schema.json");
        if let Some((key,_))=globals(root).into_iter().find(|(_,url)|*url==name){return key}
    }
    let file=|ext:&str|if scope.is_empty()||scope=="."{format!("{id}.{ext}")}else{crate::layout::child(scope,&format!("{id}.{ext}"))};
    if root.join(file("module")).is_file(){file("module")}else{file("method")}
}
pub fn physical(root:&Path,path:&str)->String{
    // Public resource URLs mirror the declaration and its sibling directory.
    if let Some((name, asset))=path.strip_prefix("components/").and_then(|s|s.split_once('/')) {
        let doc=document(root,".",name);
        if valid_model_application(name) && root.join(&doc).is_file()
            && !asset.split('/').any(|s|s.is_empty() || s.starts_with('.') || matches!(s,"target"|"node_modules"))
            && !asset.contains([':', '\\'])
            && matches!(Path::new(asset).extension().and_then(|v|v.to_str()),Some("js"|"css"|"json"|"svg"|"html"|"wasm"|"png"|"woff"|"woff2")) {
            return resources(Path::new(&doc)).join(asset).to_string_lossy().replace('\\',"/")
        }
    }
    let projected=projection(path);
    if path.starts_with("applications/") || path.contains("/.applications/"){
        if let Some((scope,tail))=projected.split_once("/.") {
            if let Some((id,rest))=tail.split_once('/') {
                if valid_model_application(id) && !rest.starts_with('/') && !rest.contains(':') {
                    let key=document(root,scope,id);
                    return resources(Path::new(&key)).join(rest).to_string_lossy().replace('\\',"/")
                }
            }
        }
    }
    projected
}

pub fn schema(root:&Path,path:&str)->Option<String>{
    let path=path.replace('\\',"/");
    if path.starts_with("applications/"){
        return globals(root).into_iter().find_map(|(key,url)|(url==path).then_some(key))
    }
    let base=projection(&path);
    let (folder,name)=base.rsplit_once('/')?;
    let (scope,id)=folder.rsplit_once('/')?;
    let id=id.strip_prefix('.')?;
    if !valid_model_application(id)||name!=format!("{id}.schema.json")||!crate::layout::visible(scope){return None}
    let key=crate::layout::child(scope,&format!("{id}.method"));
    (root.join(&key).is_file()&&!root.join(&path).exists()).then_some(key)
}

pub fn entry(root:&Path,scope:&str,id:&str)->Option<Value>{
    if !crate::layout::visible(scope)||!valid_model_application(id){return None}
    let key=document(root,scope,id);
    let file=checked_workspace_file(root,&key,"application").ok()?;
    if file.metadata().ok()?.len()>64*1024*1024{return None}
    let doc:Value=serde_json::from_slice(&fs::read(file).ok()?).ok()?;
    let mut reg=describe(root,&key,&doc)?;
    if reg["canCreate"]!=true{return None}
    if reg["runtimePackage"]!=true && scope=="."{reg["schema"]=json!(format!("applications/{id}/{id}.schema.json"));}
    if scope!="."{
        reg["descriptorPath"]=json!(format!("{scope}/.applications/{id}/catalog.json"));
        reg["scopeFolder"]=json!(scope);
    }
    if let Some((owner,_))=key.rsplit_once('/') {
        if scope=="." && owner!=scope{reg["ownerFolder"]=json!(owner)}
    }
    if key!=crate::layout::child(scope,&format!("{id}.method")){reg["documentPath"]=json!(key);}
    Some(reg)
}

pub fn discover(root:&Path,folder:Option<&str>)->Result<Value,Failure>{
    if let Some(path)=folder {
        if path!="." && path.split('/').any(|part|part.is_empty()||part.starts_with('.')||part.contains(['\\',':'])){return Err((400,"Invalid method scope".into()))}
        let mut dir=root.to_path_buf();
        for part in path.split('/').filter(|p|*p!="."){
            dir.push(part);
            if !fs::symlink_metadata(&dir).is_ok_and(|m|m.is_dir()){return Err((400,"Invalid method scope".into()))}
        }
    }
    let keys=globals(root);
    let mut apps=vec![];
    if folder.is_none(){
        {
            for (_,v) in &keys{
                let Some(id)=v.strip_prefix("applications/").and_then(|a|a.split('/').next()) else{continue};
                if *v!=format!("applications/{id}/{id}.schema.json"){continue}
                if let Some(reg)=entry(root,".",id){apps.push(reg)}
            }
        }
    }
    let mut scope=folder.unwrap_or(".");
    while (scope==".") == folder.is_none() {
        let dir=if scope=="."{root.to_owned()}else{checked_workspace_path(root,scope,false,"scope").map_err(|e|(400,e))?};
        for item in fs::read_dir(dir).map_err(|e|(500,e.to_string()))?.flatten(){
            let name=item.file_name().to_string_lossy().into_owned();
            if let Some(id)=name.strip_suffix(".method").or_else(||name.strip_suffix(".module")){
                if !fs::symlink_metadata(resources(&item.path())).is_ok_and(|m|m.is_dir()){continue}
                let key=crate::layout::child(scope,&format!("{name}"));
                if keys.iter().any(|(p,_)|*p==key){continue}
                let public=id;
                if document(root,scope,public)==key {
                    if let Some(reg)=entry(root,scope,public){apps.push(reg)}
                }
            }
        }
        let Some((above,_))=scope.rsplit_once('/') else{break};
        scope=above;
    }
    if folder.is_none(){apps.sort_by_key(|a|a["id"].as_str().unwrap_or("").to_owned());}
    Ok(json!({"format":if folder.is_some(){"fullmeta-scoped-application-discovery/1"}else{"fullmeta-application-discovery/1"},"applications":apps}))
}

pub fn create(root:&Path,owner:&Path,scope:&str,id:&str,name:&str,kind:&str)->Result<Value,Failure>{
    if !fmeta::COMPONENTS.contains(&kind) || fmeta::TYPES.iter().any(|ext|owner.join(format!("{id}.{ext}")).exists()){return Err((409,"Component ID already registered".into()))}
    let folder=owner.join(format!(".{id}"));
    let file=owner.join(format!("{id}.{kind}"));
    if file.try_exists().map_err(|e|(409,e.to_string()))? {
        return Err((409,format!("{id}.{kind} already exists.")));
    }
    let template = checked_workspace_file(root, &format!(".{kind}/templates/empty.schema.json"), "component template")
        .map_err(|e| (500,e))?;
    let mut doc: Value = serde_json::from_slice(&fs::read(template).map_err(|e|(500,e.to_string()))?)
        .map_err(|e|(500,e.to_string()))?;
    let key = crate::layout::child(scope,&format!("{id}.{kind}"));
    doc["$id"] = json!(format!("https://fullmeta.local/{key}"));
    doc["title"] = json!(name);
    doc["x-fullmeta-version"] = json!(1);
    doc.as_object_mut().unwrap().remove("x-fullmeta-schema");
    if kind == "method" {
        doc["application"]=json!(id);
        doc["properties"]["application"]=json!({"const":id,"title":"Method"});
        doc["required"]=json!(["application"]);
        doc["description"]=json!("Method draft.");
    }
    let bytes=pretty_json_with_newline(&doc).map_err(|e|(500,e))?;
    fs::create_dir(&folder).map_err(|e|(409,e.to_string()))?;
    if let Err(e)=atomic_write(&file,bytes.as_bytes(),false){let _=fs::remove_dir(folder);return Err((409,e))}
    Ok(json!({"id":id,"name":name,"folder":crate::layout::child(scope,&format!(".{id}")),"schema":crate::layout::child(scope,&format!("{id}.{kind}"))}))
}

// Unregister only the application document. Resource folders may be shared.
pub fn remove(root:&Path,input:&Value)->Result<Value,Failure>{
    let _guard=APPLICATIONS_LOCK.lock().map_err(|_|(500,"Method lock unavailable".to_string()))?;
    let scope=input["scopeFolder"].as_str().unwrap_or(".");
    let id=input["id"].as_str().unwrap_or("");
    let key=if input.get("documentPath").is_some(){
        let (_,entry)=crate::workspace_examples::selected(root,input,id)?;
        entry["documentPath"].as_str().unwrap().to_owned()
    }else{
        entry(root,scope,id).ok_or((404,"Method not found".to_string()))?;
        document(root,scope,id)
    };
    let file=checked_workspace_file(root,&key,"application") .map_err(|e|(400,e))?;
    fs::remove_file(file).map_err(|e|(409,e.to_string()))?;
    Ok(json!({"id":id,"folder":key,"deleted":true}))
}

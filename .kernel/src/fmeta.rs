use super::*;
pub(super) fn find(
    root: &Path,
    mut base: &Path,
    key: &str,
    required: Option<&Value>,
) -> Result<(PathBuf, Value), String> {
    if !valid_model_filename(&format!("{key}.method")) || key.contains('.') {
        return Err("Invalid interpreting schema name".into());
    }
    while base.starts_with(root) {
        let mut candidates=COMPONENTS.iter().map(|ext|base.join(format!("{key}.{ext}")))
            .filter(|p|!matches!(fs::symlink_metadata(p),Err(e) if e.kind()==std::io::ErrorKind::NotFound));
        let Some(path)=candidates.next() else {
            if base==root {break}
            base=base.parent().ok_or("Invalid folder")?;
            continue;
        };
        if candidates.next().is_some(){return Err(format!("Ambiguous component {key}"))}
        match fs::symlink_metadata(&path) {
            Ok(info) if info.is_file() && info.len() <= 64 * 1024 * 1024 => {
                let schema: Value =
                    serde_json::from_slice(&fs::read(&path).map_err(|e| e.to_string())?)
                        .map_err(|e| e.to_string())?;
                if !schema["$id"].is_string() || !schema["$schema"].is_string() {
                    return Err(format!("Invalid schema {key}"));
                }
                if let Some(expected) = required {
                    if expected.get("id").is_some_and(|v|v!=&schema["$id"]) ||
                        expected.get("version").is_some_and(|v|v.as_u64()!=Some(schema["x-fullmeta-version"].as_u64().unwrap_or(1))){
                        return Err(format!(
                            "Incompatible schema for {key}. Expected {}",
                            expected["id"]
                        ));
                    }
                }
                return Ok((path, schema));
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
            _ => return Err(format!("Cannot read local schema {key}")),
        }
        if base == root {
            break;
        }
        base = base.parent().ok_or("Invalid folder")?;
    }
    Err(format!("Missing schema {key}"))
}
// An ordered list selects independent interpreters. Only the selected
// interpreter contributes inheritance and dependencies to this tab.
pub const COMPONENTS:[&str;2]=["module","method"];
pub const TYPES:[&str;3]=["module","method","task"];
pub fn stem(path:&str)->Option<&str>{
    let (base,ext)=path.rsplit_once('.')?;
    TYPES.contains(&ext).then_some(base)
}
pub fn default_name(path:&Path)->Option<&str>{
    path.extension()?.to_str().filter(|ext|COMPONENTS.contains(ext))
}
pub fn ref_name(value:&Value)->Option<&str>{
    value.as_str().or_else(||value.get("name")?.as_str())
}
fn interpreters<'a>(path:&'a Path,doc:&'a Value)->Result<Vec<&'a str>,String>{
    let Some(field)=doc.get("x-fullmeta-schema") else{
        return default_name(path).map(|name|vec![name]).ok_or("Missing interpreter".into())
    };
    let mut names=Vec::new();
    for value in field.as_array().map(Vec::as_slice).unwrap_or(std::slice::from_ref(field)){
        let name=ref_name(value).ok_or("Invalid interpreter name")?;
        if name.is_empty() || !name.bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'-'|b'_')) || names.contains(&name)
           || value.get("version").is_some_and(|v|v.as_u64().unwrap_or(0)==0){
            return Err("Expected valid, unique interpreter references".into())
        }
        names.push(name);
    }
    if names.is_empty(){return Err("Missing interpreter".into())}
    Ok(names)
}
fn requirement(doc:&Value,index:usize)->Option<Value>{
    let field=doc.get("x-fullmeta-schema")?;
    let entry=if field.is_array(){field.get(index)?}else{field};
    entry.is_object().then(||entry.clone())
}

pub(super) fn resolve(root: &Path, path: &Path, document: &Value) -> Result<Vec<String>, String> {
    resolve_chain(root,path,document, false,None, |_,_|Ok(()))
}

pub(super) fn binding(root:&Path,path:&Path,document:&Value,selection:Option<&str>)->Result<Value,String>{
    let mut uses=document.get("x-fullmeta-uses").is_some();
    let mut modules=json!({});
    let mut registrations=json!({});
    let mut inspect=|name:&str,schema:&Value| -> Result<(),String>{
        uses |= schema.get("x-fullmeta-uses").is_some();
        if schema["x-fullmeta-runtime"].is_object() || schema["x-fullmeta-ui-graphicsInterfaces"]["catalogs"].is_array() ||
           schema["x-fullmeta-exports"]["package"].is_string(){
            runtime_schema::verify_installation(root,name,schema)?;
        }
        if let Some(reg)=packages::describe(root,name,schema){registrations[name]=reg}
        if let Some(url)=packages::module_url(name,schema){modules[name]=json!(url)}
        Ok(())
    };
    let chain=resolve_chain(root,path,document,false,selection,&mut inspect)?;
    let parents=resolve_chain(root,path,document,true,None,&mut inspect)?;
    let key=path.strip_prefix(root).unwrap().to_string_lossy().replace('\\',"/");
    if let Some(url)=packages::module_url(&key,document){
        if runtime_schema::verify_installation(root,&key,document).is_ok(){modules[&key]=json!(url)}
    }
    let mut result=json!({"schemas":chain,"parents":parents,"modules":modules,"registrations":registrations});
    if uses {
        // Resolve from the opened file, never from the editor module's URL.
        let python=env::var_os("FULLMETA_PYTHON").unwrap_or_else(||if cfg!(windows){"python".into()}else{"python3".into()});
        let rel=path.strip_prefix(root).map_err(|_|"Invalid document path")?;
        let out=std::process::Command::new(python).args(["-I","-B"])
            .arg(root.join(".metadata/dependencies.py")).arg(rel).args(&chain)
            .output().map_err(|e|format!("Component resolver unavailable: {e}"))?;
        if !out.status.success(){return Err(String::from_utf8_lossy(&out.stderr).trim().to_owned())}
        result["dependencies"]=serde_json::from_slice(&out.stdout).map_err(|e|e.to_string())?;
    }
    Ok(result)
}

fn resolve_chain(root:&Path,path:&Path,document:&Value,parent:bool,selection:Option<&str>,
                 mut visit:impl FnMut(&str,&Value)->Result<(),String>)->Result<Vec<String>,String>{
    let mut base=path.parent().ok_or("Missing folder")?.to_path_buf();
    let (mut key,mut required)=if parent {
        let Some(value)=document.get("x-fullmeta-extends") else{return Ok(vec![])};
        base=base.parent().filter(|p|p.starts_with(root)).ok_or("Missing parent")?.to_path_buf();
        (ref_name(value).ok_or("Invalid parent")?.to_owned(),Some(value.clone()))
    }else{
        let names=interpreters(path,document)?;
        let selected=selection.unwrap_or(names[0]);
        let index=names.iter().position(|n|*n==selected).ok_or("Interpreter is not declared by this document")?;
        (selected.to_owned(),requirement(document,index))
    };
    let mut chain = vec![];
    loop {
        let (file, schema) = find(root, &base, &key, required.as_ref())?;
        chain.push(
            file.strip_prefix(root)
                .map_err(|_| "Outside workspace")?
                .to_string_lossy()
                .replace('\\', "/"),
        );
        visit(chain.last().unwrap(),&schema)?;
        let Some(parent) = schema.get("x-fullmeta-extends") else {
            return Ok(chain);
        };
        key = ref_name(parent).ok_or("Invalid parent")?.to_owned();
        required = Some(parent.clone());
        // Inheritance begins strictly above the actual declaring folder.
        base = file
            .parent()
            .and_then(Path::parent)
            .filter(|p| p.starts_with(root))
            .ok_or("Missing parent")?
            .to_path_buf();
    }
}

fn unique(target:&Path)->Result<(),(u16,String)> {
    if TYPES.iter().any(|ext| {
        let other=target.with_extension(ext);
        other!=target && fs::symlink_metadata(other).is_ok()
    }) {return Err((409,"Another document already owns that name in this folder.".into()))}
    Ok(())
}

pub(super) fn persist(
    root: &Path,
    source: &Path,
    target: &Path,
    current: &Value,
    value: &Value,
) -> Result<Value, (u16, String)> {
    let is_fmeta = |p: &Path| p.extension().and_then(|e|e.to_str()).is_some_and(|v|TYPES.contains(&v));
    if is_fmeta(source) != is_fmeta(target) || (is_fmeta(source) && source.extension()!=target.extension()) {
        return Err((400, "Save copies in the same document format".into()));
    }
    if !is_fmeta(source) {
        return Ok(value.clone());
    }
    if source!=target {unique(target)?;}
    // An editor must never silently change or discard the authored binding.
    let out=value.clone();
    if !out.is_object(){return Err((400,"Expected a document object".into()))}
    let names=interpreters(source,current).map_err(|e|(409,e))?;
    if current.get("x-fullmeta-schema")!=out.get("x-fullmeta-schema") || interpreters(target,&out).map_err(|e|(409,e))? != names {
        return Err((409,"An editor cannot replace the document's interpreting schemas.".into()))
    }
    for name in names {
        let chain=|p:&Path,d:&Value|resolve_chain(root,p,d,false,Some(name),|_,_|Ok(())).map_err(|e|(409,e));
        let prior=chain(source,current)?;
        if prior!=chain(target,&out)? || (target!=source && prior.iter().any(|p|root.join(p).file_name()==target.file_name())){
            return Err((409,"A copy cannot replace its interpreter".into()))
        }
    }
    Ok(out)
}
pub(super) fn new_document(
    root: &Path,
    owner: &Path,
    id: &str,
    file: &str,
    model: &mut Value,
) -> Result<String, (u16, String)> {
    if !packages::enabled(root) {
        return Ok(file.into());
    }
    if model["x-fullmeta-schema"].is_array(){
        let names=interpreters(owner,model).map_err(|e|(400,e))?;
        let base=file.strip_suffix(".task").or_else(||file.strip_suffix(".json")).unwrap_or(file);
        let name=if names.contains(&base){format!("{base}-document.task")}else{format!("{base}.task")};
        for key in names {
            resolve_chain(root,&owner.join(&name),model,false,Some(key),|_,_|Ok(())).map_err(|e|(409,e))?;
        }
        unique(&owner.join(&name))?;
        return Ok(name)
    }
    let reference = ref_name(&model["x-fullmeta-schema"]).unwrap_or("");
    let stem = reference
        .rsplit('/')
        .next()
        .and_then(|v| {
            v.strip_suffix(".schema.json")
                .or_else(|| stem(v))
        })
        .unwrap_or(if reference.is_empty(){id}else{reference});
    let (_, schema) = find(root, owner, stem, None).map_err(|e| (409, e))?;
    if model["x-fullmeta-schema"].is_object(){
        find(root,owner,stem,Some(&model["x-fullmeta-schema"])).map_err(|e|(409,e))?;
    }else{
        model["x-fullmeta-schema"]=json!({"name":stem,"id":schema["$id"],"version":schema["x-fullmeta-version"].as_u64().unwrap_or(1)});
    }
    let base = TYPES.iter().chain(["json"].iter()).find_map(|ext|file.strip_suffix(&format!(".{ext}"))).unwrap_or(file);
    let kind=ref_name(&model["x-fullmeta-schema"]).unwrap_or("").to_owned();
    let name=if COMPONENTS.contains(&kind.as_str()) && model["$schema"].is_string() && model["$id"].is_string(){
        model.as_object_mut().unwrap().remove("x-fullmeta-schema");
        format!("{base}.{kind}")
    }else if base==kind {format!("{base}-document.task")}else{format!("{base}.task")};
    unique(&owner.join(&name))?;
    Ok(name)
}

#[cfg(test)]
#[test]
fn data_only_interpreters_follow_ancestors_and_preserve_the_source() {
    let root=std::env::temp_dir().join(format!("fm-binding-{}",std::process::id()));
    let child=root.join("child");
    let dir=child.join("nested");
    fs::create_dir_all(&dir).unwrap();
    let file=dir.join("open.task");
    let doc=json!({"x-fullmeta-schema":"example","reading":22});
    let schema=json!({"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://example.org/root"});
    fs::write(root.join("example.method"),schema.to_string()).unwrap();
    assert_eq!(binding(&root,&file,&doc,None).unwrap()["schemas"],json!(["example.method"]));
    fs::write(root.join("other.method"),schema.to_string()).unwrap();
    let multi=json!({"x-fullmeta-schema":["example","other"],"reading":22});
    assert_eq!(binding(&root,&file,&multi,None).unwrap()["schemas"],json!(["example.method"]));
    assert_eq!(binding(&root,&file,&multi,Some("other")).unwrap()["schemas"],json!(["other.method"]));
    assert!(binding(&root,&file,&multi,Some("missing")).is_err());
    assert!(binding(&root,&file,&json!({"x-fullmeta-schema":["other","other"]}),None).is_err());
    let mut edited=multi.clone();
    edited["reading"]=json!(23);
    assert_eq!(persist(&root,&file,&file,&multi,&edited).unwrap(),edited);
    assert!(persist(&root,&file,&file,&multi,&doc).is_err());
    let mut local=schema.clone();
    local["$id"]=json!("https://example.org/local");
    local["x-fullmeta-extends"]=json!("example");
    fs::write(child.join("example.method"),local.to_string()).unwrap();
    assert_eq!(binding(&root,&file,&doc,None).unwrap()["schemas"],json!(["child/example.method","example.method"]));
    assert_eq!(persist(&root,&file,&file,&doc,&doc).unwrap(),doc);
    fs::write(child.join("example.method"),"{}").unwrap();
    assert!(binding(&root,&file,&doc,None).is_err());
    fs::remove_dir_all(root).unwrap();
}

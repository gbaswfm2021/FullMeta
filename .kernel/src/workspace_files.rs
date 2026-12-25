//! Workspace discovery and confined project-file deletion.
use crate::{ProjectRunLock, Request, check_local_origin, query_parameter, sha256, write_json};
use serde_json::{Value, json};
use std::fs;
use std::io::Read;
use std::net::TcpStream;
use std::path::{Path, PathBuf};

const MAX_TEXT_BYTES: u64 = 2 * 1024 * 1024;
const MAX_ENTRIES: usize = 20_000;
type Failure = (u16, String);

// The visible root can be wider than the project creation scope.
struct Access { wide: bool }
impl Access {
    fn read(root: &Path) -> Self {
        let wide = fs::symlink_metadata(root.join(".metadata.task")).is_ok_and(|m|m.is_file());
        Self { wide }
    }

    fn allows(&self, path: &str) -> bool {
        let inside = path.split_once('/').is_some_and(|(dir,_)| !dir.starts_with('.')) && crate::layout::inside(path);
        (self.wide || inside) && path.len() <= 2048
            && path.split('/').all(|part| browse_part(part, true))
    }
}
fn pair(root:&Path,path:&str)->Result<Option<String>,Failure>{
    let Some(stem)=crate::fmeta::stem(path) else {return Ok(None)};
    let base=stem.rsplit('/').next().unwrap();
    let name=format!(".{base}");
    let sibling=format!("{}{name}",&stem[..stem.len()-base.len()]);
    match fs::symlink_metadata(root.join(&sibling)){
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(None),
        Ok(m) if m.is_dir()&&!m.file_type().is_symlink()&&browse_part(&name,true)
=>Ok(Some(sibling)),
        _=>Err((409,"Reserved or linked companion path. No changes made.".into()))
    }
}

// Both entries represent one document. All paired operations use its file path.
fn document_for_folder(path:&str)->Option<String>{
    let name=path.rsplit('/').next()?;
    let stem=name.strip_prefix('.')?;
    if stem.is_empty() {return None}
    Some(format!("{}{stem}",&path[..path.len()-name.len()]))
}
fn companion(root:&Path,path:&str,directory:bool)->Result<Option<String>,Failure>{
    if !directory{return pair(root,path)}
    let Some(base)=document_for_folder(path) else{return Ok(None)};
    let mut owners=crate::fmeta::TYPES.iter().map(|ext|format!("{base}.{ext}")).filter(|p|root.join(p).is_file());
    let Some(file)=owners.next() else{return Ok(None)};
    if owners.next().is_some(){return Err((409,"Ambiguous companion".into()))}
    match fs::symlink_metadata(root.join(&file)){
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(None),
        Ok(m) if m.is_file() && pair(root,&file)?.as_deref()==Some(path)=>Ok(Some(file)),
        Ok(m) if m.is_dir()=>Ok(None),
        _=>Err((409,"Invalid companion document.".into()))
    }
}

pub fn dispatch(client: &mut TcpStream, root: &Path, request: &Request) -> Result<bool, String> {
    let (route, query) = request.target.split_once('?').unwrap_or((&request.target, ""));
    if !matches!(route, "/api/workspace/folder/transfer" | "/api/workspace/files" | "/api/workspace/file" | "/api/workspace/document-info" | "/api/workspace/file/delete" | "/api/workspace/folder/delete") { return Ok(false); }
    if let Err(error) = check_local_origin(client, request) {
        write_json(client, 403, json!({"error":error}))?;
        return Ok(true);
    }
    if route=="/api/workspace/folder/transfer" {
        if request.method!="POST"||request.body.len()>8192||!crate::header(&request.headers,"content-type").is_some_and(|s|s.starts_with("application/json")){
          write_json(client,400,json!({"error":"Use a JSON folder command."}))?;
          return Ok(true)
        }
        let body:Value=serde_json::from_slice(&request.body).unwrap_or_default();
        match transfer(root,&body){
          Ok(value)=>write_json(client,200,value)?,
          Err((code,error))=>write_json(client,code,json!({"error":error}))?,
        }
        return Ok(true)
    }
    if matches!(route, "/api/workspace/file/delete" | "/api/workspace/folder/delete") {
        if request.method != "POST" { write_json(client, 405, json!({"error":"Use POST to delete a task file or folder."}))?; return Ok(true); }
        let body=serde_json::from_slice::<Value>(&request.body).unwrap_or_default();
        let confirmed=body["paired"].as_str();
        let result = Some(&body)
            .and_then(|value| value.get("path").and_then(Value::as_str).map(str::to_owned))
            .ok_or_else(|| (400, "Choose a task file to delete.".into()))
            .and_then(|path| if route.ends_with("/folder/delete") { delete_folder(root, &path,confirmed) } else { delete_file(root, &path,confirmed) });
        match result { Ok(value) => write_json(client, 200, value)?, Err((status, message)) => write_json(client, status, json!({"error":message}))? }
        return Ok(true);
    }
    if request.method != "GET" {
        write_json(client, 405, json!({"error":"Use GET for workspace file discovery."}))?;
        return Ok(true);
    }
    let result = if route.ends_with("/files") { list(root, query) }
        else if route.ends_with("/document-info") { document_info(root, query) } else { read(root, query) };
    match result {
        Ok(value) => write_json(client, 200, value)?,
        Err((status, message)) => write_json(client, status, json!({"error":message}))?,
    }
    Ok(true)
}

#[cfg(test)]
fn delete_project_folder(root:&Path,path:&str)->Result<Value,Failure>{delete_folder(root,path,None)}
fn delete_folder(root:&Path,supplied:&str,confirmed:Option<&str>)->Result<Value,Failure>{
    if !Access::read(root).allows(supplied){return Err((403,"Choose a Workspace folder.".into()))}
    let (path,directory)=resolve_listing(root,supplied,true,true)?;
    let sibling=companion(root,&path,true)?;
    if sibling.as_deref()!=confirmed{return Err((409,"The companion changed. Refresh and confirm again.".into()))}
    if let Some(file)=sibling{
        delete_file(root,&file,Some(&path))?;
        return Ok(json!({"path":path,"deleted":true}))
    }
    remove_tree(root,&path,&directory,true)
}

fn remove_tree(root:&Path,path:&str,directory:&Path,paired:bool)->Result<Value,Failure>{
    let parent = directory.parent().ok_or_else(|| (400, "Choose a Workspace folder.".into()))?;
    let mut pending = vec![directory.to_owned()];
    let mut locks = Vec::new();
    while let Some(current) = pending.pop() {
        if locks.len() >= MAX_ENTRIES { return Err((413, "This folder contains too many subfolders to delete safely.".into())); }
        locks.push(ProjectRunLock::acquire(&current).map_err(|message| (409, message))?);
        for entry in fs::read_dir(&current).map_err(io_failure)? {
            let entry = entry.map_err(io_failure)?;
            let metadata = fs::symlink_metadata(entry.path()).map_err(io_failure)?;
            if metadata.is_dir() && !metadata.file_type().is_symlink() { pending.push(entry.path()); }
        }
    }
    let (_, checked) = resolve_listing(root,path,true,paired)?;
    if checked != directory { return Err((409, "The selected folder changed. Refresh and try again.".into())); }
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos();
    let tombstone = parent.join(format!(".fullmeta-deleting-{}-{nonce}", std::process::id()));
    fs::rename(&directory, &tombstone).map_err(|error| (409, format!("Could not safely claim the folder for deletion: {error}")))?;
    for lock in &mut locks {
        if let Ok(relative) = lock.path.strip_prefix(&directory) { lock.path = tombstone.join(relative); }
    }
    drop(locks);
    if let Err(error) = fs::remove_dir_all(&tombstone) {
        let _ = fs::rename(&tombstone, &directory);
        return Err((500, format!("Could not remove the folder: {error}")));
    }
    Ok(json!({"path":path,"deleted":true}))
}

#[cfg(test)]
fn delete_project_file(root:&Path,path:&str)->Result<Value,Failure>{delete_file(root,path,None)}
fn delete_file(root:&Path,supplied:&str,confirmed:Option<&str>)->Result<Value,Failure>{
    if !Access::read(root).allows(supplied){return Err((403,"Choose a Workspace file.".into()))}
    let (path, absolute) = resolve_listing(root, supplied, false,true)?;
    let projects=root;
    let mut directory = absolute.parent().ok_or_else(|| (400, "Choose a task file.".into()))?;
    let mut locks = Vec::new();
    while directory != projects || locks.is_empty() {
        if !directory.starts_with(&projects) { return Err((400, "The file must stay inside FullMeta.".into())); }
        locks.push(ProjectRunLock::acquire(directory).map_err(|message| (409, message))?);
        if directory==projects {break}
        directory = directory.parent().ok_or_else(|| (400, "Choose a task file.".into()))?;
    }
    let (_, checked) = resolve_listing(root, &path, false,true)?;
    if checked != absolute { return Err((409, "The selected file changed. Refresh and try again.".into())); }
    let sibling=pair(root,supplied)?;
    if sibling.as_deref()!=confirmed{return Err((409,"The companion folder changed. Refresh and confirm again.".into()))}
    if let Some(folder)=sibling {
        let (_,tree)=resolve_listing(root,&folder,true,true)?;
        let temp=checked.with_file_name(format!(".fullmeta-deleting-{}-{}",std::process::id(),std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos()));
        fs::rename(&checked,&temp).map_err(io_failure)?;
        if let Err(error)=remove_tree(root,&folder,&tree,true){
            fs::rename(&temp,&checked).map_err(io_failure)?;
            return Err(error)
        }
        fs::remove_file(temp).map_err(io_failure)?;
    }else{fs::remove_file(&checked).map_err(io_failure)?;}
    Ok(json!({"path":path,"deleted":true}))
}

fn browse_part(part: &str, hidden: bool) -> bool {
    if part.starts_with('.') {
        let key = part.to_ascii_lowercase();
        if !hidden || key.starts_with(".env") || matches!(key.as_str(),
            ".git" | ".server-control" | ".runtime" | ".runtime-build" | ".build" |
            ".fullmeta" | ".fullmeta-run.lock" | ".ssh" | ".aws" | ".gnupg") {
            return false;
        }
    }
    !part.is_empty() && !part.ends_with([' ', '.'])
        && !part.eq_ignore_ascii_case("node_modules") && !part.eq_ignore_ascii_case("target")
        && !part.chars().any(|character| character.is_control() || "\\/:*?\"<>|".contains(character))
}

fn resolve(root: &Path, value: &str, directory: bool) -> Result<(String, PathBuf), Failure> {
    resolve_listing(root, value, directory, false)
}

fn resolve_listing(root: &Path, value: &str, directory: bool, hidden: bool) -> Result<(String, PathBuf), Failure> {
    if value.len() > 2048 || value.is_empty() {
        return Err((400, "Choose a path relative to the FullMeta folder.".into()));
    }
    let parts: Vec<&str> = if value == "." && directory { vec![] } else { value.split('/').collect() };
    if parts.iter().any(|part| !browse_part(part, hidden)) {
        return Err((400, "Choose a visible path inside FullMeta; parent paths and build/dependency folders are unavailable.".into()));
    }
    let mut path = root.to_path_buf();
    for (index, part) in parts.iter().enumerate() {
        path.push(part);
        let metadata = fs::symlink_metadata(&path).map_err(io_failure)?;
        if metadata.file_type().is_symlink() || (index + 1 < parts.len() && !metadata.is_dir()) {
            return Err((400, "Workspace file paths must not contain symbolic links or non-directory parents.".into()));
        }
    }
    let metadata = fs::symlink_metadata(&path).map_err(io_failure)?;
    if metadata.file_type().is_symlink() || if directory { !metadata.is_dir() } else { !metadata.is_file() } {
        return Err((400, format!("Choose a regular {} inside FullMeta.", if directory { "folder" } else { "file" })));
    }
    let canonical = path.canonicalize().map_err(io_failure)?;
    if !canonical.starts_with(root) {
        return Err((400, "The selected path escaped FullMeta.".into()));
    }
    Ok((if parts.is_empty() { ".".into() } else { parts.join("/") }, canonical))
}

fn io_failure(error: std::io::Error) -> Failure {
    if error.kind() == std::io::ErrorKind::NotFound { (404, "The selected workspace path no longer exists.".into()) }
    else { (500, format!("Could not read the workspace path: {error}")) }
}

fn extension(value: &str) -> Option<&str> {
    let suffix = value.rsplit_once('.')?.1;
    ["module","method","task", "json", "tsv", "txt", "md"].into_iter().find(|allowed| suffix.eq_ignore_ascii_case(allowed))
}

fn number(query: &str, name: &str, default: usize, minimum: usize, maximum: usize) -> Result<usize, Failure> {
    let Some(value) = query_parameter(query, name) else { return Ok(default); };
    value.parse::<usize>().ok().filter(|value| (minimum..=maximum).contains(value))
        .ok_or_else(|| (400, format!("{name} must be an integer between {minimum} and {maximum}.")))
}

fn list(root: &Path, query: &str) -> Result<Value, Failure> {
    let supplied = query_parameter(query, "folder").unwrap_or_else(|| ".".into());
    let hidden = query_parameter(query, "showHidden").as_deref() == Some("1");
    let (folder, directory) = resolve_listing(root, &supplied, true, hidden)?;
    let extensions = query_parameter(query, "extensions").unwrap_or_else(|| ".json,.tsv,.txt".into());
    let all_metadata = extensions == "*";
    let extensions: Result<Vec<&str>, Failure> = extensions.split(',').map(|part| {
        let part = part.trim();
        let suffix = part.strip_prefix('.').unwrap_or(part);
        if ["module","method","task", "json", "tsv", "txt", "md"].contains(&suffix) || (all_metadata && suffix == "*") { Ok(suffix) }
        else { Err((400, "File extensions must be .module, .method, .task, .json, .tsv, .txt or .md.".into())) }
    }).collect();
    let extensions = extensions?;
    let offset = number(query, "offset", 0, 0, MAX_ENTRIES)?;
    let limit = number(query, "limit", 200, 1, 500)?;
    let mut entries = Vec::new();
    let mut inspected = 0;
    for entry in fs::read_dir(directory).map_err(io_failure)? {
        inspected += 1;
        if inspected > MAX_ENTRIES { return Err((413, "This folder has too many entries for the workspace picker.".into())); }
        let entry = entry.map_err(io_failure)?;
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else { continue };
        if !browse_part(&name, hidden) { continue; }
        let metadata = fs::symlink_metadata(&entry.path()).map_err(io_failure)?;
        if metadata.file_type().is_symlink() { continue; }
        let is_directory = metadata.is_dir();
        if !is_directory && (!metadata.is_file() || (!all_metadata && !extension(&name).is_some_and(|suffix| extensions.contains(&suffix)))) { continue; }
        let path = if folder == "." { name.clone() } else { format!("{folder}/{name}") };
        entries.push((is_directory, name, path, metadata.len()));
    }
    entries.sort_by(|left, right| right.0.cmp(&left.0)
        .then_with(|| left.1.to_lowercase().cmp(&right.1.to_lowercase())).then_with(|| left.1.cmp(&right.1)));
    let total = entries.len();
    let mut directories = Vec::new();
    let mut files = Vec::new();
    let policy=Access::read(root);
    for (is_directory, name, path, bytes) in entries.into_iter().skip(offset).take(limit) {
        let paired=companion(root,&path,is_directory);
        let allowed=policy.allows(&path)&&paired.is_ok();
        let mut item=json!({"name":name,"path":path,
            "canMove":allowed,
            "canDelete":allowed});
        item["paired"]=json!(paired.unwrap_or(None));
        if is_directory { directories.push(item); }
        else {
            item["bytes"]=json!(bytes);
            // Both views use the same indexed classification. Never open a file for its colour.
            if crate::fmeta::stem(&name).is_some() {
                if let Some(card)=crate::metadata::card(&path,&root.join(&path)) {
                    item["schemaReference"]=card["schemaReference"].clone();
                    item["isSchema"]=card["isSchema"].clone();
                    if extensions.iter().all(|ext|crate::fmeta::TYPES.contains(ext)) {item["summary"]=card;}
                }
            }

            files.push(item);
        }
    }
    let parent = if folder == "." { None } else { Some(folder.rsplit_once('/').map_or(".", |(parent,_)| parent)) };
    let next = if offset + limit < total { Some(offset + limit) } else { None };
    Ok(json!({"format":"fullmeta-workspace-files/1","root":"FullMeta","folder":folder,"parent":parent,
        "directories":directories,"files":files,"offset":offset,"limit":limit,"total":total,"nextOffset":next}))
}

fn read(root: &Path, query: &str) -> Result<Value, Failure> {
    let path = query_parameter(query, "path").ok_or_else(|| (400, "Choose a workspace file.".into()))?;
    let metadata = path == ".metadata.task" || path.ends_with("/.metadata.task");
    // A paired component's Markdown guide lives under its hidden resources.
    let guide = path.ends_with(".md") && path.split_once("/docs/").is_some_and(|(prefix, page)| {
        let (owner, folder) = prefix.rsplit_once('/').unwrap_or((".", prefix));
        crate::layout::visible(owner) && crate::layout::visible(page)
            && folder.strip_prefix('.').is_some_and(|id| crate::valid_model_application(id)
                && crate::fmeta::COMPONENTS.iter().any(|ext|root.join(owner).join(format!("{id}.{ext}")).is_file()))
    });
    let (path, absolute) = resolve_listing(root, &path, false, metadata || guide)?;
    if extension(&path).is_none() { return Err((415, "Choose a JSON, TSV, TXT or Markdown file.".into())); }
    let file = fs::File::open(absolute).map_err(io_failure)?;
    if file.metadata().map_err(io_failure)?.len() > MAX_TEXT_BYTES {
        return Err((413, "Workspace text imports are limited to 2 MiB.".into()));
    }
    let mut bytes = Vec::new();
    file.take(MAX_TEXT_BYTES + 1).read_to_end(&mut bytes).map_err(io_failure)?;
    if bytes.len() as u64 > MAX_TEXT_BYTES { return Err((413, "Workspace text imports are limited to 2 MiB.".into())); }
    let digest = sha256::hex_digest(&bytes);
    let text = String::from_utf8(bytes).map_err(|_| (415, "Workspace text imports must use UTF-8.".into()))?;
    Ok(json!({"format":"fullmeta-workspace-file/1","root":"FullMeta","path":path,"bytes":text.len(),"text":text,"contentHash":digest}))
}

fn document_info(root: &Path, query: &str) -> Result<Value, Failure> {
    let requested = query_parameter(query, "path").ok_or_else(|| (400, "Choose a workspace JSON document.".into()))?;
    if !requested.to_ascii_lowercase().ends_with(".json") && crate::fmeta::stem(&requested).is_none() { return Err((415, "Document details are available for JSON files.".into())); }
    let metadata = requested == ".metadata.task" || requested.ends_with("/.metadata.task");
    let (path, absolute) = resolve_listing(root, &requested, false, metadata)?;
    if let Some(cached)=crate::metadata::card(&path,&absolute){return Ok(cached);}
    card::scan(path, fs::File::open(absolute).map_err(io_failure)?)
}

mod card;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hidden_visibility_is_opt_in_at_every_level() {
        let root = std::env::temp_dir().join(format!("fm-hidden-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let root = root.canonicalize().unwrap();
        fs::create_dir(root.join(".module")).unwrap();
        fs::write(root.join(".gitignore"), "").unwrap();
        fs::write(root.join(".env"), "").unwrap();
        assert_eq!(list(&root, "folder=.&extensions=*").unwrap()["total"], 0);
        let top = list(&root, "folder=.&extensions=*&showHidden=1").unwrap();
        assert_eq!(top["total"], 2);
        assert_eq!(top["files"][0]["name"], ".gitignore");
        assert!(list(&root, "folder=.module").is_err());
        assert!(list(&root, "folder=.module&showHidden=1").is_ok());
        let dir = root.join("data");
        fs::create_dir_all(dir.join(".notes")).unwrap();
        fs::create_dir(dir.join(".git")).unwrap();
        fs::write(dir.join(".metadata.task"), "{}").unwrap();
        fs::write(dir.join(".env"), "").unwrap();
        assert_eq!(list(&root, "folder=data&extensions=*").unwrap()["total"], 0);
        let visible = list(&root, "folder=data&extensions=*&showHidden=1").unwrap();
        assert_eq!(visible["total"], 2);
        assert_eq!(visible["files"][0]["name"], ".metadata.task");
        assert!(list(&root, "folder=data/.notes&showHidden=1").is_ok());
        assert!(list(&root, "folder=data/..&showHidden=1").is_err());
        assert!(list(&root, "folder=data/.git&showHidden=1").is_err());
        assert!(resolve(&root, "data/.metadata.task", false).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn cards_scan_large_documents_without_extending_text_imports() {
        let root=std::env::temp_dir().join(format!("fullmeta-card-{}",std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let root=root.canonicalize().unwrap();
        let file=root.join("large.json");
        let query="path=large.json";
        let mut text=String::from("\u{feff}{\"model\":{\"data\":\"");
        text.push_str(&"x".repeat(65535-text.len()));
        text.push_str("λ");
        text.push_str(&"a".repeat(MAX_TEXT_BYTES as usize));
        text.push_str(r#""},"metadata":{"name":"Example"},"properties":{"application":{"const":"any"}},"x-fullmeta-schema":"../schema.json"}"#);
        fs::write(&file,&text).unwrap();
        assert_eq!(read(&root,query).unwrap_err().0,413);
        let info=document_info(&root,query).unwrap();
        assert_eq!(info["title"],"Example");
        assert_eq!(info["application"],"any");
        assert_eq!(info["schemaReference"],"../schema.json");
        assert_eq!(info["bytes"],text.len());
        assert_eq!(info["contentHash"],sha256::hex_digest(text.as_bytes()));
        assert!(info.to_string().len()<1024);
        fs::write(&file,format!("{text} false")).unwrap();
        assert_eq!(document_info(&root,query).unwrap()["validJson"],false);
        fs::write(&file,b"{\"model\":\"\xff\"}").unwrap();
        assert_eq!(document_info(&root,query).unwrap_err().0,415);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn installation_root_requires_opt_in_and_pairs_require_confirmation() {
        let dir=std::env::temp_dir().join(format!("fm-actions-{}",std::process::id()));
        fs::create_dir(&dir).unwrap();
        let root=dir.canonicalize().unwrap();
        fs::create_dir(root.join("data")).unwrap();
        fs::create_dir(root.join(".report")).unwrap();
        fs::write(root.join(".report/data.csv"),b"test").unwrap();
        fs::write(root.join("report.task"),b"{}").unwrap();
        assert!(!Access::read(&root).allows("report.task"));
        fs::create_dir(root.join("platform")).unwrap();
        fs::write(root.join(".metadata.task"),br#"{"x-fullmeta-schema":"workspace"}"#).unwrap();
        let policy=Access::read(&root);
        for name in ["platform","platform/loader.js","metadata.task","index.html","data","data/.hidden",".hidden",".hidden/child",".gitignore","platform/.notes",".fullmeta-fem-operation-index"]{
            assert!(policy.allows(name),"{name}");
        }
        for name in [".","../escape","data/.git","data/../file","data/.fullmeta-run.lock"]{
            assert!(!policy.allows(name),"{name}");
        }
        assert!(policy.allows("report.task"));
        fs::create_dir(root.join(".scratch")).unwrap();
        assert_eq!(pair(&root,"scratch.task").unwrap().as_deref(),Some(".scratch"));
        let listing=list(&root,"folder=.&extensions=*&showHidden=1").unwrap();
        for entry in listing["directories"].as_array().unwrap(){
            assert_eq!(entry["canMove"],true);
            assert_eq!(entry["canDelete"],true);
        }
        fs::write(root.join("scratch.task"),b"{}").unwrap();
        assert_eq!(companion(&root,".scratch",true).unwrap().as_deref(),Some("scratch.task"));
        assert!(delete_folder(&root,".scratch",None).is_err());
        assert!(delete_folder(&root,".scratch",Some("other.task")).is_err());
        let held=ProjectRunLock::acquire(&root.join(".scratch")).unwrap();
        assert!(delete_folder(&root,".scratch",Some("scratch.task")).is_err());
        drop(held);
        delete_folder(&root,".scratch",Some("scratch.task")).unwrap();
        assert!(!root.join(".scratch").exists() && !root.join("scratch.task").exists());
        assert!(delete_file(&root,"report.task",None).is_err());
        assert!(delete_file(&root,"report.task",Some(".other")).is_err());
        assert!(root.join(".report/data.csv").exists());
        let lock=ProjectRunLock::acquire(&root.join(".report")).unwrap();
        assert!(delete_file(&root,"report.task",Some(".report")).is_err());
        assert!(root.join("report.task").exists());
        drop(lock);
        delete_file(&root,"report.task",Some(".report")).unwrap();
        assert!(!root.join(".report").exists()&&!root.join("report.task").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn deletion_is_confined_to_project_files_and_respects_project_locks() {
        let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("fullmeta-workspace-delete-{}-{nonce}", std::process::id()));
        fs::create_dir_all(root.join("data/group/project/sub")).unwrap();
        let root = root.canonicalize().unwrap();
        let file = root.join("data/group/project/sub/file.bin");
        fs::write(&file, b"disposable").unwrap();
        fs::write(root.join("outside.txt"), b"keep").unwrap();
        for path in ["outside.txt", "data/../outside.txt", "data/group/project/sub", "data/.hidden/file"] {
            assert!(delete_project_file(&root, path).is_err(), "{path}");
        }
        let lock = ProjectRunLock::acquire(&root.join("data/group/project")).unwrap();
        assert_eq!(delete_project_file(&root, "data/group/project/sub/file.bin").unwrap_err().0, 409);
        assert!(file.exists());
        drop(lock);
        let result = delete_project_file(&root, "data/group/project/sub/file.bin").unwrap();
        assert_eq!(result["path"], "data/group/project/sub/file.bin");
        assert!(!file.exists());
        assert!(root.join("outside.txt").exists());
        assert!(root.join("data/group/project/sub").is_dir());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn group_folder_deletion_checks_descendant_locks_and_preserves_its_siblings() {
        let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("fullmeta-folder-delete-{}-{nonce}", std::process::id()));
        fs::create_dir_all(root.join("data/group/nested/project")).unwrap();
        fs::create_dir_all(root.join("data/group/sibling")).unwrap();
        let root = root.canonicalize().unwrap();
        fs::write(root.join("data/group/nested/project/model.json"), b"{}").unwrap();
        let lock = ProjectRunLock::acquire(&root.join("data/group/nested/project")).unwrap();
        assert_eq!(delete_project_folder(&root, "data/group/nested").unwrap_err().0, 409);
        assert!(root.join("data/group/nested/project/model.json").exists());
        drop(lock);
        for path in [".", "data/../group", "data/group/../../outside"] { assert!(delete_project_folder(&root, path).is_err()); }
        let result=delete_project_folder(&root, "data/group/nested").unwrap();
        assert_eq!(result["path"], "data/group/nested");
        assert!(!root.join("data/group/nested").exists());
        assert!(root.join("data/group/sibling").is_dir());
        fs::remove_dir_all(root).unwrap();
    }
}
fn transfer(root:&Path,input:&Value)->Result<Value,Failure>{
    static LOCK:std::sync::Mutex<()>=std::sync::Mutex::new(());
    let _guard=LOCK.try_lock().map_err(|_|(409,"Another folder transfer is active.".to_string()))?;
    let action=input["action"].as_str().unwrap_or("");
    let source=input["path"].as_str().unwrap_or("");
    let target=input["target"].as_str().unwrap_or("");
    let policy=Access::read(root);
    if !matches!(action,"copy"|"move"|"rename") || !policy.allows(source) || !policy.allows(target)
        || (action=="copy" && !(crate::layout::inside(source)&&crate::layout::inside(target))){
        return Err((403,"Choose paths within the Workspace.".into()));
    }
    let directory=match input["kind"].as_str().unwrap_or("directory"){
        "directory"=>true,"file" if action!="copy"=>false,
        _=>return Err((400,"Invalid transfer type.".into()))
    };
    resolve_listing(root,source,directory,true)?;
    if action!="copy" {
        let other=companion(root,source,directory)?;
        if other.as_deref()!=input["paired"].as_str(){
            return Err((409,"The companion changed. Refresh and retry.".into()))
        }
        if directory && let Some(file)=other {
            let destination=document_for_folder(target).ok_or((400,"Keep the leading dot on a resource folder.".to_string()))?;
            let destination=format!("{destination}.{}",file.rsplit_once('.').unwrap().1);
            let mut result=transfer_entry(root,action,&file,&destination,false)?;
            result["path"]=json!(target);
            result["folder"]=json!(target);
            return Ok(result)
        }
    }
    transfer_entry(root,action,source,target,directory)
}
fn transfer_entry(root:&Path,action:&str,source:&str,target:&str,directory:bool)->Result<Value,Failure>{
    let policy=Access::read(root);
    if !policy.allows(source)||!policy.allows(target){return Err((403,"Choose paths within the Workspace.".into()))}
    let original=resolve_listing(root,source,directory,true)?.1;
    if !directory {
        pair(root,source)?;
        if pair(root,target)?.is_some(){return Err((409,"A companion folder already exists there.".into()))}
    }
    if action=="rename" && Path::new(source).parent()!=Path::new(target).parent(){
        return Err((400,"Rename changes only the name.".into()))
    }
    let owner=resolve_listing(root,target.rsplit_once('/').map_or(".",|v|v.0),true,true)?.1;
    if owner.starts_with(&original)||root.join(target).exists(){
        return Err((409,"Choose an unused path outside the source folder.".into()))
    }
    let base=if directory{original.as_path()}else{original.parent().unwrap()};
    let _source=if base!=owner{Some(ProjectRunLock::acquire(base).map_err(|e|(409,e))?)}else{None};
    let _owner=ProjectRunLock::acquire(&owner).map_err(|e|(409,e))?;
    let python=std::env::var_os("FULLMETA_PYTHON").unwrap_or_else(||if cfg!(windows){"python".into()}else{"python3".into()});
    let out=std::process::Command::new(python).arg("-I").arg(root.join(".metadata/transfer.py"))
        .args([action,source,target,if directory{"directory"}else{"file"}]).output().map_err(io_failure)?;
    let mut held=_source;
    if out.status.success() && directory && action!="copy" {
        if let Some(lock)=held.as_mut(){lock.path=root.join(target).join(".fullmeta-run.lock");}
    }
    if !out.status.success(){return Err((409,String::from_utf8_lossy(&out.stderr).trim().to_owned()))}
    serde_json::from_slice(&out.stdout).map_err(|e|(500,e.to_string()))
}

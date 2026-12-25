//! Download a public GitHub release archive for the local Help menu.
use crate::{check_local_origin, checked_workspace_path, header, query_parameter, write_json, Request};
use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_ARCHIVE: u64 = 256 * 1024 * 1024;
static ARCHIVE_LOCK: Mutex<()> = Mutex::new(());

fn component(value: &str, max: usize) -> bool {
    !value.is_empty() && value.len() <= max && value != "." && value != ".."
        && value.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b'.'))
}

fn archive_url(input: &Value) -> Option<String> {
    let owner = input.get("owner")?.as_str()?;
    let repository = input.get("repository")?.as_str()?;
    let tag = input.get("tag")?.as_str()?;
    if !component(owner, 100) || !component(repository, 100) || tag.is_empty() || tag.len() > 128 || tag.chars().any(char::is_control) || tag == "." || tag == ".." { return None; }
    let tag = tag.bytes().map(|c| {
        if c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b'.' | b'~') { (c as char).to_string() } else { format!("%{c:02X}") }
    }).collect::<String>();
    Some(format!("https://api.github.com/repos/{owner}/{repository}/zipball/{tag}"))
}

pub fn dispatch(client: &mut TcpStream, root: &Path, request: &Request) -> Result<bool, String> {
    let (path, query) = request.target.split_once('?').unwrap_or((&request.target, ""));
    if !matches!(path, "/api/applications/release-archive" | "/api/applications/save-archive" | "/api/applications/install-archive") { return Ok(false); }
    if request.method != "POST" { write_json(client, 405, json!({"error":"Use POST to download a release archive."}))?; return Ok(true); }
    if let Err(error) = check_local_origin(client, request) { write_json(client, 403, json!({"error":error}))?; return Ok(true); }
    if path == "/api/applications/save-archive" {
        let result = query_parameter(query, "name").ok_or((400, "A ZIP filename is required.".to_string())).and_then(|name| save_archive(root, &name, &request.body));
        match result { Ok(value) => write_json(client, 200, value)?, Err((status, error)) => write_json(client, status, json!({"error":error}))? }
        return Ok(true);
    }
    if path == "/api/applications/install-archive" {
        let input = if request.body.len() <= 4096 && header(&request.headers,"content-type").is_some_and(|v| v.to_ascii_lowercase().starts_with("application/json")) { serde_json::from_slice::<Value>(&request.body).ok() } else { None };
        let result = input.ok_or((400, "Invalid installation request.".to_string())).and_then(|value| install_archive(root, &value));
        match result { Ok(value) => write_json(client, 200, value)?, Err((status, error)) => write_json(client, status, json!({"error":error,"code":if status==409 {"APPLICATION_EXISTS"} else {"INSTALL_FAILED"}}))? }
        return Ok(true);
    }
    if request.body.len() > 4096 || !header(&request.headers,"content-type").is_some_and(|v| v.to_ascii_lowercase().starts_with("application/json")) {
        write_json(client, 400, json!({"error":"Provide a valid JSON release request."}))?; return Ok(true);
    }
    let url = serde_json::from_slice::<Value>(&request.body).ok().and_then(|input| archive_url(&input));
    let Some(url) = url else { write_json(client, 400, json!({"error":"Invalid GitHub repository or release tag."}))?; return Ok(true); };
    let mut command = Command::new(if cfg!(windows) { "curl.exe" } else { "curl" });
    command.args(["-q", "--fail", "--silent", "--show-error", "--location", "--max-redirs", "3", "--proto", "=https", "--proto-redir", "=https", "--connect-timeout", "15", "--max-time", "120", "--max-filesize", "268435456", "--user-agent", "FullMeta", "--", &url])
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)] { use std::os::windows::process::CommandExt; command.creation_flags(0x08000000); }
    let Ok(mut child) = command.spawn() else { write_json(client, 502, json!({"error":"Could not start the GitHub download."}))?; return Ok(true); };
    let mut stdout = child.stdout.take().unwrap();
    let mut buffer = [0u8; 64 * 1024];
    let mut sent = 0u64;
    let mut started = false;
    let streamed = (|| -> Result<(), String> {
        loop {
            let count = stdout.read(&mut buffer).map_err(|e| e.to_string())?;
            if count == 0 { break; }
            sent += count as u64;
            if sent > MAX_ARCHIVE { return Err("The GitHub archive is too large.".into()); }
            if !started { client.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/zip\r\nTransfer-Encoding: chunked\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n").map_err(|e| e.to_string())?; started = true; }
            write!(client, "{count:X}\r\n").map_err(|e| e.to_string())?;
            client.write_all(&buffer[..count]).and_then(|_| client.write_all(b"\r\n")).and_then(|_| client.flush()).map_err(|e| e.to_string())?;
        }
        Ok(())
    })();
    if streamed.is_err() { let _ = child.kill(); }
    let success = child.wait().map(|s| s.success()).unwrap_or(false) && streamed.is_ok() && sent > 0;
    if success { client.write_all(b"0\r\n\r\n").map_err(|e| e.to_string())?; }
    else if !started { write_json(client, 502, json!({"error":"GitHub could not provide the selected release archive."}))?; }
    Ok(true)
}

type Failure = (u16, String);
fn apps_dir(root: &Path) -> Result<PathBuf, Failure> {
    let path = root.join("applications");
    let meta = fs::symlink_metadata(&path).map_err(|e| (500, e.to_string()))?;
    if !meta.is_dir() || meta.file_type().is_symlink() { return Err((400, "applications/ must be a regular folder.".into())); }
    checked_workspace_path(root, "applications", false, "methods directory").map_err(|e| (400, e))
}
fn filename(name: &str) -> bool {
    component(name, 200) && name.to_ascii_lowercase().ends_with(".zip") && !name.ends_with('.')
}
fn temporary(apps: &Path, kind: &str) -> PathBuf {
    let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    apps.join(format!(".fullmeta-{kind}-{}-{nonce}", std::process::id()))
}
fn save_archive(root: &Path, name: &str, data: &[u8]) -> Result<Value, Failure> {
    if !filename(name) || data.is_empty() || data.len() as u64 > MAX_ARCHIVE { return Err((400, "Invalid ZIP filename or size.".into())); }
    let _guard = ARCHIVE_LOCK.lock().map_err(|_| (500, "Installation is unavailable.".to_string()))?;
    let apps = apps_dir(root)?; let destination = apps.join(name);
    match fs::symlink_metadata(&destination) {
        Ok(meta) if !meta.is_file() || meta.file_type().is_symlink() => return Err((400, "The ZIP destination must be a regular file.".into())),
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err((500, e.to_string())), _ => {}
    }
    let temp = temporary(&apps, "archive");
    let result = (|| {
        let mut file = fs::OpenOptions::new().write(true).create_new(true).open(&temp).map_err(|e| (500, e.to_string()))?;
        file.write_all(data).and_then(|_| file.sync_all()).map_err(|e| (500, e.to_string()))?;
        fs::rename(&temp, &destination).map_err(|e| (500, format!("Could not save the ZIP: {e}")))?;
        Ok(json!({"path":format!("applications/{name}")}))
    })();
    if result.is_err() { let _ = fs::remove_file(temp); }
    result
}

// Extract checked regular files from the archive into a new, private folder.
#[cfg(windows)]
const EXTRACT_SCRIPT: &str = r#"
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression
$zip=[IO.Compression.ZipFile]::OpenRead($env:FULLMETA_INSTALL_ZIP)
try {
  if ($zip.Entries.Count -eq 0 -or $zip.Entries.Count -gt 50000) { throw 'Invalid ZIP entry count.' }
  $root=$null; $total=0; $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  foreach($entry in $zip.Entries) {
    $name=$entry.FullName
    if ($name.Contains('\') -or $name.StartsWith('/') -or $name.Contains(':')) { throw 'Invalid ZIP path.' }
    $parts=$name.Split('/'); if ($parts.Length -lt 2 -or !$parts[0]) { throw 'The ZIP must contain one root folder.' }
    if ($null -eq $root) { $root=$parts[0] }; if ($root -cne $parts[0]) { throw 'The ZIP has multiple root folders.' }
    $parts=$parts[1..($parts.Length-1)]; $isDir=$name.EndsWith('/')
    if ($isDir) { if ($parts.Length -eq 1) { $parts=@() } else { $parts=$parts[0..($parts.Length-2)] } }
    if (@($parts).Count -eq 0) { continue }
    foreach($part in $parts) { if (!$part -or $part -eq '.' -or $part -eq '..' -or $part.EndsWith('.') -or $part.EndsWith(' ') -or $part -match '[\x00-\x1f<>"|?*]' -or $part -match '^(?i:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)') { throw 'Invalid ZIP path component.' } }
    $unix=([BitConverter]::ToUInt32([BitConverter]::GetBytes([int]$entry.ExternalAttributes),0) -shr 16) -band 0xf000
    if ($unix -ne 0 -and $unix -ne 0x8000 -and $unix -ne 0x4000) { throw 'ZIP links and special files are not allowed.' }
    $relative=($parts -join '/'); if (!$seen.Add($relative)) { throw 'Duplicate ZIP path.' }
    $total += $entry.Length; if ($total -gt 1073741824) { throw 'Extracted ZIP is too large.' }
    $target=[IO.Path]::Combine($env:FULLMETA_INSTALL_STAGE, ($parts -join [IO.Path]::DirectorySeparatorChar))
    if ($isDir) { [IO.Directory]::CreateDirectory($target) | Out-Null; continue }
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
    $input=$entry.Open(); try { $output=[IO.File]::Open($target,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write); try { $buffer=New-Object byte[] 65536; $written=0; while (($count=$input.Read($buffer,0,$buffer.Length)) -gt 0) { $written += $count; if ($written -gt $entry.Length) { throw 'ZIP entry exceeds its declared size.' }; $output.Write($buffer,0,$count) }; if ($written -ne $entry.Length) { throw 'ZIP entry size does not match.' } } finally { $output.Dispose() } } finally { $input.Dispose() }
  }
} finally { $zip.Dispose() }
"#;

#[cfg(not(windows))]
const EXTRACT_PYTHON: &str = r#"
import os, re, stat, zipfile
zip_path = os.environ['FULLMETA_INSTALL_ZIP']
stage = os.environ['FULLMETA_INSTALL_STAGE']
with zipfile.ZipFile(zip_path) as archive:
    entries = archive.infolist()
    if not entries or len(entries) > 50000:
        raise ValueError('Invalid ZIP entry count')
    root = None
    seen = set()
    total = 0
    for entry in entries:
        name = entry.filename
        if '\\' in name or name.startswith('/') or ':' in name or '\x00' in name:
            raise ValueError('Invalid ZIP path')
        parts = name.split('/')
        if len(parts) < 2 or not parts[0]:
            raise ValueError('The ZIP must contain one root folder')
        if root is None: root = parts[0]
        if root != parts[0]: raise ValueError('The ZIP has multiple root folders')
        parts = parts[1:]
        is_dir = entry.is_dir()
        if is_dir: parts = parts[:-1]
        if not parts: continue
        for part in parts:
            if (not part or part in ('.', '..') or part.endswith(('.', ' ')) or
                re.search(r'[\x00-\x1f<>"|?*]', part) or
                re.match(r'(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)', part)):
                raise ValueError('Invalid ZIP path component')
        mode = (entry.external_attr >> 16) & 0xffff
        kind = stat.S_IFMT(mode)
        if kind not in (0, stat.S_IFREG, stat.S_IFDIR):
            raise ValueError('ZIP links and special files are not allowed')
        if kind == stat.S_IFDIR and not is_dir or kind == stat.S_IFREG and is_dir:
            raise ValueError('ZIP entry type does not match its path')
        relative = '/'.join(parts).casefold()
        if relative in seen: raise ValueError('Duplicate ZIP path')
        seen.add(relative)
        total += entry.file_size
        if total > 1073741824: raise ValueError('Extracted ZIP is too large')
        target = os.path.join(stage, *parts)
        if is_dir:
            os.makedirs(target, exist_ok=True)
            continue
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with archive.open(entry) as source, open(target, 'xb') as output:
            written = 0
            while True:
                block = source.read(65536)
                if not block: break
                written += len(block)
                if written > entry.file_size: raise ValueError('ZIP entry exceeds declared size')
                output.write(block)
            if written != entry.file_size: raise ValueError('ZIP entry size does not match')
        if mode & 0o111: os.chmod(target, 0o755)
"#;

#[cfg(target_os="linux")]
#[path="github_csharp.rs"]
mod csharp;

// Supplied Linux binaries always take priority over builds.
#[cfg(target_os="linux")]
fn build_missing_linux_programs(root:&Path, stage:&Path, id:&str, catalog:&Value)->Result<Vec<String>,Failure>{
    use std::os::unix::fs::PermissionsExt;
    let prefix=format!("applications/{id}/");
    let package_path=|value:&str| -> Result<PathBuf,Failure> {
        let relative=value.strip_prefix(&prefix).ok_or((400,format!("Build path must be inside applications/{id}/.")))?;
        if relative.is_empty() || relative.split('/').any(|part|part.is_empty()||part=="."||part==".."||part.contains('\\')) {return Err((400,"Invalid method build path.".into()));}
        Ok(stage.join(relative))
    };
    let schema_name=match catalog.get("schema").and_then(Value::as_str){Some(v)=>v,None=>return Ok(vec![])};
    let schema_path=package_path(schema_name)?;
    let schema:Value=serde_json::from_slice(&fs::read(&schema_path).map_err(|e|(400,format!("Cannot read application schema: {e}")))?).map_err(|e|(400,format!("Invalid application schema: {e}")))?;
    let programs=match schema.pointer("/x-fullmeta-runtime/externalPrograms").and_then(Value::as_object){Some(p)=>p,None=>return Ok(vec![])};
    let mut missing=Vec::new();
    for (key,entry) in programs {
        let path=entry.get("executable").and_then(Value::as_str).ok_or((400,format!("Missing executable path for {key}.")))?;
        let host=crate::native_executable::for_host(path);
        let path_type=entry.get("pathType").and_then(Value::as_str).unwrap_or("");
        let target=match path_type {"relative"=>{
            if host.is_empty()||host.split('/').any(|p|p.is_empty()||p=="."||p==".."||p.contains('\\')){return Err((400,"Invalid executable path.".into()));}
            schema_path.parent().ok_or((400,"Invalid schema path.".into()))?.join(host.as_ref())
        },"absolute"=>package_path(host.as_ref())?,_=>return Err((400,"Invalid executable path type.".into()))};
        if !target.starts_with(stage){return Err((400,"Executable must be inside its method.".into()));}
        match fs::symlink_metadata(&target) {
            Ok(info) if info.is_file() && !info.file_type().is_symlink() && info.permissions().mode() & 0o111 != 0=>{},
            Ok(info) if info.is_file() && !info.file_type().is_symlink()=>return Err((400,format!("Linux executable for {key} is not executable."))),
            Ok(_)=>return Err((400,format!("Invalid Linux executable for {key}."))),
            Err(e) if e.kind()==std::io::ErrorKind::NotFound=>missing.push((key.clone(),target)),
            Err(e)=>return Err((500,e.to_string()))
        }
    }
    if missing.is_empty(){return Ok(vec![]);}
    let plan_name=catalog.get("runtimeBuild").and_then(Value::as_str).map(str::to_owned).unwrap_or_else(||format!("{prefix}runtime-build.json"));
    let plan_path = package_path(&plan_name)?;
    if catalog.get("runtimeBuild").is_none() && !plan_path.try_exists().map_err(|e|(500,e.to_string()))? {
        let mut built = Vec::new();
        for (key,dest) in missing {
            let source = csharp::infer(stage,&dest)?;
            csharp::build(root,stage,&dest,&key,&[source],&Value::Null)?;
            built.push(key);
        }
        return Ok(built);
    }
    let plan:Value=serde_json::from_slice(&fs::read(plan_path).map_err(|e|(400,format!("Cannot read build descriptor {plan_name}: {e}")))?).map_err(|e|(400,format!("Invalid application build descriptor: {e}")))?;
    if plan["format"].as_str()!=Some("fullmeta-application-runtime-build/1"){return Err((400,"Invalid method runtime build format.".into()));}
    let targets=plan["buildTargets"].as_array().ok_or((400,"Build descriptor has no build targets.".into()))?;
    let artifacts=plan["artifacts"].as_object().ok_or((400,"Build descriptor has no artifact mappings.".into()))?;
    let build_root=stage.join(".build/linux");fs::create_dir_all(&build_root).map_err(|e|(500,e.to_string()))?;
    let cache=root.join(".runtime-build/cargo");fs::create_dir_all(&cache).map_err(|e|(500,e.to_string()))?;
    if !cache.canonicalize().map_err(|e|(500,e.to_string()))?.starts_with(root){return Err((400,"Cargo cache must be inside FullMeta.".into()));}
    let home=std::env::var_os("HOME").map(PathBuf::from);
    let cargo=home.as_ref().map(|p|p.join(".cargo/bin/cargo")).filter(|p|p.is_file()).unwrap_or_else(||PathBuf::from("cargo"));
    let mut paths=Vec::new();if let Some(h)=home { paths.push(h.join(".cargo/bin")); } paths.extend(std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()));
    let env_path=std::env::join_paths(paths).map_err(|e|(500,e.to_string()))?;
    let mut built=Vec::new();
    for (key,dest) in missing {
        let binary=artifacts.get(&key).and_then(Value::as_str).filter(|v|component(v,100) && !v.contains('.')).ok_or((400,format!("No artifact declared for {key}.")))?;
        let target=targets.iter().find(|t|t["binary"].as_str()==Some(binary)).ok_or((400,format!("No build target declared for {key}.")))?;
        match target.get("buildSystem") {
            Some(system) if system=="csharp" => {
                let sources = target["sources"].as_array().ok_or((400,"C# target requires sources.".into()))?
                    .iter().map(|p| package_path(p.as_str().unwrap_or_default())).collect::<Result<Vec<_>,_>>()?;
                csharp::build(root,stage,&dest,&key,&sources,target)?;
                built.push(key);
                continue;
            }
            Some(system) if system!="cargo" => return Err((400,format!("Unsupported build system for {key}."))),
            _ => {}
        }
        let manifest=package_path(target["manifest"].as_str().ok_or((400,"Cargo manifest is missing.".into()))?)?;
        if !manifest.is_file() || manifest.file_name().and_then(|s|s.to_str())!=Some("Cargo.toml"){return Err((400,"Cargo manifest is unavailable.".into()));}
        let output=Command::new(&cargo).args(["build","--release","--locked","--manifest-path"]).arg(&manifest).args(["--bin",binary,"--target-dir"]).arg(&build_root).current_dir(stage).env("CARGO_HOME",&cache).env("PATH",&env_path).env("TMPDIR",&build_root).stdin(Stdio::null()).output().map_err(|e|(500,format!("Could not start Cargo for {key}: {e}")))?;
        if !output.status.success(){let err=String::from_utf8_lossy(&output.stderr);let tail=err.chars().rev().take(4000).collect::<String>().chars().rev().collect::<String>();return Err((500,format!("Linux build failed for {key}: {tail}")));}
        let artifact=build_root.join("release").join(binary);
        if !artifact.is_file(){return Err((500,format!("Cargo did not produce {binary}.")));}
        fs::create_dir_all(dest.parent().ok_or((400,"Invalid executable destination.".into()))?).map_err(|e|(500,e.to_string()))?;
        fs::copy(&artifact,&dest).map_err(|e|(500,format!("Could not install Linux executable: {e}")))?;
        fs::set_permissions(&dest,fs::Permissions::from_mode(0o755)).map_err(|e|(500,e.to_string()))?;
        built.push(key);
    }
    Ok(built)
}

fn install_archive(root: &Path, input: &Value) -> Result<Value, Failure> {
    let id = input.get("id").and_then(Value::as_str).filter(|s| !s.is_empty() && s.len()<=64 && s.as_bytes()[0].is_ascii_lowercase() && s.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c==b'-')).ok_or((400, "Invalid method ID.".to_string()))?;
    let name = input.get("archive").and_then(Value::as_str).filter(|s| filename(s)).ok_or((400, "Invalid archive filename.".to_string()))?;
    let replace = input.get("replace").and_then(Value::as_bool).ok_or((400, "The replacement choice is required.".to_string()))?;
    let _guard = ARCHIVE_LOCK.lock().map_err(|_| (500, "Installation is unavailable.".to_string()))?;
    let apps=apps_dir(root)?; let archive=apps.join(name); let destination=apps.join(id);
    let meta=fs::symlink_metadata(&archive).map_err(|_| (400, "The saved ZIP is unavailable.".to_string()))?;
    if !meta.is_file() || meta.file_type().is_symlink() || meta.len()>MAX_ARCHIVE { return Err((400, "The saved ZIP must be a regular file.".into())); }
    let unified=crate::packages::enabled(root);
    if unified && !replace && (root.join(".").join(format!(".{id}")).exists()||root.join(".").join(format!("{id}.method")).exists()){
        return Err((409,format!("data/{id} already exists.")))
    }
    let exists=match fs::symlink_metadata(&destination) { Ok(meta) if meta.is_dir() && !meta.file_type().is_symlink() => true, Ok(_) => return Err((400, "The method destination is not a regular folder.".into())), Err(e) if e.kind()==std::io::ErrorKind::NotFound => false, Err(e) => return Err((500,e.to_string())) };
    if exists && (!replace || unified) { return Err((409, format!("applications/{id} already exists."))); }
    let stage=temporary(&apps,"install"); fs::create_dir(&stage).map_err(|e| (500,e.to_string()))?;
    let backup=temporary(&apps,"previous");
    if exists { if let Err(e)=fs::rename(&destination,&backup) { let _=fs::remove_dir_all(&stage); return Err((500,format!("Could not prepare the existing application for replacement: {e}"))); } }
    let result=(|| {
        #[cfg(windows)]
        let mut command={let mut c=Command::new("powershell.exe");c.args(["-NoProfile","-NonInteractive","-Command",EXTRACT_SCRIPT]);c};
        #[cfg(not(windows))]
        let mut command={let mut c=Command::new("python3");c.args(["-I","-c",EXTRACT_PYTHON]);c};
        command.env("FULLMETA_INSTALL_ZIP",&archive).env("FULLMETA_INSTALL_STAGE",&stage).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
        #[cfg(windows)] { use std::os::windows::process::CommandExt; command.creation_flags(0x08000000); }
        let output=command.output().map_err(|e| (500,format!("Could not start ZIP extraction: {e}")))?;
        if !output.status.success() { return Err((400,format!("Could not extract the application ZIP: {}",String::from_utf8_lossy(&output.stderr).trim()))); }
        let catalog_path=stage.join("catalog.json");
        if fs::metadata(&catalog_path).map_err(|_| (400,"The method ZIP must contain catalog.json.".to_string()))?.len()>256*1024 { return Err((400,"The method catalog is too large.".into())); }
        let catalog: Value=serde_json::from_slice(&fs::read(catalog_path).map_err(|_| (400,"The method ZIP must contain catalog.json.".to_string()))?).map_err(|_| (400,"The method catalog is invalid.".to_string()))?;
        if catalog.get("format").and_then(Value::as_str)!=Some("fullmeta-application/1") || catalog.get("id").and_then(Value::as_str)!=Some(id) { return Err((400,"The method catalog does not match the selected method.".into())); }
        #[cfg(target_os="linux")]
        let built=build_missing_linux_programs(root,&stage,id,&catalog)?;
        #[cfg(not(target_os="linux"))]
        let built:Vec<String>=Vec::new();
        if unified{
            let python=if cfg!(windows){"python"}else{"python3"};
            let output=Command::new(python).arg("-I").arg(root.join(".kernel/packages/install-package.py"))
                .arg(&stage).arg(id).arg(replace.to_string()).output().map_err(|e|(500,e.to_string()))?;
            if !output.status.success(){return Err((400,String::from_utf8_lossy(&output.stderr).lines().last().unwrap_or("Method conversion failed").to_owned()))}
            return Ok(json!({"folder":format!(".{id}"),"archive":format!("applications/{name}"),"builtPrograms":built}))
        }
        fs::rename(&stage,&destination).map_err(|e| (500,format!("Could not install the application: {e}")))?;
        Ok(json!({"folder":format!("applications/{id}"),"archive":format!("applications/{name}"),"builtPrograms":built}))
    })();
    if result.is_err() {
        let _=fs::remove_dir_all(&stage);
        if exists { fs::rename(&backup,&destination).map_err(|e| (500,format!("Installation failed and the previous application could not be restored from {}: {e}",backup.display())))?; }
    } else if exists { fs::remove_dir_all(&backup).map_err(|e| (500,format!("Installed the application, but could not remove the previous folder {}: {e}",backup.display())))?; }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_github_path_components_are_accepted() {
        assert_eq!(archive_url(&json!({"owner":"gbaswfm2021","repository":"raytracing","tag":"v1.0.0"})).unwrap(), "https://api.github.com/repos/gbaswfm2021/raytracing/zipball/v1.0.0");
        assert!(archive_url(&json!({"owner":"owner","repository":"repo","tag":"release/v1"})).unwrap().ends_with("release%2Fv1"));
        for bad in ["../x", "x/y", "x?evil", "..", ""] { assert!(archive_url(&json!({"owner":"owner","repository":bad,"tag":"v1"})).is_none()); }
    }
    #[cfg(not(windows))]
    #[test]
    fn linux_install_accepts_valid_archive_and_rejects_traversal_and_links() {
        let root=std::env::temp_dir().join(format!("fullmeta-install-test-{}-{}",std::process::id(),SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
        fs::create_dir_all(root.join("applications")).unwrap();let root=root.canonicalize().unwrap();
        let script=r#"import zipfile,sys,stat
p,kind=sys.argv[1:]
with zipfile.ZipFile(p,'w') as z:
 z.writestr('pkg/catalog.json','{"format":"fullmeta-application/1","id":"demo"}')
 if kind=='traversal': z.writestr('pkg/../escape','bad')
 if kind=='link':
  i=zipfile.ZipInfo('pkg/link'); i.create_system=3; i.external_attr=(stat.S_IFLNK|0o777)<<16; z.writestr(i,'target')
"#;
        for kind in ["traversal","link","valid"] {
            let zip=root.join(format!("applications/{kind}.zip"));
            assert!(Command::new("python3").arg("-c").arg(script).arg(&zip).arg(kind).status().unwrap().success());
            let result=install_archive(&root,&json!({"id":"demo","archive":format!("{kind}.zip"),"replace":false}));
            if kind=="valid" {assert!(result.is_ok(),"{result:?}");assert!(root.join("applications/demo/catalog.json").is_file());}
            else {assert!(result.is_err());assert!(!root.join("applications/demo").exists());assert!(!root.join("applications/escape").exists());}
        }
        fs::remove_dir_all(root).unwrap();
    }
    #[cfg(target_os="linux")]
    #[test]
    fn linux_builds_missing_engine_and_preserves_supplied_binary() {
        let base=std::env::var_os("FULLMETA_INSTALL_TEST_ROOT").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
        let root=base.join(format!("fullmeta-build-test-{}-{}",std::process::id(),SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
        fs::create_dir_all(root.join("applications")).unwrap(); let root=root.canonicalize().unwrap();
        let make=r#"import zipfile,sys,json,stat
path,mode=sys.argv[1:]
with zipfile.ZipFile(path,'w') as z:
 def put(p,v): z.writestr('pkg/'+p,v)
 put('catalog.json',json.dumps({'format':'fullmeta-application/1','id':'demo','schema':'applications/demo/demo.schema.json','runtimeBuild':'applications/demo/runtime-build.json'}))
 put('demo.schema.json',json.dumps({'x-fullmeta-runtime':{'externalPrograms':{'engine':{'executable':'bin/engine.exe','pathType':'relative'}}}}))
 put('runtime-build.json',json.dumps({'format':'fullmeta-application-runtime-build/1','buildTargets':[{'manifest':'applications/demo/src/Cargo.toml','binary':'engine'}],'artifacts':{'engine':'engine'}}))
 put('src/Cargo.toml','[package]\nname="engine"\nversion="0.1.0"\nedition="2021"\n')
 put('src/Cargo.lock','version = 4\n\n[[package]]\nname = "engine"\nversion = "0.1.0"\n')
 put('src/src/main.rs','this is invalid rust' if mode=='broken' else 'fn main() { println!("built-engine"); }')
 if mode=='supplied':
  i=zipfile.ZipInfo('pkg/bin/engine');i.create_system=3;i.external_attr=(stat.S_IFREG|0o755)<<16;z.writestr(i,'#!/bin/sh\necho supplied-engine\n')
"#;
        for mode in ["supplied","built","broken"] {
            let archive=root.join(format!("applications/{mode}.zip"));
            assert!(Command::new("python3").arg("-c").arg(make).arg(&archive).arg(mode).status().unwrap().success());
            let result=install_archive(&root,&json!({"id":"demo","archive":format!("{mode}.zip"),"replace":mode!="supplied"}));
            if mode=="broken" {assert!(result.unwrap_err().1.contains("Linux build failed")); assert!(root.join("applications/demo/bin/engine").is_file());continue;}
            let result=result.unwrap();assert_eq!(result["builtPrograms"].as_array().unwrap().len(),if mode=="built"{1}else{0});
            let out=Command::new(root.join("applications/demo/bin/engine")).output().unwrap();
            assert_eq!(String::from_utf8_lossy(&out.stdout).trim(),if mode=="built"{"built-engine"}else{"supplied-engine"});
        }
        fs::remove_dir_all(root).unwrap();
    }
    #[cfg(target_os="linux")]
    #[test]
    fn published_gs_archive_builds_when_provided() {
        let Some(archive)=std::env::var_os("FULLMETA_REAL_GS_ARCHIVE") else {return};
        let base=PathBuf::from(std::env::var_os("FULLMETA_INSTALL_TEST_ROOT").expect("A FullMeta test root is required"));
        let root=base.join(format!("gs-install-test-{}-{}",std::process::id(),SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
        fs::create_dir_all(root.join("applications")).unwrap();let root=root.canonicalize().unwrap();
        fs::copy(archive,root.join("applications/gs.zip")).unwrap();
        let result=install_archive(&root,&json!({"id":"gerchbergsaxton","archive":"gs.zip","replace":false})).unwrap();
        assert_eq!(result["builtPrograms"],json!(["gsEngine"]));
        assert!(root.join("applications/gerchbergsaxton/gs-rust/gs-engine").is_file());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn saves_and_overwrites_archive() {
        let root=std::env::temp_dir().join(format!("fullmeta-archive-test-{}-{}",std::process::id(),SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
        fs::create_dir_all(root.join("applications")).unwrap();
        let root=root.canonicalize().unwrap();
        save_archive(&root,"demo-v1.zip",b"first").unwrap();
        save_archive(&root,"demo-v1.zip",b"second").unwrap();
        assert_eq!(fs::read(root.join("applications/demo-v1.zip")).unwrap(),b"second");
        assert!(save_archive(&root,"../outside.zip",b"bad").is_err());
        fs::remove_dir_all(root).unwrap();
    }
}

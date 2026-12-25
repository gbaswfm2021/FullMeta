//! Checked opt-in native boundaries. Legacy registered APIs keep their transport.
use fullmeta_operation_contracts as authority;
use serde_json::{json, Value};
use std::{collections::HashMap, fs, io::Read, path::Path, process::{Command, Stdio}, sync::{Mutex, OnceLock}, thread, time::{Duration, Instant}};

#[derive(Clone)]
pub struct BoundOperation {pub id:String,pub identity:Value,pub declaration:Value,registry:authority::Registry}

/// Load the selected application's registry beside its interpreting schema.
pub fn load_registry(schema_path:&Path,schema:&Value)->Result<Option<authority::Registry>,String>{
    let Some(name)=schema.pointer("/x-fullmeta-runtime/operationRegistry") else{return Ok(None)};
    let name=name.as_str().filter(|name|name.ends_with(".json")&&!name.starts_with('.')&&name.bytes().all(|byte|byte.is_ascii_alphanumeric()||b"_.-".contains(&byte)))
        .ok_or("The operation registry must be a sibling JSON filename.")?;
    let directory=schema_path.parent().ok_or("The model schema has no parent directory.")?;
    let package=crate::packages::resources(schema_path);
    let directory=if schema_path.extension().is_some_and(|v|v=="method"){if !fs::symlink_metadata(&package).is_ok_and(|m|m.is_dir()){return Err("Invalid method folder".into())}package.as_path()}else{directory};
    let directory=fs::canonicalize(directory).map_err(|error|format!("Could not resolve the schema directory: {error}"))?;
    let path=fs::canonicalize(directory.join(name)).map_err(|error|format!("Could not load the application operation registry: {error}"))?;
    if path.parent()!=Some(directory.as_path()){return Err("The operation registry must remain beside the model schema.".into())}
    let metadata=fs::metadata(&path).map_err(|error|error.to_string())?;
    if !metadata.is_file()||metadata.len()>4*1024*1024{return Err("The operation registry must be a regular file of at most 4 MiB.".into())}
    let bytes=fs::read(&path).map_err(|error|error.to_string())?;
    authority::Registry::from_bytes(&bytes).map(Some)
}
pub fn error(code:&str,message:impl Into<String>,stage:&str)->Value {
    let message=message.into();json!({"error":message,"diagnostics":[{"code":code,"message":message,"path":null,"stage":stage}]})
}
fn diagnostics(errors:impl serde::Serialize)->Value {
    let values=serde_json::to_value(errors).unwrap_or_else(|_|json!([]));
    json!({"error":values.get(0).and_then(|v|v.get("message")).and_then(Value::as_str).unwrap_or("The native operation contract failed."),"diagnostics":values})
}
pub fn normalize(contract:&Value,registry:Option<&authority::Registry>)->Result<(Value,Option<BoundOperation>),Value> {
    let Some(binding)=contract.get("operationContract") else{return Ok((contract.clone(),None))};
    if contract.get("schemaOperation").is_some(){return Err(error("OPERATION_BINDING_CONFLICT","A native operation cannot also select a storage schemaOperation.","binding"))}
    let registry=registry.ok_or_else(||error("OPERATION_REGISTRY_MISSING","The method has not declared an operation registry.","binding"))?;
    let identity=registry.resolve_binding(binding).map_err(|value|diagnostics(vec![value]))?;
    let declaration=registry.descriptor(&identity.id).map_err(|value|diagnostics(vec![value]))?.clone();
    let mut normalized=contract.clone();
    let object=normalized.as_object_mut().ok_or_else(||error("OPERATION_BINDING_INVALID","An operation API must be an object.","binding"))?;
    let external=object.entry("externalProgram").or_insert_with(||json!({})).as_object_mut().ok_or_else(||error("OPERATION_BINDING_INVALID","externalProgram must be an object.","binding"))?;
    if !external.get("registryId").and_then(Value::as_str).is_some_and(|v|!v.is_empty()){return Err(error("OPERATION_BINDING_INVALID","An operation API needs its registered program ID.","binding"))}
    for key in ["entry","protocol"] {
        if external.get(key).is_some_and(|value|Some(value)!=declaration.get(key)){return Err(error("OPERATION_BINDING_CONFLICT",format!("The declared {key} conflicts with its operation contract."),"binding"))}
        external.insert(key.into(),declaration[key].clone());
    }
    if object.get("method").is_some_and(|value|value!= "POST"){return Err(error("OPERATION_BINDING_CONFLICT","Native JSON operations require POST.","binding"))}
    object.insert("method".into(),json!("POST"));
    object.entry("handler").or_insert_with(||json!(identity.id));
    object.entry("input").or_insert_with(||json!({"contentType":"application/json","fields":[]}));
    object.entry("output").or_insert_with(||json!({"contentType":if declaration["protocol"]=="ndjson-stdio"{"application/x-ndjson"}else{"application/json"},"fields":[]}));
    let expected_output=if declaration["protocol"]=="ndjson-stdio"{"application/x-ndjson"}else{"application/json"};
    if normalized.pointer("/input/contentType").and_then(Value::as_str)!=Some("application/json")||normalized.pointer("/output/contentType").and_then(Value::as_str)!=Some(expected_output){return Err(error("OPERATION_BINDING_CONFLICT","The operation content types conflict with its native transport.","binding"))}
    let bound=BoundOperation{id:identity.id.clone(),identity:identity.as_json(),declaration,registry:registry.clone()};
    normalized["operationContract"]=bound.identity.clone();Ok((normalized,Some(bound)))
}
impl BoundOperation {
    pub fn input(&self,value:&Value)->Result<(),Value>{self.registry.validate_input(&self.id,value).map_err(diagnostics)}
    pub fn result(&self,value:&Value)->Result<(),Value>{self.registry.validate_result(&self.id,value).map_err(diagnostics)}
    pub fn event(&self,value:&Value)->Result<(),Value>{self.registry.validate_event(&self.id,value).map_err(diagnostics)}
    pub fn terminal(&self,value:&Value)->Option<bool>{
        let terminal=self.declaration.get("terminal")?;
        let kind=value.get(terminal["discriminator"].as_str()?)?.as_str()?;
        if terminal["success"].as_array()?.iter().any(|v|v==kind){Some(true)}else if terminal["failure"].as_array()?.iter().any(|v|v==kind){Some(false)}else{None}
    }
    pub fn artifacts(&self,value:&Value,cwd:&Path,location:&str)->Result<(),Value>{
        let Some(specification)=self.declaration.get("artifacts").filter(|spec|spec["location"]==location) else{return Ok(())};
        if specification.get("eventType").and_then(Value::as_str).is_some_and(|kind|value["type"]!=kind){return Ok(())}
        let mut paths=Vec::new();
        if let Some(pointers)=specification.get("paths").and_then(Value::as_array){for pointer in pointers {let pointer=pointer.as_str().ok_or_else(||error("ARTIFACT_CONTRACT_INVALID","An artifact pointer is invalid.","artifacts"))?;paths.push(value.pointer(pointer).and_then(Value::as_str).ok_or_else(||error("ARTIFACT_MISSING",format!("The native result has no artifact at {pointer}."),"artifacts"))?.to_string());}}
        if let Some(pointer)=specification.get("pathsPointer").and_then(Value::as_str){let values=value.pointer(pointer).and_then(Value::as_array).filter(|v|!v.is_empty()).ok_or_else(||error("ARTIFACT_MISSING","The completion has no required output-file list.","artifacts"))?;for item in values {paths.push(item.as_str().filter(|v|!v.is_empty()).ok_or_else(||error("ARTIFACT_INVALID","An artifact path is invalid.","artifacts"))?.to_string());}}
        let mut seen=std::collections::HashSet::new();
        for relative in &paths {if !seen.insert(relative){return Err(error("ARTIFACT_INVALID","An artifact path is repeated.","artifacts"))}let (_,bytes)=super::checked_output_file(cwd,relative).map_err(|message|error("ARTIFACT_INVALID",message,"artifacts"))?;let allow_empty=specification.get("allowEmptySuffixes").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).any(|suffix|relative.replace('\\',"/").ends_with(suffix));let minimum=if allow_empty{0}else{specification["minimumBytes"].as_u64().unwrap_or(1)};if bytes<minimum{return Err(error("ARTIFACT_INCOMPLETE",format!("Artifact {relative:?} is shorter than required."),"artifacts"))}}
        for suffix in specification.get("requiredSuffixes").and_then(Value::as_array).into_iter().flatten(){if let Some(suffix)=suffix.as_str(){if !paths.iter().any(|p|p.replace('\\',"/").ends_with(suffix)){return Err(error("ARTIFACT_MISSING",format!("The completion lacks required artifact {suffix:?}."),"artifacts"))}}}
        Ok(())
    }
    pub fn verify_program(&self,executable:&Path,cwd:&Path)->Result<(),Value>{
        static CACHE:OnceLock<Mutex<HashMap<String,Value>>>=OnceLock::new();
        let metadata=fs::metadata(executable).map_err(|e|error("OPERATION_PROGRAM_UNAVAILABLE",e.to_string(),"capabilities"))?;
        let key=format!("{}:{:?}:{}",executable.display(),metadata.modified().ok(),metadata.len());
        let cache=CACHE.get_or_init(||Mutex::new(HashMap::new()));
        let cached=cache.lock().map_err(|_|error("OPERATION_PROGRAM_UNAVAILABLE","Capability cache is unavailable.","capabilities"))?.get(&key).cloned();
        let description=if let Some(value)=cached{value}else{
            let mut command=Command::new(executable);command.arg("--describe-operations").current_dir(cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
            #[cfg(windows)]{use std::os::windows::process::CommandExt;command.creation_flags(0x08000000);}
            let mut child=command.spawn().map_err(|e|error("OPERATION_PROGRAM_UNAVAILABLE",e.to_string(),"capabilities"))?;
            let stdout=child.stdout.take();let reader=thread::spawn(move||{let mut bytes=Vec::new();if let Some(output)=stdout{output.take(1024*1024+1).read_to_end(&mut bytes).map_err(|e|e.to_string())?;}Ok::<_,String>(bytes)});
            let start=Instant::now();let status=loop{match child.try_wait(){Ok(Some(status))=>break Ok(status),Ok(None) if start.elapsed()<Duration::from_secs(5)=>thread::sleep(Duration::from_millis(10)),Ok(None)=>{super::terminate_command_tree(&mut child);break Err("Native capability discovery timed out.".to_string())},Err(e)=>{super::terminate_command_tree(&mut child);break Err(e.to_string())}}};
            let bytes=reader.join().map_err(|_|error("OPERATION_PROGRAM_UNAVAILABLE","Capability reader failed.","capabilities"))?.map_err(|e|error("OPERATION_PROGRAM_UNAVAILABLE",e,"capabilities"))?;
            let status=status.map_err(|e|error("OPERATION_PROGRAM_UNAVAILABLE",e,"capabilities"))?;
            if !status.success()||bytes.len()>1024*1024{return Err(error("OPERATION_PROGRAM_INCOMPATIBLE","The native program did not provide a bounded successful operation description.","capabilities"))}
            let value:Value=serde_json::from_slice(&bytes).map_err(|e|error("OPERATION_PROGRAM_INCOMPATIBLE",e.to_string(),"capabilities"))?;
            cache.lock().map_err(|_|error("OPERATION_PROGRAM_UNAVAILABLE","Capability cache is unavailable.","capabilities"))?.insert(key,value.clone());value
        };
        let program=&self.declaration["program"];
        let supported=description["program"]==*program||description.get("programs").and_then(Value::as_array).is_some_and(|programs|programs.contains(program));
        if description["digest"]!=self.identity["digest"]||!supported||description.pointer(&format!("/operations/{}/identity",self.id))!=Some(&self.identity){return Err(error("OPERATION_PROGRAM_INCOMPATIBLE","The native executable and Kernel operation contracts differ. Rebuild the matching program.","capabilities"))}Ok(())
    }
}

#[derive(Default)]pub struct StreamState {pub terminal:Option<bool>,pub pending_success:Option<Value>}
impl StreamState {
    pub fn accept(&mut self,operation:&BoundOperation,event:&Value)->Result<(),Value>{
        if self.terminal.is_some(){return Err(error("OPERATION_EVENT_AFTER_TERMINAL","The program emitted an event after its terminal event.","events"))}
        operation.event(event)?;self.terminal=operation.terminal(event);if self.terminal==Some(true){self.pending_success=Some(event.clone());}Ok(())
    }
    pub fn require_terminal(&self)->Result<(),Value>{if self.terminal.is_none(){Err(error("OPERATION_TERMINAL_MISSING","The program exited without its required terminal event.","events"))}else{Ok(())}}
}

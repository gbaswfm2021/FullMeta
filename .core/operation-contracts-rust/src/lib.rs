//! Method-neutral checking for native operation boundaries.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::OnceLock;
mod sha256;
mod registry;
#[cfg(any(target_os = "windows", target_os = "linux"))]
mod native_abi;
pub use registry::Registry;
pub const FORMAT: &str = "fullmeta-native-operations/1";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct ContractIdentity { pub id: String, pub version: u64, pub digest: String }
impl ContractIdentity { pub fn as_json(&self) -> Value { json!({"id":self.id,"version":self.version,"digest":self.digest}) } }

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Diagnostic {
    pub code: String, pub message: String, pub path: Option<String>, pub stage: String,
    #[serde(rename="operationId", skip_serializing_if="Option::is_none")] pub operation_id: Option<String>,
    #[serde(rename="runId", skip_serializing_if="Option::is_none")] pub run_id: Option<String>,
}
impl Diagnostic {
    pub fn new(code: &str, message: impl Into<String>, path: Option<String>, stage: &str) -> Self { Self { code: code.into(), message: message.into(), path, stage: stage.into(), operation_id: std::env::var("FULLMETA_OPERATION_ID").ok(), run_id: None } }
}
impl std::fmt::Display for Diagnostic { fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result { write!(f,"{}: {}",self.code,self.message) } }
impl std::error::Error for Diagnostic {}
static DEFAULT_REGISTRY: OnceLock<Registry> = OnceLock::new();
pub fn install_default_registry(bytes: &[u8]) -> Result<(), String> {
    let registry = Registry::from_bytes(bytes)?;
    let digest = registry.contract_digest().to_owned();
    let existing = DEFAULT_REGISTRY.get_or_init(|| registry);
    if existing.contract_digest() == digest { Ok(()) } else { Err("A different operation registry is already installed.".into()) }
}
fn default_registry() -> &'static Registry { DEFAULT_REGISTRY.get().expect("method operation registry is not installed") }
pub fn document() -> &'static Value { default_registry().document() }
pub fn contract_digest() -> &'static str { default_registry().contract_digest() }
pub fn digest(bytes: &[u8]) -> String { sha256::hex_digest(bytes) }
pub fn descriptor(id: &str) -> Result<&'static Value, Diagnostic> { default_registry().descriptor(id) }
pub fn resolve_binding(binding: &Value) -> Result<ContractIdentity, Diagnostic> {
    default_registry().resolve_binding(binding)
}
pub fn describe(program: Option<&str>) -> Value {
    default_registry().describe(program)
}

// The existing validator reports familiar $.field[index] locations. Boundary
// names are fixed by this authority; opaque model contents are never traversed.
fn error_path(message: &str) -> Option<String> {
    let (location,_) = message.split_once(": ")?;
    if location=="$" { return Some(String::new()); }
    let mut remaining=location.strip_prefix('$')?; let mut parts=Vec::new();
    while !remaining.is_empty() {
        if let Some(tail)=remaining.strip_prefix('.') { let end=tail.find(['.','[']).unwrap_or(tail.len()); if end==0{return None;} parts.push(tail[..end].replace('~',"~0").replace('/',"~1")); remaining=&tail[end..]; }
        else if let Some(tail)=remaining.strip_prefix('[') { let end=tail.find(']')?; if !tail[..end].bytes().all(|byte|byte.is_ascii_digit()){return None;} parts.push(tail[..end].into()); remaining=&tail[end+1..]; }
        else { return None; }
    }
    Some(format!("/{}",parts.join("/")))
}
pub fn validate_input(id: &str,value: &Value)->Result<(),Vec<Diagnostic>> { default_registry().validate_input(id,value) }
pub fn validate_result(id: &str,value: &Value)->Result<(),Vec<Diagnostic>> { default_registry().validate_result(id,value) }
pub fn validate_event(id: &str,value: &Value)->Result<(),Vec<Diagnostic>> { default_registry().validate_event(id,value) }
pub fn binding_from_environment(program: &str, entry: &str) -> Result<Option<ContractIdentity>, Diagnostic> {
    let Some(raw)=std::env::var_os("FULLMETA_OPERATION_CONTRACT") else{return Ok(None)};
    let binding:Value=serde_json::from_str(&raw.to_string_lossy()).map_err(|error|Diagnostic::new("OPERATION_CONTRACT_INVALID",format!("Invalid operation contract environment JSON: {error}"),None,"contract"))?;
    let identity=resolve_binding(&binding)?; let declaration=descriptor(&identity.id)?;
    if declaration["program"].as_str()!=Some(program)||declaration["entry"].as_str()!=Some(entry){return Err(Diagnostic::new("OPERATION_CONTRACT_BINDING_MISMATCH","The selected operation contract does not match this native program entry.",None,"contract"));}
    Ok(Some(identity))
}
pub fn error_response(issues: &[Diagnostic]) -> Value { json!({"error":issues.first().map(|issue|issue.message.as_str()).unwrap_or("Native operation failed."),"diagnostics":issues}) }
pub fn error_event(issues:&[Diagnostic])->Value { let mut value=error_response(issues);value["type"]=json!("error");value["state"]=json!("error");value["message"]=value["error"].clone();value }

#[cfg(test)] mod tests {
    use super::*;
    #[test] fn hashes_are_stable() { assert_eq!(digest(b"abc"),"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"); }
}

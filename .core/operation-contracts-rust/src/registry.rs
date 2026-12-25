//! Application-supplied native operation descriptors.
//!
//! A registry is scoped to an application and retains the identity of the
//! exact bytes used by the executable and host. It contains no built-in
//! application operations.
use crate::{ContractIdentity, Diagnostic, FORMAT, digest};
use serde_json::{Value, json};

#[derive(Clone, Debug)]
pub struct Registry {
    document: Value,
    digest: String,
}

impl Registry {
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        let document: Value = serde_json::from_slice(bytes)
            .map_err(|error| format!("Invalid operation registry JSON: {error}"))?;
        if document.get("format").and_then(Value::as_str) != Some(FORMAT)
            || !document.get("operations").is_some_and(Value::is_object)
            || !document.get("$defs").is_some_and(Value::is_object)
        {
            return Err("Invalid native operation registry format or declarations.".into());
        }
        for (id, operation) in document["operations"].as_object().expect("checked operations") {
            let valid_name = id.bytes().next().is_some_and(|byte| byte.is_ascii_alphabetic()) && id.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"_.-".contains(&byte));
            if !valid_name || !operation.is_object()
                || operation.get("version").and_then(Value::as_u64).is_none_or(|version| version == 0)
                || ["program", "entry"].iter().any(|key| operation.get(*key).and_then(Value::as_str).is_none_or(str::is_empty))
                || !matches!(operation.get("protocol").and_then(Value::as_str), Some("json-stdio" | "ndjson-stdio"))
                || !operation.get("inputSchema").is_some_and(|value| value.is_object() || value.is_boolean())
            {
                return Err(format!("Invalid native operation declaration {id:?}."));
            }
        }
        Ok(Self { document, digest: digest(bytes) })
    }

    pub fn document(&self) -> &Value { &self.document }
    pub fn contract_digest(&self) -> &str { &self.digest }

    pub fn descriptor(&self, id: &str) -> Result<&Value, Diagnostic> {
        self.document["operations"].get(id).ok_or_else(|| Diagnostic::new(
            "OPERATION_CONTRACT_UNKNOWN", format!("Unknown native operation contract {id:?}."),
            Some("/operationContract/id".into()), "contract"))
    }

    pub fn resolve_binding(&self, binding: &Value) -> Result<ContractIdentity, Diagnostic> {
        let invalid = |message| Diagnostic::new("OPERATION_CONTRACT_INVALID", message,
            Some("/operationContract".into()), "contract");
        let object = binding.as_object().ok_or_else(|| invalid("An operation contract binding must be an object."))?;
        if object.keys().any(|key| !matches!(key.as_str(), "id" | "version" | "digest")) {
            return Err(invalid("Operation contract bindings allow only id, version and optional digest."));
        }
        let id = binding.get("id").and_then(Value::as_str).ok_or_else(|| invalid("An operation contract binding needs its ID."))?;
        let version = binding.get("version").and_then(Value::as_u64).ok_or_else(|| invalid("An operation contract binding needs an unsigned version."))?;
        let declaration = self.descriptor(id)?;
        if declaration.get("version").and_then(Value::as_u64) != Some(version) {
            return Err(Diagnostic::new("OPERATION_CONTRACT_VERSION_MISMATCH", format!("Unsupported version {version} for {id}."), Some("/operationContract/version".into()), "contract"));
        }
        if binding.get("digest").is_some_and(|value| value.as_str() != Some(self.contract_digest())) {
            return Err(Diagnostic::new("OPERATION_CONTRACT_DIGEST_MISMATCH", "The selected native contract digest is stale or unsupported.", Some("/operationContract/digest".into()), "contract"));
        }
        Ok(ContractIdentity { id: id.into(), version, digest: self.digest.clone() })
    }

    pub fn describe(&self, program: Option<&str>) -> Value {
        let operations = self.document["operations"].as_object().expect("checked operations")
            .iter().filter(|(_, value)| program.is_none_or(|program| value["program"].as_str() == Some(program)))
            .map(|(id, value)| {
                let mut declaration = value.clone();
                declaration["identity"] = json!({"id":id,"version":value["version"],"digest":self.digest});
                (id.clone(), declaration)
            }).collect::<serde_json::Map<_, _>>();
        json!({"format":FORMAT,"program":program,"digest":self.digest,"operations":operations,"$defs":self.document["$defs"]})
    }

    fn validate(&self, id: &str, key: &str, value: &Value, code: &str, stage: &str) -> Result<(), Vec<Diagnostic>> {
        let declaration = self.descriptor(id).map_err(|issue| vec![issue])?;
        let schema = declaration.get(key).ok_or_else(|| vec![Diagnostic::new("OPERATION_CONTRACT_SHAPE_UNAVAILABLE", format!("{id} does not declare {key}."), None, "contract")])?;
        let issues = fullmeta_model::schema::validate_with_root(value, schema, &self.document)
            .into_iter().map(|message| Diagnostic::new(code, message.clone(), crate::error_path(&message), stage)).collect::<Vec<_>>();
        if issues.is_empty() { Ok(()) } else { Err(issues) }
    }

    pub fn validate_input(&self, id: &str, value: &Value) -> Result<(), Vec<Diagnostic>> { self.validate(id, "inputSchema", value, "OPERATION_INPUT_INVALID", "input") }
    pub fn validate_result(&self, id: &str, value: &Value) -> Result<(), Vec<Diagnostic>> { self.validate(id, "resultSchema", value, "OPERATION_RESULT_INVALID", "result") }
    pub fn validate_event(&self, id: &str, value: &Value) -> Result<(), Vec<Diagnostic>> { self.validate(id, "eventSchema", value, "OPERATION_EVENT_INVALID", "event") }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn registries_are_independent_and_validate_their_own_input() {
        let first = Registry::from_bytes(br##"{"format":"fullmeta-native-operations/1","operations":{"alpha.run":{"version":1,"program":"alpha","entry":"--run","protocol":"json-stdio","inputSchema":{"$ref":"#/$defs/input"}}},"$defs":{"input":{"type":"object","required":["value"]}}}"##).unwrap();
        let second = Registry::from_bytes(br##"{"format":"fullmeta-native-operations/1","operations":{"beta.run":{"version":1,"program":"beta","entry":"--run","protocol":"json-stdio","inputSchema":{"type":"object"}}},"$defs":{}}"##).unwrap();
        let identity = first.resolve_binding(&json!({"id":"alpha.run","version":1})).unwrap();
        assert_ne!(first.contract_digest(), second.contract_digest());
        assert!(second.resolve_binding(&json!({"id":"alpha.run","version":1})).is_err());
        assert!(first.resolve_binding(&json!({"id":"alpha.run","version":1,"digest":second.contract_digest()})).is_err());
        assert_eq!(identity.digest, first.contract_digest());
        assert!(first.validate_input("alpha.run", &json!({"value":7})).is_ok());
        assert!(first.validate_input("alpha.run", &json!({})).is_err());
        assert!(first.describe(Some("alpha"))["operations"].get("alpha.run").is_some());
    }
}

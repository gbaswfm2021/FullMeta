//! Materialize source-only programs when creating a native schema context.
//! Only the same three trusted modules used by the browser are embedded. The
//! interpreter has no module loader, file access, or host callbacks for schema data.
use rquickjs_core::{CatchResultExt, Context, Module, Runtime};
use serde_json::{Map, Value};
use std::time::{Duration, Instant};

const SOURCE_FORMAT: &str = "fullmeta-declarative-rules/2";
const CONTRACT: &str = include_str!("../../validation/program-contract.js");
const CONDITIONS: &str =
    include_str!("../../validation/condition-equivalence.js");
const COMPILER: &str = include_str!("../../validation/declarative-rules.js");

fn run(input: String) -> Result<Map<String, Value>, String> {
    let runtime = Runtime::new().map_err(|e| e.to_string())?;
    runtime.set_memory_limit(128 * 1024 * 1024);
    runtime.set_max_stack_size(1024 * 1024);
    let started = Instant::now();
    runtime.set_interrupt_handler(Some(Box::new(move || {
        started.elapsed() > Duration::from_secs(10)
    })));
    let context = Context::full(&runtime).map_err(|e| e.to_string())?;
    let output = context.with(|ctx| {
        let execute = || -> rquickjs_core::Result<String> {
            // JSON schemas contain only JSON values. QuickJS lacks the browser's structuredClone.
            ctx.eval::<(),_>("globalThis.structuredClone = x => x === undefined ? x : JSON.parse(JSON.stringify(x));")?;
            ctx.globals().set("inputData", input)?;
            Module::declare(ctx.clone(), "program-contract.js", CONTRACT)?;
            Module::declare(ctx.clone(), "condition-equivalence.js", CONDITIONS)?;
            Module::declare(ctx.clone(), "declarative-rules.js", COMPILER)?;
            Module::evaluate(ctx.clone(), "compile.js", r#"
                import { withRuntimeRules } from './declarative-rules.js';
                globalThis.resultData = JSON.stringify(withRuntimeRules(JSON.parse(globalThis.inputData)));
            "#)?.finish::<()>()?;
            ctx.globals().get("resultData")
        };
        execute().catch(&ctx).map_err(|e| format!("Failed to compile validation requirements: {e}"))
    })?;
    serde_json::from_str(&output).map_err(|e| format!("Invalid validation compiler output: {e}"))
}

pub(crate) fn prepare(schema: &mut Value) -> Result<(), String> {
    let Some(fields) = schema.as_object_mut() else {
        return Ok(());
    };
    let sources: Map<String, Value> = fields
        .iter()
        .filter(|(key, program)| {
            (*key == "x-fullmeta-rules"
                || (key.starts_with("x-fullmeta-") && key.ends_with("Validation")))
                && program
                    .pointer("/declarative/format")
                    .and_then(Value::as_str)
                    == Some(SOURCE_FORMAT)
        })
        .map(|(key, program)| {
            (
                key.clone(),
                serde_json::json!({"declarative":program["declarative"]}),
            )
        })
        .collect();
    if sources.is_empty() {
        return Ok(());
    }
    let mut compiled = run(serde_json::to_string(&sources).map_err(|e| e.to_string())?)?;
    for key in sources.keys() {
        // Return the existing executable v1 representation in memory. A later
        // context may include separately compiled layers and must not compile twice.
        let mut output = compiled
            .remove(key)
            .filter(|result| result["rules"].is_array() && result["declarative"]["obligations"].is_array())
            .ok_or_else(|| format!("No executable rules produced for {key}."))?;
        let program = fields.get_mut(key).unwrap();
        program["rules"] = output["rules"].take();
        program["declarative"] = output["declarative"].take();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn compact_requirements_expand_at_the_native_boundary() {
        let key = "x-fullmeta-importValidation";
        let mut schema = json!({(key): {"declarative":{"format":SOURCE_FORMAT,
            "obligations":[{"id":"need_item","name":"Check item","scope":"/items/*",
            "constraint":{"type":"required","subject":{"field":"/name"}},
            "diagnostic":{"message":"Enter a name."}}]}}});
        prepare(&mut schema).unwrap();
        let item = &schema[key]["declarative"]["obligations"][0];
        assert_eq!(item["stage"], "import");
        assert_eq!(item["scope"], json!({"path":"/items/*","source":"root","nested":[]}));
        assert_eq!(schema[key]["rules"].as_array().unwrap().len(), 1);
        let before = schema.clone();
        prepare(&mut schema).unwrap();
        assert_eq!(schema, before);
    }

    #[test]
    fn native_compilation_respects_the_source_and_leaves_legacy_programs_intact() {
        let mut schema = json!({
            "x-fullmeta-rules":{"maximumErrors":5,"declarative":{"format":SOURCE_FORMAT,"obligations":[]},
                "rules":[{"assert":false}]},
            "x-fullmeta-otherValidation":{"maximumErrors":2,"rules":[{"legacy":true}]}
        });
        let legacy = schema["x-fullmeta-otherValidation"].clone();
        prepare(&mut schema).unwrap();
        assert_eq!(schema["x-fullmeta-rules"]["rules"], json!([]));
        assert_eq!(schema["x-fullmeta-otherValidation"], legacy);
        schema["x-fullmeta-rules"]["declarative"]["format"] = Value::from(SOURCE_FORMAT);
        schema["x-fullmeta-rules"]["declarative"]["obligations"] = json!([{}]);
        assert!(prepare(&mut schema).is_err());
    }
}

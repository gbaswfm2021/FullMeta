//! Application-neutral expression policy binding.
//!
//! Policies are explicit JSON values, optionally selected by the generic rule
//! graph from caller-supplied schema/context. No application paths are assumed.
use serde_json::{Map, Value};

type Checked<T> = Result<T,String>;

pub fn bind_policy(model:&Value,schema:&Value,context:&Value,declaration:&Value)->Checked<Value> {
    crate::rules_graph::evaluate(model,schema,context,&Map::new(),declaration)
}

//! Isolated quantity test using the actual model_expression and core DLL.
//! The schema context is a minimal test stand-in with the real evaluation policy.
mod model_schema {
    use serde_json::{Value, json};
    use std::sync::OnceLock;
    pub struct SchemaContext;
    impl SchemaContext {
        pub fn bind_policy(
            &self,
            _: &Value,
            _: &Value,
            declaration: &Value,
        ) -> Result<Value, String> {
            declaration
                .get("literal")
                .cloned()
                .ok_or("Test policy missing".into())
        }
    }
    pub fn context() -> Result<&'static SchemaContext, String> {
        Ok(&SchemaContext)
    }
    pub fn root() -> Result<&'static Value, String> {
        static ROOT: OnceLock<Value> = OnceLock::new();
        Ok(ROOT.get_or_init(|| {let real=json!({
            "allowDimensionlessZeroAddition":false,"allowedFunctions":["abs","sqrt","pow","min","max"],
            "builtinSymbols":["pi","e"],"dimensionTolerance":1e-10,
            "requireFiniteIntermediates":true,"signZeroMode":"signedOne"});
            let mut complex=real.clone();
            complex["imaginarySymbol"]=json!("i");
            json!({"x-fullmeta-expressionRuntime":{"real":{"literal":real},"complex":{"literal":complex}}})
        }))
    }
    pub fn engine_capabilities() -> Result<Value, String> {
        Ok(json!({}))
    }
    pub fn reserved_symbols_for_model(_: &Value) -> Result<Vec<String>, String> {
        Ok(vec![])
    }
    pub struct FieldVariable {
        pub role: String,
        pub unit: String,
    }
    pub fn field_variables_for_model(_: &Value, _: bool) -> Result<Vec<FieldVariable>, String> {
        Ok(vec![])
    }
}
#[path = "../src/quadrature.rs"] mod quadrature;
include!("../src/simplex_rules.rs");
#[path = "../src/contact_quantity_input.rs"]
mod contact_quantity_input;
#[path = "../src/finite_strain_tetra.rs"]
mod finite_strain_tetra;
#[path = "../src/model_expression.rs"]
mod model_expression;
#[path = "../src/simplex.rs"]
mod simplex;
#[path = "../src/simplex_topology.rs"]
mod simplex_topology;
mod nonlinear_step {
    use std::collections::BTreeMap;
    pub(crate) struct Sample {
        pub(crate) residual: Vec<f64>,
        pub(crate) jacobian: Vec<BTreeMap<usize, f64>>,
    }
}
#[path = "../src/contact_input.rs"]
mod contact_input;
#[path = "../src/finite_strain_assembly.rs"]
mod finite_strain_assembly;
#[path = "../src/finite_strain_contact.rs"]
mod finite_strain_contact;
#[path = "../src/finite_strain_residual.rs"]
mod finite_strain_residual;
#[path = "../src/model_bindings.rs"]
mod model_bindings;
#[path = "../src/rigid_sphere_contact.rs"]
mod rigid_sphere_contact;
#[path = "../src/rigid_sphere_contact_assembly.rs"]
mod rigid_sphere_contact_assembly;

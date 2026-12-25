//! Opt-in complex value-trace forms on exterior P1 edges.
use super::CoefficientInputs;
use crate::C;
use crate::boundary_form::{BoundaryFormPlan, CoupledBoundaryForm};
use crate::boundary_input::{Number, Quantity, Sampling};
use crate::coefficient_expr::CoefficientExpressions;
use crate::model_bindings::BoundSelection;
use crate::model_expression::{self, Scalar};
use crate::quadrature::IntegrationMeasure;
use crate::simplex_topology::{self, SimplexTopology};
use crate::transient_mesh::HarmonicNodalSystem;
use crate::transient_plan::TransientPlan;
use crate::transient_step::TransientOperators;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

struct MatrixTerm {
    test: usize,
    trial: usize,
    form: CoupledBoundaryForm,
    coefficient: String,
}

struct Law {
    inputs: HashMap<String, Quantity>,
    coefficients: CoefficientExpressions,
    matrix: Vec<MatrixTerm>,
    loads: Vec<(usize, BoundaryFormPlan)>,
}

fn string<'a>(value: &'a Value, key: &str) -> Result<&'a str, String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("Mixed harmonic boundary needs a nonempty {key}."))
}

fn terms<'a>(value: &'a Value, key: &str) -> Result<&'a [Value], String> {
    value.get(key).map_or(Ok(&[]), |rows| {
        rows.as_array()
            .map(Vec::as_slice)
            .ok_or_else(|| format!("Mixed harmonic boundary {key} must be an array."))
    })
}

impl Law {
    fn compile(
        config: &Value,
        row: &Value,
        plan: &TransientPlan,
        symbols: &HashMap<String, C>,
    ) -> Result<Self, String> {
        let field = |name| {
            plan.fields
                .iter()
                .position(|field| field.id == name)
                .ok_or_else(|| format!("Mixed harmonic boundary field {name:?} is undeclared."))
        };
        let mut inputs = HashMap::new();
        if let Some(declared) = config.get("inputs") {
            let declared = declared
                .as_object()
                .ok_or("Mixed harmonic boundary inputs must be an object.")?;
            for (name, entry) in declared {
                if name.is_empty() || symbols.contains_key(name) {
                    return Err(format!(
                        "Mixed harmonic boundary input {name:?} conflicts with a coefficient symbol."
                    ));
                }
                let path = string(entry, "path")?;
                if !path.starts_with('/') {
                    return Err("Mixed harmonic boundary input path must be a JSON pointer.".into());
                }
                let value = row
                    .pointer(path)
                    .ok_or_else(|| format!("Missing boundary quantity at {path}."))?;
                inputs.insert(
                    name.clone(),
                    Quantity::compile(
                        value,
                        string(entry, "unit")?,
                        Number::Complex,
                        Sampling::Point,
                        path,
                    )?,
                );
            }
        }
        let declared = config
            .get("coefficients")
            .ok_or("Mixed harmonic natural boundary coefficients are required.")?;
        let coefficients = CoefficientExpressions::from_json(declared)?;
        let coefficient = |term| {
            let name = string(term, "coefficient")?;
            if !coefficients.declares(name) {
                return Err(format!(
                    "Mixed harmonic boundary coefficient {name:?} is undeclared."
                ));
            }
            Ok(name.to_owned())
        };
        let mut matrix = Vec::new();
        for item in terms(config, "matrixTerms")? {
            let test = field(string(item, "testField")?)?;
            let trial = field(string(item, "trialField")?)?;
            let form = CoupledBoundaryForm::from_json(&json!({
                "dimension": plan.dimension,
                "testComponents": plan.fields[test].components, "trialComponents": plan.fields[trial].components,
                "test": string(item, "test")?, "trial": string(item, "trial")?,
            }))?;
            matrix.push(MatrixTerm {
                test,
                trial,
                form,
                coefficient: coefficient(item)?,
            });
        }
        let mut loads = Vec::new();
        for item in terms(config, "loadTerms")? {
            let test = field(string(item, "testField")?)?;
            let source = string(item, "source")?;
            if !inputs.contains_key(source) {
                return Err(format!(
                    "Mixed harmonic boundary source {source:?} is undeclared."
                ));
            }
            let form = BoundaryFormPlan::from_json(&json!({
                "dimension": plan.dimension, "fieldComponents": plan.fields[test].components,
                "coefficients": declared,
                "loadTerms": [{"test":string(item, "test")?, "source":source, "sourceTrace":"value", "coefficient":coefficient(item)?}],
            }))?;
            loads.push((test, form));
        }
        if matrix.is_empty() && loads.is_empty() {
            return Err("Mixed harmonic natural boundary needs a matrix or load term.".into());
        }
        Ok(Self {
            inputs,
            coefficients,
            matrix,
            loads,
        })
    }
}

struct Basis {
    dofs: Vec<usize>,
    values: Vec<Vec<f64>>,
}

impl Basis {
    fn new(vertices: [usize; 2], shape: [f64; 2], components: usize) -> Self {
        let mut dofs = Vec::new();
        let mut values = Vec::new();
        for (node, shape) in vertices.into_iter().zip(shape) {
            for component in 0..components {
                dofs.push(node * components + component);
                let mut value = vec![0.; components];
                value[component] = shape;
                values.push(value);
            }
        }
        Self { dofs, values }
    }
}

pub(super) fn assemble(
    plan: &TransientPlan,
    system: &mut HarmonicNodalSystem,
    config: &Value,
    parameters: &HashMap<String, Scalar>,
    omega: f64,
    measure: IntegrationMeasure,
    mesh: &crate::mesh2d::Mesh2D,
    topology: &SimplexTopology<2>,
    facets: &[([usize; 2], usize)],
    rows: &[BoundSelection<'_>],
    inputs: &CoefficientInputs,
) -> Result<(), String> {
    let by_type = config
        .get("naturalByType")
        .and_then(Value::as_object)
        .ok_or("Mixed harmonic naturalByType must be an object.")?;
    let mut symbols = parameters
        .iter()
        .map(|(name, v)| {
            (
                name.clone(),
                C {
                    re: v.value,
                    im: 0.,
                },
            )
        })
        .collect::<HashMap<_, _>>();
    for (name, value) in [
        ("x", 0.),
        ("y", 0.),
        ("z", 0.),
        ("nx", 0.),
        ("ny", 0.),
        ("omega", omega),
    ] {
        if symbols
            .insert(name.into(), C { re: value, im: 0. })
            .is_some()
        {
            return Err(format!(
                "Model parameter {name:?} conflicts with a mixed harmonic facet symbol."
            ));
        }
    }
    inputs.declare_symbols(&mut symbols);
    let length_dimension = model_expression::unit("m")?.1;
    let mut point_parameters = parameters.clone();
    let mut operators = TransientOperators {
        operator: std::mem::take(&mut system.operator),
        load: std::mem::take(&mut system.load),
        derivatives: vec![],
        essential: vec![],
        essential_rates: vec![],
    };
    for entry in rows {
        let kind = string(entry.row, "type")?;
        let config = by_type
            .get(kind)
            .ok_or_else(|| format!("Mixed harmonic natural boundary {kind:?} is undeclared."))?;
        let law = Law::compile(config, entry.row, plan, &symbols)?;
        let mut visited = HashSet::new();
        for &(vertices, _) in facets.iter().filter(|(_, tag)| *tag == entry.tag) {
            let facet = topology
                .facet(vertices)
                .ok_or("Mixed harmonic natural boundary has no owner.")?;
            if !visited.insert(facet.vertices) {
                return Err(format!(
                    "Mixed harmonic natural selection {:?} contains a duplicate edge.",
                    entry.selection_id
                ));
            }
            let (normal, length) = simplex_topology::edge_normal(&mesh.nodes, facet, 0)?;
            let owner = facet.owners[0].cell;
            symbols.get_mut("nx").unwrap().re = normal[0];
            symbols.get_mut("ny").unwrap().re = normal[1];
            let [first, second] = vertices.map(|node| mesh.nodes[node]);
            for (s, quadrature_weight) in crate::quadrature::segment_gauss5() {
                let shape = [1. - s, s];
                let point = std::array::from_fn(|i| shape[0] * first[i] + shape[1] * second[i]);
                for (name, value) in ["x", "y", "z"].into_iter().zip(point) {
                    symbols.get_mut(name).unwrap().re = value;
                    point_parameters.insert(
                        name.into(),
                        Scalar {
                            value,
                            dimension: length_dimension,
                        },
                    );
                }
                inputs.sample_into(owner, point, &mut symbols)?;
                let sources = law
                    .inputs
                    .iter()
                    .map(|(name, quantity)| {
                        quantity
                            .evaluate(&point_parameters, name)
                            .map(|value| (name.clone(), vec![value]))
                    })
                    .collect::<Result<HashMap<_, _>, String>>()?;
                let mut coefficient_symbols = symbols.clone();
                coefficient_symbols
                    .extend(sources.iter().map(|(name, value)| (name.clone(), value[0])));
                let coefficients = law.coefficients.evaluate(&coefficient_symbols)?;
                let weight = length * quadrature_weight * measure.factor(point);
                let bases = plan
                    .fields
                    .iter()
                    .map(|field| Basis::new(vertices, shape, field.components))
                    .collect::<Vec<_>>();
                let values = bases
                    .iter()
                    .map(|basis| basis.values.iter().map(Vec::as_slice).collect::<Vec<_>>())
                    .collect::<Vec<_>>();
                for term in &law.matrix {
                    plan.assemble_coupled_boundary_sample(
                        &system.layout,
                        term.test,
                        term.trial,
                        &bases[term.test].dofs,
                        &bases[term.trial].dofs,
                        &values[term.test],
                        &values[term.trial],
                        &normal[..2],
                        &term.form,
                        coefficients[&term.coefficient],
                        weight,
                        None,
                        &mut operators,
                    )?;
                }
                for (test, form) in &law.loads {
                    plan.assemble_boundary_sample(
                        &system.layout,
                        *test,
                        &bases[*test].dofs,
                        &values[*test],
                        &normal[..2],
                        form,
                        &coefficients,
                        &sources,
                        weight,
                        None,
                        &mut operators,
                    )?;
                }
            }
        }
    }
    system.operator = operators.operator;
    system.load = operators.load;
    Ok(())
}

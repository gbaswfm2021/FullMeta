//! Generic prepared-model adapter for stationary nonlinear triangle studies.
//!
//! Package declarations supply the equations, material and boundary bindings,
//! initial conditions and result mapping. No profile ID selects mathematics.
//! The file-based adapter connects this generic implementation to Study runs.
use crate::model_expression::Scalar;
use crate::nonlinear_inputs::SampleInputs;
use crate::nonlinear_stationary::{self, Boundary};
use crate::nonlinear_step::{Options, Solution};
use crate::nonlinear_volume::{NonlinearTriangleMesh, NonlinearVolumePlan};
use crate::result_contract::ResultData;
use crate::solver_common::SolverCache;
use serde_json::Value;
use std::collections::{HashMap, HashSet};

#[derive(Clone, Copy)]
enum SurfaceValue {
    Fixed(f64),
    Normal(usize),
}
struct SurfaceInput {
    name: String,
    value: SurfaceValue,
}
struct Surface {
    plan: NonlinearVolumePlan,
    edges: Vec<([usize; 2], usize)>,
    inputs: Vec<SurfaceInput>,
}

pub(crate) struct PreparedResult {
    pub(crate) solution: Solution,
    pub(crate) data: ResultData,
}

fn number(value: &Value, key: &str) -> Result<f64, String> {
    value
        .get(key)
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite())
        .ok_or_else(|| format!("Nonlinear solver option {key} must be finite."))
}

/// Solve one prepared model and construct data for the declared ResultPlan.
pub(crate) fn solve(
    package: &Value,
    formulation: &str,
    quadrature: &str,
    backend: &str,
    ordering: &str,
    threads: usize,
    model: &Value,
    map: &Value,
    nodes: &[[f64; 3]],
    cells: &[([usize; 3], usize)],
    facets: &[([usize; 2], usize)],
    parameters: &HashMap<String, Scalar>,
    cache: &mut SolverCache,
) -> Result<PreparedResult, String> {
    let profile = package
        .get("id")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or("Nonlinear package profile ID is required.")?;
    if model.pointer("/scenario/profileId").and_then(Value::as_str) != Some(profile) {
        return Err("Nonlinear model and scenario package identities differ.".into());
    }
    if map.get("schema").and_then(Value::as_str) != Some("fullmeta-mesh-map/6")
        || map.get("dimension").and_then(Value::as_u64) != Some(2)
    {
        return Err("Nonlinear triangle study needs a 2D fullmeta-mesh-map/6.".into());
    }
    let form = package
        .get("nonlinearForms")
        .and_then(|v| v.get(formulation))
        .ok_or("Nonlinear formulation is not declared.")?;
    if form.pointer("/element/cell").and_then(Value::as_str) != Some("triangle")
        || form.pointer("/element/family").and_then(Value::as_str) != Some("lagrange")
        || !form
            .pointer("/element/orders")
            .and_then(Value::as_array)
            .is_some_and(|orders| orders.iter().any(|order| order.as_u64() == Some(1)))
    {
        return Err("Nonlinear formulation must declare a P1 Lagrange triangle element.".into());
    }
    let config = package
        .get("preparedNonlinear")
        .and_then(|v| v.get(formulation))
        .ok_or("Prepared nonlinear formulation is not declared.")?;
    if config.get("meshFormat").and_then(Value::as_str) != Some("fullmeta-v2") {
        return Err("Prepared nonlinear triangle studies require fullmeta-v2 mesh data.".into());
    }
    let tolerance = config
        .get("maximumOutOfPlane")
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite() && *v >= 0.)
        .ok_or("Nonlinear maximumOutOfPlane is required.")?;
    if nodes.iter().any(|node| node[2].abs() > tolerance) {
        return Err("Nonlinear 2D mesh exceeds its out-of-plane tolerance.".into());
    }
    let volume = NonlinearVolumePlan::from_json(form)?;
    if !config
        .get("supportedQuadrature")
        .and_then(Value::as_array)
        .is_some_and(|rows| rows.iter().any(|v| v.as_str() == Some(quadrature)))
    {
        return Err(format!(
            "Nonlinear quadrature rule {quadrature:?} is not declared."
        ));
    }
    let mesh = NonlinearTriangleMesh::prepare(&volume, nodes, cells, config, quadrature)?;
    let materials = crate::nonlinear_materials::prepare(
        package,
        profile,
        formulation,
        model,
        map,
        cells,
        parameters,
    )?;
    let boundaries = crate::nonlinear_setup::model_boundaries(
        &mesh,
        model,
        map,
        facets,
        config
            .get("boundary")
            .ok_or("Nonlinear boundary declaration is required.")?,
        parameters,
        &materials,
    )?;
    let mut initial = crate::nonlinear_setup::model_initial_state(
        &mesh,
        model,
        &boundaries,
        config
            .get("initial")
            .ok_or("Nonlinear initial declaration is required.")?,
        parameters,
        &materials,
    )?;
    let initial_field_declaration = config.pointer("/initial/cellField");
    let result_mapping = config
        .get("resultMapping")
        .ok_or("Nonlinear resultMapping is required.")?;
    let mut initial_field_reference = None;
    if let Some(declaration) = initial_field_declaration {
        let pointer = declaration
            .get("modelPointer")
            .and_then(Value::as_str)
            .filter(|pointer| pointer.starts_with('/'))
            .ok_or("Initial cell field needs a model pointer.")?;
        if let Some(reference) = model.pointer(pointer) {
            let mut checked_document = None;
            let mut applied_nodal = false;
            if config
                .pointer("/initial/completedNodalContinuation")
                .and_then(Value::as_bool)
                == Some(true)
            {
                let plan = package
                    .get("resultPlans")
                    .and_then(|plans| plans.get(formulation))
                    .ok_or("Nodal continuation needs a result plan for this formulation.")?;
                let (path, document) = crate::prepared_cell_field::read_saved_field(reference)?;
                if document.get("schema").and_then(Value::as_str)
                    == Some(crate::nonlinear_result::continuation_schema(plan)?)
                {
                    let receipt = crate::nonlinear_result::verify_continuation_receipt(
                        &path,
                        &document,
                        profile,
                        formulation,
                    )?;
                    let remesh = config.pointer("/initial/allowP1Remesh").and_then(Value::as_bool)==Some(true)
                        && receipt.pointer("/model/snapshot/model/mesh") != model.pointer("/model/mesh");
                    let values = if remesh {
                        if model.pointer("/model/geometry").is_none() ||
                            receipt.pointer("/model/snapshot/model/geometry") != model.pointer("/model/geometry") ||
                            receipt.pointer("/model/snapshot/model/parameters") != model.pointer("/model/parameters") ||
                            receipt.pointer("/model/snapshot/model/units") != model.pointer("/model/units") {
                            return Err("A remeshed initial field requires unchanged geometry, parameters and units.".into());
                        }
                        let run = path.parent().and_then(|p| p.parent()).ok_or("Missing source Study directory.")?;
                        let saved = crate::nodal_transfer::checked_source_mesh(run, &receipt)?;
                        let source = NonlinearTriangleMesh::prepare(&volume, &saved.nodes, &saved.triangles, config, quadrature)?;
                        let previous = crate::nonlinear_result::continuation_values(&source, &document, plan, result_mapping)?;
                        let transferred = crate::nonlinear_result::transfer_initial_iterate(&source, &mesh, &previous)?;
                        println!("P1 initial iterate transferred from {} to {} nodes.", saved.nodes.len(), nodes.len());
                        transferred
                    } else {
                        crate::nonlinear_result::continuation_values(&mesh, &document, plan, result_mapping)?
                    };
                    initial.apply_nodal_continuation(
                        values,
                        &boundaries.normals,
                        &boundaries.prescribed,
                    )?;
                    applied_nodal = true;
                }
                checked_document = Some(document);
            }
            if !applied_nodal {
                let target = declaration
                    .get("field")
                    .and_then(Value::as_str)
                    .filter(|field| !field.is_empty())
                    .ok_or("Initial cell field needs a target field.")?;
                let source = crate::prepared_cell_field::CellField::load_with_document(
                    declaration,
                    model,
                    nodes,
                    cells,
                    checked_document.as_ref(),
                )?;
                initial.apply_cell_field(
                    &mesh,
                    target,
                    source.rows(),
                    &boundaries.normals,
                    &boundaries.prescribed,
                )?;
            }
            initial_field_reference = Some(reference.clone());
        }
    }
    let inputs = SampleInputs::prepare(
        materials.clone(),
        model,
        &boundaries,
        parameters,
        config
            .get("sampleInputs")
            .ok_or("Nonlinear sampleInputs are required.")?,
    )?;

    let mut surfaces = Vec::<Surface>::new();
    if let Some(declarations) = config.get("surfaceForms") {
        for declaration in declarations
            .as_array()
            .ok_or("Nonlinear surfaceForms must be an array.")?
        {
            let kind = declaration
                .get("boundaryType")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .ok_or("Nonlinear surface form needs boundaryType.")?;
            let matching = boundaries
                .selected
                .iter()
                .filter(|entry| entry.kind == kind)
                .collect::<Vec<_>>();
            if matching.is_empty()
                && declaration
                    .get("required")
                    .and_then(Value::as_bool)
                    .unwrap_or(true)
            {
                return Err(format!(
                    "Nonlinear surface form needs boundary type {kind:?}."
                ));
            }
            for boundary in matching {
                let plan = NonlinearVolumePlan::from_json(
                    declaration
                        .get("form")
                        .ok_or("Nonlinear surface form is missing.")?,
                )?;
                let mut names = HashSet::new();
                let mut surface_inputs = Vec::new();
                for input in declaration
                    .get("inputs")
                    .and_then(Value::as_array)
                    .ok_or("Nonlinear surface inputs are required.")?
                {
                    let name = input
                        .get("symbol")
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                        .ok_or("Nonlinear surface input needs a symbol.")?;
                    if !names.insert(name.to_owned()) {
                        return Err("Duplicate nonlinear surface input.".into());
                    }
                    let count = ["constant", "quantity", "materialSymbol", "normalAxis"]
                        .iter()
                        .filter(|key| input.get(**key).is_some())
                        .count();
                    if count != 1 {
                        return Err("Nonlinear surface input needs one source.".into());
                    }
                    let value = if let Some(axis) = input.get("normalAxis") {
                        SurfaceValue::Normal(match axis.as_str() {
                            Some("x") => 0,
                            Some("y") => 1,
                            Some("z") => 2,
                            _ => {
                                return Err(
                                    "Nonlinear surface normalAxis must be x, y or z.".into()
                                );
                            }
                        })
                    } else if let Some(value) = input.get("constant") {
                        SurfaceValue::Fixed(
                            value
                                .as_f64()
                                .filter(|v| v.is_finite())
                                .ok_or("Invalid nonlinear surface constant.")?,
                        )
                    } else if let Some(symbol) = input.get("materialSymbol") {
                        SurfaceValue::Fixed(crate::nonlinear_setup::uniform_material_symbol(
                            symbol
                                .as_str()
                                .filter(|s| !s.is_empty())
                                .ok_or("Invalid nonlinear surface material symbol.")?,
                            &materials,
                        )?)
                    } else {
                        let source = &input["quantity"];
                        let path = source
                            .get("path")
                            .and_then(Value::as_str)
                            .ok_or("Surface quantity path is required.")?;
                        let unit = source
                            .get("unit")
                            .and_then(Value::as_str)
                            .ok_or("Surface quantity unit is required.")?;
                        SurfaceValue::Fixed(crate::nonlinear_setup::quantity(
                            &boundary.row,
                            path,
                            unit,
                            parameters,
                        )?)
                    };
                    surface_inputs.push(SurfaceInput {
                        name: name.into(),
                        value,
                    });
                }
                surfaces.push(Surface {
                    plan,
                    edges: boundary.edges.clone(),
                    inputs: surface_inputs,
                });
            }
        }
    }
    let callbacks = surfaces
        .iter()
        .map(|surface| {
            Box::new(move |_: usize, _: usize, _: [f64; 3], normal: [f64; 3]| {
                let values = surface
                    .inputs
                    .iter()
                    .map(|entry| {
                        (
                            entry.name.clone(),
                            match entry.value {
                                SurfaceValue::Fixed(value) => value,
                                SurfaceValue::Normal(axis) => normal[axis],
                            },
                        )
                    })
                    .collect::<HashMap<_, _>>();
                Ok::<_, String>(values)
            }) as Box<crate::nonlinear_stationary::SurfaceInputs<'_>>
        })
        .collect::<Vec<_>>();
    let surface_bindings = surfaces
        .iter()
        .zip(&callbacks)
        .map(|(surface, callback)| Boundary {
            plan: &surface.plan,
            edges: &surface.edges,
            inputs: &**callback,
        })
        .collect::<Vec<_>>();
    let settings = config
        .get("solver")
        .ok_or("Nonlinear solver settings are required.")?;
    let maximum = settings
        .get("maxIterations")
        .and_then(Value::as_u64)
        .and_then(|v| usize::try_from(v).ok())
        .ok_or("Nonlinear maxIterations is required.")?;
    let options = Options {
        absolute_tolerance: number(settings, "absoluteTolerance")?,
        relative_tolerance: number(settings, "relativeTolerance")?,
        max_iterations: maximum,
        armijo: number(settings, "armijo")?,
        minimum_step: number(settings, "minimumStep")?,
        linear_tolerance: number(settings, "linearTolerance")?,
        backend,
        ordering,
        threads,
    };
    crate::solver_common::stage_started("solve");
    let solution = nonlinear_stationary::solve(
        &mesh,
        &volume,
        &surface_bindings,
        &boundaries.normals,
        &boundaries.prescribed,
        &initial.values,
        &initial.scales,
        &initial.transforms,
        |cell, tag, point| inputs.sample(tag, point, mesh.element_length(cell)?),
        |state| initial.admissible(state),
        &options,
        cache,
    )?;
    let mut data = crate::nonlinear_result::data(&mesh, &solution, result_mapping)?;
    data.values.insert(
        "initialField".into(),
        serde_json::json!(initial_field_reference),
    );
    Ok(PreparedResult { solution, data })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn solves_a_model_using_declared_material_boundaries_and_result_mapping() {
        let form = json!({"format":"fullmeta-nonlinear-volume/1","dimension":2,
            "element":{"cell":"triangle","family":"lagrange","orders":[1]},
            "fields":[{"id":"u","components":1}],
            "bindings":[{"symbol":"u","field":"u","component":0,"operator":"value"},
                        {"symbol":"ux","field":"u","component":0,"operator":"gradient","axis":0},
                        {"symbol":"uy","field":"u","component":0,"operator":"gradient","axis":1}],
            "coefficients":{"a":{"add":[1,{"multiply":[{"symbol":"u"},{"symbol":"u"}]}]},
                "fx":{"multiply":[{"symbol":"a"},{"symbol":"ux"}]},
                "fy":{"multiply":[{"symbol":"a"},{"symbol":"uy"}]},
                "reaction":{"add":[{"symbol":"u"},-1]}},
            "terms":[{"field":"u","test":"gradient","sources":["fx","fy"]},
                     {"field":"u","test":"value","sources":["reaction"]}]});
        let config = json!({"meshFormat":"fullmeta-v2","maximumOutOfPlane":1e-10,
            "supportedQuadrature":["standard"],
            "boundary":{"components":[{"type":"fixed","field":"u","component":0,
                "quantity":{"path":"/value","unit":"1"}}]},
            "initial":{"fields":[{"field":"u","components":[{"constant":0.6,"residualScale":1.,"lower":0.}]}]},
            "sampleInputs":{},"resultMapping":{"fields":[{"field":"u","components":["u"]}]},
            "solver":{"absoluteTolerance":1e-10,"relativeTolerance":1e-10,"maxIterations":25,
                "armijo":1e-4,"minimumStep":1./65536.,"linearTolerance":1e-10}});
        let package = json!({"id":"test-nonlinear","nonlinearForms":{"f":form},"preparedNonlinear":{"f":config},
            "selectionPlan":{"collections":[{"name":"materials","path":"/model/materials","mapSection":"physicalGroups",
                "kind":"array","missing":"error","disabled":"include","duplicates":"reject","declaredTag":"ignore",
                "coverage":["meshAssigned"],"positiveMeshTags":true}]},
            "schemaDocument":{"x-fem-scenario":{"materials":{"properties":[
                {"key":"mobility","symbol":"mobility","unit":"1","representation":"quantity"}]}}},
            "materialBindings":{"f":[{"target":"mobility","source":"mobility","unit":"1"}]}});
        let model = json!({"scenario":{"profileId":"test-nonlinear"},"model":{
            "materials":[{"id":"mat","selectionId":"domain","mobility":{"expression":"1","unit":"1"}}],
            "physics":{"fixed":{"id":"fixed","type":"fixed","selectionId":"wall",
                "value":{"expression":"1","unit":"1"}}}}});
        let map = json!({"schema":"fullmeta-mesh-map/6","dimension":2,
            "physicalGroups":[{"selectionId":"domain","physicalTag":7}],
            "boundarySelections":[{"id":"wall","physicalTag":1}]});
        let nodes = [
            [0., 0., 0.],
            [1., 0., 0.],
            [1., 1., 0.],
            [0., 1., 0.],
            [0.5, 0.5, 0.],
        ];
        let cells = [
            ([0, 1, 4], 7),
            ([1, 2, 4], 7),
            ([2, 3, 4], 7),
            ([3, 0, 4], 7),
        ];
        let facets = [([0, 1], 1), ([1, 2], 1), ([2, 3], 1), ([3, 0], 1)];
        let result = solve(
            &package,
            "f",
            "standard",
            "faer",
            "amd",
            1,
            &model,
            &map,
            &nodes,
            &cells,
            &facets,
            &HashMap::new(),
            &mut SolverCache::default(),
        )
        .unwrap();
        assert!(
            result
                .solution
                .state
                .iter()
                .all(|value| (value - 1.).abs() < 1e-8)
        );
        assert_eq!(result.data.series["u"].len(), 5);
        let mut bad = map.clone();
        bad["dimension"] = json!(3);
        assert!(
            solve(
                &package,
                "f",
                "standard",
                "faer",
                "amd",
                1,
                &model,
                &bad,
                &nodes,
                &cells,
                &facets,
                &HashMap::new(),
                &mut SolverCache::default()
            )
            .is_err()
        );
    }

    #[test]
    fn rans_candidate_binds_and_solves_a_manufactured_uniform_duct() {
        verify_manufactured_uniform_duct(false);
    }

    #[test]
    fn traction_only_outlet_solves_uniform_duct_with_free_pressure_and_zero_heat_flux() {
        verify_manufactured_uniform_duct(true);
    }

    #[test]
    #[ignore = "requires FULLMETA_RANS_RAMP_TEST_SCENARIO pointing to the staged research package"]
    fn staged_rans_ramp_preserves_traction_operator_and_starts_at_rest() {
        let path = std::env::var_os("FULLMETA_RANS_RAMP_TEST_SCENARIO")
            .expect("Select the staged traction homotopy package");
        let package: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        let profile = "rans-axisymmetric-2d";
        let baseline = "ransLogTraction";
        let ramp = "ransLogTractionRamp";
        let mut material = json!({"id":"air","selectionId":"fluid"});
        for property in package["schemaDocument"]["x-fem-scenario"]["materials"]["properties"]
            .as_array()
            .unwrap()
        {
            material[property["key"].as_str().unwrap()] = property["default"].clone();
        }
        material["inletTurbulentK"] = json!({"expression":"0.00003","unit":"m^2/s^2"});
        material["inletDissipation"] = json!({"expression":"0.0000006","unit":"m^2/s^3"});
        material["ransRampWeight"] = json!({"expression":"anchorWeight","unit":"1"});
        let model = |weight| {
            json!({"scenario":{"profileId":profile},"model":{
            "parameters":[{"id":"anchor","name":"Anchor weight","symbol":"anchorWeight","expression":weight,"unit":"1"}],
            "materials":[material.clone()],"physics":{
                "inlet":{"id":"inlet","type":"dirichlet","selectionId":"inlet",
                         "value":{"expression":"0","unit":"m/s"}},
                "outlet":{"id":"outlet","type":"neumann","selectionId":"outlet",
                          "value":{"expression":"93700","unit":"Pa"}}}}})
        };
        let resolve = |model: &Value| {
            crate::model_expression::resolve_parameters(
                model["model"]["parameters"].as_array().unwrap(),
                model,
            )
            .unwrap()
        };
        let map = json!({"schema":"fullmeta-mesh-map/6","dimension":2,
            "physicalGroups":[{"selectionId":"fluid","physicalTag":7}],
            "boundarySelections":[{"id":"inlet","physicalTag":1},{"id":"outlet","physicalTag":2}]});
        // An unrelated synthetic stepped duct with axial and radial walls.
        let nodes = [
            [0., 0., 0.],
            [0.06, 0., 0.],
            [0.1, 0., 0.],
            [0.1, 0.016, 0.],
            [0.06, 0.016, 0.],
            [0.06, 0.032, 0.],
            [0., 0.032, 0.],
        ];
        let cells = [
            ([0, 1, 4], 7),
            ([0, 4, 6], 7),
            ([4, 5, 6], 7),
            ([1, 2, 3], 7),
            ([1, 3, 4], 7),
        ];
        let facets = [([0, 6], 1), ([2, 3], 2)];
        let run = |input: &Value| {
            solve(
                &package,
                ramp,
                "standard",
                "faer",
                "amd",
                1,
                input,
                &map,
                &nodes,
                &cells,
                &facets,
                &resolve(input),
                &mut SolverCache::default(),
            )
        };
        let result = run(&model("0")).unwrap();
        assert_eq!(result.solution.history.len(), 1);
        assert_eq!(result.solution.history[0].iteration, 0);
        assert!(result.solution.history[0].scaled_residual < 1e-10);
        for (name, expected) in [
            ("ux", 0.),
            ("ur", 0.),
            ("p", 93700.),
            ("T", 288.),
            ("k", 3e-5),
            ("eps", 6e-7),
        ] {
            assert!(
                result.data.series[name]
                    .iter()
                    .all(|x| { (x.re - expected).abs() < 1e-12 * expected.abs().max(1e-7) }),
                "{name}"
            );
        }
        assert!(
            run(&model("1.01"))
                .err()
                .unwrap()
                .contains("violates its declared bounds")
        );

        let input = model("1");
        let parameters = resolve(&input);
        let assemble = |formulation| {
            let form =
                NonlinearVolumePlan::from_json(&package["nonlinearForms"][formulation]).unwrap();
            let config = &package["preparedNonlinear"][formulation];
            let mesh =
                NonlinearTriangleMesh::prepare(&form, &nodes, &cells, config, "standard").unwrap();
            let materials = crate::nonlinear_materials::prepare(
                &package,
                profile,
                formulation,
                &input,
                &map,
                &cells,
                &parameters,
            )
            .unwrap();
            let boundaries = crate::nonlinear_setup::model_boundaries(
                &mesh,
                &input,
                &map,
                &facets,
                &config["boundary"],
                &parameters,
                &materials,
            )
            .unwrap();
            let samples = SampleInputs::prepare(
                materials,
                &input,
                &boundaries,
                &parameters,
                &config["sampleInputs"],
            )
            .unwrap();
            let mut state = vec![0.; mesh.dof_count()];
            for (node, &[x, r, _]) in nodes.iter().enumerate() {
                for (name, component, value) in [
                    ("velocity", 0, 0.31 + x - r),
                    ("velocity", 1, 0.4 * r),
                    ("pressure", 0, 93703. + 20. * x + 7. * r),
                    ("temperature", 0, 288. + x + r),
                    ("turbulentK", 0, 3e-5_f64.ln() + 2. * x - 0.3 * r),
                    ("dissipation", 0, 6e-7_f64.ln() - x + 0.5 * r),
                ] {
                    state[mesh.field_dof(name, node, component).unwrap()] = value;
                }
            }
            let mut result = mesh
                .assemble(&form, &state, |cell, tag, point| {
                    samples.sample(tag, point, mesh.element_length(cell)?)
                })
                .unwrap();
            let surface =
                NonlinearVolumePlan::from_json(&config["surfaceForms"][0]["form"]).unwrap();
            mesh.accumulate_boundary(
                &surface,
                &state,
                &facets[1..],
                |_, _, _, normal| {
                    Ok(HashMap::from([
                        ("pressureOut".into(), 93700.),
                        ("normalX".into(), normal[0]),
                        ("normalR".into(), normal[1]),
                    ]))
                },
                &mut result,
            )
            .unwrap();
            result
        };
        let original = assemble(baseline);
        let recovered = assemble(ramp);
        assert_eq!(original.residual, recovered.residual);
        assert_eq!(original.jacobian, recovered.jacobian);
    }

    fn verify_manufactured_uniform_duct(traction_only: bool) {
        // Driven k and epsilon make a constant turbulent state an exact
        // manufactured solution, including isotropic turbulent stress.
        let mut package: Value = serde_json::from_str(include_str!(
            "../tests/fixtures/rans-axisymmetric-package-draft.json"
        ))
        .unwrap();
        let k = 0.075;
        let eps = 0.75;
        let applied_pressure = 93700.0;
        let gas_temperature_product = 287.0 * 288.0;
        // In the uniform traction case p + 2*rho*k/3 = p_out, with
        // rho = p/(RT). Neither the outlet nodes nor the interior fixes p.
        let pressure = if traction_only {
            applied_pressure / (1.0 + 2.0 * k / (3.0 * gas_temperature_product))
        } else {
            applied_pressure
        };
        let rho = pressure / gas_temperature_product;
        let correction = 2.0 * rho * k / 3.0;
        let config = &mut package["preparedNonlinear"]["rans"];
        config["sampleInputs"]["constants"]["sourceK"] = json!(rho * eps);
        config["sampleInputs"]["constants"]["sourceEps"] = json!(1.92 * rho * eps * eps / k);
        if traction_only {
            config["boundary"]["components"]
                .as_array_mut()
                .unwrap()
                .retain(|row| row["type"] != "neumann");
            config["boundary"]["selectionOnlyTypes"] = json!(["neumann"]);
        }
        let surface = &mut config["surfaceForms"][0];
        if traction_only {
            let form = &mut surface["form"];
            form["bindings"].as_array_mut().unwrap().extend([
                json!({"symbol":"v","field":"velocity","component":1,"operator":"value"}),
                json!({"symbol":"p","field":"pressure","component":0,"operator":"value"}),
            ]);
            form["coefficients"]["energy_outlet"] = json!({"multiply":[
                {"add":[{"symbol":"pressureOut"},{"multiply":[-1,{"symbol":"p"}]}]},
                {"add":[{"multiply":[{"symbol":"u"},{"symbol":"normalX"}]},
                        {"multiply":[{"symbol":"v"},{"symbol":"normalR"}]}]}
            ]});
        } else {
            surface["inputs"].as_array_mut().unwrap().extend([
                json!({"symbol":"turbulentPressure","constant":correction}),
                json!({"symbol":"energyCorrection","constant":5.0 * correction}),
            ]);
            let form = &mut surface["form"];
            for (axis, normal) in [("x", "normalX"), ("r", "normalR")] {
                form["coefficients"][format!("traction_{axis}")] = json!({"multiply":[
                    {"add":[{"symbol":"pressureOut"},{"symbol":"turbulentPressure"}]},
                    {"symbol":normal}]});
            }
            form["coefficients"]["energy_outlet"] = json!({"multiply":[
                {"symbol":"energyCorrection"},{"symbol":"normalX"}]});
        }
        let form = &mut surface["form"];
        form["terms"].as_array_mut().unwrap().push(json!({
            "field":"temperature","test":"value","sources":["energy_outlet"]}));
        let mut material = json!({"id":"air","selectionId":"fluid"});
        for property in package["schemaDocument"]["x-fem-scenario"]["materials"]["properties"]
            .as_array()
            .unwrap()
        {
            material[property["key"].as_str().unwrap()] = property["default"].clone();
        }
        let model = json!({"scenario":{"profileId":"rans-axisymmetric-2d"},"model":{
            "materials":[material],"physics":{
                "inlet":{"id":"inlet","type":"dirichlet","selectionId":"inlet",
                    "value":{"expression":"5","unit":"m/s"}},
                "outlet":{"id":"outlet","type":"neumann","selectionId":"outlet",
                    "value":{"expression":"93700","unit":"Pa"}}}}});
        let map = json!({"schema":"fullmeta-mesh-map/6","dimension":2,
            "physicalGroups":[{"selectionId":"fluid","physicalTag":7}],
            "boundarySelections":[{"id":"inlet","physicalTag":1},{"id":"outlet","physicalTag":2}]});
        let nodes = [
            [0., 0., 0.],
            [0.1, 0., 0.],
            [0.1, 0.032, 0.],
            [0., 0.032, 0.],
            [0.05, 0.016, 0.],
        ];
        let cells = [
            ([0, 1, 4], 7),
            ([1, 2, 4], 7),
            ([2, 3, 4], 7),
            ([3, 0, 4], 7),
        ];
        let facets = [([0, 3], 1), ([1, 2], 2)];
        let result = solve(
            &package,
            "rans",
            "standard",
            "faer",
            "amd",
            1,
            &model,
            &map,
            &nodes,
            &cells,
            &facets,
            &HashMap::new(),
            &mut SolverCache::default(),
        )
        .unwrap();
        assert!(result.solution.history.last().unwrap().scaled_residual < 1e-8);
        for (name, expected) in [
            ("ux", 5.0),
            ("ur", 0.0),
            ("p", pressure),
            ("T", 288.0),
            ("k", k),
            ("eps", eps),
        ] {
            assert!(
                result.data.series[name]
                    .iter()
                    .all(|value| (value.re - expected).abs() < 1e-7),
                "{name}"
            );
        }
        assert_eq!(result.data.matrices["velocityCell"].len(), cells.len());
    }
}

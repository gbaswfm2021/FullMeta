//! Profile-independent complex harmonic solve on independent nodal P1 fields.
//! The selected package supplies volume terms and any exterior facet laws.
use crate::boundary_input::{Number, Quantity, Sampling};
use crate::model_expression::{self, Scalar};
use crate::model_bindings::BoundSelection;
use crate::prepared_case::{CaseKind, PreparedCase};
use crate::quadrature::IntegrationMeasure;
use crate::result_contract::ResultData;
use crate::simplex_topology::{self, DeterminantTolerance, SelectedFacetDuplicates,
    SelectedFacetOwnership, SelectedFacetPolicy, TopologyPolicy};
use crate::transient_mesh::{self, NodalCell, NodalMesh};
use crate::transient_plan::{StateLayout, TransientAssemblyWorkspace, TransientCoefficients, TransientPlan};
use crate::{C, SolverCache};
use serde_json::{Value, json};
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};

#[path = "prepared_mixed_harmonic_boundary.rs"]
mod natural;
#[path = "prepared_mixed_harmonic_inputs.rs"]
mod inputs;
use inputs::CoefficientInputs;

enum EssentialValue {
    Uniform(C),
    Nodal(Quantity),
}

fn essential_values(
    config: &Value,
    plan: &TransientPlan,
    layout: &StateLayout,
    rows: &[BoundSelection<'_>],
    facets: &[([usize; 2], usize)],
    coordinates: &[[f64; 3]],
    symbols: &HashMap<String, Scalar>,
) -> Result<HashMap<usize, C>, String> {
    let by_type = config.get("essentialByType").and_then(Value::as_object)
        .ok_or("Mixed harmonic policy needs essentialByType.")?;
    let mut output = HashMap::<usize, C>::new();
    for entry in rows {
        let kind = entry.row.get("type").and_then(Value::as_str).ok_or("Boundary type is required.")?;
        let target = by_type.get(kind).ok_or_else(|| format!("Mixed harmonic boundary {kind:?} has no declared field."))?;
        let name = target.get("field").and_then(Value::as_str).ok_or("Essential field is required.")?;
        let field_index = plan.fields.iter().position(|field| field.id == name)
            .ok_or_else(|| format!("Unknown essential field {name:?}."))?;
        let field = &plan.fields[field_index];
        let component = target.get("component").and_then(Value::as_u64)
            .and_then(|value| usize::try_from(value).ok()).filter(|&value| value < field.components)
            .ok_or("A valid essential field component is required.")?;
        let pointer = target.get("valuePointer").and_then(Value::as_str).filter(|path| path.starts_with('/'))
            .ok_or("Essential valuePointer is required.")?;
        let quantity = entry.row.pointer(pointer).ok_or("The declared essential value is missing.")?;
        let unit = quantity.get("unit").and_then(Value::as_str).ok_or("Essential quantity unit is required.")?;
        let expected = field.unit.as_deref().ok_or("Essential field unit is required.")?;
        if model_expression::unit(unit)?.1 != model_expression::unit(expected)?.1 {
            return Err(format!("Essential field {name:?} requires a quantity compatible with {expected}."));
        }
        let value = match target.get("sampling").map(Value::as_str) {
            None | Some(Some("parameters")) => {
                let value = model_expression::evaluate_complex_quantity_with_symbols(quantity, symbols, name)?;
                EssentialValue::Uniform(C { re: value.re, im: value.im })
            }
            Some(Some("node")) => {
                if ["x", "y", "z"].iter().any(|&axis| symbols.contains_key(axis)) {
                    return Err("A model parameter conflicts with an essential node coordinate.".into());
                }
                EssentialValue::Nodal(Quantity::compile(quantity, expected, Number::Complex, Sampling::Point, pointer)?)
            }
            _ => return Err("Mixed harmonic essential sampling must be parameters or node.".into()),
        };
        let nodes = facets.iter().filter(|(_, tag)| *tag == entry.tag)
            .flat_map(|(vertices, _)| vertices.iter().copied()).collect::<BTreeSet<_>>();
        let local = nodes.iter().map(|&node| node * field.components + component).collect::<Vec<_>>();
        let length_dimension = model_expression::unit("m")?.1;
        let mut point_symbols = symbols.clone();
        for (node, dof) in nodes.into_iter().zip(layout.global_dofs(field_index, &local)?) {
            let value = match &value {
                EssentialValue::Uniform(value) => *value,
                EssentialValue::Nodal(quantity) => {
                    for (axis, value) in ["x", "y", "z"].into_iter().zip(coordinates[node]) {
                        point_symbols.insert(axis.into(), Scalar { value, dimension: length_dimension });
                    }
                    quantity.evaluate(&point_symbols, name)?
                }
            };
            if let Some(previous) = output.insert(dof, value) {
                let difference = (previous.re - value.re).hypot(previous.im - value.im);
                if difference > 1e-10 * (1. + previous.re.hypot(previous.im).max(value.re.hypot(value.im))) {
                    return Err(format!("Conflicting mixed essential values at DOF {dof}."));
                }
            }
        }
    }
    Ok(output)
}

pub(crate) fn solve(
    case: &PreparedCase, config: &Value, model: &Value, map: &Value, mesh: &crate::mesh2d::Mesh2D,
    parameters: &HashMap<String, Scalar>, cache: &mut SolverCache,
) -> Result<ResultData, String> {
    let workspace = std::env::var_os("FULLMETA_ROOT").map(PathBuf::from);
    solve_with_workspace(case, config, model, map, mesh, parameters, cache, workspace.as_deref())
}

fn solve_with_workspace(
    case: &PreparedCase, config: &Value, model: &Value, map: &Value, mesh: &crate::mesh2d::Mesh2D,
    parameters: &HashMap<String, Scalar>, cache: &mut SolverCache, workspace: Option<&Path>,
) -> Result<ResultData, String> {
    let CaseKind::Frequency { frequency_hz, .. } = case.kind else {
        return Err("Mixed harmonic assembly requires a frequency case.".into());
    };
    if case.settings.element_order != 1 {
        return Err("Mixed harmonic assembly requires first-order elements.".into());
    }
    let form = config.get("form").ok_or("Mixed harmonic policy needs a mixed form.")?;
    let plan = TransientPlan::from_json(form)?;
    if plan.dimension != 2 || plan.operator_dimension != 2 || plan.element_space.is_some() {
        return Err("Mixed harmonic form must use 2D nodal fields and in-plane gradients.".into());
    }
    let coefficients = TransientCoefficients::from_json(&plan, config.get("coefficients")
        .ok_or("Mixed harmonic policy needs a coefficient plan.")?)?;
    let omega = std::f64::consts::TAU * frequency_hz;
    let mut symbols = parameters.iter().map(|(name, v)| (name.clone(), C { re: v.value, im: 0. }))
        .collect::<HashMap<_, _>>();
    for (symbol, value) in [("x", 0.), ("y", 0.), ("omega", omega)] {
        if symbols.insert(symbol.into(), C { re: value, im: 0. }).is_some() {
            return Err(format!("Model parameter {symbol:?} conflicts with a mixed harmonic input."));
        }
    }
    let inputs = CoefficientInputs::bind(config, model, mesh, parameters, workspace)?;
    inputs.declare_symbols(&mut symbols);
    let cells = mesh.triangles.iter().map(|&(nodes, tag)| NodalCell { nodes: nodes.to_vec(), tag }).collect::<Vec<_>>();
    let nodal = NodalMesh { dimension: 2, nodes: &mesh.nodes, cells: &cells };
    let measure = IntegrationMeasure::from_policy(config)?;
    let mut system = transient_mesh::assemble_harmonic_nodal_p1(
        &plan, &nodal, omega, &case.settings.quadrature, measure,
        &mut TransientAssemblyWorkspace::default(), |sample| {
            symbols.get_mut("x").unwrap().re = sample.point[0];
            symbols.get_mut("y").unwrap().re = sample.point[1];
            inputs.sample_into(sample.cell, sample.point, &mut symbols)?;
            coefficients.evaluate(&symbols)
        }, &[], |_, _| Err("Mixed harmonic body sources are not declared.".into()),
    )?;
    let selections = crate::selection_plan::SelectionPlan::from_json(config.get("selectionPlan")
        .ok_or("Mixed harmonic policy needs a boundary selection plan.")?)?;
    let tags = mesh.boundary_edges.iter().map(|&(_, tag)| tag).collect::<Vec<_>>();
    let bindings = selections.bind(model, map, &HashMap::from([
        ("essential".into(), tags.clone()), ("natural".into(), tags),
    ]))?;
    let essentials = bindings.get("essential").ok_or("Mixed harmonic policy needs the essential selection collection.")?;
    let natural = bindings.get("natural");
    if config.get("naturalByType").is_some() != natural.is_some() {
        return Err("Mixed harmonic natural data needs naturalByType and a natural selection collection.".into());
    }
    let required_tags = bindings.values().flatten().map(|row| row.tag).collect::<Vec<_>>();
    let facets = mesh.boundary_edges.iter().copied().filter(|&(_, tag)| required_tags.contains(&tag)).collect::<Vec<_>>();
    let cells = mesh.triangles.iter().map(|&(vertices, _)| vertices).collect::<Vec<_>>();
    let topology = simplex_topology::triangles(&mesh.nodes, &cells, &[], TopologyPolicy {
        reject_duplicate_cells: true, reject_non_manifold_facets: true, require_all_nodes_used: true,
        require_nonempty_cells: true,
        determinant_tolerance: Some(DeterminantTolerance::Relative { fraction: 1e-13, reject_equal: true }),
    })?;
    topology.bind_selected_facets(&facets, &required_tags, SelectedFacetPolicy {
        ownership: SelectedFacetOwnership::ExteriorOnly, duplicates: SelectedFacetDuplicates::KeepAll,
        require_positive_tag: true,
    })?;
    if let Some(rows) = natural {
        natural::assemble(&plan, &mut system, config, parameters, omega, measure, mesh, &topology, &facets, rows, &inputs)?;
    }
    let constraints = essential_values(config, &plan, &system.layout, essentials, &facets, &mesh.nodes, parameters)?;
    let mut operator = system.operator;
    let mut re = system.load.iter().map(|value| value.re).collect::<Vec<_>>();
    let mut im = system.load.iter().map(|value| value.im).collect::<Vec<_>>();
    crate::constraints::apply_essential(&mut operator, &mut re, &mut im, &constraints)?;
    let (real, imaginary, residual) = crate::solver_common::solve_field_system(
        Some(plan.fields.iter().map(|field| field.components).sum()),
        &operator, &re, &im, 1e-10, &case.settings.backend, &case.settings.ordering, case.settings.threads, cache,
    ).map_err(|error| error.to_string())?;
    let mut series = HashMap::new();
    for (index, field) in plan.fields.iter().enumerate() {
        for component in 0..field.components {
            let local = (0..mesh.nodes.len()).map(|node| node * field.components + component).collect::<Vec<_>>();
            let dofs = system.layout.global_dofs(index, &local)?;
            let name = if field.components == 1 { field.id.clone() } else { format!("{}.{component}", field.id) };
            let values = dofs.into_iter().map(|dof| C { re: real[dof], im: imaginary[dof] }).collect::<Vec<_>>();
            if series.insert(name.clone(), values).is_some() {
                return Err(format!("Duplicate mixed harmonic result series {name:?}."));
            }
        }
    }
    let triangles = mesh.triangles.iter().map(|&(nodes, tag)| json!({"nodes":nodes,"materialTag":tag})).collect::<Vec<_>>();
    let mut values = HashMap::from([("frequency".into(), json!(frequency_hz)), ("nodes".into(), json!(mesh.nodes)),
            ("cells".into(), json!(triangles)), ("studyId".into(), json!(case.study_id)),
            ("solverResidual".into(), json!(residual))]);
    if let Some(provenance) = inputs.provenance() {
        values.insert("savedNodalSource".into(), provenance);
    }
    Ok(ResultData { values, complex: HashMap::new(), series, matrices: HashMap::new() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::prepared_case::{Output, SolverSettings};

    fn duct(nx: usize, ny: usize) -> crate::mesh2d::Mesh2D {
        let nodes = (0..=ny).flat_map(|j| (0..=nx).map(move |i|
            [i as f64 / nx as f64, 0.08 * j as f64 / ny as f64, 0.])).collect();
        let node = |i: usize, j: usize| j * (nx + 1) + i;
        let mut triangles = Vec::new();
        let mut boundary_edges = Vec::new();
        for j in 0..ny {
            for i in 0..nx {
                triangles.push(([node(i, j), node(i+1, j), node(i+1, j+1)], 1));
                triangles.push(([node(i, j), node(i+1, j+1), node(i, j+1)], 1));
            }
            boundary_edges.push(([node(0, j), node(0, j+1)], 1));
            boundary_edges.push(([node(nx, j), node(nx, j+1)], 2));
        }
        for i in 0..nx {
            boundary_edges.push(([node(i, 0), node(i+1, 0)], 3));
            boundary_edges.push(([node(i, ny), node(i+1, ny)], 4));
        }
        crate::mesh2d::Mesh2D { nodes, triangles, boundary_edges, integration_edges: vec![] }
    }

    #[test]
    fn declared_mixed_duct_converges_to_axial_characteristics_from_either_port() {
        let fixture: Value = serde_json::from_str(include_str!("../tests/fixtures/harmonic-mixed-axis-duct.json")).unwrap();
        let policy = &fixture["preparedMixedHarmonic"]["characteristics"];
        let result_plan = crate::result_contract::ResultPlan::from_json(&fixture["resultPlans"]["characteristics"]).unwrap();
        let map = json!({"boundarySelections":[
            {"id":"left","physicalTag":1},{"id":"right","physicalTag":2},
            {"id":"axis","physicalTag":3},{"id":"wall","physicalTag":4}
        ]});
        let frequency = 80.;
        let wave_number = std::f64::consts::TAU * frequency / 343.;
        let case = PreparedCase { request: json!({}), profile: "manufactured-duct".into(), study_id: "study".into(),
            kind: CaseKind::Frequency {frequency_hz: frequency, case: json!({})},
            settings: SolverSettings { formulation:"characteristics".into(), element_order:1, quadrature:"standard".into(),
                backend:"faer".into(), ordering:"default".into(), threads:1 },
            output:Output::Frequency {sweep_csv:"harmonic.csv".into()},
            model_path:Default::default(), mesh_path:Default::default(), map_path:Default::default(), output_directory:Default::default() };
        let boundary = |id, kind, selection, value| json!({"id":id, "type":kind, "selectionId":selection,
            "value":{"expression":value,"unit":"1"}});
        for forward in [true, false] {
            let model = json!({"model":{"physics":{
                "A":boundary("A", "incomingA", "left", if forward { "1" } else { "0" }),
                "B":boundary("B", "incomingB", "right", if forward { "0" } else { "1" }),
                "axis":boundary("axis", "fixedRadial", "axis", "0"),
                "wall":boundary("wall", "fixedRadial", "wall", "0")
            }}});
            let mut errors = Vec::new();
            for nx in [16, 32] {
                let mesh = duct(nx, 4);
                let data = solve(&case, policy, &model, &map, &mesh, &HashMap::new(), &mut SolverCache::default()).unwrap();
                let (active, other) = if forward { ("A", "B") } else { ("B", "A") };
                let pressure_error = mesh.nodes.iter().zip(&data.series[active]).zip(&data.series[other])
                    .map(|(([x, _, _], a), b)| {
                        let distance = if forward { *x } else { 1. - x };
                        let phase = -wave_number * distance;
                        (a.re + b.re - phase.cos()).powi(2) + (a.im + b.im - phase.sin()).powi(2)
                    }).sum::<f64>();
                let rms = (pressure_error / mesh.nodes.len() as f64).sqrt();
                let reflected = data.series[other].iter().map(|z| z.re.hypot(z.im)).fold(0., f64::max);
                let radial = data.series["V"].iter().map(|z| z.re.hypot(z.im)).fold(0., f64::max);
                assert!(reflected < 0.02 && radial < 0.02, "spurious fields: {reflected}, {radial}");
                assert!(data.series["S"].iter().all(|value| *value == C::default()));
                assert_eq!(result_plan.document(&data).unwrap()["fields"]["A"]["real"].as_array().unwrap().len(), mesh.nodes.len());
                assert!(result_plan.csv(&[data]).unwrap().starts_with("frequency_Hz,residual"));
                errors.push(rms);
                eprintln!("forward={forward} nx={nx} rms={rms:.6e} counterwave={reflected:.6e} radial={radial:.6e}");
            }
            assert!(errors[1] < 0.6 * errors[0] && errors[1] < 0.01, "duct RMS error: {errors:?}");
        }
    }

    #[test]
    fn coupled_open_ports_transmit_in_both_directions_with_uniform_mean_flow() {
        let config: Value =
            serde_json::from_str(include_str!("../tests/fixtures/harmonic-mixed-open-duct.json")).unwrap();
        let map = json!({"boundarySelections":[
            {"id":"left","physicalTag":1},{"id":"right","physicalTag":2},
            {"id":"axis","physicalTag":3},{"id":"wall","physicalTag":4}
        ]});
        let frequency = 80.;
        let case = PreparedCase {
            request: json!({}), profile: "manufactured-duct".into(), study_id: "study".into(),
            kind: CaseKind::Frequency { frequency_hz: frequency, case: json!({}) },
            settings: SolverSettings { formulation: "open-duct".into(), element_order: 1, quadrature: "standard".into(),
                backend: "faer".into(), ordering: "default".into(), threads: 1 },
            output: Output::Frequency { sweep_csv: "harmonic.csv".into() },
            model_path: Default::default(), mesh_path: Default::default(), map_path: Default::default(),
            output_directory: Default::default(),
        };
        let boundary = |id, kind, selection, expression| json!({"id":id,"type":kind,"selectionId":selection,
            "value":{"expression":expression,"unit":"1"}});
        let speed_dimension = model_expression::unit("m/s").unwrap().1;
        for mean in [-70., 0., 70.] {
            let parameters = HashMap::from([("meanUx".into(), Scalar {value: mean, dimension: speed_dimension})]);
            for forward in [true, false] {
                let model = json!({"model":{"physics":{
                    "left": boundary("left", "incomingAcoustic", "left", if forward {"2+i"} else {"0"}),
                    "right": boundary("right", "incomingAcoustic", "right", if forward {"0"} else {"2+i"}),
                    "axis": boundary("axis", "fixedRadial", "axis", "0"),
                    "wall": boundary("wall", "fixedRadial", "wall", "0")
                }}});
                let direction = if forward { 1. } else { -1. };
                let wave_number = std::f64::consts::TAU * frequency / (343. + direction * mean);
                let mut errors = Vec::new();
                for nx in [16, 32] {
                    let mesh = duct(nx, 4);
                    let data = solve(&case, &config, &model, &map, &mesh, &parameters, &mut SolverCache::default()).unwrap();
                    let pressure = &data.series["P"];
                    let velocity = &data.series["U.0"];
                    let radial = &data.series["U.1"];
                    let mut squared_error = 0.;
                    let mut reflection: f64 = 0.;
                    for (index, &[x, r, _]) in mesh.nodes.iter().enumerate() {
                        let distance = if forward { x } else { 1. - x };
                        let phase = -wave_number * distance;
                        let exact_real = phase.cos() - 0.5 * phase.sin();
                        let exact_imag = phase.sin() + 0.5 * phase.cos();
                        let p = pressure[index];
                        let u = velocity[index];
                        squared_error += (p.re - exact_real).powi(2) + (p.im - exact_imag).powi(2);
                        reflection = reflection.max(0.5 * (p.re - direction * u.re).hypot(p.im - direction * u.im));
                        if r == 0. || r == 0.08 {
                            assert_eq!(radial[index], C::default(), "the radial component is essential");
                        }
                    }
                    let rms = (squared_error / mesh.nodes.len() as f64).sqrt();
                    assert!(reflection < 0.025, "mean={mean} forward={forward} counterwave={reflection}");
                    errors.push(rms);
                }
                eprintln!("mean={mean} forward={forward} complex pressure RMS={errors:?}");
                assert!(errors[1] < 0.65 * errors[0] && errors[1] < 0.01, "duct complex pressure RMS: {errors:?}");
            }
        }
    }

    #[test]
    fn coupled_open_port_matrix_and_load_match_axisymmetric_edge_moments() {
        let config: Value =
            serde_json::from_str(include_str!("../tests/fixtures/harmonic-mixed-open-duct.json")).unwrap();
        let plan = TransientPlan::from_json(&config["form"]).unwrap();
        let mesh = duct(2, 1);
        let cells = mesh.triangles.iter().map(|&(vertices, _)| vertices).collect::<Vec<_>>();
        let topology = simplex_topology::triangles(&mesh.nodes, &cells, &[], TopologyPolicy {
            reject_duplicate_cells: true, reject_non_manifold_facets: true, require_all_nodes_used: true,
            require_nonempty_cells: true, determinant_tolerance: None,
        }).unwrap();
        let count = mesh.nodes.len();
        let layout = StateLayout::new(&plan, &[count, count * 2]).unwrap();
        let mut system = transient_mesh::HarmonicNodalSystem {
            operator: vec![Default::default(); layout.dimension],
            load: vec![C::default(); layout.dimension], layout,
        };
        let mean = 70.;
        let parameters = HashMap::from([("meanUx".into(), Scalar {
            value: mean, dimension: model_expression::unit("m/s").unwrap().1,
        })]);
        let input = json!({"type":"incomingAcoustic","value":{"expression":"2+i","unit":"1"}});
        let rows = [BoundSelection {tag:1, selection_id:"left", row:&input},
            BoundSelection {tag:2, selection_id:"right", row:&input}];
        natural::assemble(&plan, &mut system, &config, &parameters, 1.,
            IntegrationMeasure::from_policy(&config).unwrap(), &mesh, &topology, &mesh.boundary_edges, &rows,
            &CoefficientInputs::default()).unwrap();
        for (axial_normal, bottom, top) in [(-1.,0,3), (1.,2,5)] {
            let pressure_dof = system.layout.global_dofs(0, &[bottom]).unwrap()[0];
            let velocity_dof = system.layout.global_dofs(1, &[top * 2]).unwrap()[0];
            let gain = (343. - axial_normal * mean) / 2.;
            let edge_scale = std::f64::consts::TAU * 0.08f64.powi(2);
            let expected_coupling = -gain * axial_normal * edge_scale / 12.;
            assert!((system.operator[pressure_dof][&velocity_dof].re - expected_coupling).abs() < 1e-12);
            assert!((system.operator[velocity_dof][&pressure_dof].re - expected_coupling).abs() < 1e-12);
            let expected_load = gain * edge_scale / 6.;
            assert!((system.load[pressure_dof].re - 2. * expected_load).abs() < 1e-12);
            assert!((system.load[pressure_dof].im - expected_load).abs() < 1e-12);
        }
    }

    #[test]
    fn nodal_essential_wall_source_tapers_at_shared_wall_nodes_and_keeps_the_axis_fixed() {
        let mut config: Value =
            serde_json::from_str(include_str!("../tests/fixtures/harmonic-mixed-open-duct.json")).unwrap();
        config["essentialByType"]["wallDrive"] =
            json!({"field":"U","component":1,"valuePointer":"/value","sampling":"node"});
        let plan = TransientPlan::from_json(&config["form"]).unwrap();
        let mesh = duct(4, 1);
        let n = mesh.nodes.len();
        let layout = StateLayout::new(&plan, &[n, 2 * n]).unwrap();
        let facets = [
            ([0,1],3), ([1,2],3), ([2,3],3), ([3,4],3),
            ([5,6],4), ([6,7],5), ([7,8],5), ([8,9],4),
        ];
        let rigid = json!({"type":"fixedRadial","value":{"expression":"0","unit":"1"}});
        let drive = json!({"type":"wallDrive","value":{"unit":"1",
            "expression":"(1+2*i)*((x-start)*(end-x)/(span*span/4))^2"}});
        let references = |source| [
            BoundSelection { tag:3, selection_id:"axis", row:&rigid },
            BoundSelection { tag:4, selection_id:"wall", row:&rigid },
            BoundSelection { tag:5, selection_id:"drive", row:source },
        ];
        let length_dimension = model_expression::unit("m").unwrap().1;
        let parameters = [("start",0.25), ("end",0.75), ("span",0.5)].into_iter()
            .map(|(name,value)| (name.into(), Scalar {value, dimension:length_dimension})).collect();
        let values = essential_values(&config, &plan, &layout, &references(&drive), &facets,
            &mesh.nodes, &parameters).unwrap();
        for index in 0..n {
            let [axial, radial] = layout.global_dofs(1, &[2*index,2*index+1]).unwrap().try_into().unwrap();
            assert!(!values.contains_key(&axial));
            let expected = if index == 7 { C {re:1.,im:2.} } else { C::default() };
            assert_eq!(values[&radial], expected);
        }
        let discontinuous = json!({"type":"wallDrive","value":{"unit":"1","expression":"1+i"}});
        assert!(essential_values(&config, &plan, &layout, &references(&discontinuous), &facets,
            &mesh.nodes, &parameters).unwrap_err().contains("Conflicting mixed essential values"));
    }
}

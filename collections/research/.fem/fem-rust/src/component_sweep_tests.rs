// Controlled, disposable multi-field data for the Surrogate replay benchmark.
// Use the actual scalar and vector assembly routes and their boundary handling.
#[test]
#[ignore = "offline component benchmark, writes traces when FULLMETA_FEM_OBSERVE_DIR is set"]
fn surrogate_component_sweep() {
    use crate::nodal_p1::{Cell, Problem, SolveOptions, VolumePoint};
    let package: Value = serde_json::from_str(include_str!("scenarios/elastic2d.json")).unwrap();
    let scalar = crate::weak_form::FormPlan::from_json(&json!({
        "dimension":2,"fieldComponents":1,
        "element":{"cell":"triangle","family":"lagrange","fieldComponents":1,"orders":[1]},
        "terms":[{"test":"gradient","trial":"gradient","coefficient":"k"}],
        "coefficients":{"k":1}
    }))
    .unwrap();
    let load = crate::weak_form::VolumeLoadPlan::from_json(
        &json!({"dimension":2,"fieldComponents":1,"test":"value"}),
    )
    .unwrap();
    let sizes: &[usize] = if std::env::var_os("FULLMETA_LARGE_SWEEP").is_some() {
        &[32, 48, 60]
    } else {
        &[6, 10, 14, 8, 12, 16]
    };
    for &n in sizes {
        let mesh = square_mesh(n);
        let mut mesh_map = map();
        mesh_map["domainCellSelections"]["domain"] =
            json!((0..mesh.triangles.len()).collect::<Vec<_>>());
        let cells = mesh
            .triangles
            .iter()
            .map(|&(nodes, _)| Cell {
                nodes,
                quadrature: vec![VolumePoint {
                    basis: [1. / 3.; 3],
                    weight: 1.,
                    symbols: vec![],
                }],
            })
            .collect::<Vec<_>>();
        let essential = mesh
            .nodes
            .iter()
            .enumerate()
            .filter(|(_, p)| p[0] == 0. || p[0] == 1. || p[1] == 0. || p[1] == 1.)
            .map(|(i, _)| (i, C::default()))
            .collect::<Vec<_>>();
        let problem = Problem {
            nodes: &mesh.nodes,
            cells: &cells,
            topology: crate::simplex_topology::TopologyPolicy {
                reject_duplicate_cells: true,
                reject_non_manifold_facets: true,
                require_all_nodes_used: true,
                require_nonempty_cells: true,
                determinant_tolerance: None,
            },
            form: &scalar,
            coefficient_matrices: &HashMap::new(),
            symbol_names: &[],
            boundaries: &[],
            essential: &essential,
            essential_plan: None,
            periodic: None,
            mean: None,
        };
        for p in 1..=3 {
            let mut cache = crate::SolverCache::default();
            for (a, b) in [(0.2, 0.4), (0.7, 0.3), (0.45, 0.75), (0.6, 0.55)] {
                if p == 1 {
                    let samples = cells
                        .iter()
                        .map(|cell| {
                            let center = |axis: usize| {
                                cell.nodes.iter().map(|&i| mesh.nodes[i][axis]).sum::<f64>() / 3.
                            };
                            let r2 = (center(0) - a).powi(2) + (center(1) - b).powi(2);
                            vec![vec![C {
                                re: (-25. * r2).exp(),
                                im: 0.,
                            }]]
                        })
                        .collect::<Vec<_>>();
                    let result = problem
                        .solve_with_volume_loads(
                            &SolveOptions {
                                backend: "faer",
                                ordering: "amd",
                                threads: 1,
                                residual_tolerance: 1e-7,
                            },
                            &mut cache,
                            Some((&load, &samples)),
                        )
                        .unwrap();
                    assert!(result.residual < 1e-7);
                    continue;
                }
                let (formulation, kz) = if p == 2 {
                    ("planeStress", 0.)
                } else {
                    ("planeStrain", 0.7)
                };
                let source = format!("exp(-25*((x/L-{a})^2+(y/L-{b})^2))");
                let forces = [1., a, -b][..p]
                    .iter()
                    .map(|w| q(&format!("({w})*{source}"), "N/m^3"))
                    .collect::<Vec<_>>();
                let model = json!({"scenario":{"profileId":"elastic-2d"},"model":{
                    "parameters":[{"id":"length","name":"Length","symbol":"L","expression":"1","unit":"m"}],
                    "variables":[],"pointwiseVariables":[],"integrations":[],"mesh":{"periodicPairIds":[]},
                    "study":[{"id":"harmonic","type":"frequencyDomain","physicsId":"wave",
                      "longitudinalWavenumber":{"real":q(&kz.to_string(),"rad/m"),"imaginary":q("0","rad/m")}}],
                    "materials":[{"id":"solid","selectionId":"domain","density":q("1","kg/m^3"),
                        "youngModulus":q("12","Pa"),"poissonRatio":"0.25","densityLossFactor":"0"}],
                    "physics":{"id":"wave","type":"elasticity","formulation":formulation,
                      "fixed":{"id":"fixed","type":"dirichlet","selectionId":"outer","value":q("0","m"),
                      "fieldValues":vec![q("0","m");p]},
                      "force":{"id":"force","type":"domainSource","selectionId":"domain","values":forces}}
                }});
                let parameters = crate::model_expression::resolve_parameters(
                    model
                        .pointer("/model/parameters")
                        .unwrap()
                        .as_array()
                        .unwrap(),
                    &model,
                )
                .unwrap();
                let case = harmonic_case("elastic-2d", formulation, 0.2, kz);
                let result = crate::prepared_vector_model::solve(
                    &case,
                    &package,
                    &model,
                    &mesh_map,
                    crate::prepared_vector_model::Mesh::Triangle(&mesh),
                    &parameters,
                    &mut cache,
                )
                .unwrap();
                assert_eq!(result.solution.real.len(), p * mesh.nodes.len());
                for &(node, _) in &essential {
                    for axis in 0..p {
                        let i = p * node + axis;
                        assert!(
                            result.solution.real[i].hypot(result.solution.imaginary[i]) < 1e-12
                        );
                    }
                }
                assert!(
                    result.solution.residual < 1e-7
                        && result.solution.real.iter().any(|x| x.abs() > 1e-12)
                );
            }
        }
    }
}

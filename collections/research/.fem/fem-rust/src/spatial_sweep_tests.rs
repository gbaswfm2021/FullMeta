// Six conforming tetrahedra per cube, sharing the low-to-high body diagonal.
fn component_cube(n: usize) -> crate::mesh3d::IndexedMesh3D {
    let mut mesh = crate::mesh3d::IndexedMesh3D {
        nodes: vec![],
        tetrahedra: vec![],
        boundary_faces: vec![],
        edge_selections: vec![],
    };
    let m = n + 1;
    for z in 0..=n {
        for y in 0..=n {
            for x in 0..=n {
                mesh.nodes.push([x, y, z].map(|v| v as f64 / n as f64));
            }
        }
    }
    for z in 0..n {
        for y in 0..n {
            for x in 0..n {
                let i = x + m * (y + m * z);
                let opposite = i + 1 + m + m * m;
                for (a, b) in [
                    (1, m),
                    (m, 1),
                    (1, m * m),
                    (m * m, 1),
                    (m, m * m),
                    (m * m, m),
                ] {
                    let nodes = [i, i + a, i + a + b, opposite];
                    mesh.tetrahedra.push((nodes, 1));
                    for face in [
                        [nodes[0], nodes[1], nodes[2]],
                        [nodes[1], nodes[2], nodes[3]],
                    ] {
                        if (0..3).any(|axis| {
                            [0., 1.]
                                .iter()
                                .any(|&v| face.iter().all(|&j| mesh.nodes[j][axis] == v))
                        }) {
                            mesh.boundary_faces.push((face, 2));
                        }
                    }
                }
            }
        }
    }
    assert_eq!(mesh.boundary_faces.len(), 12 * n * n);
    mesh
}

#[test]
#[ignore = "offline sparse graph benchmark"]
fn surrogate_spatial_sweep() {
    use crate::nodal_p1::{
        SolveOptions, TetraCell as Cell, TetraProblem as Problem, TetraVolumePoint as VolumePoint,
    };
    let package: Value = serde_json::from_str(include_str!("scenarios/elastic3d.json")).unwrap();
    let scalar = crate::weak_form::FormPlan::from_json(&json!({
        "dimension":3,"fieldComponents":1,
        "element":{"cell":"tetrahedron","family":"lagrange","fieldComponents":1,"orders":[1]},
        "terms":[{"test":"gradient","trial":"gradient","coefficient":"k"}],
        "coefficients":{"k":1}
    }))
    .unwrap();
    let load = crate::weak_form::VolumeLoadPlan::from_json(
        &json!({"dimension":3,"fieldComponents":1,"test":"value"}),
    )
    .unwrap();
    for n in [3usize, 5, 4, 6] {
        let mesh = component_cube(n);
        let mut mesh_map = map();
        mesh_map["dimension"] = json!(3);
        mesh_map["domainCellSelections"]["domain"] =
            json!((0..mesh.tetrahedra.len()).collect::<Vec<_>>());
        let cells = mesh
            .tetrahedra
            .iter()
            .map(|&(nodes, _)| Cell {
                nodes,
                quadrature: vec![VolumePoint {
                    basis: [0.25; 4],
                    weight: 1.,
                    symbols: vec![],
                }],
            })
            .collect::<Vec<_>>();
        let essential = mesh
            .nodes
            .iter()
            .enumerate()
            .filter(|(_, p)| {
                p[0] == 0. || p[0] == 1. || p[1] == 0. || p[1] == 1. || p[2] == 0. || p[2] == 1.
            })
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
        for p in [1, 3] {
            let mut cache = crate::SolverCache::default();
            for (a, b) in [(0.2, 0.4), (0.7, 0.3), (0.45, 0.75), (0.6, 0.55)] {
                if p == 1 {
                    let samples = cells
                        .iter()
                        .map(|cell| {
                            let center = |axis: usize| {
                                cell.nodes.iter().map(|&i| mesh.nodes[i][axis]).sum::<f64>() / 4.
                            };
                            let r2 = (center(0) - a).powi(2)
                                + (center(1) - b).powi(2)
                                + (center(2) - 0.4).powi(2);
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
                let (formulation, kz) = ("displacement", 0.0);
                let source = format!("exp(-25*((x/L-{a})^2+(y/L-{b})^2+(z/L-0.4)^2))");
                let forces = [1., a, -b][..p]
                    .iter()
                    .map(|w| q(&format!("({w})*{source}"), "N/m^3"))
                    .collect::<Vec<_>>();
                let model = json!({"scenario":{"profileId":"elastic-3d"},"model":{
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
                let case = harmonic_case("elastic-3d", formulation, 0.2, kz);
                let result = crate::prepared_vector_model::solve(
                    &case,
                    &package,
                    &model,
                    &mesh_map,
                    crate::prepared_vector_model::Mesh::Tetrahedron(&mesh),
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

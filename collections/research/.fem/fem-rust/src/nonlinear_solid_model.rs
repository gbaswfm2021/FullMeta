//! Development-only binding of a 3D, real, displacement-controlled solid.
//!
//! No Study route is registered by this module. It prepares mesh and model
//! inputs using shared selection, unit, boundary, and material contracts.
use crate::finite_strain_tetra::IsotropicMaterial;
use crate::model_expression::Scalar;
use crate::nonlinear_stationary_displacement::PrescribedDisplacement;
use crate::scenario_plan::ScenarioPlan;
use crate::simplex_topology::{
    self, DeterminantTolerance, SelectedFacetDuplicates, SelectedFacetOwnership,
    SelectedFacetPolicy, TopologyPolicy,
};
use serde_json::Value;
use std::collections::HashMap;

pub(crate) struct PreparedSolid {
    pub elements: Vec<[usize; 4]>,
    pub materials: Vec<IsotropicMaterial>,
    pub prescribed: Vec<PrescribedDisplacement>,
}

/// Quadratic displacement mesh prepared with the same model selections and
/// material contracts as the linear solid. Not a registered Study route.
pub(crate) struct PreparedSolidP2 {
    pub nodes: Vec<[f64; 3]>,
    pub elements: Vec<[usize; 10]>,
    pub materials: Vec<IsotropicMaterial>,
    pub prescribed: Vec<PrescribedDisplacement>,
}

fn reject_unsupported(model: &Value, profile: &str) -> Result<(), String> {
    for key in ["variables", "pointwiseVariables", "integrationOperators"] {
        if model
            .pointer(&format!("/model/{key}"))
            .and_then(Value::as_array)
            .is_some_and(|rows| !rows.is_empty())
        {
            return Err(format!("Finite-strain Study does not support model.{key}."));
        }
    }
    for key in ["periodicPairs", "periodicPairIds"] {
        if model
            .pointer(&format!("/model/mesh/{key}"))
            .and_then(Value::as_array)
            .is_some_and(|rows| !rows.is_empty())
        {
            return Err("Finite-strain Study does not support periodic mesh pairs.".into());
        }
    }
    let physics = model
        .pointer("/model/physics")
        .and_then(Value::as_object)
        .ok_or("Finite-strain Physics must be an object.")?;
    if crate::model_schema::physics_periodic_conditions(model.pointer("/model/physics").unwrap())
        .any(|v| v.get("enabled").and_then(Value::as_bool) != Some(false))
    {
        return Err("Finite-strain Study does not support periodic conditions.".into());
    }
    for (key, value) in physics {
        if value.get("enabled").and_then(Value::as_bool) == Some(false)
            || value.get("type").is_none()
        {
            continue;
        }
        if value.get("id").and_then(Value::as_str) != Some(key) {
            return Err(format!(
                "Finite-strain Physics input {key:?} has a missing or mismatched ID."
            ));
        }
        if value.get("type").and_then(Value::as_str) != Some("dirichlet") {
            return Err(format!(
                "Finite-strain Study does not support enabled Physics input {key:?}."
            ));
        }
    }
    // Inspect declared material expressions, not unrelated model strings. The
    // material evaluator normally injects harmonic frequency; zero must never
    // silently substitute for a frequency-dependent constitutive property.
    let properties = crate::model_schema::material_properties_for_profile(profile)?;
    for material in model
        .pointer("/model/materials")
        .and_then(Value::as_array)
        .ok_or("Materials must be an array.")?
    {
        for definition in properties {
            if definition
                .get("studyTypes")
                .and_then(Value::as_array)
                .is_some_and(|types| !types.iter().any(|v| v.as_str() == Some("stationary")))
            {
                continue;
            }
            let Some(key) = definition.get("key").and_then(Value::as_str) else {
                continue;
            };
            let Some(raw) = material.get(key).or_else(|| definition.get("default")) else {
                continue;
            };
            let expression =
                if definition.get("representation").and_then(Value::as_str) == Some("quantity") {
                    raw.get("expression").and_then(Value::as_str)
                } else {
                    raw.as_str()
                };
            if let Some(expression) = expression {
                let (_, names, _) = crate::model_expression::inspect(expression)?;
                if names
                    .iter()
                    .any(|name| ["t", "freq", "frequency", "omega", "i"].contains(&name.as_str()))
                {
                    return Err(format!(
                        "Finite-strain material {key:?} must be real and independent of time and frequency."
                    ));
                }
            }
        }
    }
    Ok(())
}

/// Resolve exactly one real material per tetrahedron and complete nodal xyz
/// essential constraints. Repeated compatible faces are merged using the
/// scenario's declared essential conflict policy. This does not solve.
pub(crate) fn prepare(
    package: &Value,
    formulation: &str,
    model: &Value,
    map: &Value,
    nodes: &[[f64; 3]],
    cells: &[([usize; 4], usize)],
    facets: &[([usize; 3], usize)],
    parameters: &HashMap<String, Scalar>,
) -> Result<PreparedSolid, String> {
    Ok(prepare_impl(package,formulation,model,map,nodes,cells,facets,parameters,false)?.0)
}

pub(crate) fn prepare_p2(
    package:&Value, formulation:&str, model:&Value, map:&Value,
    nodes:&[[f64;3]], cells:&[([usize;4],usize)], facets:&[([usize;3],usize)],
    parameters:&HashMap<String,Scalar>,
) -> Result<PreparedSolidP2,String> {
    let (solid,quadratic)=prepare_impl(package,formulation,model,map,nodes,cells,facets,parameters,true)?;
    let (nodes,elements)=quadratic.ok_or("Quadratic mesh preparation failed.")?;
    Ok(PreparedSolidP2{nodes,elements,materials:solid.materials,prescribed:solid.prescribed})
}

fn prepare_impl(
    package: &Value, formulation: &str, model: &Value, map: &Value,
    nodes: &[[f64; 3]], cells: &[([usize; 4], usize)], facets: &[([usize; 3], usize)],
    parameters: &HashMap<String, Scalar>, quadratic:bool,
) -> Result<(PreparedSolid,Option<(Vec<[f64;3]>,Vec<[usize;10]>)>),String> {
    let profile = package
        .get("id")
        .and_then(Value::as_str)
        .ok_or("Scenario ID is required.")?;
    if model.pointer("/scenario/profileId").and_then(Value::as_str) != Some(profile) {
        return Err("Model and scenario IDs differ.".into());
    }
    if map.get("schema").and_then(Value::as_str) != Some("fullmeta-mesh-map/6")
        || map.get("dimension").and_then(Value::as_u64) != Some(3)
    {
        return Err("Finite-strain Study needs a 3D fullmeta-mesh-map/6.".into());
    }
    reject_unsupported(model, profile)?;
    let elements: Vec<_> = cells.iter().map(|(nodes, _)| *nodes).collect();
    let topology = simplex_topology::tetrahedra(
        nodes,
        &elements,
        &[],
        TopologyPolicy {
            reject_duplicate_cells: true,
            reject_non_manifold_facets: true,
            require_all_nodes_used: true,
            require_nonempty_cells: true,
            determinant_tolerance: Some(DeterminantTolerance::Relative {
                fraction: 1e-14,
                reject_equal: true,
            }),
        },
    )?;
    let p2=if quadratic {Some(crate::simplex::tetra_p2_topology(nodes,&elements)?)} else {None};
    let mut edge_nodes=HashMap::new();
    if let Some((_,quadratic_elements))=&p2 {
        for cell in quadratic_elements {
            for (edge,(i,j)) in crate::simplex::TETRA_P2_EDGES.into_iter().enumerate() {
                let key=(cell[i].min(cell[j]),cell[i].max(cell[j]));
                if edge_nodes.insert(key,cell[4+edge]).is_some_and(|old|old!=cell[4+edge]) {
                    return Err("Inconsistent quadratic mesh edge.".into());
                }
            }
        }
    }
    let plan = ScenarioPlan::from_package(package, formulation)?;
    let selected = plan
        .selections
        .as_ref()
        .ok_or("Solid selection plan is required.")?
        .bind(
            model,
            map,
            &HashMap::from([
                (
                    "domainSources".into(),
                    cells.iter().map(|(_, tag)| *tag).collect(),
                ),
                (
                    "materials".into(),
                    cells.iter().map(|(_, tag)| *tag).collect(),
                ),
                (
                    "boundaries".into(),
                    facets.iter().map(|(_, tag)| *tag).collect(),
                ),
            ]),
        )?;
    if selected
        .get("domainSources")
        .is_some_and(|sources| !sources.is_empty())
    {
        return Err("Finite-strain body sources are unsupported.".into());
    }
    let rows = selected
        .get("materials")
        .ok_or("Solid material selection is required.")?
        .iter()
        .map(|row| (row.tag, row.row.clone()))
        .collect();
    let compiled = crate::material::CompiledMaterialAssignments::compile_for_study(
        profile,
        &rows,
        "stationary",
    )?;
    let values = compiled.position_independent_values(parameters, 0.)?;
    let mut materials = Vec::with_capacity(cells.len());
    for (_, tag) in cells {
        let row = values.get(tag).ok_or_else(|| format!("Material tag {tag} is missing or position-dependent; finite-strain elements require constant material."))?;
        if row.get("densityLoss").is_some_and(|loss| loss.value != 0.) {
            return Err("Finite-strain Study does not support nonzero material loss.".into());
        }
        let young = row
            .get("young")
            .ok_or("Solid material must supply Young's modulus.")?
            .value;
        let poisson = row
            .get("nu")
            .ok_or("Solid material must supply Poisson ratio.")?
            .value;
        if !young.is_finite()
            || young <= 0.
            || !poisson.is_finite()
            || poisson <= -1.
            || poisson >= 0.5
        {
            return Err("Invalid finite-strain isotropic material.".into());
        }
        materials.push(IsotropicMaterial { young, poisson });
    }
    let boundary_rows = selected
        .get("boundaries")
        .ok_or("Solid boundary selection is required.")?;
    if boundary_rows
        .iter()
        .any(|row| row.row.get("type").and_then(Value::as_str) != Some("dirichlet"))
    {
        return Err("Only prescribed displacement boundaries are supported.".into());
    }
    let inputs = crate::declared_boundary::compile_rows(
        package,
        formulation,
        boundary_rows.iter().map(|row| (row.tag, row.row)),
    )?;
    let tags: Vec<_> = boundary_rows.iter().map(|row| row.tag).collect();
    let chosen: Vec<_> = facets
        .iter()
        .copied()
        .filter(|(_, tag)| tags.contains(tag))
        .collect();
    topology.bind_selected_facets(
        &chosen,
        &tags,
        SelectedFacetPolicy {
            ownership: SelectedFacetOwnership::ExteriorOnly,
            duplicates: SelectedFacetDuplicates::KeepAll,
            require_positive_tag: true,
        },
    )?;
    let essential = plan
        .essential
        .get("dirichlet")
        .ok_or("Solid dirichlet essential form is required.")?;
    let mut constraints = HashMap::new();
    for (face, tag) in chosen {
        let input = inputs
            .get(&tag)
            .ok_or("Selected solid boundary input is missing.")?;
        if input.form_key().is_some() {
            return Err("Only essential displacement boundaries are supported.".into());
        }
        let mut face_nodes=face.to_vec();
        if quadratic {
            for (i,j) in [(0,1),(0,2),(1,2)] {
                let key=(face[i].min(face[j]),face[i].max(face[j]));
                face_nodes.push(*edge_nodes.get(&key).ok_or("Selected face has no quadratic edge node.")?);
            }
        }
        let coordinates=p2.as_ref().map_or(nodes,|(points,_)|points.as_slice());
        for node in face_nodes {
            let evaluated = input.evaluate(parameters, Some(coordinates[node]), &HashMap::new(), None)?;
            let displacement = essential.point_values(
                evaluated
                    .essential
                    .ok_or("Missing prescribed displacement.")?,
                evaluated.essential_vector.as_deref(),
                "solid boundary",
            )?;
            if displacement.len() != 3 {
                return Err("Solid prescribed displacement must have three components.".into());
            }
            for (axis, value) in displacement.into_iter().enumerate() {
                if !value.im.is_finite() || value.im != 0. {
                    return Err("Solid prescribed displacement must be real.".into());
                }
                essential.insert_real(
                    &mut constraints,
                    3 * node + axis,
                    value.re,
                    "solid boundary",
                )?;
            }
        }
    }
    let mut prescribed: Vec<_> = constraints
        .into_iter()
        .map(|(dof, value)| PrescribedDisplacement { dof, value })
        .collect();
    prescribed.sort_unstable_by_key(|value| value.dof);
    if prescribed.is_empty() {
        return Err("Finite-strain Study needs prescribed displacement nodes.".into());
    }
    Ok((PreparedSolid {
        elements,
        materials,
        prescribed,
    },p2))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    const NODES: [[f64; 3]; 4] = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [0., 0., 1.]];
    const CELLS: [([usize; 4], usize); 1] = [([0, 1, 2, 3], 1)];
    const FACETS: [([usize; 3], usize); 2] = [([0, 1, 2], 2), ([0, 1, 3], 3)];
    fn fixture() -> (Value, Value, Value) {
        let q = |expression: &str, unit: &str| json!({"expression":expression,"unit":unit});
        let model = json!({"scenario":{"profileId":"elastic-3d"},"model":{
            "materials":[{"id":"solid","selectionId":"domain","density":q("1","kg/m^3"),
                "youngModulus":q("12","Pa"),"poissonRatio":"0.25","densityLossFactor":"0"}],
            "physics":{"id":"elastic","type":"elasticity","formulation":"displacement",
                "a":{"id":"a","type":"dirichlet","selectionId":"faceA","value":q("0","m"),"fieldValues":[q("0","m"),q("0","m"),q("0","m")]},
                "b":{"id":"b","type":"dirichlet","selectionId":"faceB","value":q("0","m"),"fieldValues":[q("0","m"),q("0","m"),q("0","m")]}}
        }});
        let map = json!({"schema":"fullmeta-mesh-map/6","dimension":3,
            "physicalGroups":[{"selectionId":"domain","physicalTag":1}],
            "boundarySelections":[{"selectionId":"faceA","physicalTag":2},{"selectionId":"faceB","physicalTag":3}],"domainCellSelections":{}});
        (
            serde_json::from_str(include_str!("scenarios/elastic3d.json")).unwrap(),
            model,
            map,
        )
    }
    #[test]
    fn prepares_tagged_material_and_deduplicates_shared_boundary_nodes() {
        let (package, model, map) = fixture();
        let out = prepare(
            &package,
            "displacement",
            &model,
            &map,
            &NODES,
            &CELLS,
            &FACETS,
            &HashMap::new(),
        )
        .unwrap();
        assert_eq!(out.elements, vec![[0, 1, 2, 3]]);
        assert_eq!(out.materials[0].young, 12.);
        assert_eq!(out.materials[0].poisson, 0.25);
        assert_eq!(out.prescribed.len(), 12);
    }
    #[test]
    fn quadratic_boundaries_evaluate_expressions_at_shared_edge_nodes() {
        let (package,mut model,map)=fixture();
        for id in ["a","b"] {
            model["model"]["physics"][id]["fieldValues"][2]["expression"]=json!("0.1*x");
        }
        let out=prepare_p2(&package,"displacement",&model,&map,&NODES,&CELLS,&FACETS,&HashMap::new()).unwrap();
        assert_eq!(out.nodes.len(),10);assert_eq!(out.elements.len(),1);
        assert_eq!(out.prescribed.len(),27); // four vertices, five distinct selected-face edges
        for condition in &out.prescribed {
            let point=out.nodes[condition.dof/3];let axis=condition.dof%3;
            let expected=if axis==2 {0.1*point[0]} else {0.};
            assert!((condition.value-expected).abs()<1e-14);
        }
        let free_edge=out.elements[0][9]; // edge 2--3 lies on neither selected face
        assert!(!out.prescribed.iter().any(|condition|condition.dof/3==free_edge));
        model["model"]["physics"]["b"]["fieldValues"][2]["expression"]=json!("0.2*x");
        assert!(prepare_p2(&package,"displacement",&model,&map,&NODES,&CELLS,&FACETS,&HashMap::new()).is_err());
    }
    #[test]
    fn quadratic_preparation_feeds_shared_continuation() {
        let (package,mut model,map)=fixture();
        for id in ["a","b"] {model["model"]["physics"][id]["fieldValues"][2]["expression"]=json!("0.1*x");}
        let prepared=prepare_p2(&package,"displacement",&model,&map,&NODES,&CELLS,&FACETS,&HashMap::new()).unwrap();
        let options=crate::nonlinear_step::Options{absolute_tolerance:1e-10,relative_tolerance:1e-10,
            max_iterations:30,armijo:1e-4,minimum_step:1./65536.,linear_tolerance:1e-11,
            backend:"faer",ordering:"amd",threads:1};
        let steps=crate::nonlinear_stationary_displacement::solve_p2(&prepared.nodes,&prepared.elements,
            &prepared.materials,&prepared.prescribed,&[0.5,1.],1.,0.1,
            crate::simplex::DeterminantTolerance::Relative(1e-14),&options,
            &mut crate::solver_common::SolverCache::default()).unwrap();
        assert_eq!(steps.len(),2);
        for step in steps {
            assert!(step.energy>0. && step.min_det_f>0. && step.max_free_residual<1e-9);
            for condition in &prepared.prescribed {
                assert!((step.state[condition.dof]-step.factor*condition.value).abs()<1e-10);
            }
            for axis in 0..3 {
                let total:f64=(0..prepared.nodes.len()).map(|node|step.reactions[3*node+axis]).sum();
                assert!(total.abs()<1e-9);
            }
        }
        let run=crate::nonlinear_solid_pipeline::prepare_run_p2(&package,"displacement",&model,&map,
            &NODES,&CELLS,&FACETS,&HashMap::new(),"quadratic",&[0.5,1.],1.,0.1,
            crate::simplex::DeterminantTolerance::Relative(1e-14),&options,
            &mut crate::solver_common::SolverCache::default()).unwrap();
        assert_eq!(run.field.document["sourceElementOrder"],2);
        assert_eq!(run.field.document["tetrahedra"].as_array().unwrap().len(),8);
    }
    #[test]
    fn rejects_conflicting_and_unsupported_inputs() {
        let (package, mut model, map) = fixture();
        model["model"]["physics"]["b"]["fieldValues"][2]["expression"] = json!("0.1");
        assert!(
            prepare(
                &package,
                "displacement",
                &model,
                &map,
                &NODES,
                &CELLS,
                &FACETS,
                &HashMap::new()
            )
            .is_err()
        );
        let (_, mut model, _) = fixture();
        model["model"]["physics"]["force"] = json!({"id":"force","type":"domainSource"});
        assert!(
            prepare(
                &package,
                "displacement",
                &model,
                &map,
                &NODES,
                &CELLS,
                &FACETS,
                &HashMap::new()
            )
            .err()
            .unwrap()
            .contains("does not support")
        );
        let (_, mut model, _) = fixture();
        model["model"]["materials"][0]["youngModulus"]["expression"] = json!("freq*1 Pa/Hz");
        assert!(
            prepare(
                &package,
                "displacement",
                &model,
                &map,
                &NODES,
                &CELLS,
                &FACETS,
                &HashMap::new()
            )
            .is_err()
        );
    }

    #[test]
    fn prepared_mesh_and_boundaries_feed_displacement_continuation() {
        let (package, mut model, map) = fixture();
        for id in ["a", "b"] {
            model["model"]["physics"][id]["fieldValues"][2]["expression"] = json!("0.1*x");
        }
        let options = crate::nonlinear_step::Options {
            absolute_tolerance: 1e-11,
            relative_tolerance: 1e-10,
            max_iterations: 30,
            armijo: 1e-4,
            minimum_step: 1. / 65536.,
            linear_tolerance: 1e-10,
            backend: "faer",
            ordering: "amd",
            threads: 1,
        };
        let run = crate::nonlinear_solid_pipeline::prepare_run(
            &package,
            "displacement",
            &model,
            &map,
            &NODES,
            &CELLS,
            &FACETS,
            &HashMap::new(),
            "study",
            &[0.5, 1.],
            1.,
            0.1,
            crate::simplex::DeterminantTolerance::Relative(1e-14),
            &options,
            &mut crate::solver_common::SolverCache::default(),
        )
        .unwrap();
        let final_step = run.steps.last().unwrap();
        assert!((final_step.state[5] - 0.1).abs() < 1e-10);
        assert_eq!(run.field.document["studyId"], "study");
        assert!(
            (run.field.document["fields"]["uz"]["real"][1]
                .as_f64()
                .unwrap()
                - 0.1)
                .abs()
                < 1e-10
        );
        assert!(run.field.document.get("frequencyHz").is_none());
        assert!(final_step.energy > 0. && final_step.min_det_f > 0.);
        for axis in 0..3 {
            let resultant: f64 = (0..4)
                .map(|node| final_step.reactions[3 * node + axis])
                .sum();
            assert!(resultant.abs() < 1e-10);
        }
    }

    #[test]
    fn affine_forty_mm_cube_matches_stvk_energy_and_reactions_with_free_center() {
        // A 100 mm cube, twelve tetrahedra from its triangulated exterior to
        // the free center. Exactly eight boundary nodes have prescribed DOFs.
        let l: f64 = 0.1;
        let nodes = [
            [0., 0., 0.], [l, 0., 0.], [0., l, 0.], [l, l, 0.],
            [0., 0., l], [l, 0., l], [0., l, l], [l, l, l],
            [l / 2., l / 2., l / 2.],
        ];
        let faces: [[usize; 3]; 12] = [
            [0, 1, 3], [0, 3, 2], [4, 5, 7], [4, 7, 6],
            [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6],
            [0, 2, 6], [0, 6, 4], [1, 3, 7], [1, 7, 5],
        ];
        let cells: Vec<_> = faces.iter().map(|face| {
            let [a, b, c] = *face;
            let va = nodes[a];
            let vb = std::array::from_fn::<_, 3, _>(|i| nodes[b][i] - va[i]);
            let vc = std::array::from_fn::<_, 3, _>(|i| nodes[c][i] - va[i]);
            let vd = std::array::from_fn::<_, 3, _>(|i| nodes[8][i] - va[i]);
            let det = vb[0] * (vc[1] * vd[2] - vc[2] * vd[1])
                - vb[1] * (vc[0] * vd[2] - vc[2] * vd[0])
                + vb[2] * (vc[0] * vd[1] - vc[1] * vd[0]);
            assert!(det.abs() > 1e-12, "fixture tetrahedron is degenerate");
            (if det > 0. { [a, b, c, 8] } else { [a, c, b, 8] }, 1)
        }).collect();
        let facets: Vec<_> = faces.iter().map(|face| (*face, 2)).collect();
        let q = |expression: &str, unit: &str| json!({"expression":expression,"unit":unit});
        let model = json!({"scenario":{"profileId":"finite-strain-3d"},"model":{
            "materials":[{"id":"solid","selectionId":"domain",
                "youngModulus":q("9.8e6","Pa"),"poissonRatio":"0.45"}],
            "physics":{"id":"elastic","type":"elasticity","formulation":"displacement",
                "fixed":{"id":"fixed","type":"dirichlet","selectionId":"surface",
                    "value":q("0","m"),"fieldValues":[q("0","m"),q("0","m"),q("0.4*z","m")]}}
        }});
        let map = json!({"schema":"fullmeta-mesh-map/6","dimension":3,
            "physicalGroups":[{"selectionId":"domain","physicalTag":1}],
            "boundarySelections":[{"selectionId":"surface","physicalTag":2}],"domainCellSelections":{}});
        let package: Value = serde_json::from_str(include_str!("../tests/fixtures/finitestrain3d.json")).unwrap();
        let options = crate::nonlinear_step::Options {
            absolute_tolerance: 1e-10, relative_tolerance: 1e-10, max_iterations: 60,
            armijo: 1e-4, minimum_step: 1. / 65536., linear_tolerance: 1e-11,
            backend: "faer", ordering: "amd", threads: 1,
        };
        let factors = [0.0025, 0.025, 0.25, 0.5, 0.75, 1.];
        let run = crate::nonlinear_solid_pipeline::prepare_run(
            &package, "displacement", &model, &map, &nodes, &cells, &facets,
            &HashMap::new(), "study", &factors, 1., 0.04,
            crate::simplex::DeterminantTolerance::Relative(1e-14), &options,
            &mut crate::solver_common::SolverCache::default(),
        ).unwrap();
        assert_eq!(run.steps.len(), factors.len());
        let lambda = 30_413_793.103_448_275_f64;
        let mu = 3_379_310.344_827_586_f64;
        for (step, &factor) in run.steps.iter().zip(&factors) {
            let stretch = 1. + 0.4 * factor;
            let green = (stretch * stretch - 1.) / 2.;
            let energy = 0.5 * (lambda + 2. * mu) * green * green * l * l * l;
            let force = stretch * (lambda + 2. * mu) * green * l * l;
            assert!((step.factor - factor).abs() < 1e-14);
            assert!((step.min_det_f - stretch).abs() < 1e-9);
            assert!((step.energy - energy).abs() < 1e-7 + 1e-8 * energy.abs());
            assert!(step.max_constraint_error < 1e-10);
            assert!(step.max_free_residual < 1e-4);
            for (node, x) in nodes.iter().enumerate() {
                assert!(step.state[3 * node].abs() < 1e-9);
                assert!(step.state[3 * node + 1].abs() < 1e-9);
                assert!((step.state[3 * node + 2] - 0.4 * factor * x[2]).abs() < 1e-9);
            }
            let top: f64 = [4, 5, 6, 7].iter().map(|&node| step.reactions[3 * node + 2]).sum();
            let bottom: f64 = [0, 1, 2, 3].iter().map(|&node| step.reactions[3 * node + 2]).sum();
            assert!((top - force).abs() < 1e-4 + 1e-8 * force.abs());
            assert!((bottom + force).abs() < 1e-4 + 1e-8 * force.abs());
            for axis in 0..3 {
                let resultant: f64 = (0..nodes.len()).map(|node| step.reactions[3 * node + axis]).sum();
                assert!(resultant.abs() < 1e-4 + 1e-8 * force.abs());
            }
        }
        let final_step = run.steps.last().unwrap();
        assert!((final_step.energy - 4282.262_068_965_517).abs() < 1e-4);
        assert!((final_step.state[3 * 8 + 2] - 0.02).abs() < 1e-9);
        assert!((final_step.state[3 * 7 + 2] - 0.04).abs() < 1e-9);
        assert_eq!(run.field.document["studyId"], "study");
        assert!((run.field.document["fields"]["uz"]["real"][7].as_f64().unwrap() - 0.04).abs() < 1e-9);
        assert!((run.field.document["diagnostics"]["strainEnergyJ"].as_f64().unwrap() - 4282.262_068_965_517).abs() < 1e-4);
        assert!((run.field.document["diagnostics"]["minimumDetF"].as_f64().unwrap() - 1.4).abs() < 1e-9);
    }
}

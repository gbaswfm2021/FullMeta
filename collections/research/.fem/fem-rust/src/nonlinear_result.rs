//! Scenario-declared result data for a coupled stationary nodal solution.
//!
//! This adapter supplies the existing declarative ResultPlan. It does not pick
//! physical fields, field units, filenames, or publish a successful Study.
use crate::C;
use crate::nonlinear_step::Solution;
use crate::nonlinear_volume::NonlinearTriangleMesh;
use crate::result_contract::ResultData;
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::Path,
};

pub(crate) fn continuation_schema(plan: &Value) -> Result<&str, String> {
    plan.pointer("/document/object/schema/literal")
        .and_then(Value::as_str)
        .filter(|schema| !schema.is_empty())
        .ok_or_else(|| "Nodal continuation needs a declared result schema.".into())
}

/// Require the selected field as the published output of a completed run of
/// the same nonlinear formulation. Only the source path and SHA are supplied
/// by the model. The adjacent receipt identifies the source run.
pub(crate) fn verify_continuation_receipt(
    path: &Path,
    document: &Value,
    profile: &str,
    formulation: &str,
) -> Result<Value, String> {
    let (Some(output), Some(filename)) = (path.parent(), path.file_name().and_then(|s| s.to_str()))
    else {
        return Err("Nodal continuation needs a saved Study field in its output folder.".into());
    };
    let run = output
        .parent()
        .filter(|run| {
            output.ends_with("output") && run.parent().is_some_and(|dir| dir.ends_with("fem_runs"))
        })
        .ok_or("Nodal continuation needs a saved Study field in its output folder.")?;
    let run_id = run
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| name.starts_with("study-"))
        .ok_or("Nodal continuation needs a Study run ID.")?;
    let receipt = run.join("run.json");
    let canonical = receipt
        .canonicalize()
        .map_err(|error| format!("Cannot resolve the nodal continuation Study receipt: {error}"))?;
    if canonical != receipt {
        return Err(
            "The nodal continuation Study receipt must be in the source run folder.".into(),
        );
    }
    let metadata = fs::metadata(&receipt).map_err(|error| error.to_string())?;
    if !metadata.is_file() || metadata.len() > 100 * 1024 * 1024 {
        return Err(
            "The nodal continuation Study receipt must be a regular JSON file of at most 100 MiB."
                .into(),
        );
    }
    let bytes = fs::read(&receipt).map_err(|error| error.to_string())?;
    let record: Value = serde_json::from_slice(&bytes)
        .map_err(|error| format!("Invalid nodal continuation Study receipt: {error}"))?;
    let field_path = format!("output/{filename}");
    validate_continuation_receipt(&record, document, run_id, &field_path, profile, formulation)?;
    Ok(record)
}

/// Only for the initial iterate. Interpolate checked DOFs (including logarithms)
/// before applying the target constraints and solving on the target mesh.
pub(crate) fn transfer_initial_iterate(
    source: &NonlinearTriangleMesh,
    target: &NonlinearTriangleMesh,
    values: &[f64],
) -> Result<Vec<f64>, String> {
    use crate::nodal_transfer::{InputField, NodalTransfer};
    let layout = source.field_layout();
    if layout != target.field_layout() || values.len() != source.dof_count() {
        return Err("Incompatible nonlinear continuation layout.".into());
    }
    let mut fields = Vec::new();
    for (name, count) in &layout {
        let mut data = Vec::new();
        for i in 0..source.nodes().len() {
            for j in 0..*count {
                data.push(values[source.field_dof(name, i, j)?]);
            }
        }
        fields.push(InputField {
            name: name.clone(), components: *count, unit: "solver-coordinate".into(), values: data,
        });
    }
    let cells = source.cells().into_iter().map(|c| c.0).collect::<Vec<_>>();
    let lookup = NodalTransfer::new(source.nodes(), &cells, fields)?;
    let mut result = vec![f64::NAN; target.dof_count()];
    for (i, p) in target.nodes().iter().enumerate() {
        for field in lookup.sample([p[0], p[1]])?.fields {
            for (component, v) in field.values.into_iter().enumerate() {
                result[target.field_dof(&field.name, i, component)?] = v;
            }
        }
    }
    if result.iter().any(|v| !v.is_finite()) {
        return Err("Incomplete interpolated initial state.".into());
    }
    Ok(result)
}

fn validate_continuation_receipt(
    record: &Value,
    document: &Value,
    run_id: &str,
    field_path: &str,
    profile: &str,
    formulation: &str,
) -> Result<(), String> {
    let read = |pointer| record.pointer(pointer).and_then(Value::as_str);
    let study_id = read("/study/id").filter(|id| !id.is_empty());
    if read("/schema") != Some("fullmeta-run/1")
        || read("/kind") != Some("study")
        || read("/runId") != Some(run_id)
        || read("/state") != Some("completed")
        || read("/completedAt").is_none_or(str::is_empty)
        || read("/solver/studyType") != Some("stationary")
        || read("/solver/formulation") != Some(formulation)
        || read("/solver/execution/kind") != Some("nonlinearTriangleP1")
        || read("/model/snapshot/scenario/profileId") != Some(profile)
        || read("/artifacts/fields") != Some(field_path)
        || study_id.is_none()
        || document.get("studyId").and_then(Value::as_str) != study_id
        || document.get("fieldConvention").and_then(Value::as_str) != Some("stationary")
    {
        return Err("Select the saved nodal field of a completed stationary Study with the same nonlinear formulation.".into());
    }
    Ok(())
}

/// Invert the declared mapping into the solver's nodal DOF layout. For
/// transformed fields the raw coefficients are the actual unknowns and must
/// agree with the co-published physical nodal values.
pub(crate) fn continuation_values(
    mesh: &NonlinearTriangleMesh,
    document: &Value,
    plan: &Value,
    mapping: &Value,
) -> Result<Vec<f64>, String> {
    let cells = mesh.cells();
    let mut saved: HashSet<_> =
        crate::prepared_cell_field::saved_cell_keys::<3>(document, mesh.nodes(), cells.len())?
            .into_iter()
            .collect();
    if saved.len() != cells.len()
        || cells.iter().any(|(nodes, _)| {
            let mut key = *nodes;
            key.sort_unstable();
            !saved.remove(&key)
        })
    {
        return Err("The nodal continuation field and Study must use the same mesh.".into());
    }
    let result_plan = plan
        .pointer("/document/object/fields/object")
        .ok_or("Nodal continuation needs declared nodal result fields.")?;
    let read_series = |name: &str| -> Result<Vec<f64>, String> {
        let declared = result_plan.get(name).and_then(|field| field.get("field"));
        let unit = declared
            .and_then(|field| field.get("unit"))
            .and_then(Value::as_str)
            .filter(|unit| !unit.is_empty())
            .ok_or_else(|| format!("Nodal continuation result {name:?} has no declared unit."))?;
        let field = document.get("fields").and_then(|fields| fields.get(name));
        let count = mesh.nodes().len();
        let values = field
            .filter(|field| field.get("unit").and_then(Value::as_str) == Some(unit))
            .filter(|field| {
                field
                    .get("imag")
                    .and_then(Value::as_array)
                    .is_some_and(|items| {
                        items.len() == count && items.iter().all(|value| value.as_f64() == Some(0.))
                    })
            })
            .and_then(|field| field.get("real").and_then(Value::as_array))
            .filter(|items| items.len() == count)
            .ok_or_else(|| {
                format!("Nodal continuation result {name:?} needs real nodal data in {unit}.")
            })?;
        values
            .iter()
            .map(|value| {
                value.as_f64().filter(|x| x.is_finite()).ok_or_else(|| {
                    format!("Nodal continuation result {name:?} contains a non-finite value.")
                })
            })
            .collect()
    };
    let fields = mapping
        .get("fields")
        .and_then(Value::as_array)
        .ok_or("Nodal continuation needs a result mapping.")?;
    let mut values = vec![f64::NAN; mesh.dof_count()];
    for entry in fields {
        let name = entry
            .get("field")
            .and_then(Value::as_str)
            .ok_or("Nodal continuation field mapping needs a field name.")?;
        let count = mesh
            .field_layout()
            .iter()
            .find(|(id, _)| id == name)
            .map(|(_, n)| *n)
            .ok_or("Nodal continuation field mapping names an unknown field.")?;
        let names = entry
            .get("components")
            .and_then(Value::as_array)
            .filter(|names| names.len() == count)
            .ok_or("Nodal continuation field mapping needs every component.")?;
        let transform = entry
            .get("outputTransform")
            .map(|transform| {
                let reference = transform
                    .get("reference")
                    .and_then(Value::as_f64)
                    .filter(|x| x.is_finite() && *x > 0.)
                    .filter(|_| transform.get("type").and_then(Value::as_str) == Some("exp"))
                    .ok_or("Nodal continuation field has an invalid exponential transform.")?;
                let raw = transform
                    .get("rawComponents")
                    .and_then(Value::as_array)
                    .filter(|names| names.len() == count)
                    .ok_or("Nodal continuation field is missing raw component names.")?;
                Ok::<_, String>((reference, raw))
            })
            .transpose()?;
        for (component, source) in names.iter().enumerate() {
            let source = source
                .as_str()
                .ok_or("Invalid nodal continuation result name.")?;
            let physical = read_series(source)?;
            let nodal = if let Some((reference, raw_names)) = transform {
                let raw = read_series(
                    raw_names[component]
                        .as_str()
                        .ok_or("Invalid raw nodal continuation result name.")?,
                )?;
                if raw.iter().zip(&physical).any(|(&log_value, &physical)| {
                    let reconstructed = (reference.ln() + log_value).exp();
                    !reconstructed.is_finite()
                        || reconstructed <= 0.
                        || physical <= 0.
                        || (reconstructed / physical - 1.).abs() > 1e-12
                }) {
                    return Err(format!(
                        "The physical and raw nodal results for {source:?} disagree."
                    ));
                }
                raw
            } else {
                physical
            };
            for (node, value) in nodal.into_iter().enumerate() {
                let dof = mesh.field_dof(name, node, component)?;
                if values[dof].is_finite() {
                    return Err("Nodal continuation repeats a result component.".into());
                }
                values[dof] = value;
            }
        }
    }
    if values.iter().any(|x| !x.is_finite()) {
        return Err("Nodal continuation requires all active nonlinear result components.".into());
    }
    Ok(values)
}

/// Map each declared field component to a named result series. Optional
/// cellOutput records centroid values, padded to a declared component count.
pub(crate) fn data(
    mesh: &NonlinearTriangleMesh,
    solution: &Solution,
    mapping: &Value,
) -> Result<ResultData, String> {
    let entries = mapping
        .get("fields")
        .and_then(Value::as_array)
        .filter(|entries| !entries.is_empty())
        .ok_or("Nonlinear result mapping needs fields.")?;
    let last = solution
        .history
        .last()
        .ok_or("Nonlinear result has no convergence history.")?;
    if solution.state.len() != mesh.dof_count()
        || solution.state.iter().any(|v| !v.is_finite())
        || solution.history.iter().any(|step| {
            !step.scaled_residual.is_finite()
                || step.scaled_residual < 0.
                || !step.step.is_finite()
                || !(0.0..=1.0).contains(&step.step)
        })
        || solution
            .history
            .windows(2)
            .any(|rows| rows[1].iteration <= rows[0].iteration)
    {
        return Err("Nonlinear result state or convergence history is invalid.".into());
    }
    let cells = mesh.cells();
    let mut series = HashMap::new();
    let mut matrices = HashMap::new();
    let mut seen_fields = HashSet::new();
    for entry in entries {
        let field = entry
            .get("field")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty() && s.len() <= 128)
            .ok_or("Nonlinear result field name is invalid.")?;
        if !seen_fields.insert(field) {
            return Err(format!("Nonlinear result field {field:?} is repeated."));
        }
        let mut nodal = mesh.nodal_values(field, &solution.state)?;
        let components = nodal.first().ok_or("Nonlinear result has no nodes.")?.len();
        if let Some(transform) = entry.get("outputTransform") {
            if transform.get("type").and_then(Value::as_str) != Some("exp") {
                return Err("Unknown nonlinear result output transform.".into());
            }
            let reference = transform.get("reference").and_then(Value::as_f64)
                .filter(|x| x.is_finite() && *x > 0.)
                .ok_or("Exponential result transform needs a positive finite reference.")?;
            let raw_names = transform.get("rawComponents").and_then(Value::as_array)
                .filter(|names| names.len() == components)
                .ok_or("Exponential result transform needs raw component names.")?;
            if entry.get("cellOutput").is_some() {
                return Err("Cell output for nonlinear exponential fields is not supported.".into());
            }
            for (component, name) in raw_names.iter().enumerate() {
                let name = name.as_str().filter(|s| !s.is_empty() && s.len() <= 128)
                    .ok_or("Raw nonlinear result component name is invalid.")?;
                let values = nodal.iter().map(|row| C { re: row[component], im: 0. }).collect();
                if series.insert(name.to_owned(), values).is_some() {
                    return Err(format!("Nonlinear result component {name:?} is repeated."));
                }
            }
            for row in &mut nodal {
                for value in row {
                    *value = (reference.ln() + *value).exp();
                    if !value.is_finite() || *value <= 0. {
                        return Err("Exponential result transform is not finite and positive.".into());
                    }
                }
            }
        }
        let names = entry
            .get("components")
            .and_then(Value::as_array)
            .filter(|values| values.len() == components)
            .ok_or("Nonlinear result component mapping has the wrong shape.")?;
        for (component, name) in names.iter().enumerate() {
            let name = name
                .as_str()
                .filter(|s| !s.is_empty() && s.len() <= 128)
                .ok_or("Nonlinear result component name is invalid.")?;
            let values = nodal
                .iter()
                .map(|row| C {
                    re: row[component],
                    im: 0.,
                })
                .collect();
            if series.insert(name.to_owned(), values).is_some() {
                return Err(format!("Nonlinear result component {name:?} is repeated."));
            }
        }
        if let Some(output) = entry.get("cellOutput") {
            let name = output
                .get("name")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty() && s.len() <= 128)
                .ok_or("Nonlinear cell result needs a name.")?;
            let padded = output
                .get("components")
                .and_then(Value::as_u64)
                .and_then(|v| usize::try_from(v).ok())
                .filter(|&v| v >= components && v <= 3)
                .ok_or("Nonlinear cell result has an invalid component count.")?;
            let rows = cells
                .iter()
                .map(|(vertices, _)| {
                    let mut row = vec![C::default(); padded];
                    for &node in vertices {
                        for component in 0..components {
                            row[component].re += nodal[node][component] / 3.;
                        }
                    }
                    row
                })
                .collect::<Vec<_>>();
            if rows.iter().flatten().any(|value| !value.re.is_finite()) {
                return Err("Nonlinear cell result contains a non-finite value.".into());
            }
            if matrices.insert(name.to_owned(), rows).is_some() {
                return Err(format!("Nonlinear cell result {name:?} is repeated."));
            }
        }
    }
    let cell_records = cells
        .iter()
        .map(|(nodes, tag)| json!({"nodes":nodes,"materialTag":tag}))
        .collect::<Vec<_>>();
    let history = solution
        .history
        .iter()
        .map(|step| {
            json!({"iteration":step.iteration,
        "scaledResidual":step.scaled_residual,"step":step.step,"method":step.method})
        })
        .collect::<Vec<_>>();
    let values = HashMap::from([
        ("nodes".into(), json!(mesh.nodes())),
        ("cells".into(), json!(cell_records)),
        ("unknowns".into(), json!(mesh.dof_count())),
        ("cellCount".into(), json!(cells.len())),
        ("iterations".into(), json!(last.iteration)),
        ("residual".into(), json!(last.scaled_residual)),
        ("history".into(), json!(history)),
    ]);
    Ok(ResultData {
        values,
        complex: HashMap::new(),
        series,
        matrices,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::nonlinear_step::{Iteration, Solution};
    use crate::nonlinear_volume::NonlinearVolumePlan;
    use crate::result_contract::ResultPlan;

    #[test]
    fn completed_nodal_continuation_restarts_all_fields_at_new_boundaries() {
        use crate::nonlinear_setup::{InitialComponent, InitialField, initial_state};
        use crate::nonlinear_stationary::NormalConstraint;

        let form = NonlinearVolumePlan::from_json(&json!({
            "format":"fullmeta-nonlinear-volume/1","dimension":2,
            "fields":[{"id":"v","components":2},{"id":"scalar","components":1}],
            "bindings":[{"symbol":"u","field":"v","component":0,"operator":"value"}],
            "coefficients":{"z":0},"terms":[{"field":"scalar","test":"value","sources":["z"]}]
        }))
        .unwrap();
        let mesh = NonlinearTriangleMesh::prepare(
            &form,
            &[[0., 0., 0.], [1., 0., 0.], [0., 1., 0.]],
            &[([0, 1, 2], 7)],
            &json!({}),
            "standard",
        )
        .unwrap();
        let solution = Solution {
            state: vec![1., 0., 2., 4., 3., 6., -2., -1.5, 0.5],
            history: vec![Iteration {
                iteration: 1,
                scaled_residual: 1e-12,
                step: 1.,
                method: "newton",
            }],
        };
        let mapping = json!({"fields":[{"field":"v","components":["vx","vy"]},
            {"field":"scalar","components":["physical"],
             "outputTransform":{"type":"exp","reference":0.5,"rawComponents":["logValue"]}}]});
        let plan = json!({"document":{"object":{
            "schema":{"literal":"stationary-test/1"},"studyId":{"literal":"study"},
            "fieldConvention":{"literal":"stationary"},"nodes":{"input":"nodes"},
            "triangles":{"input":"cells"},"fields":{"object":{
                "vx":{"field":{"input":"vx","unit":"m/s","source":"solved"}},
                "vy":{"field":{"input":"vy","unit":"m/s","source":"solved"}},
                "logValue":{"field":{"input":"logValue","unit":"1","source":"solved"}},
                "physical":{"field":{"input":"physical","unit":"Pa","source":"derived"}}}}}},
            "csv":[{"header":"iterations","input":"iterations","format":"integer"}]});
        let data = data(&mesh, &solution, &mapping).unwrap();
        let document = ResultPlan::from_json(&plan)
            .unwrap()
            .document(&data)
            .unwrap();
        let record = json!({"schema":"fullmeta-run/1","kind":"study","runId":"study-example",
            "state":"completed","completedAt":"2026-01-01T00:00:00.000Z","study":{"id":"study"},
            "solver":{"studyType":"stationary","formulation":"logarithmic",
                      "execution":{"kind":"nonlinearTriangleP1"}},
            "model":{"snapshot":{"scenario":{"profileId":"test-profile"}}},
            "artifacts":{"fields":"output/mean.json"}});
        let verify = |record, formulation| {
            validate_continuation_receipt(
                record,
                &document,
                "study-example",
                "output/mean.json",
                "test-profile",
                formulation,
            )
        };
        assert!(verify(&record, "logarithmic").is_ok());
        assert!(verify(&record, "physical").is_err());
        let mut failed = record.clone();
        failed["state"] = json!("failed");
        assert!(verify(&failed, "logarithmic").is_err());
        let values = continuation_values(&mesh, &document, &plan, &mapping).unwrap();
        assert_eq!(values, solution.state);
        for (pointer, bad) in [
            ("/fields/logValue/unit", json!("Pa")),
            ("/fields/logValue/real", json!([-2., -1.5])),
            ("/fields/physical/real/1", json!(2.)),
            ("/fields/vy/imag/1", json!(1.)),
            ("/nodes/0/0", json!(0.1)),
            ("/triangles/0/nodes/1", json!(0)),
        ] {
            let mut bad_document = document.clone();
            *bad_document.pointer_mut(pointer).unwrap() = bad;
            assert!(
                continuation_values(&mesh, &bad_document, &plan, &mapping).is_err(),
                "{pointer}"
            );
        }
        let zero = || InitialComponent {
            value: 0.,
            residual_scale: 1.,
            lower: None,
            upper: None,
            positive_log: false,
        };
        let fields = [
            InitialField {
                field: "v".into(),
                components: vec![zero(), zero()],
            },
            InitialField {
                field: "scalar".into(),
                components: vec![zero()],
            },
        ];
        let mut initial = initial_state(&mesh, &fields).unwrap();
        let wall = [NormalConstraint {
            dofs: [2, 3],
            normals: vec![[0., 1.]],
        }];
        initial
            .apply_nodal_continuation(values, &wall, &[(0, 1.5), (6, -1.8)])
            .unwrap();
        assert_eq!(
            initial.values,
            vec![1.5, 0., 2., 0., 3., 6., -1.8, -1.5, 0.5]
        );
    }

    #[test]
    fn projects_multiple_fields_and_cell_vectors_through_existing_result_contract() {
        let form = json!({"format":"fullmeta-nonlinear-volume/1","dimension":2,
            "fields":[{"id":"v","components":2},{"id":"p","components":1}],
            "bindings":[{"symbol":"u","field":"v","component":0,"operator":"value"}],
            "coefficients":{"z":0},"terms":[{"field":"p","test":"value","sources":["z"]}]});
        let plan = NonlinearVolumePlan::from_json(&form).unwrap();
        let mesh = NonlinearTriangleMesh::prepare(
            &plan,
            &[[0., 0., 0.], [1., 0., 0.], [0., 1., 0.]],
            &[([0, 1, 2], 7)],
            &json!({}),
            "standard",
        )
        .unwrap();
        let solution = Solution {
            state: vec![1., 2., 2., 4., 3., 6., 100., 101., 102.],
            history: vec![Iteration {
                iteration: 3,
                scaled_residual: 1e-12,
                step: 1.,
                method: "newton",
            }],
        };
        let mapping = json!({"fields":[
            {"field":"v","components":["ux","ur"],"cellOutput":{"name":"velocity","components":3}},
            {"field":"p","components":["pressure"]}]});
        let result_data = data(&mesh, &solution, &mapping).unwrap();
        let result_plan = ResultPlan::from_json(&json!({"document":{"object":{
            "fields":{"object":{"ux":{"field":{"input":"ux","unit":"m/s","source":"solved"}},
                                  "pressure":{"field":{"input":"pressure","unit":"Pa","source":"solved"}}}},
            "velocityByCell":{"object":{"values":{"realMatrix":"velocity"},"unit":{"literal":"m/s"}}},
            "nodes":{"input":"nodes"},"triangles":{"input":"cells"}}},
            "csv":[{"header":"iterations","input":"iterations","format":"integer"}]})).unwrap();
        let document = result_plan.document(&result_data).unwrap();
        assert_eq!(
            document.pointer("/fields/ux/real").unwrap(),
            &json!([1., 2., 3.])
        );
        assert_eq!(
            document.pointer("/fields/pressure/real").unwrap(),
            &json!([100., 101., 102.])
        );
        assert_eq!(
            document.pointer("/velocityByCell/values").unwrap(),
            &json!([[2., 4., 0.]])
        );
        assert_eq!(
            document.pointer("/triangles/0/materialTag").unwrap(),
            &json!(7)
        );
        assert!(result_plan.csv(&[result_data]).unwrap().contains("3"));
        let transformed_mapping = json!({"fields":[
            {"field":"p","components":["physical"],
             "outputTransform":{"type":"exp","reference":0.5,"rawComponents":["logValue"]}}]});
        let transformed = data(&mesh, &solution, &transformed_mapping).unwrap();
        assert_eq!(transformed.series["logValue"][0].re, 100.);
        assert!((transformed.series["physical"][0].re / (0.5 * 100_f64.exp()) - 1.).abs() < 1e-13);
        let mut invalid = transformed_mapping.clone();
        invalid["fields"][0]["cellOutput"] = json!({"name":"unsupported","components":1});
        assert!(data(&mesh, &solution, &invalid).is_err());
        invalid = transformed_mapping.clone();
        invalid["fields"][0]["outputTransform"]["reference"] = json!(0.);
        assert!(data(&mesh, &solution, &invalid).is_err());
        let wrong = json!({"fields":[{"field":"v","components":["ux"]}]});
        assert!(data(&mesh, &solution, &wrong).is_err());
    }
}

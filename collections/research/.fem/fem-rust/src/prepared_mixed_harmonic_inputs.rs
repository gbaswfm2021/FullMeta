//! Verified stationary nodal inputs for declared mixed harmonic coefficients.
use crate::C;
use crate::mesh2d::Mesh2D;
use crate::model_expression::Scalar;
use crate::nodal_transfer::{SavedNodalFields, SavedNodalInput};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::path::Path;

const BUILTIN_SYMBOLS: &[&str] = &["x", "y", "z", "nx", "ny", "omega"];

struct Field {
    value: String,
    gradient: Option<[String; 2]>,
}

struct NodalInputs {
    saved: SavedNodalFields,
    fields: Vec<Field>,
    extend_x: bool,
}

#[derive(Default)]
pub(super) struct CoefficientInputs {
    nodal: Option<NodalInputs>,
    lengths: Option<ElementLengths>,
}

struct ElementLengths {
    symbols: [String; 2],
    by_cell: Vec<[f64; 2]>,
}

fn text<'a>(entry: &'a Value, key: &str) -> Result<&'a str, String> {
    entry
        .get(key)
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| format!("Mixed harmonic saved nodal input {key} must be a nonempty string."))
}

fn unique_symbol<'a>(name: &'a str, used: &mut HashSet<&'a str>) -> Result<String, String> {
    let mut chars = name.bytes();
    if name.len() > 128
        || !chars
            .next()
            .is_some_and(|c| c.is_ascii_alphabetic() || c == b'_')
        || !chars.all(|c| c.is_ascii_alphanumeric() || c == b'_')
        || !used.insert(name)
    {
        return Err(format!(
            "Invalid, repeated or reserved saved nodal input symbol {name:?}."
        ));
    }
    Ok(name.to_owned())
}

fn axis_symbols<'a>(
    value: &'a Value,
    used: &mut HashSet<&'a str>,
    label: &str,
) -> Result<[String; 2], String> {
    let entries = value
        .as_array()
        .filter(|entries| entries.len() == 2)
        .ok_or_else(|| format!("Mixed harmonic {label} needs two symbols in x, y order."))?;
    let x = entries[0]
        .as_str()
        .ok_or_else(|| format!("The mixed harmonic {label} x symbol must be a string."))?;
    let y = entries[1]
        .as_str()
        .ok_or_else(|| format!("The mixed harmonic {label} y symbol must be a string."))?;
    Ok([unique_symbol(x, used)?, unique_symbol(y, used)?])
}

impl NodalInputs {
    /// `savedNodalInput` names a required model reference and declares scalar
    /// series with their exact artifact unit and coefficient symbol names.
    fn bind<'a>(
        config: &'a Value,
        model: &Value,
        mesh: &Mesh2D,
        workspace: Option<&Path>,
        used: &mut HashSet<&'a str>,
    ) -> Result<Self, String> {
        let pointer = text(config, "referencePointer")?;
        if !pointer.starts_with('/') {
            return Err(
                "Mixed harmonic saved nodal referencePointer must be a JSON pointer.".into(),
            );
        }
        let reference = model.pointer(pointer).ok_or_else(|| {
            format!("Mixed harmonic saved nodal input requires a model reference at {pointer}.")
        })?;
        let workspace = workspace
            .ok_or("Mixed harmonic saved nodal input requires a FullMeta workspace root.")?;
        let schema = text(config, "schema")?;
        let declarations = config
            .get("fields")
            .and_then(Value::as_array)
            .filter(|fields| !fields.is_empty())
            .ok_or("Mixed harmonic saved nodal fields must be a nonempty array.")?;

        let mut field_names = HashSet::new();
        let mut fields = Vec::new();
        let mut declared_series = Vec::new();
        for field in declarations {
            let series = text(field, "series")?;
            if !field_names.insert(series) {
                return Err(format!(
                    "Repeated mixed harmonic saved nodal series {series:?}."
                ));
            }
            let strictly_positive = match field.get("strictlyPositive") {
                None => false,
                Some(value) => value
                    .as_bool()
                    .ok_or("Mixed harmonic strictlyPositive must be a boolean.")?,
            };
            let value = unique_symbol(text(field, "value")?, used)?;
            let gradient = field
                .get("gradient")
                .map(|gradient| axis_symbols(gradient, used, "saved nodal gradient"))
                .transpose()?;
            declared_series.push(([series], text(field, "unit")?, strictly_positive));
            fields.push(Field { value, gradient });
        }
        let inputs = declared_series
            .iter()
            .map(|(components, unit, strictly_positive)| SavedNodalInput {
                name: components[0],
                unit,
                components,
                strictly_positive: *strictly_positive,
            })
            .collect::<Vec<_>>();
        let target_cells = mesh
            .triangles
            .iter()
            .map(|(vertices, _)| *vertices)
            .collect::<Vec<_>>();
        let extend_x = match config.get("projection") {
            None => false,
            Some(mode) if mode.as_str() == Some("p1ExtendMaxX") => true,
            _ => return Err("Unsupported saved nodal projection.".into()),
        };
        let saved = if extend_x {
            SavedNodalFields::load_with_projection(workspace, reference, schema,
                &inputs, &mesh.nodes, &target_cells, true)?
        } else {
            SavedNodalFields::load(workspace, reference, schema,
                &inputs, &mesh.nodes, &target_cells)?
        };
        Ok(Self { saved, fields, extend_x })
    }

    fn declare_symbols(&self, symbols: &mut HashMap<String, C>) {
        for field in &self.fields {
            symbols.insert(field.value.clone(), C::default());
            if let Some(gradient) = &field.gradient {
                for symbol in gradient {
                    symbols.insert(symbol.clone(), C::default());
                }
            }
        }
    }

    /// Use the volume or facet owner cell. A shared-edge gradient is always
    /// taken on the specified side.
    fn sample_into(
        &self,
        cell: usize,
        point: [f64; 3],
        symbols: &mut HashMap<String, C>,
    ) -> Result<(), String> {
        let sample = self
            .saved
            .transfer
            .sample_in_cell(cell, [point[0], point[1]])?;
        for (field, datum) in self.fields.iter().zip(sample.fields) {
            symbols.get_mut(&field.value).unwrap().re = datum.values[0];
            if let Some(gradient) = &field.gradient {
                for (symbol, value) in gradient.iter().zip(datum.gradients[0]) {
                    symbols.get_mut(symbol).unwrap().re = value;
                }
            }
        }
        Ok(())
    }

    fn provenance(&self) -> Value {
        let mut result = json!({
            "reference": self.saved.reference,
            "runId": self.saved.source_run_id,
            "meshSha256": self.saved.source_mesh_sha256,
        });
        if self.extend_x {
            result["projection"] = json!("p1ExtendMaxX");
        }
        result
    }
}

impl ElementLengths {
    fn bind<'a>(
        value: &'a Value,
        mesh: &Mesh2D,
        used: &mut HashSet<&'a str>,
    ) -> Result<Self, String> {
        let symbols = axis_symbols(value, used, "elementLengths")?;
        let mut by_cell = Vec::with_capacity(mesh.triangles.len());
        for (nodes, _) in &mesh.triangles {
            let mut lower = [f64::INFINITY; 2];
            let mut upper = [f64::NEG_INFINITY; 2];
            for &node in nodes {
                let position = mesh
                    .nodes
                    .get(node)
                    .ok_or("Mixed harmonic triangle has an invalid node.")?;
                for axis in 0..2 {
                    lower[axis] = lower[axis].min(position[axis]);
                    upper[axis] = upper[axis].max(position[axis]);
                }
            }
            let lengths = std::array::from_fn(|axis| upper[axis] - lower[axis]);
            if lengths
                .iter()
                .any(|&length| !length.is_finite() || length <= 0.)
            {
                return Err(
                    "Mixed harmonic triangle needs finite positive x and y extents.".into(),
                );
            }
            by_cell.push(lengths);
        }
        Ok(Self { symbols, by_cell })
    }
}

impl CoefficientInputs {
    pub(super) fn bind(
        config: &Value,
        model: &Value,
        mesh: &Mesh2D,
        parameters: &HashMap<String, Scalar>,
        workspace: Option<&Path>,
    ) -> Result<Self, String> {
        let mut used = BUILTIN_SYMBOLS
            .iter()
            .copied()
            .chain(parameters.keys().map(String::as_str))
            .collect::<HashSet<_>>();
        let lengths = config
            .get("elementLengths")
            .map(|value| ElementLengths::bind(value, mesh, &mut used))
            .transpose()?;
        let nodal = config
            .get("savedNodalInput")
            .map(|value| NodalInputs::bind(value, model, mesh, workspace, &mut used))
            .transpose()?;
        Ok(Self { nodal, lengths })
    }

    pub(super) fn declare_symbols(&self, symbols: &mut HashMap<String, C>) {
        if let Some(nodal) = &self.nodal {
            nodal.declare_symbols(symbols);
        }
        if let Some(lengths) = &self.lengths {
            for symbol in &lengths.symbols {
                symbols.insert(symbol.clone(), C::default());
            }
        }
    }

    pub(super) fn sample_into(
        &self,
        cell: usize,
        point: [f64; 3],
        symbols: &mut HashMap<String, C>,
    ) -> Result<(), String> {
        if let Some(lengths) = &self.lengths {
            let values = lengths
                .by_cell
                .get(cell)
                .ok_or("Mixed harmonic element extent sample is outside the mesh.")?;
            for (symbol, value) in lengths.symbols.iter().zip(values) {
                symbols.get_mut(symbol).unwrap().re = *value;
            }
        }
        if let Some(nodal) = &self.nodal {
            nodal.sample_into(cell, point, symbols)?;
        }
        Ok(())
    }

    pub(super) fn provenance(&self) -> Option<Value> {
        self.nodal.as_ref().map(NodalInputs::provenance)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::SolverCache;
    use crate::mesh::sha256::hex_digest;
    use crate::prepared_case::{CaseKind, Output, PreparedCase, SolverSettings};
    use std::{
        fs,
        path::PathBuf,
        time::{SystemTime, UNIX_EPOCH},
    };

    const STORAGE: &str = "data/synthetic/fem_runs";
    const SOURCE: &str = "data/synthetic/fem_runs/study-nonuniform/output/mean.json";
    const NATIVE_MESH: &str = "FULLMETA_MESH/2\nV,0,0,0,0\nV,1,2,0,0\nV,2,1.5,1,0\nV,3,0,1.25,0\nQ,0,0,1,2,1\nQ,1,0,2,3,1\n";
    const NODES: [[f64; 3]; 4] = [[0., 0., 0.], [2., 0., 0.], [1.5, 1., 0.], [0., 1.25, 0.]];
    const CELLS: [[usize; 3]; 2] = [[0, 1, 2], [0, 2, 3]];
    const MEAN: [f64; 4] = [2., 4., 6., 5.];

    struct Study {
        workspace: PathBuf,
        reference: Value,
        receipt: Value,
    }

    impl Study {
        fn new() -> Self {
            let now = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let workspace = std::env::temp_dir()
                .join(format!("fullmeta-mixed-input-{}-{now}", std::process::id()));
            fs::create_dir(&workspace).unwrap();
            let storage = workspace.join(STORAGE);
            fs::create_dir_all(storage.join("study-nonuniform/output")).unwrap();
            fs::create_dir(storage.join("mesh")).unwrap();
            fs::write(storage.join("mesh/mean.mesh"), NATIVE_MESH).unwrap();
            let document = json!({
                "schema":"manufactured-mean/1","dimension":2,"studyId":"study",
                "fieldConvention":"stationary","fieldComponentCoordinateSystem":"model",
                "nodes":NODES,"triangles":CELLS.map(|nodes| json!({"nodes":nodes})),
                "fields":{"mean":{"unit":"Pa","real":MEAN,"imag":[0.,0.,0.,0.]}}
            });
            let bytes = serde_json::to_vec(&document).unwrap();
            fs::write(workspace.join(SOURCE), &bytes).unwrap();
            let reference = json!({"path":SOURCE,"sha256":hex_digest(&bytes)});
            let receipt = json!({
                "schema":"fullmeta-run/1","kind":"study","runId":"study-nonuniform","state":"completed",
                "completedAt":"2026-01-01T00:00:00Z","study":{"id":"study","type":"stationary"},
                "solver":{"studyType":"stationary","elementOrder":1},"artifacts":{"fields":"output/mean.json"},
                "geometry":{"files":{"mesh":{"path":"../mesh/mean.mesh","sha256":hex_digest(NATIVE_MESH.as_bytes())}}}
            });
            let study = Self {
                workspace,
                reference,
                receipt,
            };
            study.write_receipt();
            study
        }

        fn write_receipt(&self) {
            let path = self
                .workspace
                .join(STORAGE)
                .join("study-nonuniform/run.json");
            fs::write(path, serde_json::to_vec(&self.receipt).unwrap()).unwrap();
        }

        fn model(&self) -> Value {
            let source = |selection| {
                json!({"id":selection,"type":"prescribedTrace",
                "selectionId":selection,"amplitude":{"expression":"1+i","unit":"1"}})
            };
            json!({"model":{"physics":{
                "coefficientField":self.reference,"left":source("left"),"right":source("right")
            }}})
        }
    }

    impl Drop for Study {
        fn drop(&mut self) {
            let storage = self.workspace.join(STORAGE);
            for file in [
                self.workspace.join(SOURCE),
                storage.join("mesh/mean.mesh"),
                storage.join("study-nonuniform/run.json"),
            ] {
                let _ = fs::remove_file(file);
            }
            for dir in [
                storage.join("study-nonuniform/output"),
                storage.join("study-nonuniform"),
                storage.join("mesh"),
                storage,
                self.workspace.join("data/synthetic"),
                self.workspace.join("data"),
                self.workspace.clone(),
            ] {
                let _ = fs::remove_dir(dir);
            }
        }
    }

    fn mesh() -> Mesh2D {
        Mesh2D {
            nodes: NODES.to_vec(),
            triangles: CELLS.map(|vertices| (vertices, 3)).to_vec(),
            boundary_edges: vec![([3, 0], 1), ([1, 2], 2)],
            integration_edges: vec![],
        }
    }

    fn config() -> Value {
        let selection = |name, kind| {
            json!({"name":name,"path":"/model/physics","mapSection":"boundarySelections",
            "kind":"identifiedEntries","types":[kind],"missing":"error","disabled":"skip","duplicates":"reject",
            "declaredTag":"ignore","coverage":["assignedInMesh"],"positiveMeshTags":true})
        };
        // (d/dx + 0.2 d/dy) q - [(d/dx + 0.2 d/dy) a]/a q = 0.
        // On a selected edge use a positive local coefficient times (q - (1+i) a).
        json!({
            "meshFormat":"fullmeta-v2","integrationMeasure":{"radiusCoordinate":"y"},
            "elementLengths":["hx","hy"],
            "savedNodalInput":{"referencePointer":"/model/physics/coefficientField","schema":"manufactured-mean/1",
                "fields":[{"series":"mean","unit":"Pa","strictlyPositive":true,
                    "value":"a","gradient":["aX","aY"]}]},
            "form":{"format":"fullmeta-transient-form/1","dimension":2,
                "fields":[{"id":"q","components":1,"unit":"1"}],"terms":[
                    {"testField":"q","trialField":"q","test":"value","trial":"gradient","coefficient":"direction","timeDerivative":"none"},
                    {"testField":"q","trialField":"q","test":"value","trial":"value","coefficient":"reaction","timeDerivative":"none"}
                ]},
            "coefficients":{
                "scalars":{"gradient":{"add":[{"symbol":"aX"},{"multiply":[0.2,{"symbol":"aY"}]}]},
                    "reaction":{"divide":[{"multiply":[-1,{"symbol":"gradient"}]},{"symbol":"a"}]}},
                "matrices":{"direction":{"values":[[1,0.2]]}}
            },
            "essentialByType":{},
            "naturalByType":{"prescribedTrace":{
                "inputs":{"amplitude":{"path":"/amplitude","unit":"1"}},
                "coefficients":{"gain":{"add":[{"symbol":"aX"},{"symbol":"hx"},{"symbol":"hy"}]},
                    "forcing":{"multiply":[{"symbol":"gain"},{"symbol":"a"}]}},
                "matrixTerms":[{"testField":"q","trialField":"q","test":"value","trial":"value","coefficient":"gain"}],
                "loadTerms":[{"testField":"q","test":"value","source":"amplitude","coefficient":"forcing"}]
            }},
            "selectionPlan":{"collections":[selection("essential","fixed"),selection("natural","prescribedTrace")]}
        })
    }

    #[test]
    fn saved_nodal_binding_checks_receipt_and_keeps_one_sided_gradients_and_extents() {
        let mut study = Study::new();
        let config = config();
        let mesh = mesh();
        let params = HashMap::new();
        let model = study.model();
        let inputs =
            CoefficientInputs::bind(&config, &model, &mesh, &params, Some(&study.workspace))
                .unwrap();
        let mut symbols = HashMap::new();
        inputs.declare_symbols(&mut symbols);
        let point = [0.75, 0.5, 0.];
        for (cell, expected) in [[4., 1., 2.5, 2., 1.], [4., 16. / 15., 2.4, 1.5, 1.25]]
            .into_iter()
            .enumerate()
        {
            inputs.sample_into(cell, point, &mut symbols).unwrap();
            for (name, value) in ["a", "aX", "aY", "hx", "hy"].into_iter().zip(expected) {
                assert!(
                    (symbols[name].re - value).abs() < 1e-12,
                    "cell {cell} {name}"
                );
                assert_eq!(symbols[name].im, 0.);
            }
        }
        let mut bad_model = model.clone();
        bad_model["model"]["physics"]["coefficientField"]["sha256"] = json!("0".repeat(64));
        assert!(
            CoefficientInputs::bind(&config, &bad_model, &mesh, &params, Some(&study.workspace))
                .err()
                .unwrap()
                .contains("SHA-256")
        );
        let mut bad_config = config.clone();
        bad_config["elementLengths"][0] = json!("aX");
        assert!(
            CoefficientInputs::bind(&bad_config, &model, &mesh, &params, Some(&study.workspace))
                .err()
                .unwrap()
                .contains("reserved")
        );
        study.receipt["state"] = json!("failed");
        study.write_receipt();
        assert!(
            CoefficientInputs::bind(&config, &model, &mesh, &params, Some(&study.workspace))
                .err()
                .unwrap()
                .contains("completed")
        );
    }

    #[test]
    fn saved_nodal_values_and_gradients_drive_mixed_volume_and_owner_facet_forms() {
        let study = Study::new();
        let case = PreparedCase {
            request: json!({}),
            profile: "manufactured".into(),
            study_id: "harmonic".into(),
            kind: CaseKind::Frequency {
                frequency_hz: 50.,
                case: json!({}),
            },
            settings: SolverSettings {
                formulation: "manufactured".into(),
                element_order: 1,
                quadrature: "standard".into(),
                backend: "faer".into(),
                ordering: "default".into(),
                threads: 1,
            },
            output: Output::Frequency {
                sweep_csv: "harmonic.csv".into(),
            },
            model_path: Default::default(),
            mesh_path: Default::default(),
            map_path: Default::default(),
            output_directory: Default::default(),
        };
        let map = json!({"boundarySelections":[{"id":"left","physicalTag":1},{"id":"right","physicalTag":2}]});
        let result = super::super::solve_with_workspace(
            &case,
            &config(),
            &study.model(),
            &map,
            &mesh(),
            &HashMap::new(),
            &mut SolverCache::default(),
            Some(&study.workspace),
        )
        .unwrap();
        for (actual, expected) in result.series["q"].iter().zip(MEAN) {
            assert!(
                (actual.re - expected).hypot(actual.im - expected) < 2e-11,
                "{actual:?}"
            );
        }
        assert_eq!(
            result.values["savedNodalSource"],
            json!({"reference":study.reference,
            "runId":"study-nonuniform","meshSha256":hex_digest(NATIVE_MESH.as_bytes())})
        );
    }
}

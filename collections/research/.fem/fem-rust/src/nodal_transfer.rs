//! Checked P1 sampling of multiple fields from a 2D triangle mesh.
//!
//! The geometry sampler evaluates values and one-sided element gradients.
//! The saved-field adapter validates a completed stationary artifact and its
//! native mesh before sampling. Neither registers a Study or converts units.

use crate::mesh::sha256::hex_digest;
use serde_json::Value;
use std::{collections::HashSet, fs, path::{Path, PathBuf}};

pub(crate) struct InputField {
    pub(crate) name: String,
    pub(crate) unit: String,
    pub(crate) components: usize,
    /// Node-major, then component-major values.
    pub(crate) values: Vec<f64>,
}

pub(crate) struct FieldSample {
    pub(crate) name: String,
    pub(crate) unit: String,
    pub(crate) values: Vec<f64>,
    /// One physical [dx, dy] gradient per component, from the selected cell.
    pub(crate) gradients: Vec<[f64; 2]>,
}

pub(crate) struct PointSample {
    pub(crate) source_cell: usize,
    pub(crate) fields: Vec<FieldSample>,
}

/// Map a source document's scalar series to a scalar or Cartesian input.
pub(crate) struct SavedNodalInput<'a> {
    pub(crate) name: &'a str,
    pub(crate) unit: &'a str,
    pub(crate) components: &'a [&'a str],
    pub(crate) strictly_positive: bool,
}

pub(crate) struct SavedNodalFields {
    pub(crate) reference: Value,
    pub(crate) source_run_id: String,
    pub(crate) source_mesh_sha256: String,
    pub(crate) transfer: NodalTransfer,
}

fn read_run_file(path: &Path, label: &str) -> Result<Vec<u8>, String> {
    let canonical = path.canonicalize().map_err(|error| format!("Cannot resolve {label}: {error}"))?;
    let metadata = fs::symlink_metadata(path).map_err(|error| format!("Cannot inspect {label}: {error}"))?;
    if canonical != path || !metadata.is_file() || metadata.len() > 100 * 1024 * 1024 {
        return Err(format!("The {label} must be a regular file in the source run storage of at most 100 MiB."));
    }
    fs::read(path).map_err(|error| format!("Cannot read {label}: {error}"))
}

fn source_mesh_file(run: &Path, storage: &Path, recorded: &str) -> Result<PathBuf, String> {
    let (parent, filename) = if let Some(filename) = recorded.strip_prefix("../mesh/") {
        (storage, filename)
    } else if let Some(filename) = recorded.strip_prefix("mesh/") {
        (run, filename)
    } else {
        return Err("The source receipt mesh must be in its run storage's mesh folder.".into());
    };
    if filename.starts_with('.') || !filename.ends_with(".mesh") || filename.len() > 120
        || !filename.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
    {
        return Err("The source receipt mesh filename is not safe.".into());
    }
    Ok(parent.join("mesh").join(filename))
}

fn ordered_keys(cells: impl IntoIterator<Item = [usize; 3]>) -> Vec<[usize; 3]> {
    cells.into_iter().map(|mut nodes| { nodes.sort_unstable(); nodes }).collect()
}

pub(crate) fn checked_source_mesh(run: &Path, record: &Value) -> Result<crate::mesh2d::Mesh2D,String> {
    let storage=run.parent().filter(|p|p.ends_with("fem_runs")).ok_or("Missing source run storage.")?;
    let text=|pointer|record.pointer(pointer).and_then(Value::as_str);
    let path=source_mesh_file(run,storage,text("/geometry/files/mesh/path")
        .ok_or("The source receipt does not identify its native mesh.")?)?;
    let expected=text("/geometry/files/mesh/sha256").ok_or("The source receipt does not record a mesh SHA-256.")?;
    let bytes=read_run_file(&path,"source mesh")?;
    if !hex_digest(&bytes).eq_ignore_ascii_case(expected) {
        return Err("The source native mesh does not match its Study receipt SHA-256.".into());
    }
    let source=std::str::from_utf8(&bytes).map_err(|e|format!("Invalid source native mesh: {e}"))?;
    crate::prepared_scalar_execution::check_dense_2d_records(source)?;
    crate::mesh2d::parse_mesh_v2(source)
}

impl SavedNodalFields {
    /// Match ordered target nodes and ordered triangle connectivity to the
    /// source mesh recorded by the completed Study. Material and boundary tags
    /// may differ between Physics interfaces. Per-triangle orientation is not
    /// part of nodal interpolation identity.
    pub(crate) fn load(
        workspace: &Path,
        reference: &Value,
        schema: &str,
        inputs: &[SavedNodalInput<'_>],
        target_nodes: &[[f64; 3]],
        target_cells: &[[usize; 3]],
    ) -> Result<Self, String> {
        Self::load_with_projection(workspace, reference, schema, inputs, target_nodes, target_cells, false)
    }

    /// Optional P1 projection with a constant continuation of the last x section.
    /// Only the upper x bound is extended. All other out-of-mesh samples fail.
    pub(crate) fn load_with_projection(
        workspace: &Path,
        reference: &Value,
        schema: &str,
        inputs: &[SavedNodalInput<'_>],
        target_nodes: &[[f64; 3]],
        target_cells: &[[usize; 3]],
        extend_x: bool,
    ) -> Result<Self, String> {
        let (path, document) = crate::prepared_cell_field::read_saved_field_from_workspace(reference, workspace)?;
        if document.get("schema").and_then(Value::as_str) != Some(schema)
            || document.get("dimension").and_then(Value::as_u64) != Some(2)
            || document.get("fieldConvention").and_then(Value::as_str) != Some("stationary")
            || document.get("fieldComponentCoordinateSystem").and_then(Value::as_str) != Some("model")
        {
            return Err("The nodal artifact must use the declared 2D stationary field schema and model coordinates.".into());
        }

        let output = path.parent().filter(|p| p.ends_with("output"))
            .ok_or("Select a nodal artifact from a Study output folder.")?;
        let run = output.parent().ok_or("The source artifact has no run directory.")?;
        run.parent().filter(|p| p.ends_with("fem_runs"))
            .ok_or("Select a nodal artifact from fem_runs.")?;
        let run_id = run.file_name().and_then(|id| id.to_str()).filter(|id| id.starts_with("study-"))
            .ok_or("The source artifact has no Study run ID.")?;
        let filename = path.file_name().and_then(|entry| entry.to_str())
            .ok_or("The source artifact has no filename.")?;
        let record: Value = serde_json::from_slice(&read_run_file(&run.join("run.json"), "Study receipt")?)
            .map_err(|error| format!("Invalid source Study receipt: {error}"))?;
        let text = |pointer| record.pointer(pointer).and_then(Value::as_str);
        let published_path = format!("output/{filename}");
        let study_id = text("/study/id").filter(|id| !id.is_empty());
        if text("/schema") != Some("fullmeta-run/1") || text("/kind") != Some("study")
            || text("/runId") != Some(run_id) || text("/state") != Some("completed")
            || text("/completedAt").is_none_or(str::is_empty)
            || text("/study/type") != Some("stationary") || text("/solver/studyType") != Some("stationary")
            || record.pointer("/solver/elementOrder").and_then(Value::as_u64) != Some(1)
            || text("/artifacts/fields") != Some(published_path.as_str())
            || study_id.is_none() || document.get("studyId").and_then(Value::as_str) != study_id
        {
            return Err("Select the published P1 nodal field of a completed stationary Study.".into());
        }

        let mesh = checked_source_mesh(run,&record)?;
        let mesh_hash = text("/geometry/files/mesh/sha256").ok_or("The source receipt does not record a mesh SHA-256.")?;
        let cells: Vec<_> = mesh.triangles.iter().map(|&(vertices, _)| vertices).collect();
        let keys = ordered_keys(cells.iter().copied());
        if crate::prepared_cell_field::saved_cell_keys::<3>(&document, &mesh.nodes, keys.len())? != keys {
            return Err("The published nodal field differs from its source mesh.".into());
        }
        if !extend_x && (mesh.nodes != target_nodes || ordered_keys(target_cells.iter().copied()) != keys) {
            return Err("The saved nodal fields and target must use the same node and triangle ordering.".into());
        }

        let fields = inputs.iter().map(|input| read_nodal_input(&document, input, mesh.nodes.len()))
            .collect::<Result<Vec<_>, _>>()?;
        let fields = if extend_x {
            let source = NodalTransfer::new(&mesh.nodes, &cells, fields)?;
            source.project_extending_x(target_nodes)?
        } else { fields };
        let transfer = NodalTransfer::new(target_nodes, target_cells, fields)?;
        Ok(Self {
            reference: reference.clone(),
            source_run_id: run_id.into(),
            source_mesh_sha256: mesh_hash.into(),
            transfer,
        })
    }
}

fn read_nodal_input(document: &Value, input: &SavedNodalInput<'_>, nodes: usize) -> Result<InputField, String> {
    if !(1..=3).contains(&input.components.len()) || input.unit.is_empty() {
        return Err("A saved nodal input needs a unit and one to three components.".into());
    }
    let mut values = vec![0.; nodes * input.components.len()];
    for (component, name) in input.components.iter().enumerate() {
        let row = document.get("fields").and_then(|fields| fields.get(name));
        let real = row.and_then(|row| row.get("real")).and_then(Value::as_array);
        let imag = row.and_then(|row| row.get("imag")).and_then(Value::as_array);
        let Some(real) = real.filter(|series| series.len() == nodes) else {
            return Err(format!("Saved nodal series {name:?} must supply a real value at every node."));
        };
        if row.and_then(|row| row.get("unit")).and_then(Value::as_str) != Some(input.unit)
            || imag.is_none_or(|series| series.len() != nodes || series.iter().any(|entry| entry.as_f64() != Some(0.)))
        {
            return Err(format!("Saved nodal series {name:?} must be real and use {}.", input.unit));
        }
        for (node, entry) in real.iter().enumerate() {
            values[node * input.components.len() + component] = entry.as_f64()
                .filter(|value| value.is_finite() && (!input.strictly_positive || *value > 0.))
                .ok_or_else(|| format!("Saved nodal series {name:?} contains a non-finite value or violates its positivity requirement."))?;
        }
    }
    Ok(InputField {
        name: input.name.into(), unit: input.unit.into(), components: input.components.len(), values,
    })
}

#[derive(Clone, Copy)]
struct Bounds {
    min: [f64; 2],
    max: [f64; 2],
}
impl Bounds {
    fn contains(self, point: [f64; 2]) -> bool {
        (0..2).all(|i| point[i] >= self.min[i] && point[i] <= self.max[i])
    }
    fn merge(self, other: Self) -> Self {
        Self {
            min: std::array::from_fn(|i| self.min[i].min(other.min[i])),
            max: std::array::from_fn(|i| self.max[i].max(other.max[i])),
        }
    }
}

struct Element {
    nodes: [usize; 3],
    gradients: [[f64; 2]; 3],
    bounds: Bounds,
}

impl Element {
    fn barycentric(&self, origin: [f64; 3], point: [f64; 2]) -> Option<[f64; 3]> {
        let values = std::array::from_fn(|i| {
            (if i == 0 { 1. } else { 0. })
                + self.gradients[i][0] * (point[0] - origin[0])
                + self.gradients[i][1] * (point[1] - origin[1])
        });
        values.iter().all(|v| (-1e-10..=1. + 1e-10).contains(v)).then_some(values)
    }
}
enum Tree {
    Leaf {
        bounds: Bounds,
        cells: Vec<usize>,
    },
    Branch {
        bounds: Bounds,
        left: Box<Tree>,
        right: Box<Tree>,
    },
}
impl Tree {
    fn bounds(&self) -> Bounds {
        match self {
            Self::Leaf { bounds, .. } | Self::Branch { bounds, .. } => *bounds,
        }
    }
    fn build(elements: &[Element], cells: &mut [usize]) -> Self {
        let bounds = cells
            .iter()
            .skip(1)
            .fold(elements[cells[0]].bounds, |acc, &cell| {
                acc.merge(elements[cell].bounds)
            });
        if cells.len() <= 8 {
            return Self::Leaf {
                bounds,
                cells: cells.to_vec(),
            };
        }
        let axis = usize::from(bounds.max[1] - bounds.min[1] > bounds.max[0] - bounds.min[0]);
        cells.sort_by(|&a, &b| {
            let center = |cell: usize| {
                elements[cell].bounds.min[axis] / 2. + elements[cell].bounds.max[axis] / 2.
            };
            center(a).total_cmp(&center(b)).then(a.cmp(&b))
        });
        let middle = cells.len() / 2;
        let (first, second) = cells.split_at_mut(middle);
        Self::Branch {
            bounds,
            left: Box::new(Self::build(elements, first)),
            right: Box::new(Self::build(elements, second)),
        }
    }
    fn candidates(&self, point: [f64; 2], out: &mut Vec<usize>) {
        if !self.bounds().contains(point) {
            return;
        }
        match self {
            Self::Leaf { cells, .. } => out.extend(cells),
            Self::Branch { left, right, .. } => {
                left.candidates(point, out);
                right.candidates(point, out);
            }
        }
    }
}

pub(crate) struct NodalTransfer {
    nodes: Vec<[f64; 3]>,
    elements: Vec<Element>,
    fields: Vec<InputField>,
    index: Tree,
}

impl NodalTransfer {
    pub(crate) fn new(
        nodes: &[[f64; 3]],
        cells: &[[usize; 3]],
        fields: Vec<InputField>,
    ) -> Result<Self, String> {
        if nodes.is_empty() || fields.is_empty() {
            return Err("A nodal transfer needs a mesh and fields.".into());
        }
        let policy = crate::simplex_topology::TopologyPolicy {
            reject_duplicate_cells: true,
            reject_non_manifold_facets: true,
            require_all_nodes_used: true,
            require_nonempty_cells: true,
            determinant_tolerance: Some(crate::simplex_topology::DeterminantTolerance::Relative {
                fraction: 1e-13,
                reject_equal: true,
            }),
        };
        crate::simplex_topology::triangles(nodes, cells, &[], policy)?;
        let mut names = HashSet::new();
        for field in &fields {
            if field.name.is_empty()
                || field.unit.is_empty()
                || !names.insert(&field.name)
                || !(1..=3).contains(&field.components)
                || nodes.len().checked_mul(field.components) != Some(field.values.len())
                || field.values.iter().any(|value| !value.is_finite())
            {
                return Err(
                    "A transferred nodal field has invalid names, units, components or values."
                        .into(),
                );
            }
        }
        let mut elements = Vec::with_capacity(cells.len());
        for &vertices in cells {
            let points = vertices.map(|index| nodes[index]);
            let (_, gradients) = crate::mesh2d::triangle_geometry(points)?;
            let min = std::array::from_fn::<_, 2, _>(|axis| {
                points
                    .iter()
                    .map(|point| point[axis])
                    .fold(f64::INFINITY, f64::min)
            });
            let max = std::array::from_fn::<_, 2, _>(|axis| {
                points
                    .iter()
                    .map(|point| point[axis])
                    .fold(f64::NEG_INFINITY, f64::max)
            });
            let span = (max[0] - min[0]).max(max[1] - min[1]);
            let magnitude = min.iter().chain(&max).fold(span, |acc, x| acc.max(x.abs()));
            let padding = 1e-10 * span + 16. * f64::EPSILON * magnitude;
            let bounds = Bounds {
                min: min.map(|x| x - padding),
                max: max.map(|x| x + padding),
            };
            if !padding.is_finite() || bounds.min.iter().chain(&bounds.max).any(|v| !v.is_finite())
            {
                return Err("Nodal transfer geometry exceeds the finite coordinate range.".into());
            }
            elements.push(Element {
                nodes: vertices,
                gradients,
                bounds,
            });
        }
        let mut cells = (0..elements.len()).collect::<Vec<_>>();
        let index = Tree::build(&elements, &mut cells);
        Ok(Self {
            nodes: nodes.to_vec(),
            elements,
            fields,
            index,
        })
    }

    fn project_extending_x(&self, target: &[[f64; 3]]) -> Result<Vec<InputField>, String> {
        let xmax = self.nodes.iter().map(|p| p[0]).fold(f64::NEG_INFINITY, f64::max);
        let mut projected: Vec<_> = self.fields.iter().map(|f| InputField {
            name: f.name.clone(), unit: f.unit.clone(), components: f.components,
            values: Vec::with_capacity(target.len() * f.components),
        }).collect();
        for &[x, y, z] in target {
            if !x.is_finite() || z != 0.0 {
                return Err("P1 projection needs finite planar target nodes.".into());
            }
            let sample = self.sample([x.min(xmax), y])?;
            for (dst, field) in projected.iter_mut().zip(sample.fields) {
                dst.values.extend(field.values);
            }
        }
        Ok(projected)
    }

    pub(crate) fn sample(&self, point: [f64; 2]) -> Result<PointSample, String> {
        if point.iter().any(|v| !v.is_finite()) {
            return Err("Transfer sample point must be finite.".into());
        }
        let mut candidates = Vec::new();
        self.index.candidates(point, &mut candidates);
        candidates.sort_unstable();
        let mut found = None;
        let mut interior = None;
        let mut strict_interiors = 0;
        for cell in candidates {
            let element = &self.elements[cell];
            if !element.bounds.contains(point) {
                continue;
            }
            if let Some(barycentric) = element.barycentric(self.nodes[element.nodes[0]], point) {
                if barycentric.iter().all(|&v| v > 1e-10) {
                    strict_interiors += 1;
                    interior = Some((cell, barycentric));
                }
                if found.is_none() {
                    found = Some((cell, barycentric));
                }
            }
        }
        if strict_interiors > 1 {
            return Err("Transfer point lies inside overlapping source cells.".into());
        }
        let (cell, barycentric) = interior
            .or(found)
            .ok_or("Transfer point lies outside the source mesh.")?;
        self.interpolate(cell, barycentric)
    }

    /// Same-mesh quadrature already knows its cell. On an edge this returns
    /// that cell's one-sided gradient, rather than picking the lowest index.
    pub(crate) fn sample_in_cell(&self, cell: usize, point: [f64; 2]) -> Result<PointSample, String> {
        let element = self.elements.get(cell).ok_or("Transfer sample cell is outside the source mesh.")?;
        let barycentric = element.barycentric(self.nodes[element.nodes[0]], point)
            .ok_or("Transfer point lies outside its specified source cell.")?;
        self.interpolate(cell, barycentric)
    }

    fn interpolate(&self, cell: usize, barycentric: [f64; 3]) -> Result<PointSample, String> {
        let element = &self.elements[cell];
        let mut fields = Vec::with_capacity(self.fields.len());
        for field in &self.fields {
            let mut values = vec![0.; field.components];
            let mut gradients = vec![[0.; 2]; field.components];
            for (local, &node) in element.nodes.iter().enumerate() {
                for component in 0..field.components {
                    let value = field.values[node * field.components + component];
                    values[component] += barycentric[local] * value;
                    for axis in 0..2 {
                        gradients[component][axis] += element.gradients[local][axis] * value;
                    }
                }
            }
            if values
                .iter()
                .chain(gradients.iter().flatten())
                .any(|v| !v.is_finite())
            {
                return Err("Transferred field value or gradient is non-finite.".into());
            }
            fields.push(FieldSample {
                name: field.name.clone(),
                unit: field.unit.clone(),
                values,
                gradients,
            });
        }
        Ok(PointSample {
            source_cell: cell,
            fields,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const SOURCE: &str = "data/synthetic/fem_runs/study-affine/output/mean.json";
    const STORAGE: &str = "data/synthetic/fem_runs";
    const MESH: &str = "FULLMETA_MESH/2\nV,0,0,0,0\nV,1,1,0,0\nV,2,1,1,0\nV,3,0,1,0\nQ,0,0,1,2,1\nQ,1,0,2,3,1\n";
    const NODES: [[f64; 3]; 4] = [[0., 0., 0.], [1., 0., 0.], [1., 1., 0.], [0., 1., 0.]];
    const CELLS: [[usize; 3]; 2] = [[0, 1, 2], [0, 2, 3]];
    const INPUTS: [SavedNodalInput<'static>; 3] = [
        SavedNodalInput { name: "pressure", unit: "Pa", components: &["p"], strictly_positive: true },
        SavedNodalInput { name: "temperature", unit: "K", components: &["T"], strictly_positive: true },
        SavedNodalInput { name: "velocity", unit: "m/s", components: &["ux", "ur"], strictly_positive: false },
    ];

    struct SavedFixture {
        root: PathBuf,
        document: Value,
        receipt: Value,
    }

    impl SavedFixture {
        fn new() -> Self {
            let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
            let root = std::env::temp_dir().join(format!("fullmeta-nodal-field-{}-{stamp}", std::process::id()));
            fs::create_dir(&root).unwrap();
            fs::create_dir_all(root.join(STORAGE).join("mesh")).unwrap();
            fs::create_dir_all(root.join(STORAGE).join("study-affine/output")).unwrap();
            fs::write(root.join(STORAGE).join("mesh/source.mesh"), MESH).unwrap();
            let receipt = json!({"schema":"fullmeta-run/1", "kind":"study", "runId":"study-affine",
                "state":"completed", "completedAt":"2026-01-01T00:00:00Z",
                "study":{"id":"study", "type":"stationary"},
                "solver":{"studyType":"stationary", "elementOrder":1}, "artifacts":{"fields":"output/mean.json"},
                "geometry":{"files":{"mesh":{"path":"../mesh/source.mesh", "sha256":hex_digest(MESH.as_bytes())}}}});
            let document = json!({"schema":"manufactured-mean/1", "dimension":2, "studyId":"study",
                "fieldConvention":"stationary", "fieldComponentCoordinateSystem":"model",
                "nodes":NODES, "triangles":CELLS.map(|nodes| json!({"nodes":nodes})), "fields":{
                    "p":{"unit":"Pa", "real":[93000.,93004.,93010.,93006.], "imag":[0.,0.,0.,0.]},
                    "T":{"unit":"K", "real":[278.,283.,286.,281.], "imag":[0.,0.,0.,0.]},
                    "ux":{"unit":"m/s", "real":[1.,3.,0.,-2.], "imag":[0.,0.,0.,0.]},
                    "ur":{"unit":"m/s", "real":[-2.,-1.,0.,-1.], "imag":[0.,0.,0.,0.]}
                }});
            Self { root, document, receipt }
        }

        fn publish(&self) -> Value {
            let data = serde_json::to_vec(&self.document).unwrap();
            fs::write(self.root.join(SOURCE), &data).unwrap();
            fs::write(self.root.join(STORAGE).join("study-affine/run.json"), serde_json::to_vec(&self.receipt).unwrap()).unwrap();
            json!({"path":SOURCE, "sha256":hex_digest(&data)})
        }

        fn load(&self, reference: &Value, nodes: &[[f64; 3]], cells: &[[usize; 3]]) -> Result<SavedNodalFields, String> {
            SavedNodalFields::load(&self.root, reference, "manufactured-mean/1", &INPUTS, nodes, cells)
        }
    }

    impl Drop for SavedFixture {
        fn drop(&mut self) {
            let storage = self.root.join(STORAGE);
            for file in [self.root.join(SOURCE), storage.join("study-affine/run.json"), storage.join("mesh/source.mesh")] {
                let _ = fs::remove_file(file);
            }
            for dir in [storage.join("study-affine/output"), storage.join("study-affine"), storage.join("mesh"),
                storage, self.root.join("data/synthetic"), self.root.join("data"), self.root.clone()]
            {
                let _ = fs::remove_dir(dir);
            }
        }
    }

    #[test]
    fn completed_saved_stationary_affine_fields_supply_values_and_gradients() {
        let fixture = SavedFixture::new();
        let reference = fixture.publish();
        let opposite_orientation = CELLS.map(|[a, b, c]| [a, c, b]);
        let loaded = fixture.load(&reference, &NODES, &opposite_orientation).unwrap();
        assert_eq!(loaded.reference, reference);
        assert_eq!(loaded.source_run_id, "study-affine");
        assert_eq!(loaded.source_mesh_sha256, hex_digest(MESH.as_bytes()));
        let point = loaded.transfer.sample_in_cell(0, [0.75, 0.25]).unwrap();
        let [pressure, temperature, velocity] = point.fields.as_slice() else { panic!("Missing fields") };
        assert_eq!((&*pressure.name, &*pressure.unit), ("pressure", "Pa"));
        assert_eq!(pressure.values, [93004.5]);
        assert_eq!(pressure.gradients, [[4., 6.]]);
        assert_eq!(temperature.values, [282.5]);
        assert_eq!(temperature.gradients, [[5., 3.]]);
        assert_eq!(velocity.values, [1.75, -1.]);
        assert_eq!(velocity.gradients, [[2., -3.], [1., 1.]]);
        assert_eq!(loaded.transfer.sample_in_cell(1, [0.5, 0.5]).unwrap().source_cell, 1);
        assert!(loaded.transfer.sample_in_cell(1, [0.75, 0.25]).is_err());
    }

    #[test]
    fn saved_stationary_nodal_fields_reject_bad_provenance_or_mesh() {
        let mut fixture = SavedFixture::new();
        let mut reference = fixture.publish();
        reference["sha256"] = json!("0".repeat(64));
        assert!(fixture.load(&reference, &NODES, &CELLS).err().unwrap().contains("SHA-256"));

        fixture.receipt["state"] = json!("failed");
        assert!(fixture.load(&fixture.publish(), &NODES, &CELLS).err().unwrap().contains("completed"));
        fixture.receipt["state"] = json!("completed");
        fixture.receipt["artifacts"]["fields"] = json!("output/different.json");
        assert!(fixture.load(&fixture.publish(), &NODES, &CELLS).err().unwrap().contains("published"));
        fixture.receipt["artifacts"]["fields"] = json!("output/mean.json");

        let reference = fixture.publish();
        let mut changed_nodes = NODES;
        changed_nodes[1][0] += 2e-13;
        assert!(fixture.load(&reference, &changed_nodes, &CELLS).err().unwrap().contains("same node"));
        assert!(fixture.load(&reference, &NODES, &[CELLS[1], CELLS[0]]).err().unwrap().contains("triangle ordering"));
        fs::write(fixture.root.join(STORAGE).join("mesh/source.mesh"), format!("{MESH}\n")).unwrap();
        assert!(fixture.load(&reference, &NODES, &CELLS).err().unwrap().contains("mesh does not match"));
    }

    #[test]
    fn saved_stationary_nodal_fields_check_dimensions_units_and_positive_thermodynamics() {
        let mut fixture = SavedFixture::new();
        fixture.document["fields"]["p"]["real"][0] = json!(0.);
        assert!(fixture.load(&fixture.publish(), &NODES, &CELLS).err().unwrap().contains("positivity"));
        fixture.document["fields"]["p"]["real"][0] = json!(93000.);
        fixture.document["fields"]["T"]["real"][1] = json!(-1.);
        assert!(fixture.load(&fixture.publish(), &NODES, &CELLS).err().unwrap().contains("positivity"));
        fixture.document["fields"]["T"]["real"][1] = json!(283.);
        fixture.document["fields"]["ux"]["unit"] = json!("cm/s");
        assert!(fixture.load(&fixture.publish(), &NODES, &CELLS).err().unwrap().contains("m/s"));
        fixture.document["fields"]["ux"]["unit"] = json!("m/s");
        fixture.document["fields"]["ur"]["imag"][0] = json!(0.2);
        assert!(fixture.load(&fixture.publish(), &NODES, &CELLS).err().unwrap().contains("be real"));
        fixture.document["dimension"] = json!(3);
        assert!(fixture.load(&fixture.publish(), &NODES, &CELLS).err().unwrap().contains("2D stationary"));
    }

    fn fields(nodes: &[[f64; 3]]) -> Vec<InputField> {
        let mut velocity = Vec::new();
        let mut pressure = Vec::new();
        let mut density = Vec::new();
        for p in nodes {
            velocity.extend([1. + 2. * p[0] - 3. * p[1], -2. + p[0] + 4. * p[1]]);
            pressure.push(10. + 3. * p[0] + 2. * p[1]);
            density.push(1.2 - 0.1 * p[0]);
        }
        vec![
            InputField {
                name: "velocity".into(),
                unit: "m/s".into(),
                components: 2,
                values: velocity,
            },
            InputField {
                name: "pressure".into(),
                unit: "Pa".into(),
                components: 1,
                values: pressure,
            },
            InputField {
                name: "density".into(),
                unit: "kg/m^3".into(),
                components: 1,
                values: density,
            },
        ]
    }

    #[test]
    fn projection_extends_only_the_maximum_x_trace() {
        let nodes = [[0., 0., 0.], [1., 0., 0.], [1., 1., 0.], [0., 1., 0.]];
        let source = NodalTransfer::new(&nodes, &[[0, 1, 2], [0, 3, 2]], fields(&nodes)).unwrap();
        let projected = source.project_extending_x(&[[0.25, 0.5, 0.], [1., 0.5, 0.], [12., 0.5, 0.]]).unwrap();
        assert_eq!(projected[1].values, [11.75, 14., 14.]);
        assert_eq!(projected[0].values, [0., 0.25, 1.5, 1., 1.5, 1.]);
        assert!(source.project_extending_x(&[[-0.1, 0.5, 0.]]).is_err());
        assert!(source.project_extending_x(&[[4., 1.1, 0.]]).is_err());
    }

    #[test]
    fn samples_multiple_affine_fields_and_gradients_on_a_different_point_set() {
        let nodes = [[0., 0., 0.], [1., 0., 0.], [1., 1., 0.], [0., 1., 0.]];
        let transfer = NodalTransfer::new(&nodes, &[[0, 1, 2], [0, 3, 2]], fields(&nodes)).unwrap();
        for [x, y] in [[0.1, 0.2], [0.8, 0.3], [0.5, 0.5], [0., 0.], [1., 1.]] {
            let sample = transfer.sample([x, y]).unwrap();
            assert_eq!(sample.fields[0].name, "velocity");
            assert_eq!(sample.fields[1].unit, "Pa");
            let expected = [
                1. + 2. * x - 3. * y,
                -2. + x + 4. * y,
                10. + 3. * x + 2. * y,
                1.2 - 0.1 * x,
            ];
            let values = [
                &sample.fields[0].values[..],
                &sample.fields[1].values,
                &sample.fields[2].values,
            ]
            .into_iter()
            .flatten()
            .copied()
            .collect::<Vec<_>>();
            assert!(
                values
                    .iter()
                    .zip(expected)
                    .all(|(a, b)| (a - b).abs() < 1e-12)
            );
            assert_eq!(sample.fields[0].gradients, vec![[2., -3.], [1., 4.]]);
            assert!((sample.fields[2].gradients[0][0] + 0.1).abs() < 1e-12);
        }
    }

    #[test]
    fn interface_choice_is_deterministic_and_outside_points_fail() {
        let nodes = [[0., 0., 0.], [1., 0., 0.], [1., 1., 0.], [0., 1., 0.]];
        let transfer = NodalTransfer::new(&nodes, &[[0, 1, 2], [0, 2, 3]], fields(&nodes)).unwrap();
        assert_eq!(transfer.sample([0.5, 0.5]).unwrap().source_cell, 0);
        assert!(
            transfer
                .sample([-0.01, 0.5])
                .err()
                .unwrap()
                .contains("outside")
        );
        assert!(transfer.sample([f64::NAN, 0.]).is_err());
    }

    #[test]
    fn rejects_bad_mesh_and_field_contracts() {
        let nodes = [[0., 0., 0.], [1., 0., 0.], [1., 1., 0.], [0., 1., 0.]];
        let mut bad = fields(&nodes);
        bad[0].values.pop();
        assert!(NodalTransfer::new(&nodes, &[[0, 1, 2], [0, 2, 3]], bad).is_err());
        let mut duplicate = fields(&nodes);
        duplicate[1].name = "velocity".into();
        assert!(NodalTransfer::new(&nodes, &[[0, 1, 2], [0, 2, 3]], duplicate).is_err());
        assert!(NodalTransfer::new(&nodes, &[[0, 1, 2], [2, 1, 0]], fields(&nodes)).is_err());
    }

    #[test]
    fn spatial_index_finds_samples_across_a_larger_mesh() {
        let mut nodes = Vec::new();
        for y in 0..5 {
            for x in 0..5 {
                nodes.push([x as f64, y as f64, 0.]);
            }
        }
        let mut cells = Vec::new();
        for y in 0..4 {
            for x in 0..4 {
                let a = y * 5 + x;
                let b = a + 1;
                let d = a + 5;
                let c = d + 1;
                cells.push([a, b, c]);
                cells.push([a, c, d]);
            }
        }
        let transfer = NodalTransfer::new(&nodes, &cells, fields(&nodes)).unwrap();
        for y in 0..8 {
            for x in 0..8 {
                let p = [0.125 + 0.5 * x as f64, 0.125 + 0.5 * y as f64];
                let sample = transfer.sample(p).unwrap();
                let expected = 10. + 3. * p[0] + 2. * p[1];
                assert!((sample.fields[1].values[0] - expected).abs() < 1e-11);
            }
        }
    }

    #[test]
    fn rejects_geometrically_overlapping_cell_interiors() {
        // Distinct node IDs make this topologically valid but geometrically
        // ambiguous; transfer must not pick one interior silently.
        let nodes = [
            [0., 0., 0.],
            [1., 0., 0.],
            [0., 1., 0.],
            [0., 0., 0.],
            [1., 0., 0.],
            [0., 1., 0.],
        ];
        let transfer = NodalTransfer::new(&nodes, &[[0, 1, 2], [3, 4, 5]], fields(&nodes)).unwrap();
        assert!(
            transfer
                .sample([0.2, 0.2])
                .err()
                .unwrap()
                .contains("overlapping")
        );
    }
}

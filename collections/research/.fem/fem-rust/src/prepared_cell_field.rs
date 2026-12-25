//! Import cellwise coefficients from a saved scalar solution on the same mesh.
use crate::{C, mesh::sha256};
use serde_json::Value;
use std::{collections::HashMap, fs, path::{Path, PathBuf}};

pub(crate) struct CellField {
    names: Vec<String>,
    values: Vec<Vec<f64>>,
    relative_limit: Option<(String, f64)>,
    reference: Option<Value>,
}

fn string<'a>(record: &'a Value, key: &str) -> Result<&'a str, String> {
    record
        .get(key)
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| format!("A cell coefficient field needs {key}."))
}

impl CellField {
    pub(crate) fn load<const N: usize>(
        declaration: &Value,
        model: &Value,
        nodes: &[[f64; 3]],
        cells: &[([usize; N], usize)],
    ) -> Result<Self, String> {
        Self::load_with_document(declaration, model, nodes, cells, None)
    }

    pub(crate) fn load_with_document<const N: usize>(
        declaration: &Value,
        model: &Value,
        nodes: &[[f64; 3]],
        cells: &[([usize; N], usize)],
        document: Option<&Value>,
    ) -> Result<Self, String> {
        let names = declaration
            .get("symbols")
            .and_then(Value::as_array)
            .filter(|rows| !rows.is_empty() && rows.len() <= 3)
            .ok_or("Cell coefficient field symbols must be an array of one to three names.")?
            .iter()
            .map(|name| {
                name.as_str()
                    .filter(|name| !name.is_empty())
                    .map(str::to_owned)
                    .ok_or("A cell coefficient field symbol is invalid.")
            })
            .collect::<Result<Vec<_>, _>>()?;
        if names
            .iter()
            .any(|name| names.iter().filter(|other| *other == name).count() != 1)
        {
            return Err("Cell coefficient field symbols must be distinct.".into());
        }
        let relative_limit = declaration
            .get("magnitudeLimit")
            .map(|value| {
                let reference = string(value, "relativeTo")?.to_owned();
                let factor = value
                    .get("factor")
                    .and_then(Value::as_f64)
                    .filter(|x| x.is_finite() && *x > 0.)
                    .ok_or(
                        "A cell coefficient field magnitude limit must be positive and finite.",
                    )?;
                Ok::<_, String>((reference, factor))
            })
            .transpose()?;
        let reference = model.pointer(string(declaration, "modelPointer")?).cloned();
        let values = match &reference {
            Some(reference) => match document {
                Some(document) => decode_field(document, declaration, &names, nodes, cells)?,
                None => {
                    let (_, document) = read_saved_field(reference)?;
                    decode_field(&document, declaration, &names, nodes, cells)?
                }
            },
            None if declaration.get("defaultZero").and_then(Value::as_bool) == Some(true) => {
                vec![vec![0.; names.len()]; cells.len()]
            }
            None => return Err("Select a saved cell coefficient field before solving.".into()),
        };
        Ok(Self {
            names,
            values,
            relative_limit,
            reference,
        })
    }

    pub(crate) fn bind(
        &self,
        index: usize,
        symbols: &mut HashMap<String, C>,
    ) -> Result<(), String> {
        let values = self
            .values
            .get(index)
            .ok_or("Cell coefficient field row is absent.")?;
        if let Some((reference, factor)) = &self.relative_limit {
            let limit = symbols
                .get(reference)
                .filter(|value| value.im == 0. && value.re > 0.)
                .ok_or_else(|| {
                    format!("The cell coefficient limit requires positive real {reference}.")
                })?
                .re
                * factor;
            let magnitude = values.iter().copied().fold(0.0_f64, f64::hypot);
            if magnitude >= limit {
                return Err(format!(
                    "Cell {index} coefficient magnitude {magnitude:.6} exceeds the declared limit {limit:.6}."
                ));
            }
        }
        for (name, &re) in self.names.iter().zip(values) {
            if symbols.insert(name.clone(), C { re, im: 0. }).is_some() {
                return Err(format!("Cell coefficient {name:?} shadows another input."));
            }
        }
        Ok(())
    }

    pub(crate) fn reference(&self) -> Option<Value> {
        self.reference.clone()
    }

    /// Cell rows in the current mesh order, after identity and unit checks.
    pub(crate) fn rows(&self) -> &[Vec<f64>] {
        &self.values
    }
}

/// Read a hash-bound workspace field and retain its canonical path for callers
/// that also need to check the originating Study receipt.
pub(crate) fn read_saved_field(reference: &Value) -> Result<(PathBuf, Value), String> {
    let workspace = PathBuf::from(
        std::env::var_os("FULLMETA_ROOT")
            .ok_or("The coefficient field requires a FullMeta workspace root.")?,
    );
    read_saved_field_from_workspace(reference, &workspace)
}

pub(crate) fn read_saved_field_from_workspace(
    reference: &Value,
    workspace: &Path,
) -> Result<(PathBuf, Value), String> {
    let path = string(reference, "path")?;
    let digest = string(reference, "sha256")?;
    if digest.len() != 64 || !digest.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("The coefficient field requires a hexadecimal SHA-256 digest.".into());
    }
    if !path.ends_with(".json")
        || path.len() > 512
        || path.split('/').any(|part| {
            part.is_empty()
                || part.starts_with('.')
                || !part.bytes().all(|byte| {
                    byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.' | b' ')
                })
        })
    {
        return Err("Select a workspace-relative coefficient JSON path inside FullMeta.".into());
    }
    let root = workspace.canonicalize()
        .map_err(|error| format!("Could not resolve FullMeta: {error}"))?;
    let file = root
        .join(path)
        .canonicalize()
        .map_err(|error| format!("Could not resolve coefficient field {path}: {error}"))?;
    if !file.starts_with(&root) {
        return Err("The coefficient field resolves outside FullMeta.".into());
    }
    let metadata = fs::metadata(&file)
        .map_err(|error| format!("Could not inspect the coefficient field: {error}"))?;
    if !metadata.is_file() || metadata.len() > 100 * 1024 * 1024 {
        return Err("The coefficient field must be a regular JSON file of at most 100 MiB.".into());
    }
    let bytes = fs::read(&file)
        .map_err(|error| format!("Could not read the coefficient field: {error}"))?;
    if !sha256::hex_digest(&bytes).eq_ignore_ascii_case(digest) {
        return Err(
            "The saved coefficient field does not match the selected SHA-256 digest.".into(),
        );
    }
    let document: Value = serde_json::from_slice(&bytes)
        .map_err(|error| format!("Invalid coefficient field JSON: {error}"))?;
    Ok((file, document))
}

const MESH_ERROR: &str = "The saved field and study must use the same mesh. Match the geometry and mesh settings and rebuild both studies.";

/// Validate node order and return the orientation-independent connectivity
/// of the saved cells in their original row order.
pub(crate) fn saved_cell_keys<const N: usize>(
    document: &Value,
    nodes: &[[f64; 3]],
    cell_count: usize,
) -> Result<Vec<[usize; N]>, String> {
    let source_nodes = document
        .get("nodes")
        .and_then(Value::as_array)
        .filter(|rows| rows.len() == nodes.len())
        .ok_or(MESH_ERROR)?;
    let node_coordinates = |point: &Value| -> Option<[f64; 3]> {
        let row = point.as_array()?;
        if row.len() != 3 {
            return None;
        }
        Some([row[0].as_f64()?, row[1].as_f64()?, row[2].as_f64()?])
    };
    if source_nodes.iter().zip(nodes).any(|(point, current)| {
        node_coordinates(point).is_none_or(|previous| {
            (0..3).any(|axis| {
                (previous[axis] - current[axis]).abs()
                    > 1e-12 * previous[axis].abs().max(current[axis].abs()).max(1.)
            })
        })
    }) {
        return Err(MESH_ERROR.into());
    }
    let cells_key = match N {
        3 => "triangles",
        4 => "tetrahedra",
        _ => return Err("Unsupported saved field simplex.".into()),
    };
    let source_cells = document
        .get(cells_key)
        .and_then(Value::as_array)
        .filter(|rows| rows.len() == cell_count)
        .ok_or(MESH_ERROR)?;
    source_cells
        .iter()
        .map(|cell| {
            let ids = cell
                .get("nodes")
                .and_then(Value::as_array)
                .filter(|ids| ids.len() == N)
                .ok_or(MESH_ERROR)?;
            let mut key = [0usize; N];
            for (slot, id) in key.iter_mut().zip(ids) {
                *slot = id
                    .as_u64()
                    .and_then(|id| usize::try_from(id).ok())
                    .filter(|&id| id < nodes.len())
                    .ok_or(MESH_ERROR)?;
            }
            key.sort_unstable();
            Ok(key)
        })
        .collect()
}

fn decode_field<const N: usize>(
    document: &Value,
    declaration: &Value,
    names: &[String],
    nodes: &[[f64; 3]],
    cells: &[([usize; N], usize)],
) -> Result<Vec<Vec<f64>>, String> {
    let expected = string(declaration, "schema")?;
    let mut schemas = vec![expected];
    if let Some(compatible) = declaration.get("compatibleSchemas") {
        for schema in compatible
            .as_array()
            .filter(|items| !items.is_empty())
            .ok_or("Compatible coefficient schemas must be a nonempty array.")?
        {
            let schema = schema
                .as_str()
                .filter(|value| !value.is_empty())
                .ok_or("A compatible coefficient schema must be a nonempty string.")?;
            if schemas.contains(&schema) {
                return Err("Compatible coefficient schemas must be distinct.".into());
            }
            schemas.push(schema);
        }
    }
    if document
        .get("schema")
        .and_then(Value::as_str)
        .is_none_or(|schema| !schemas.contains(&schema))
    {
        return Err("The saved coefficient field uses an incompatible result schema.".into());
    }
    let field = document
        .pointer(string(declaration, "fieldPointer")?)
        .ok_or("The saved coefficient data are missing.")?;
    if field.get("unit").and_then(Value::as_str) != Some(string(declaration, "unit")?) {
        return Err("The saved coefficient field uses an incompatible unit.".into());
    }
    let source_cells = saved_cell_keys(document, nodes, cells.len())?;
    let source_values = field
        .get("values")
        .and_then(Value::as_array)
        .filter(|rows| rows.len() == cells.len())
        .ok_or("The coefficient field has the wrong number of cell values.")?;
    let mut by_cell = HashMap::with_capacity(cells.len());
    for (key, row) in source_cells.into_iter().zip(source_values) {
        let components = row
            .as_array()
            .filter(|row| row.len() >= names.len() && row.len() <= 3)
            .ok_or("A coefficient cell has an incompatible number of vector components.")?;
        let values = components
            .iter()
            .take(names.len())
            .map(|value| {
                value
                    .as_f64()
                    .filter(|x| x.is_finite())
                    .ok_or("A coefficient cell value must be finite.")
            })
            .collect::<Result<Vec<_>, _>>()?;
        if by_cell.insert(key, values).is_some() {
            return Err(MESH_ERROR.into());
        }
    }
    cells
        .iter()
        .map(|(nodes, _)| {
            let mut key = *nodes;
            key.sort_unstable();
            by_cell.remove(&key).ok_or_else(|| MESH_ERROR.to_owned())
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn cell_field_follows_connectivity_and_rejects_different_meshes() {
        let declaration =
            json!({"schema":"flow-field/1", "fieldPointer":"/velocity", "unit":"m/s"});
        let document = json!({"schema":"flow-field/1", "nodes":[[0.,0.,0.],[1.,0.,0.],[0.,1.,0.],[1.,1.,0.]],
            "triangles":[{"nodes":[0,1,2]},{"nodes":[1,3,2]}],
            "velocity":{"unit":"m/s","values":[[1.,2.],[3.,4.]]}});
        let names = vec!["ux".to_owned(), "ur".to_owned()];
        let nodes = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [1., 1., 0.]];
        // Different cell order and orientation are safe; physical connectivity identifies each value.
        let cells = [([2, 3, 1], 1), ([2, 1, 0], 1)];
        assert_eq!(
            decode_field(&document, &declaration, &names, &nodes, &cells).unwrap(),
            vec![vec![3., 4.], vec![1., 2.]]
        );
        let mut changed_nodes = nodes;
        changed_nodes[3][0] += 0.01;
        assert!(decode_field(&document, &declaration, &names, &changed_nodes, &cells).is_err());
        assert!(
            decode_field(
                &document,
                &declaration,
                &names,
                &nodes,
                &[([0, 1, 3], 1), ([0, 2, 3], 1)]
            )
            .is_err()
        );
        let mut wrong_unit = document.clone();
        wrong_unit["velocity"]["unit"] = json!("cm/s");
        assert!(decode_field(&wrong_unit, &declaration, &names, &nodes, &cells).is_err());
        let mut extended = declaration.clone();
        extended["compatibleSchemas"] = json!(["other-flow-field/1"]);
        assert!(decode_field(&document, &extended, &names, &nodes, &cells).is_ok());
        let mut other = document.clone();
        other["schema"] = json!("other-flow-field/1");
        assert!(decode_field(&other, &extended, &names, &nodes, &cells).is_ok());
        other["schema"] = json!("unrelated/1");
        assert!(decode_field(&other, &extended, &names, &nodes, &cells).is_err());
        extended["compatibleSchemas"] = json!(["flow-field/1"]);
        assert!(decode_field(&document, &extended, &names, &nodes, &cells).is_err());
    }
}

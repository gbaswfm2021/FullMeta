//! Build the geometry at a fixed reference, then change only solver vertices.
use super::*;
use crate::model_expression::{CompiledExpression, Scalar, resolve_parameters, unit};
pub(super) fn config<'a>(model: &'a Value, id: &str) -> Option<&'a Value> {
    model["model"]["study"]
        .as_array()?
        .iter()
        .find(|v| v["id"] == id)?
        .get("meshMotion")
}
pub(super) fn reference(model: &Value, id: &str) -> Result<Option<Value>> {
    let Some(cfg) = config(model, id) else {
        return Ok(None);
    };
    let mut base = model.clone();
    let params = base["model"]["parameters"]
        .as_array_mut()
        .ok_or("Missing parameters")?;
    let mut seen = BTreeSet::new();
    for item in cfg["reference"].as_str().unwrap_or("").split(',') {
        let (name, value) = item
            .split_once('=')
            .ok_or("Use name=value pairs for reference geometry")?;
        let name = name.trim();
        if !seen.insert(name) || !value.trim().parse::<f64>().is_ok_and(f64::is_finite) {
            return Err("Invalid or duplicate reference value".into());
        }
        let p = params
            .iter_mut()
            .find(|p| p["symbol"] == name)
            .ok_or_else(|| format!("Unknown reference parameter {name}"))?;
        p["expression"] = json!(value.trim());
    }
    Ok(Some(base))
}
fn det(p: &[[f64; 3]], n: &[usize], dim: usize) -> f64 {
    let edge = |j: usize| -> [f64; 3] { std::array::from_fn(|i| p[n[j]][i] - p[n[0]][i]) };
    let [a, b, c] = edge(1);
    let [d, e, f] = edge(2);
    if dim == 2 {
        return a * e - b * d;
    }
    let [g, h, i] = edge(3);
    a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
}
pub(super) fn apply(
    model: &Value,
    id: &str,
    path: &mut PathBuf,
    dir: &Path,
    index: usize,
) -> Result<()> {
    let Some(cfg) = config(model, id) else {
        return Ok(());
    };
    let base = reference(model, id)?.ok_or("Missing mesh reference")?;
    let dim = crate::model_schema::scenario_metadata_for_profile(
        model["scenario"]["profileId"]
            .as_str()
            .ok_or("Missing profile")?,
    )?
    .pointer("/profile/dimension")
    .and_then(Value::as_u64)
    .ok_or("Missing mesh dimension")? as usize;
    let params = |m: &Value| resolve_parameters(m["model"]["parameters"].as_array().unwrap(), m);
    let mut env = params(model)?;
    for (k, v) in params(&base)? {
        if env.insert(format!("ref_{k}"), v).is_some() {
            return Err("Parameter overlaps reference namespace".into());
        }
    }
    let axes = ["x", "y", "z"];
    let maps = axes[..dim]
        .iter()
        .map(|key| CompiledExpression::compile(cfg[*key].as_str().unwrap_or(key)))
        .collect::<std::result::Result<Vec<_>, _>>()?;
    let text = fs::read_to_string(&*path)?;
    let mesh = crate::transient_execution::MeshData::parse(dim, &text)?;
    let mut moved = mesh.nodes.clone();
    let length = unit("m")?.1;
    for p in &mut moved {
        for (axis, value) in axes.iter().zip(*p) {
            env.insert(
                axis.to_string(),
                Scalar {
                    value,
                    dimension: length,
                },
            );
        }
        for (j, map) in maps.iter().enumerate() {
            let q = map.evaluate(&env, "Mesh motion")?;
            if q.dimension != length || !q.value.is_finite() {
                return Err("Mapped coordinates must be finite lengths".into());
            }
            p[j] = q.value;
        }
    }
    for (j, cell) in mesh.cells.iter().enumerate() {
        let ratio = det(&moved, &cell.nodes, dim) / det(&mesh.nodes, &cell.nodes, dim);
        if !ratio.is_finite() || ratio <= 1e-8 {
            return Err(format!("Mesh motion inverts or collapses cell {j}").into());
        }
    }
    let target = dir.join(format!("mapped-{index}.mesh"));
    let mut out = std::io::BufWriter::new(
        OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&target)?,
    );
    for line in text.lines() {
        if let Some(row) = line.strip_prefix("V,") {
            let ix = row
                .split(',')
                .next()
                .and_then(|s| s.parse::<usize>().ok())
                .ok_or("Invalid vertex index")?;
            let [x, y, z] = *moved.get(ix).ok_or("Missing vertex")?;
            writeln!(out, "V,{ix},{x:.17e},{y:.17e},{z:.17e}")?;
        } else {
            writeln!(out, "{line}")?
        }
    }
    out.flush()?;
    *path = target;
    Ok(())
}

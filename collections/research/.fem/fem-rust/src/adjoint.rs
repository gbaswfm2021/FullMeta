//! Real discrete adjoints. Parameter slots precede state slots in the sparse
//! dual. Differentiate at quadrature points, then contract the residual VJP.
//! No derivative of a sparse factorization or perturbation solve is needed.
use crate::{C, SolverCache, model_expression::Scalar, prepared_case::PreparedCase};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};
type R<T> = Result<T, String>;
type Env = HashMap<String, Dual>;
#[derive(Clone, Default)]
struct Dual {
    v: f64,
    d: BTreeMap<usize, f64>,
}
impl Dual {
    fn c(v: f64) -> Self {
        Self {
            v,
            d: BTreeMap::new(),
        }
    }
    fn seed(v: f64, i: usize) -> Self {
        Self {
            v,
            d: BTreeMap::from([(i, 1.)]),
        }
    }
    fn add(&mut self, b: &Self, w: f64) {
        self.v += w * b.v;
        for (&i, &x) in &b.d {
            *self.d.entry(i).or_default() += w * x;
        }
    }
    fn chain(mut self, v: f64, w: f64) -> Self {
        self.v = v;
        for x in self.d.values_mut() {
            *x *= w;
        }
        self
    }
    fn checked(self) -> R<Self> {
        if !self.v.is_finite() || self.d.values().any(|v| !v.is_finite()) {
            Err("Nonfinite or singular adjoint expression".into())
        } else {
            Ok(self)
        }
    }
}
fn eval(a: &Value, env: &Env, integrate: &dyn Fn(&str, &Value) -> R<Dual>) -> R<Dual> {
    let sub = |x: &Value| eval(x, env, integrate);
    let name = a["name"].as_str().unwrap_or("");
    let op = a["op"].as_str().unwrap_or("");
    let r = match a["kind"].as_str().unwrap_or("") {
        "number" => Dual::c(a["value"].as_f64().ok_or("Bad number")?),
        "symbol" => env
            .get(name)
            .cloned()
            .ok_or_else(|| format!("Unsupported adjoint symbol {name}"))?,
        "unary" => {
            let x = sub(&a["value"])?;
            let v = x.v;
            match op {
                "-" => x.chain(-v, -1.),
                "+" => x,
                _ => return Err("Unsupported unary operator".into()),
            }
        }
        "binary" => {
            let mut x = sub(&a["left"])?;
            let y = sub(&a["right"])?;
            let (u, v) = (x.v, y.v);
            let (z, dx, dy) = match op {
                "+" => (u + v, 1., 1.),
                "-" => (u - v, 1., -1.),
                "*" => (u * v, v, u),
                "/" => (u / v, 1. / v, -u / (v * v)),
                "^" => {
                    let z = u.powf(v);
                    (
                        z,
                        if v == 0. { 0. } else { v * u.powf(v - 1.) },
                        if y.d.is_empty() { 0. } else { z * u.ln() },
                    )
                }
                _ => return Err(format!("Unsupported adjoint operator {op}")),
            };
            x = x.chain(z, dx);
            for (k, t) in y.d {
                *x.d.entry(k).or_default() += dy * t;
            }
            x
        }
        "call" => {
            let args = a["args"].as_array().ok_or("Bad function")?;
            if args.len() != 1 {
                return Err(format!("Unsupported adjoint call {name}"));
            }
            if !matches!(
                name,
                "sin" | "cos" | "sqrt" | "exp" | "log" | "ln" | "abs" | "real"
            ) {
                return integrate(name, &args[0]);
            }
            let x = sub(&args[0])?;
            let u = x.v;
            match name {
                "sin" => x.chain(u.sin(), u.cos()),
                "cos" => x.chain(u.cos(), -u.sin()),
                "exp" => x.chain(u.exp(), u.exp()),
                "log" | "ln" => x.chain(u.ln(), 1. / u),
                "sqrt" => x.chain(u.sqrt(), 0.5 / u.sqrt()),
                "abs" if u != 0. => x.chain(u.abs(), u.signum()),
                "real" => x,
                _ => return Err("Nondifferentiable absolute value".into()),
            }
        }
        _ => return Err("Unsupported adjoint expression".into()),
    };
    r.checked()
}
fn no_calls(name: &str, _: &Value) -> R<Dual> {
    Err(format!("Unsupported function or nested integration {name}"))
}
fn expression(v: &Value) -> R<Value> {
    fullmeta_core::expression::parse_expression(
        v["expression"]
            .as_str()
            .ok_or("Expected a real expression")?,
    )
}
fn close(x: f64, y: f64) -> bool {
    (x - y).abs() <= 1e-9 * (1. + x.abs().max(y.abs()))
}
fn depends(v: &Value, keys: &HashSet<String>) -> bool {
    match v {
        Value::Object(m) => m.iter().any(|(k, t)| {
            !matches!(
                k.as_str(),
                "name" | "description" | "unit" | "id" | "symbol" | "type" | "selectionId"
            ) && depends(t, keys)
        }),
        Value::Array(a) => a.iter().any(|t| depends(t, keys)),
        Value::String(s) => s
            .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
            .any(|s| keys.contains(s)),
        _ => false,
    }
}
fn environment(model: &Value, parameters: &HashMap<String, Scalar>, vars: &[String]) -> R<Env> {
    let mut env = Env::from([
        ("pi".into(), Dual::c(std::f64::consts::PI)),
        ("e".into(), Dual::c(std::f64::consts::E)),
    ]);
    let mut active = HashSet::new();
    for (i, n) in vars.iter().enumerate() {
        let p = parameters
            .get(n)
            .ok_or_else(|| format!("Unknown sensitivity parameter {n}"))?;
        if !active.insert(n.clone()) {
            return Err("Duplicate sensitivity parameter".into());
        }
        env.insert(n.clone(), Dual::seed(p.value, i));
    }
    let rows = model["parameters"].as_array().ok_or("Missing parameters")?;
    for _ in 0..rows.len() {
        let old = active.len();
        for row in rows {
            if depends(&row["expression"], &active) {
                active.insert(
                    row["symbol"]
                        .as_str()
                        .ok_or("Parameter symbol missing")?
                        .to_owned(),
                );
            }
        }
        if old == active.len() {
            break;
        }
    }
    for n in vars {
        if rows
            .iter()
            .any(|r| r["symbol"] == *n && depends(&r["expression"], &active))
        {
            return Err("Select independent parameter symbols".into());
        }
    }
    for key in ["geometry", "mesh", "selections", "integrationOperators"] {
        if depends(&model[key], &active) {
            return Err(format!(
                "Fixed mesh required: {key} depends on a design parameter"
            ));
        }
    }
    for (n, p) in parameters {
        if !active.contains(n) {
            env.insert(n.clone(), Dual::c(p.value));
        }
    }
    for _ in 0..rows.len() {
        for row in rows {
            let n = row["symbol"].as_str().ok_or("Missing parameter symbol")?;
            if env.contains_key(n) {
                continue;
            }
            if let Ok(t) = eval(&expression(row)?, &env, &no_calls) {
                if crate::model_expression::unit(row["unit"].as_str().unwrap_or("1"))?.0 != 1.
                    || !close(t.v, parameters.get(n).ok_or("Unknown parameter")?.value)
                {
                    return Err(format!("Use coherent SI units for {n}"));
                }
                env.insert(n.into(), t);
            }
        }
    }
    if !active.iter().all(|n| env.contains_key(n)) {
        return Err("Unsupported parameter dependence".into());
    }
    Ok(env)
}
fn at(env: &Env, p: [f64; 3]) -> Env {
    let mut e = env.clone();
    for (n, x) in ["x", "y", "z"].into_iter().zip(p) {
        e.insert(n.into(), Dual::c(x));
    }
    e
}
fn objective(
    model: &Value,
    map: &Value,
    mesh: &crate::transient_execution::MeshData,
    env: &Env,
    u: &[f64],
    offset: usize,
    name: &str,
    field: &str,
) -> R<Dual> {
    let plan = crate::definition_integration::DefinitionIntegration::prepare(model, map, mesh)?
        .ok_or("Define a scalar global objective")?;
    let mut e = env.clone();
    // Skip definitions unrelated to the requested objective.
    let mut needed = HashSet::from([name.to_owned()]);
    for (s, a) in plan.variables.iter().rev() {
        if needed.contains(s) {
            needed.extend(fullmeta_core::expression::node_symbols(a)?);
        }
    }
    for (s, a) in &plan.variables {
        if !needed.contains(s) {
            continue;
        }
        let val = eval(a, &e, &|op, arg| {
            let operator = plan
                .operators
                .iter()
                .find(|o| o.id == op)
                .ok_or_else(|| format!("Unknown adjoint integration operator {op}"))?;
            let mut acc = Dual::default();
            crate::integration::visit_measure(
                operator,
                mesh.dimension,
                &mesh.nodes,
                &plan.domains,
                &plan.boundaries,
                |cell, b, w| {
                    let mut p = [0.; 3];
                    let mut t = Dual::default();
                    for (&i, &v) in cell.nodes.iter().zip(b) {
                        for j in 0..3 {
                            p[j] += v * mesh.nodes[i][j];
                        }
                        t.add(&Dual::seed(u[i], offset + i), v);
                    }
                    let mut row = at(&e, p);
                    row.insert(field.into(), t);
                    for (symbol, ast) in &plan.pointwise {
                        if let Ok(v) = eval(ast, &row, &no_calls) {
                            row.insert(symbol.clone(), v);
                        }
                    }
                    acc.add(&eval(arg, &row, &no_calls)?, w.iter().product());
                    Ok(())
                },
            )?;
            acc.checked()
        })?;
        if s == name {
            return Ok(val);
        }
        e.insert(s.clone(), val);
    }
    Err(format!("Unknown sensitivity objective {name}"))
}
/// For R(u,p)=0 solve R_u^T lambda = J_u. The caller supplies -lambda^T R_p.
/// This kernel has no assumptions about symmetry, field variables or mesh.
pub(crate) fn transpose_solve(
    matrix: &[BTreeMap<usize, C>],
    rhs: &[f64],
    settings: &crate::prepared_case::SolverSettings,
    cache: &mut SolverCache,
) -> R<(Vec<f64>, f64)> {
    let n = matrix.len();
    if n != rhs.len() {
        return Err("Adjoint dimension mismatch".into());
    }
    let mut tr = vec![BTreeMap::new(); n];
    for (i, row) in matrix.iter().enumerate() {
        for (&j, &v) in row {
            if j >= n || v.im != 0. {
                return Err("Adjoint requires a real square matrix".into());
            }
            tr[j].insert(i, v);
        }
    }
    let (x, im, res) = crate::solver_common::solve_field_system(
        Some(1),
        &tr,
        rhs,
        &vec![0.; n],
        1e-9,
        &settings.backend,
        &settings.ordering,
        settings.threads,
        cache,
    )?;
    if !res.is_finite()
        || res > 1e-9
        || im.iter().any(|v| v.abs() > 1e-10)
        || x.len() != n
        || x.iter().any(|v| !v.is_finite())
    {
        return Err("Adjoint solve failed residual check".into());
    }
    Ok((x, res))
}

pub(crate) struct Tape {
    matrix: Vec<BTreeMap<usize, C>>,
    vars: Vec<String>,
    name: String,
    env: Env,
    // Sparse derivatives of f - K u at fixed u, grouped by equation.
    loads: Vec<BTreeMap<usize, f64>>,
}
impl Tape {
    pub(crate) fn finish(
        self,
        case: &PreparedCase,
        model: &Value,
        map: &Value,
        mesh: &crate::transient_execution::MeshData,
        u: &[f64],
        data: &mut crate::result_contract::ResultData,
        cache: &mut SolverCache,
    ) -> R<Vec<String>> {
        let n = self.vars.len();
        let j = objective(
            model,
            map,
            mesh,
            &self.env,
            u,
            n,
            &self.name,
            &case.settings.formulation,
        )?;
        let actual = data
            .complex
            .get(&self.name)
            .ok_or("Missing primal objective")?;
        if actual.im != 0. || !close(actual.re, j.v) {
            return Err(format!(
                "Adjoint objective {} disagrees with the real primal objective",
                self.name
            ));
        }
        let rhs = (0..u.len())
            .map(|i| *j.d.get(&(n + i)).unwrap_or(&0.))
            .collect::<Vec<_>>();
        let (lambda, res) = if rhs.iter().all(|v| *v == 0.) {
            (vec![0.; u.len()], 0.)
        } else {
            transpose_solve(&self.matrix, &rhs, &case.settings, cache)?
        };
        let mut g = (0..n)
            .map(|i| *j.d.get(&i).unwrap_or(&0.))
            .collect::<Vec<_>>();
        for (l, row) in lambda.iter().zip(self.loads) {
            for (i, v) in row {
                g[i] += l * v;
            }
        }
        let mut cols = Vec::new();
        for (key, v) in self
            .vars
            .iter()
            .map(|n| format!("d_{}_d_{}", self.name, n))
            .zip(g)
            .chain(std::iter::once(("adjoint_residual".to_string(), res)))
        {
            if !v.is_finite() || data.complex.contains_key(&key) || data.values.contains_key(&key) {
                return Err(format!("Invalid or duplicate adjoint output {key}"));
            }
            data.complex.insert(key.clone(), C { re: v, im: 0. });
            cols.push(key);
        }
        Ok(cols)
    }
}
pub(crate) fn settings<'a>(model: &'a Value, id: &str) -> Option<&'a Value> {
    model
        .pointer("/model/study")?
        .as_array()?
        .iter()
        .find(|s| s["id"] == id)?
        .get("sensitivity")
}
fn si(row: &Value) -> R<Value> {
    if crate::model_expression::unit(row["unit"].as_str().ok_or("Missing derivative unit")?)?.0
        != 1.
    {
        return Err("Use coherent SI units in differentiable quantities".into());
    }
    expression(row)
}
/// Residual derivative adapter for fixed-mesh isotropic scalar diffusion.
/// Use the primal simplex rule and the full primal field, including prescribed
/// values. Eliminated rows have zero residual derivative for fixed data.
pub(crate) fn diffusion<const N: usize>(
    cfg: &Value,
    property: &str,
    model: &Value,
    params: &HashMap<String, Scalar>,
    system: crate::nodal_p1::LinearSystem,
    nodes: &[[f64; 3]],
    cells: &[([usize; N], usize)],
    essential: &[(usize, C)],
    u: &[f64],
    materials: &HashMap<usize, Value>,
    bound: &HashMap<String, Vec<crate::model_bindings::BoundSelection<'_>>>,
    by_cell: bool,
    rule: &[([f64; N], f64)],
    coefficients: &HashMap<usize, HashMap<String, Scalar>>,
) -> R<Tape> {
    let vars = cfg["parameters"]
        .as_str()
        .ok_or("Enter comma-separated design symbols")?
        .split(',')
        .map(|v| v.trim().to_string())
        .collect::<Vec<_>>();
    let name = cfg["objective"]
        .as_str()
        .ok_or("Enter an objective symbol")?
        .trim()
        .to_string();
    if vars.len() > 64 || vars.is_empty() || vars.iter().any(String::is_empty) {
        return Err("Choose 1 to 64 sensitivity parameters".into());
    }
    if system.mean_constraints != 0 || system.field_dofs != nodes.len() || essential.is_empty() {
        return Err(
            "Adjoints require a prescribed reference on each component and no periodic reduction"
                .into(),
        );
    }
    let env = environment(&model["model"], params, &vars)?;
    let active = env
        .iter()
        .filter(|(_, v)| !v.d.is_empty())
        .map(|(k, _)| k.clone())
        .collect::<HashSet<_>>();
    for b in bound.get("boundaries").into_iter().flatten() {
        if depends(b.row, &active) {
            return Err("Design-dependent boundary conditions are not supported".into());
        }
    }
    let mut k = HashMap::new();
    for (&tag, m) in materials {
        if m.as_object()
            .ok_or("Invalid material")?
            .keys()
            .any(|key| key.starts_with(property) && key != property)
        {
            return Err("Adjoints require isotropic conductivity".into());
        }
        let v = eval(&si(&m[property])?, &env, &no_calls)?;
        let values = coefficients.get(&tag).ok_or("Missing material")?;
        for axis in ["tensor_xx", "tensor_yy", "tensor_zz"] {
            if let Some(x) = values.get(axis) {
                if !close(x.value, v.v) {
                    return Err("Incompatible diffusion tensor".into());
                }
            }
        }
        k.insert(tag, v);
    }
    let mut sources: HashMap<usize, Vec<Value>> = HashMap::new();
    for row in bound.get("domainSources").into_iter().flatten() {
        if !depends(row.row, &active) {
            continue;
        }
        if row.row["type"].as_str().unwrap_or("domainSource") != "domainSource" {
            return Err("Only scalar volume source derivatives are supported".into());
        }
        sources
            .entry(row.tag)
            .or_default()
            .push(si(&row.row["values"][0])?);
    }
    let mut loads = vec![BTreeMap::new(); nodes.len()];
    for (idx, (cell, tag)) in cells.iter().enumerate() {
        let coeff = &k[tag];
        let src = sources.get(if by_cell { &idx } else { tag });
        if coeff.d.is_empty() && src.is_none() {
            continue;
        }
        let pt = cell.map(|i| nodes[i]);
        let (measure, grad) = if N == 3 {
            let (a, g) = crate::mesh2d::triangle_geometry([pt[0], pt[1], pt[2]])?;
            (a, g.map(|r| [r[0], r[1], 0.]).to_vec())
        } else {
            let (v, g) = crate::simplex::tetra_p1(
                [pt[0], pt[1], pt[2], pt[3]],
                crate::simplex::DeterminantTolerance::Absolute(0.),
            )?;
            (v, g.to_vec())
        };
        let gu: [f64; 3] = std::array::from_fn(|j| {
            cell.iter()
                .enumerate()
                .map(|(i, &node)| grad[i][j] * (u[node] - u[cell[0]]))
                .sum()
        });
        for (i, &node) in cell.iter().enumerate() {
            let w = measure * crate::simplex::dot(gu, grad[i]);
            for (&slot, &v) in &coeff.d {
                *loads[node].entry(slot).or_default() -= w * v;
            }
        }
        if let Some(rows) = src {
            for (b, w) in rule {
                let p = std::array::from_fn(|j| (0..N).map(|i| pt[i][j] * b[i]).sum());
                let e = at(&env, p);
                for a in rows {
                    let q = eval(a, &e, &no_calls)?;
                    for (i, &node) in cell.iter().enumerate() {
                        for (&slot, &v) in &q.d {
                            *loads[node].entry(slot).or_default() += measure * w * b[i] * v;
                        }
                    }
                }
            }
        }
    }
    for &(i, _) in essential {
        loads[i].clear();
    }
    Ok(Tape {
        matrix: system.matrix,
        vars,
        name,
        env,
        loads,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn nonsymmetric_transpose() {
        let opts = crate::prepared_case::SolverSettings {
            formulation: "u".into(),
            element_order: 1,
            quadrature: "standard".into(),
            backend: "faer".into(),
            ordering: "auto".into(),
            threads: 1,
        };
        let a = [[3., 2.], [1., 4.]].map(|r| {
            r.into_iter()
                .enumerate()
                .map(|(j, re)| (j, C { re, im: 0. }))
                .collect()
        });
        let (x, res) = transpose_solve(&a, &[5., 10.], &opts, &mut SolverCache::default()).unwrap();
        assert!(res < 1e-10 && (x[0] - 1.).abs() < 1e-10 && (x[1] - 2.).abs() < 1e-10);
    }
    #[test]
    fn differentiate_objective_and_state() {
        let e = Env::from([
            ("a".into(), Dual::seed(2., 0)),
            ("u".into(), Dual::seed(5., 1)),
        ]);
        let x = serde_json::json!({"kind":"binary","op":"*","left":{"kind":"symbol","name":"a"},"right":{"kind":"symbol","name":"u"}});
        let y = eval(&x, &e, &no_calls).unwrap();
        assert_eq!((y.v, y.d[&0], y.d[&1]), (10., 5., 2.));
        assert!(eval(&x, &Env::new(), &no_calls).is_err());
    }
}

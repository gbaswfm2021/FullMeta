//! Scenario-neutral damped Newton solve for a real coupled nonlinear system.
//!
//! This primitive does not declare a Study route, choose a physical residual,
//! assemble an FEM system, or mark an unconverged result as successful. A caller
//! supplies an exact residual/Jacobian, equation scales, and an admissibility
//! predicate; in particular this alone is not a RANS implementation.

use crate::solver_common::{C, SolverCache, solve_linear_system};
use std::collections::BTreeMap;

pub(crate) type RealSparseMatrix = Vec<BTreeMap<usize, f64>>;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum AssemblyMode {
    ResidualOnly,
    Full,
}

pub(crate) struct Sample {
    pub(crate) residual: Vec<f64>,
    // Empty only for residual-only assembly. A full matrix has one row per DOF.
    pub(crate) jacobian: RealSparseMatrix,
}

impl Sample {
    pub(crate) fn new(size: usize, mode: AssemblyMode) -> Self {
        Self {
            residual: vec![0.; size],
            jacobian: match mode {
                AssemblyMode::ResidualOnly => Vec::new(),
                AssemblyMode::Full => vec![BTreeMap::new(); size],
            },
        }
    }

    pub(crate) fn mode(&self) -> AssemblyMode {
        if self.jacobian.is_empty() {
            AssemblyMode::ResidualOnly
        } else {
            AssemblyMode::Full
        }
    }

    pub(crate) fn matches_state(&self, size: usize) -> bool {
        self.residual.len() == size && (self.jacobian.is_empty() || self.jacobian.len() == size)
    }
}

pub(crate) struct Options<'a> {
    /// RMS of each equation residual divided by its positive scale.
    pub(crate) absolute_tolerance: f64,
    pub(crate) relative_tolerance: f64,
    pub(crate) max_iterations: usize,
    pub(crate) armijo: f64,
    pub(crate) minimum_step: f64,
    pub(crate) linear_tolerance: f64,
    pub(crate) backend: &'a str,
    pub(crate) ordering: &'a str,
    pub(crate) threads: usize,
}

#[derive(Debug)]
pub(crate) struct Iteration {
    pub(crate) iteration: usize,
    pub(crate) scaled_residual: f64,
    pub(crate) step: f64,
    pub(crate) method: &'static str,
}

#[derive(Debug)]
pub(crate) struct Solution {
    pub(crate) state: Vec<f64>,
    pub(crate) history: Vec<Iteration>,
}

fn report_iteration(iteration: usize, residual: f64, step: f64, method: &str) {
    use std::io::{self, Write};
    let event = serde_json::json!({"iteration":iteration,"scaledResidual":residual,
        "step":step,"method":method});
    let mut stdout = io::stdout().lock();
    let _ = writeln!(stdout, "FULLMETA_NONLINEAR_ITERATION {event}").and_then(|_| stdout.flush());
}

/// Optional change of Newton variables. A logarithmic variable represents
/// x = lower + reference*exp(z), without changing the physical FE field.
#[derive(Clone, Copy, Debug)]
pub(crate) enum VariableTransform {
    Identity,
    PositiveLog { lower: f64, reference: f64 },
}

fn decode_variables(
    values: &[f64],
    transforms: &[VariableTransform],
) -> Option<(Vec<f64>, Vec<f64>)> {
    if values.len() != transforms.len() {
        return None;
    }
    let mut physical = Vec::with_capacity(values.len());
    let mut derivatives = Vec::with_capacity(values.len());
    for (&value, transform) in values.iter().zip(transforms) {
        let (x, derivative) = match *transform {
            VariableTransform::Identity => (value, 1.),
            VariableTransform::PositiveLog { lower, reference } => {
                if !lower.is_finite() || !reference.is_finite() || reference <= 0. {
                    return None;
                }
                let derivative = reference * value.exp();
                let x = lower + derivative;
                if derivative <= 0. || x <= lower {
                    return None;
                }
                (x, derivative)
            }
        };
        if !x.is_finite() || !derivative.is_finite() {
            return None;
        }
        physical.push(x);
        derivatives.push(derivative);
    }
    Some((physical, derivatives))
}

// A failed iterate is a diagnostic only: it uses a distinct schema, is
// explicitly marked unconverged and is not a field result accepted by any
// acoustic or coefficient importer. The enclosing FullMeta run record keeps
// its mesh and model identity alongside the solver log.
fn failed_state_record(
    state: &[f64],
    transforms: Option<&[VariableTransform]>,
) -> Option<serde_json::Value> {
    if state.is_empty() || state.len() > 1_000_000 {
        return None;
    }
    let values = match transforms {
        Some(transforms) => decode_variables(state, transforms)?.0,
        None if state.iter().all(|value| value.is_finite()) => state.to_vec(),
        None => return None,
    };
    Some(
        serde_json::json!({"schema":"fullmeta-nonlinear-failed-iterate/1",
        "converged":false,"values":values}),
    )
}

fn report_failed_state(state: &[f64], transforms: Option<&[VariableTransform]>) {
    use std::io::{self, Write};
    if let Some(record) = failed_state_record(state, transforms) {
        let mut stdout = io::stdout().lock();
        let _ = writeln!(stdout, "FULLMETA_NONLINEAR_FAILED_STATE {record}")
            .and_then(|_| stdout.flush());
    }
}

/// Apply the chain rule to a physical residual/Jacobian and return physical
/// values in the solution. Invalid exponentials are rejected by line search.
pub(crate) fn solve_transformed<F, A>(
    initial: &[f64],
    scales: &[f64],
    transforms: &[VariableTransform],
    mut assemble: F,
    mut admissible: A,
    options: &Options<'_>,
    cache: &mut SolverCache,
) -> Result<Solution, String>
where
    F: FnMut(&[f64], AssemblyMode) -> Result<Sample, String>,
    A: FnMut(&[f64]) -> bool,
{
    if initial.len() != transforms.len() {
        return Err("Nonlinear variable transform shape differs from the state.".into());
    }
    let transformed = initial.iter().zip(transforms).map(|(&value, transform)| match *transform {
        VariableTransform::Identity => Ok(value),
        VariableTransform::PositiveLog { lower, reference } => {
            let ratio = (value-lower)/reference;
            if !value.is_finite() || !lower.is_finite() || !reference.is_finite()
                || reference <= 0. || !ratio.is_finite() || ratio <= 0. {
                Err("Positive logarithmic initial variables must exceed their finite lower bound.".into())
            } else { Ok(ratio.ln()) }
        }
    }).collect::<Result<Vec<_>, String>>()?;
    // Limit changes in each logarithmic Newton coordinate while preserving the
    // Newton direction. This controls extreme ratios in nonlinear trial states.
    let limits = transforms
        .iter()
        .map(|transform| match transform {
            VariableTransform::Identity => None,
            VariableTransform::PositiveLog { .. } => Some(3.0),
        })
        .collect::<Vec<_>>();
    let mut solution = solve_limited(
        &transformed,
        scales,
        Some(&limits),
        Some(transforms),
        |trial, mode| {
            let (physical, derivatives) = decode_variables(trial, transforms)
                .ok_or("Nonlinear variable transformation overflowed.")?;
            let mut sample = assemble(&physical, mode)?;
            for row in &mut sample.jacobian {
                for (&column, value) in row.iter_mut() {
                    let derivative = derivatives
                        .get(column)
                        .ok_or("Transformed Jacobian column is invalid.")?;
                    *value *= derivative;
                    if !value.is_finite() {
                        return Err("Transformed Jacobian entry is non-finite.".into());
                    }
                }
            }
            Ok(sample)
        },
        |trial| {
            decode_variables(trial, transforms).is_some_and(|(physical, _)| admissible(&physical))
        },
        options,
        cache,
    )?;
    solution.state = decode_variables(&solution.state, transforms)
        .ok_or("Converged nonlinear variable transformation is invalid.")?
        .0;
    Ok(solution)
}

fn norm(sample: &Sample, scales: &[f64], n: usize) -> Result<f64, String> {
    if sample.jacobian.len() != n {
        return Err("Nonlinear residual and Jacobian dimensions must match the state.".into());
    }
    if sample
        .jacobian
        .iter()
        .any(|row| row.iter().any(|(&j, v)| j >= n || !v.is_finite()))
    {
        return Err("Nonlinear residual and Jacobian entries must be finite and in range.".into());
    }
    residual_norm(&sample.residual, scales, n)
}

fn residual_norm(residual: &[f64], scales: &[f64], n: usize) -> Result<f64, String> {
    if residual.len() != n {
        return Err("Nonlinear residual dimensions must match the state.".into());
    }
    let magnitude = residual
        .iter()
        .zip(scales)
        .try_fold(0.0_f64, |acc, (&v, &scale)| {
            let term = v / scale;
            if term.is_finite() {
                Ok(acc.hypot(term))
            } else {
                Err("A scaled nonlinear residual is not finite.".to_string())
            }
        })?
        / (n as f64).sqrt();
    if magnitude.is_finite() {
        Ok(magnitude)
    } else {
        Err("The scaled nonlinear residual norm is not finite.".into())
    }
}

fn residual_diagnostics(sample: &Sample, state: &[f64], scales: &[f64]) -> String {
    let mut rows = sample
        .residual
        .iter()
        .zip(scales)
        .enumerate()
        .map(|(dof, (&value, &scale))| (dof, value / scale))
        .collect::<Vec<_>>();
    rows.sort_by(|left, right| right.1.abs().total_cmp(&left.1.abs()));
    let entries = rows
        .iter()
        .take(5)
        .map(|(dof, residual)| format!("{dof}:{residual:.4e} (coordinate {:.4e})", state[*dof]))
        .collect::<Vec<_>>()
        .join(", ");
    format!("Largest scaled residuals by DOF: {entries}.")
}

/// Solve F(x)=0 with a backtracking sufficient-decrease line search.
pub(crate) fn solve<F, A>(
    initial: &[f64],
    scales: &[f64],
    mut assemble: F,
    admissible: A,
    options: &Options<'_>,
    cache: &mut SolverCache,
) -> Result<Solution, String>
where
    F: FnMut(&[f64]) -> Result<Sample, String>,
    A: FnMut(&[f64]) -> bool,
{
    solve_limited(
        initial, scales, None, None, |state, _| assemble(state), admissible, options, cache,
    )
}

// These coefficient-evaluation errors describe an out-of-range numeric trial,
// not a malformed model. The initial assembly and every accepted state still
// have to evaluate successfully; all other errors abort immediately.
fn recoverable_trial_error(error: &str) -> bool {
    (error.starts_with("coefficients.")
        && (error.ends_with(": coefficient value or derivative is non-finite.")
            || error.ends_with(": division by zero.")))
        || error == "Nonlinear quadrature accumulation produced a non-finite entry."
}

#[derive(Default)]
struct TrialStats {
    inadmissible: usize,
    nondecreasing: usize,
    out_of_range: usize,
    last_domain_error: Option<String>,
}

type AcceptedTrial = (Vec<f64>, Sample, f64, f64);

fn trial_sample<F>(
    assemble: &mut F,
    trial: &[f64],
    mode: AssemblyMode,
    stats: &mut TrialStats,
) -> Result<Option<Sample>, String>
where
    F: FnMut(&[f64], AssemblyMode) -> Result<Sample, String>,
{
    match assemble(trial, mode) {
        Ok(sample) => Ok(Some(sample)),
        Err(error) if recoverable_trial_error(&error) => {
            stats.out_of_range += 1;
            stats.last_domain_error = Some(error);
            Ok(None)
        }
        Err(error) => Err(error),
    }
}

fn line_search<F, A>(
    state: &[f64],
    residual: f64,
    tolerance: f64,
    slope: f64,
    direction: &[f64],
    scales: &[f64],
    limits: Option<&[Option<f64>]>,
    options: &Options<'_>,
    assemble: &mut F,
    admissible: &mut A,
) -> Result<(Option<AcceptedTrial>, TrialStats), String>
where
    F: FnMut(&[f64], AssemblyMode) -> Result<Sample, String>,
    A: FnMut(&[f64]) -> bool,
{
    let mut step = 1.0_f64;
    if let Some(limits) = limits {
        for (&change, limit) in direction.iter().zip(limits) {
            if let Some(limit) = limit {
                if change.abs() > *limit {
                    step = step.min(limit / change.abs());
                }
            }
        }
    }
    let mut stats = TrialStats::default();
    if !slope.is_finite() || slope >= 0. {
        return Ok((None, stats));
    }
    let acceptable = |next, step| {
        next <= tolerance || (next < residual && next <= residual + options.armijo * step * slope)
    };
    while step >= options.minimum_step {
        let trial = state
            .iter()
            .zip(direction)
            .map(|(&x, &dx)| x + step * dx)
            .collect::<Vec<_>>();
        if trial.iter().all(|v| v.is_finite()) && admissible(&trial) {
            let Some(mut next) =
                trial_sample(assemble, &trial, AssemblyMode::ResidualOnly, &mut stats)?
            else {
                step *= 0.5;
                continue;
            };
            let mut next_residual = match next.mode() {
                AssemblyMode::ResidualOnly => residual_norm(&next.residual, scales, state.len())?,
                AssemblyMode::Full => norm(&next, scales, state.len())?,
            };
            if acceptable(next_residual, step) && next.mode() == AssemblyMode::ResidualOnly {
                // Rebuild a complete sample before accepting even a converged
                // trial. A finite residual can still have an invalid Jacobian.
                let Some(full) = trial_sample(assemble, &trial, AssemblyMode::Full, &mut stats)?
                else {
                    step *= 0.5;
                    continue;
                };
                next_residual = norm(&full, scales, state.len())?;
                next = full;
            }
            if acceptable(next_residual, step) {
                return Ok((Some((trial, next, next_residual, step)), stats));
            }
            stats.nondecreasing += 1;
        } else {
            stats.inadmissible += 1;
        }
        step *= 0.5;
    }
    Ok((None, stats))
}

// Directional derivative of the RMS scaled-residual norm. It is evaluated
// with the already row-scaled Jacobian and rhs = -scaled residual.
fn residual_slope(
    matrix: &[BTreeMap<usize, C>],
    rhs: &[f64],
    direction: &[f64],
    residual: f64,
) -> Result<f64, String> {
    if matrix.len() != rhs.len()
        || direction.len() != rhs.len()
        || !residual.is_finite()
        || residual <= 0.
    {
        return Err("Invalid nonlinear residual slope inputs.".into());
    }
    let mut slope = 0.;
    for (row, &right) in matrix.iter().zip(rhs) {
        let mut product = 0.;
        for (&column, value) in row {
            let change = direction
                .get(column)
                .ok_or("Invalid nonlinear slope column.")?;
            if value.im != 0. {
                return Err("Nonlinear slope matrix must be real.".into());
            }
            product += value.re * change;
        }
        slope -= right * product / (rhs.len() as f64 * residual);
    }
    if !slope.is_finite() {
        return Err("Nonlinear residual slope is non-finite.".into());
    }
    Ok(slope)
}

// Diagonally scaled negative gradient of the squared residual. Componentwise
// limits preserve its descent direction while avoiding one near-zero positive
// field freezing every other Newton component.
fn residual_descent_direction(
    matrix: &[BTreeMap<usize, C>],
    rhs: &[f64],
    limits: Option<&[Option<f64>]>,
) -> Result<Vec<f64>, String> {
    let n = rhs.len();
    let mut gradient = vec![0.; n];
    let mut column_norm = vec![0.0_f64; n];
    for (row, &right) in matrix.iter().zip(rhs) {
        for (&column, value) in row {
            if column >= n || value.im != 0. {
                return Err("Invalid scaled nonlinear descent matrix.".into());
            }
            gradient[column] += value.re * right;
            column_norm[column] = column_norm[column].hypot(value.re);
        }
    }
    let mut direction = vec![0.; n];
    for i in 0..n {
        let norm = column_norm[i];
        if !gradient[i].is_finite() || !norm.is_finite() {
            return Err("Nonlinear descent direction is non-finite.".into());
        }
        if norm > 0. {
            direction[i] = (gradient[i] / norm) / norm;
        }
        if let Some(Some(limit)) = limits.map(|items| items[i]) {
            direction[i] = direction[i].clamp(-limit, limit);
        }
        if !direction[i].is_finite() {
            return Err("Nonlinear descent direction is non-finite.".into());
        }
    }
    if direction.iter().all(|value| *value == 0.) {
        return Err("Nonlinear residual has no usable descent direction.".into());
    }
    Ok(direction)
}

// Approximately solve a column-scaled, regularized least-squares system
// (J^T J + lambda I) d = -J^T F without forming J^T J.  This gives a
// coupled descent candidate when one nearly singular transformed variable
// makes the full Newton direction unusable. The ordinary Armijo search and
// the original physical residual still decide whether it may be accepted.
fn regularized_direction(
    matrix: &[BTreeMap<usize, C>],
    rhs: &[f64],
    limits: Option<&[Option<f64>]>,
) -> Result<Option<Vec<f64>>, String> {
    let n = rhs.len();
    if matrix.len() != n || n == 0 {
        return Err("Invalid regularized nonlinear system shape.".into());
    }
    let mut norms = vec![0.0_f64; n];
    for row in matrix {
        for (&column, value) in row {
            if column >= n || !value.re.is_finite() || value.im != 0. {
                return Err("Invalid regularized nonlinear matrix entry.".into());
            }
            norms[column] = norms[column].hypot(value.re);
        }
    }
    if norms.iter().any(|value| !value.is_finite()) || rhs.iter().any(|value| !value.is_finite()) {
        return Err("Regularized nonlinear inputs must be finite.".into());
    }
    let rows = matrix
        .iter()
        .map(|row| {
            row.iter()
                .filter_map(|(&column, value)| {
                    (norms[column] > 0. && value.re != 0.)
                        .then_some((column, value.re / norms[column]))
                })
                .collect::<Vec<_>>()
        })
        .collect::<Vec<_>>();
    let mut gradient = vec![0.; n];
    for (row, &right) in rows.iter().zip(rhs) {
        for &(column, value) in row {
            gradient[column] += value * right;
        }
    }
    let dot = |a: &[f64], b: &[f64]| a.iter().zip(b).map(|(x, y)| x * y).sum::<f64>();
    let mut residual = gradient.clone();
    let mut search = residual.clone();
    let mut result = vec![0.; n];
    let mut rr = dot(&residual, &residual);
    if !rr.is_finite() || rr <= 0. {
        return Ok(None);
    }
    let target = rr * 1e-6;
    let lambda = 0.005;
    for _ in 0..n.min(100) {
        let mut product = search
            .iter()
            .map(|value| lambda * value)
            .collect::<Vec<_>>();
        for row in &rows {
            let along = row
                .iter()
                .map(|&(column, value)| value * search[column])
                .sum::<f64>();
            for &(column, value) in row {
                product[column] += value * along;
            }
        }
        let denominator = dot(&search, &product);
        if !denominator.is_finite() || denominator <= 0. {
            return Ok(None);
        }
        let alpha = rr / denominator;
        for i in 0..n {
            result[i] += alpha * search[i];
            residual[i] -= alpha * product[i];
        }
        let next = dot(&residual, &residual);
        if !next.is_finite() {
            return Ok(None);
        }
        if next <= target {
            break;
        }
        let beta = next / rr;
        for i in 0..n {
            search[i] = residual[i] + beta * search[i];
        }
        rr = next;
    }
    for i in 0..n {
        result[i] = if norms[i] > 0. {
            result[i] / norms[i]
        } else {
            0.
        };
        if let Some(Some(limit)) = limits.map(|items| items[i]) {
            result[i] = result[i].clamp(-limit, limit);
        }
    }
    if result.iter().any(|value| !value.is_finite()) {
        return Ok(None);
    }
    Ok(Some(result))
}

// A small multisecant candidate extrapolates recent accepted updates. It is
// only a proposal: the exact current Jacobian and the ordinary line search
// still require a descent direction and a decreasing nonlinear residual.
fn multisecant_direction(
    history: &[(Vec<f64>, Vec<f64>)],
    rhs: &[f64],
    limits: Option<&[Option<f64>]>,
) -> Result<Option<Vec<f64>>, String> {
    let n = rhs.len();
    if history.len() < 2 {
        return Ok(None);
    }
    if n == 0
        || history.iter().any(|(x, f)| {
            x.len() != n || f.len() != n || x.iter().chain(f).any(|value| !value.is_finite())
        })
    {
        return Err("Invalid nonlinear multisecant history.".into());
    }
    let mut dx = Vec::new();
    let mut df = Vec::new();
    let mut norms = Vec::new();
    for pair in history.windows(2) {
        let delta = pair[1]
            .1
            .iter()
            .zip(&pair[0].1)
            .map(|(a, b)| a - b)
            .collect::<Vec<_>>();
        let norm = delta.iter().copied().fold(0.0_f64, f64::hypot);
        if norm > 1e-30 && norm.is_finite() {
            dx.push(
                pair[1]
                    .0
                    .iter()
                    .zip(&pair[0].0)
                    .map(|(a, b)| a - b)
                    .collect::<Vec<_>>(),
            );
            df.push(
                delta
                    .into_iter()
                    .map(|value| value / norm)
                    .collect::<Vec<_>>(),
            );
            norms.push(norm);
        }
    }
    let count = df.len();
    if count == 0 {
        return Ok(None);
    }
    let dot = |a: &[f64], b: &[f64]| a.iter().zip(b).map(|(x, y)| x * y).sum::<f64>();
    let mut system = (0..count)
        .map(|i| {
            (0..count)
                .map(|j| dot(&df[i], &df[j]) + if i == j { 1e-8 } else { 0. })
                .collect::<Vec<_>>()
        })
        .collect::<Vec<_>>();
    let mut weights = df.iter().map(|column| dot(column, rhs)).collect::<Vec<_>>();
    for i in 0..count {
        let pivot = (i..count)
            .max_by(|&a, &b| system[a][i].abs().total_cmp(&system[b][i].abs()))
            .unwrap();
        system.swap(i, pivot);
        weights.swap(i, pivot);
        if !system[i][i].is_finite() || system[i][i].abs() < 1e-20 {
            return Ok(None);
        }
        let pivot_row = system[i].clone();
        let pivot_weight = weights[i];
        for j in i + 1..count {
            let factor = system[j][i] / pivot_row[i];
            for k in i..count {
                system[j][k] -= factor * pivot_row[k];
            }
            weights[j] -= factor * pivot_weight;
        }
    }
    for i in (0..count).rev() {
        for j in i + 1..count {
            let value = weights[j];
            weights[i] -= system[i][j] * value;
        }
        weights[i] /= system[i][i];
    }
    let mut direction = vec![0.; n];
    for j in 0..count {
        for i in 0..n {
            direction[i] += dx[j][i] * (weights[j] / norms[j]);
        }
    }
    for (i, value) in direction.iter_mut().enumerate() {
        if let Some(Some(limit)) = limits.map(|items| items[i]) {
            *value = (*value).clamp(-limit, limit);
        }
    }
    if direction.iter().any(|value| !value.is_finite()) {
        return Ok(None);
    }
    Ok(Some(direction))
}

fn solve_limited<F, A>(
    initial: &[f64],
    scales: &[f64],
    limits: Option<&[Option<f64>]>,
    diagnostic_transforms: Option<&[VariableTransform]>,
    mut assemble: F,
    mut admissible: A,
    options: &Options<'_>,
    cache: &mut SolverCache,
) -> Result<Solution, String>
where
    F: FnMut(&[f64], AssemblyMode) -> Result<Sample, String>,
    A: FnMut(&[f64]) -> bool,
{
    let n = initial.len();
    if n == 0
        || scales.len() != n
        || initial.iter().any(|x| !x.is_finite())
        || scales.iter().any(|x| !x.is_finite() || *x <= 0.0)
        || !options.absolute_tolerance.is_finite()
        || options.absolute_tolerance <= 0.0
        || !options.relative_tolerance.is_finite()
        || !(0.0..1.0).contains(&options.relative_tolerance)
        || options.max_iterations == 0
        || !options.armijo.is_finite()
        || !(0.0..1.0).contains(&options.armijo)
        || options.armijo == 0.0
        || !options.minimum_step.is_finite()
        || !(0.0..=1.0).contains(&options.minimum_step)
        || options.minimum_step == 0.0
        || !options.linear_tolerance.is_finite()
        || options.linear_tolerance <= 0.0
        || options.threads == 0
        || limits.is_some_and(|items| {
            items.len() != n
                || items
                    .iter()
                    .flatten()
                    .any(|value| !value.is_finite() || *value <= 0.)
        })
    {
        return Err(
            "Nonlinear solve needs finite states, positive scales and valid solver options.".into(),
        );
    }
    if !admissible(initial) {
        return Err("The initial nonlinear state is outside the admissible domain.".into());
    }
    let mut state = initial.to_vec();
    let mut sample = assemble(&state, AssemblyMode::Full)?;
    let mut residual = norm(&sample, scales, n)?;
    let tolerance = options.absolute_tolerance + options.relative_tolerance * residual;
    if !tolerance.is_finite() {
        return Err("The nonlinear convergence tolerance is not finite.".into());
    }
    let mut history = vec![Iteration {
        iteration: 0,
        scaled_residual: residual,
        step: 0.0,
        method: "initial",
    }];
    let scaled_residual = |sample: &Sample| {
        sample
            .residual
            .iter()
            .zip(scales)
            .map(|(&value, &scale)| value / scale)
            .collect::<Vec<_>>()
    };
    let mut secant_history = vec![(state.clone(), scaled_residual(&sample))];
    eprintln!("Nonlinear iteration 0: scaled residual {residual:.6e}, tolerance {tolerance:.6e}.");
    report_iteration(0, residual, 0., "initial");
    if residual <= tolerance {
        return Ok(Solution { state, history });
    }

    for iteration in 1..=options.max_iterations {
        // Apply the same equation scales to the linear system, not only to
        // the stopping norm. Mixed physical equations can differ by many
        // orders of magnitude even when the system is otherwise well posed.
        let matrix = sample
            .jacobian
            .iter()
            .zip(scales)
            .map(|(row, &scale)| {
                row.iter()
                    .map(|(&j, &value)| {
                        let scaled = value / scale;
                        if !scaled.is_finite() {
                            return Err(
                                "A scaled nonlinear Jacobian entry is not finite.".to_string()
                            );
                        }
                        Ok((
                            j,
                            C {
                                re: scaled,
                                im: 0.0,
                            },
                        ))
                    })
                    .collect::<Result<BTreeMap<_, _>, String>>()
            })
            .collect::<Result<Vec<_>, _>>()?;
        let rhs = sample
            .residual
            .iter()
            .zip(scales)
            .map(|(&value, &scale)| -value / scale)
            .collect::<Vec<_>>();
        let (increment, imaginary, _) = solve_linear_system(
            &matrix,
            &rhs,
            &vec![0.0; n],
            options.linear_tolerance,
            options.backend,
            options.ordering,
            options.threads,
            cache,
        )?;
        if increment.len() != n
            || imaginary.len() != n
            || increment.iter().any(|v| !v.is_finite())
            || imaginary.iter().any(|v| !v.is_finite() || *v != 0.0)
        {
            return Err(
                "The real nonlinear step produced a non-finite or complex increment.".into(),
            );
        }
        let slope = residual_slope(&matrix, &rhs, &increment, residual)?;
        let (newton, stats) = line_search(
            &state,
            residual,
            tolerance,
            slope,
            &increment,
            scales,
            limits,
            options,
            &mut assemble,
            &mut admissible,
        )?;
        let mut accepted = newton;
        let mut method = "newton";
        // A technically valid but tiny step can waste many iterations.
        // Compare alternatives when the current reduction is small; every
        // candidate still passes the same physical-residual line search.
        let substantial = |candidate: &Option<AcceptedTrial>| {
            candidate
                .as_ref()
                .is_some_and(|row| row.2 <= tolerance || row.2 <= residual * 0.95)
        };
        let better = |candidate: &Option<AcceptedTrial>, current: &Option<AcceptedTrial>| {
            candidate
                .as_ref()
                .is_some_and(|next| current.as_ref().is_none_or(|old| next.2 < old.2))
        };
        if !substantial(&accepted) {
            if let Some(limits) = limits {
                let mut clipped = increment.clone();
                let mut changed = false;
                for (value, limit) in clipped.iter_mut().zip(limits) {
                    if let Some(limit) = limit {
                        let limited = (*value).clamp(-*limit, *limit);
                        changed |= limited != *value;
                        *value = limited;
                    }
                }
                if changed {
                    let slope = residual_slope(&matrix, &rhs, &clipped, residual)?;
                    let limited = line_search(
                        &state,
                        residual,
                        tolerance,
                        slope,
                        &clipped,
                        scales,
                        Some(limits),
                        options,
                        &mut assemble,
                        &mut admissible,
                    )?
                    .0;
                    if better(&limited, &accepted) {
                        accepted = limited;
                        method = "component-limited-newton";
                    }
                }
            }
        }
        if !substantial(&accepted) {
            let regularized = if let Some(direction) = regularized_direction(&matrix, &rhs, limits)?
            {
                let slope = residual_slope(&matrix, &rhs, &direction, residual)?;
                line_search(
                    &state,
                    residual,
                    tolerance,
                    slope,
                    &direction,
                    scales,
                    limits,
                    options,
                    &mut assemble,
                    &mut admissible,
                )?
                .0
            } else {
                None
            };
            if better(&regularized, &accepted) {
                accepted = regularized;
                method = "regularized-least-squares";
            }
        }
        if !substantial(&accepted) {
            let descent = residual_descent_direction(&matrix, &rhs, limits)?;
            let slope = residual_slope(&matrix, &rhs, &descent, residual)?;
            let (fallback, _) = line_search(
                &state,
                residual,
                tolerance,
                slope,
                &descent,
                scales,
                limits,
                options,
                &mut assemble,
                &mut admissible,
            )?;
            if better(&fallback, &accepted) {
                accepted = fallback;
                method = "scaled-residual-descent";
            }
        }
        if !substantial(&accepted) {
            if let Some(direction) = multisecant_direction(&secant_history, &rhs, limits)? {
                let slope = residual_slope(&matrix, &rhs, &direction, residual)?;
                let candidate = line_search(
                    &state,
                    residual,
                    tolerance,
                    slope,
                    &direction,
                    scales,
                    limits,
                    options,
                    &mut assemble,
                    &mut admissible,
                )?
                .0;
                if better(&candidate, &accepted) {
                    accepted = candidate;
                    method = "multisecant";
                }
            }
        }
        let Some((next_state, next_sample, next_residual, step)) = accepted else {
            report_failed_state(&state, diagnostic_transforms);
            return Err(format!(
                "Nonlinear line search and fallback directions failed at iteration {iteration}; scaled residual {residual:.6e}; Newton trials: {} inadmissible, {} out-of-range and {} nondecreasing.{} {}",
                stats.inadmissible,
                stats.out_of_range,
                stats.nondecreasing,
                stats
                    .last_domain_error
                    .map(|error| format!(" Last trial: {error}"))
                    .unwrap_or_default(),
                residual_diagnostics(&sample, &state, scales)
            ));
        };
        state = next_state;
        sample = next_sample;
        residual = next_residual;
        secant_history.push((state.clone(), scaled_residual(&sample)));
        if secant_history.len() > 6 {
            secant_history.remove(0);
        }
        eprintln!(
            "Nonlinear iteration {iteration}: scaled residual {residual:.6e}, step {step:.6e}, method {method}."
        );
        report_iteration(iteration, residual, step, method);
        history.push(Iteration {
            iteration,
            scaled_residual: residual,
            step,
            method,
        });
        if residual <= tolerance {
            return Ok(Solution { state, history });
        }
    }
    report_failed_state(&state, diagnostic_transforms);
    Err(format!(
        "Nonlinear solve did not converge in {} iterations; scaled residual {residual:.6e}. {}",
        options.max_iterations,
        residual_diagnostics(&sample, &state, scales)
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn options() -> Options<'static> {
        Options {
            absolute_tolerance: 1e-11,
            relative_tolerance: 1e-10,
            max_iterations: 30,
            armijo: 1e-4,
            minimum_step: 1.0 / 65536.0,
            linear_tolerance: 1e-10,
            backend: "faer",
            ordering: "amd",
            threads: 1,
        }
    }

    fn coupled(x: &[f64]) -> Result<Sample, String> {
        Ok(Sample {
            residual: vec![x[0] * x[0] + x[1] - 3.0, 2.0 * x[0] + x[1] * x[1] - 6.0],
            jacobian: vec![
                BTreeMap::from([(0, 2.0 * x[0]), (1, 1.0)]),
                BTreeMap::from([(0, 2.0), (1, 2.0 * x[1])]),
            ],
        })
    }

    #[test]
    fn solves_a_coupled_nonsymmetric_system_with_equation_scaling() {
        let result = solve(
            &[1.2, 1.8],
            &[1.0, 10.0],
            coupled,
            |x| x.iter().all(|v| *v > 0.0),
            &options(),
            &mut SolverCache::default(),
        )
        .unwrap();
        assert!((result.state[0] - 1.0).abs() < 1e-8);
        assert!((result.state[1] - 2.0).abs() < 1e-8);
        assert!(result.history.last().unwrap().scaled_residual < 1e-10);
    }

    #[test]
    fn backtracks_to_a_valid_decreasing_step() {
        let cubic = |x: &[f64]| {
            Ok(Sample {
                residual: vec![x[0].powi(3) - 1.0],
                jacobian: vec![BTreeMap::from([(0, 3.0 * x[0] * x[0])])],
            })
        };
        let result = solve(
            &[0.1],
            &[1.0],
            cubic,
            |x| x[0] > 0.0 && x[0] < 3.0,
            &options(),
            &mut SolverCache::default(),
        )
        .unwrap();
        assert!((result.state[0] - 1.0).abs() < 1e-8);
        assert!(result.history.iter().skip(1).any(|entry| entry.step < 1.0));
        assert!(
            result
                .history
                .windows(2)
                .all(|w| w[1].scaled_residual < w[0].scaled_residual)
        );
    }

    #[test]
    fn rejected_trials_skip_jacobians_and_accepted_trials_keep_full_validation() {
        for bad_derivative in [false, true] {
            let search = |always_full| {
                let x = 0.2_f64;
                let residual = 1. - x.powi(3);
                let direction = residual / (3. * x * x);
                let mut residual_calls = 0;
                let mut full_calls = 0;
                let (result, stats) = line_search(
                    &[x], residual, 1e-12, -residual, &[direction],
                    &[1.], None, &options(),
                    &mut |trial, requested| {
                        let mode = if always_full { AssemblyMode::Full } else { requested };
                        let mut sample = Sample::new(1, mode);
                        let value = trial[0];
                        sample.residual[0] = value.powi(3) - 1.;
                        if mode == AssemblyMode::Full {
                            full_calls += 1;
                            if bad_derivative && (1.2..1.25).contains(&value) {
                                return Err("coefficients.test: coefficient value or derivative is non-finite.".into());
                            }
                            sample.jacobian[0].insert(0, 3. * value * value);
                        } else {
                            residual_calls += 1;
                        }
                        Ok(sample)
                    },
                    &mut |_| true,
                ).unwrap();
                (
                    result.unwrap(),
                    stats.out_of_range,
                    residual_calls,
                    full_calls,
                )
            };
            let ((state, sample, norm, step), out_of_range, residual_calls, full_calls) =
                search(false);
            let ((reference, reference_sample, reference_norm, reference_step), failures, ..) =
                search(true);
            assert_eq!(
                (state, sample.residual, sample.jacobian, norm, step),
                (
                    reference,
                    reference_sample.residual,
                    reference_sample.jacobian,
                    reference_norm,
                    reference_step
                )
            );
            assert_eq!(out_of_range, usize::from(bad_derivative));
            assert_eq!(out_of_range, failures);
            assert!(residual_calls >= 4);
            assert_eq!(full_calls, 1 + out_of_range);
        }
    }

    #[test]
    fn scales_the_linear_equations_as_well_as_the_residual_norm() {
        let mixed = |x: &[f64]| {
            Ok(Sample {
                residual: vec![1e150 * (x[0] + x[1] - 3.0), 1e-150 * (2.0 * x[0] - x[1])],
                jacobian: vec![
                    BTreeMap::from([(0, 1e150), (1, 1e150)]),
                    BTreeMap::from([(0, 2e-150), (1, -1e-150)]),
                ],
            })
        };
        let result = solve(
            &[0.0, 0.0],
            &[1e150, 1e-150],
            mixed,
            |_| true,
            &options(),
            &mut SolverCache::default(),
        )
        .unwrap();
        assert!((result.state[0] - 1.0).abs() < 1e-10);
        assert!((result.state[1] - 2.0).abs() < 1e-10);
    }

    #[test]
    fn logarithmic_variables_preserve_positive_physical_unknowns() {
        let transform = [
            VariableTransform::PositiveLog {
                lower: 0.,
                reference: 0.05,
            },
            VariableTransform::Identity,
        ];
        let mut evaluations = 0;
        let result = solve_transformed(
            &[0.05, 0.],
            &[1., 1.],
            &transform,
            |x, _| {
                evaluations += 1;
                assert!(x[0] > 0.);
                Ok(Sample {
                    residual: vec![x[0] + x[1] - 3., 2. * x[0] - x[1]],
                    jacobian: vec![
                        BTreeMap::from([(0, 1.), (1, 1.)]),
                        BTreeMap::from([(0, 2.), (1, -1.)]),
                    ],
                })
            },
            |x| x[0] > 0.,
            &options(),
            &mut SolverCache::default(),
        )
        .unwrap();
        assert!((result.state[0] - 1.).abs() < 1e-9);
        assert!((result.state[1] - 2.).abs() < 1e-9);
        assert!(evaluations > 1);
        assert!(
            solve_transformed(
                &[0., 0.],
                &[1., 1.],
                &transform,
                |x, _| coupled(x),
                |_| true,
                &options(),
                &mut SolverCache::default()
            )
            .is_err()
        );
        assert!(decode_variables(&[1000., 0.], &transform).is_none());
    }

    #[test]
    fn failed_iterate_is_explicitly_unconverged_and_uses_physical_values() {
        let transforms = [
            VariableTransform::PositiveLog {
                lower: 0.,
                reference: 0.5,
            },
            VariableTransform::Identity,
        ];
        let record = failed_state_record(&[2_f64.ln(), 3.], Some(&transforms)).unwrap();
        assert_eq!(record["schema"], "fullmeta-nonlinear-failed-iterate/1");
        assert_eq!(record["converged"], false);
        assert!((record["values"][0].as_f64().unwrap() - 1.).abs() < 1e-14);
        assert_eq!(record["values"][1], 3.);
        assert!(failed_state_record(&[1000., 3.], Some(&transforms)).is_none());
    }

    #[test]
    fn fallback_recovers_when_one_log_variable_freezes_newton() {
        let transform = [
            VariableTransform::PositiveLog {
                lower: 0.,
                reference: 1e-6,
            },
            VariableTransform::Identity,
        ];
        let result = solve_transformed(
            &[1e-6, 0.],
            &[1., 1.],
            &transform,
            |x, _| {
                Ok(Sample {
                    residual: vec![x[0] - 1., x[1] - 1.],
                    jacobian: vec![BTreeMap::from([(0, 1.)]), BTreeMap::from([(1, 1.)])],
                })
            },
            |x| x[0] > 0.,
            &options(),
            &mut SolverCache::default(),
        )
        .unwrap();
        assert!((result.state[0] - 1.).abs() < 1e-9);
        assert!((result.state[1] - 1.).abs() < 1e-9);
        assert!(
            result
                .history
                .iter()
                .any(|step| step.method == "scaled-residual-descent"
                    || step.method == "regularized-least-squares"
                    || step.method == "component-limited-newton")
        );
        assert!(
            result
                .history
                .windows(2)
                .all(|w| w[1].scaled_residual < w[0].scaled_residual)
        );
    }

    #[test]
    fn compares_fallback_when_newton_step_is_valid_but_ineffective() {
        let transform = [
            VariableTransform::PositiveLog {
                lower: 0.,
                reference: 1e-4,
            },
            VariableTransform::Identity,
        ];
        let result = solve_transformed(
            &[1e-4, 0.],
            &[1., 1.],
            &transform,
            |x, _| {
                Ok(Sample {
                    residual: vec![x[0] - 1., x[1] - 1.],
                    jacobian: vec![BTreeMap::from([(0, 1.)]), BTreeMap::from([(1, 1.)])],
                })
            },
            |x| x[0] > 0.,
            &options(),
            &mut SolverCache::default(),
        )
        .unwrap();
        assert_ne!(result.history[1].method, "newton");
        assert!(result.history[1].scaled_residual < 0.9 * result.history[0].scaled_residual);
        assert!((result.state[0] - 1.).abs() < 1e-9 && (result.state[1] - 1.).abs() < 1e-9);
    }

    #[test]
    fn regularized_direction_reduces_a_coupled_residual() {
        let c = |re| C { re, im: 0. };
        let matrix = vec![
            BTreeMap::from([(0, c(2.)), (1, c(1.))]),
            BTreeMap::from([(0, c(1.)), (1, c(3.))]),
        ];
        let rhs = [1., -1.];
        let direction = regularized_direction(&matrix, &rhs, None).unwrap().unwrap();
        let after = [
            2. * direction[0] + direction[1] - 1.,
            direction[0] + 3. * direction[1] + 1.,
        ];
        assert!(after[0].hypot(after[1]) < 0.03);
        assert!(residual_slope(&matrix, &rhs, &direction, 1.).unwrap() < 0.);
        let bounded = regularized_direction(&matrix, &rhs, Some(&[Some(0.1), None]))
            .unwrap()
            .unwrap();
        assert!(bounded[0].abs() <= 0.1);
    }

    #[test]
    fn multisecant_extrapolates_independent_residual_changes() {
        let history = vec![
            (vec![0., 0.], vec![-2., -3.]),
            (vec![1., 0.], vec![-1., -3.]),
            (vec![1., 1.], vec![-1., -2.]),
        ];
        let step = multisecant_direction(&history, &[1., 2.], None)
            .unwrap()
            .unwrap();
        assert!((step[0] - 1.).abs() < 1e-6 && (step[1] - 2.).abs() < 1e-6);
        let limited = multisecant_direction(&history, &[1., 2.], Some(&[Some(0.5), None]))
            .unwrap()
            .unwrap();
        assert!(limited[0].abs() <= 0.5);
        assert!(
            multisecant_direction(&history[..1], &[1., 2.], None)
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn backtracks_out_of_range_trials_without_hiding_structural_errors() {
        let mut rejected = 0;
        let cubic = |x: &[f64]| {
            if x[0] > 3. {
                rejected += 1;
                return Err(
                    "coefficients.test: coefficient value or derivative is non-finite.".into(),
                );
            }
            Ok(Sample {
                residual: vec![x[0].powi(3) - 1.],
                jacobian: vec![BTreeMap::from([(0, 3. * x[0] * x[0])])],
            })
        };
        let result = solve(
            &[0.1],
            &[1.],
            cubic,
            |x| x[0] > 0.,
            &options(),
            &mut SolverCache::default(),
        )
        .unwrap();
        assert!((result.state[0] - 1.).abs() < 1e-9);
        assert!(rejected > 0);
        let broken = |x: &[f64]| {
            if x[0] > 3. {
                Err("Invalid mesh topology.".into())
            } else {
                Ok(Sample {
                    residual: vec![x[0].powi(3) - 1.],
                    jacobian: vec![BTreeMap::from([(0, 3. * x[0] * x[0])])],
                })
            }
        };
        assert!(
            solve(
                &[0.1],
                &[1.],
                broken,
                |x| x[0] > 0.,
                &options(),
                &mut SolverCache::default()
            )
            .unwrap_err()
            .contains("Invalid mesh topology")
        );
    }

    #[test]
    fn rejects_invalid_or_unconverged_problems() {
        assert!(
            solve(
                &[-1.0, 1.0],
                &[1.0, 1.0],
                coupled,
                |x| x[0] > 0.0,
                &options(),
                &mut SolverCache::default()
            )
            .unwrap_err()
            .contains("initial")
        );
        let mut limited = options();
        limited.max_iterations = 1;
        assert!(
            solve(
                &[1.2, 1.8],
                &[1.0, 1.0],
                coupled,
                |_| true,
                &limited,
                &mut SolverCache::default()
            )
            .unwrap_err()
            .contains("did not converge")
        );
        assert!(
            solve(
                &[1.0, 1.0],
                &[1.0, 0.0],
                coupled,
                |_| true,
                &options(),
                &mut SolverCache::default()
            )
            .unwrap_err()
            .contains("positive scales")
        );
        let mut false_convergence = options();
        false_convergence.relative_tolerance = 1.0;
        assert!(
            solve(
                &[1.2, 1.8],
                &[1.0, 1.0],
                coupled,
                |_| true,
                &false_convergence,
                &mut SolverCache::default()
            )
            .unwrap_err()
            .contains("solver options")
        );
    }
}

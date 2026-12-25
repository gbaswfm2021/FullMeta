//! Restarted, unpreconditioned GMRES. Complex systems use the equivalent
//! real block operator. Only a recomputed residual can certify convergence.
pub struct Solution {
    pub field: Vec<f64>,
    pub iterations: usize,
    pub residual: f64,
}

/// Available only where an explicit b - A x has been computed. All vectors
/// use the solver's ordering. No mesh, field names or design data are needed.
#[derive(Clone, Copy)]
pub struct State<'a> {
    pub iteration: usize,
    pub matvecs: usize,
    pub x: &'a [f64],
    pub residual: &'a [f64],
    pub scaled_norm: f64,
}

pub enum Event<'a> {
    Checkpoint(State<'a>),
    Estimate {
        iteration: usize,
        matvecs: usize,
        scaled_norm: f64,
    },
    Trial {
        iteration: usize,
        matvecs: usize,
        before: f64,
        candidate: Option<f64>,
        decision: &'static str,
    },
    Corrected(State<'a>),
}

pub trait Monitor {
    fn observe(&mut self, event: Event<'_>);
    /// Return a direction, not a replacement iterate. None keeps ordinary GMRES.
    fn propose(&mut self, _state: State<'_>) -> Option<Vec<f64>> {
        None
    }
}

#[derive(Clone, Copy)]
pub enum Layout {
    Real,
    SplitComplex,
}

fn dot(x: &[f64], y: &[f64]) -> f64 {
    x.iter().zip(y).map(|(a, b)| a * b).sum()
}

fn norm(x: &[f64]) -> f64 {
    let scale = x.iter().map(|v| v.abs()).fold(0., f64::max);
    if scale == 0. {
        return 0.;
    }
    scale * x.iter().map(|v| (v / scale).powi(2)).sum::<f64>().sqrt()
}

pub fn solve(
    apply: impl Fn(&[f64], &mut [f64]),
    b: &[f64],
    initial: &[f64],
    tolerance: f64,
    restart: usize,
    limit: usize,
) -> Result<Solution, String> {
    solve_observed(
        apply,
        b,
        initial,
        tolerance,
        restart,
        limit,
        Layout::Real,
        None,
    )
}

/// Minimise ||r - alpha A d|| over real or complex alpha. Normalising d
/// and A d avoids squaring their possibly very large or very small norms.
fn project(
    apply: &impl Fn(&[f64], &mut [f64]),
    b: &[f64],
    state: State<'_>,
    mut d: Vec<f64>,
    layout: Layout,
    matvecs: &mut usize,
) -> Result<(Vec<f64>, Vec<f64>, f64), &'static str> {
    let n = b.len();
    if d.len() != n || d.iter().any(|v| !v.is_finite()) {
        return Err("invalid-direction");
    }
    let peak = d.iter().map(|v| v.abs()).fold(0., f64::max);
    if peak == 0. {
        return Err("zero-direction");
    }
    for value in &mut d {
        *value /= peak;
    }
    let mut q = vec![0.; n];
    apply(&d, &mut q);
    *matvecs += 1;
    let length = norm(&q);
    if length == 0. || !length.is_finite() {
        return Err("invalid-image");
    }
    for value in &mut q {
        *value /= length;
    }
    let r = state.residual;
    let re = dot(&q, r) / length;
    let mut trial = state.x.to_vec();
    match layout {
        Layout::Real => {
            for (x, v) in trial.iter_mut().zip(d) {
                *x += re * v;
            }
        }
        Layout::SplitComplex => {
            let k = n / 2;
            let im = (dot(&q[..k], &r[k..]) - dot(&q[k..], &r[..k])) / length;
            for i in 0..k {
                trial[i] += re * d[i] - im * d[i + k];
                trial[i + k] += im * d[i] + re * d[i + k];
            }
        }
    }
    if trial.iter().any(|v| !v.is_finite()) {
        return Err("invalid-iterate");
    }
    // Reapply A to the candidate rather than trusting a predicted residual.
    apply(&trial, &mut q);
    *matvecs += 1;
    for (v, b) in q.iter_mut().zip(b) {
        *v = b - *v;
    }
    let beta = norm(&q);
    if !beta.is_finite() || q.iter().any(|v| !v.is_finite()) {
        return Err("invalid-residual");
    }
    Ok((trial, q, beta))
}

pub fn solve_observed(
    apply: impl Fn(&[f64], &mut [f64]),
    b: &[f64],
    initial: &[f64],
    tolerance: f64,
    restart: usize,
    limit: usize,
    layout: Layout,
    mut monitor: Option<&mut dyn Monitor>,
) -> Result<Solution, String> {
    let n = b.len();
    if n == 0
        || (matches!(layout, Layout::SplitComplex) && n % 2 != 0)
        || initial.len() != n
        || restart == 0
        || limit == 0
        || !tolerance.is_finite()
        || tolerance <= 0.
        || b.iter().chain(initial).any(|v| !v.is_finite())
    {
        return Err("Invalid GMRES dimensions, vectors or stopping criteria".into());
    }
    let mut x = initial.to_vec();
    let scale = norm(b).max(1.);
    if !scale.is_finite() {
        return Err("GMRES right-hand side norm overflow".into());
    }
    let mut iterations = 0;
    let mut matvecs = 0;
    let mut w = vec![0.; n];
    loop {
        apply(&x, &mut w);
        matvecs += 1;
        for (wi, bi) in w.iter_mut().zip(b) {
            *wi = bi - *wi;
        }
        let mut beta = norm(&w);
        let mut residual = beta / scale;
        if !residual.is_finite() || w.iter().chain(&x).any(|v| !v.is_finite()) {
            return Err("Non-finite GMRES iterate or residual".into());
        }
        if let Some(hook) = monitor.as_deref_mut() {
            let state = State {
                iteration: iterations,
                matvecs,
                x: &x,
                residual: &w,
                scaled_norm: residual,
            };
            hook.observe(Event::Checkpoint(state));
            if residual > tolerance && iterations < limit {
                if let Some(direction) = hook.propose(state) {
                    let trial = project(&apply, b, state, direction, layout, &mut matvecs);
                    let candidate = trial.as_ref().ok().map(|(_, _, v)| v / scale);
                    let decision = match &trial {
                        Err(reason) => *reason,
                        Ok(_) if candidate.is_some_and(|v| v < residual) => "accepted",
                        Ok(_) => "no-improvement",
                    };
                    hook.observe(Event::Trial {
                        iteration: iterations,
                        matvecs,
                        before: residual,
                        candidate,
                        decision,
                    });
                    if let Ok((new_x, new_w, new_beta)) = trial {
                        if decision == "accepted" {
                            x = new_x;
                            w = new_w;
                            beta = new_beta;
                            residual = beta / scale;
                            hook.observe(Event::Corrected(State {
                                iteration: iterations,
                                matvecs,
                                x: &x,
                                residual: &w,
                                scaled_norm: residual,
                            }));
                        }
                    }
                }
            }
        }
        if residual <= tolerance {
            return Ok(Solution {
                field: x,
                iterations,
                residual,
            });
        }
        if iterations >= limit {
            return Err(format!(
                "GMRES exhausted {iterations} iterations, residual {residual:e}"
            ));
        }
        let m = restart.min(n).min(limit - iterations);
        let mut v: Vec<Vec<f64>> = vec![w.iter().map(|r| r / beta).collect()];
        let mut h = vec![vec![0.; m]; m + 1];
        let mut g = vec![0.; m + 1];
        g[0] = beta;
        let mut rotations: Vec<(f64, f64)> = Vec::new();
        for j in 0..m {
            apply(&v[j], &mut w);
            matvecs += 1;
            // Two modified Gram-Schmidt passes protect the Arnoldi basis.
            for _ in 0..2 {
                for i in 0..=j {
                    let d = dot(&w, &v[i]);
                    h[i][j] += d;
                    for (wi, vi) in w.iter_mut().zip(&v[i]) {
                        *wi -= d * vi;
                    }
                }
            }
            let next = norm(&w);
            h[j + 1][j] = next;
            for (i, &(c, s)) in rotations.iter().enumerate() {
                let (a, b) = (h[i][j], h[i + 1][j]);
                h[i][j] = c * a + s * b;
                h[i + 1][j] = c * b - s * a;
            }
            let d = h[j][j].hypot(next);
            if d == 0. || !d.is_finite() {
                return Err("GMRES Arnoldi breakdown".into());
            }
            let (c, s) = (h[j][j] / d, next / d);
            rotations.push((c, s));
            h[j][j] = d;
            g[j + 1] = -s * g[j];
            g[j] *= c;
            iterations += 1;
            if let Some(hook) = monitor.as_deref_mut() {
                hook.observe(Event::Estimate {
                    iteration: iterations,
                    matvecs,
                    scaled_norm: g[j + 1].abs() / scale,
                });
            }
            if g[j + 1].abs() / scale <= tolerance || next == 0. || j + 1 == m {
                break;
            }
            v.push(w.iter().map(|z| z / next).collect());
        }
        let k = rotations.len();
        for i in (0..k).rev() {
            g[i] = (g[i] - dot(&h[i][i + 1..k], &g[i + 1..k])) / h[i][i];
            for (xi, vi) in x.iter_mut().zip(&v[i]) {
                *xi += g[i] * vi;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn op(x: &[f64], y: &mut [f64]) {
        y[0] = 4. * x[0] + x[1];
        y[1] = 2. * x[0] + 3. * x[1];
    }
    #[test]
    fn warm_and_restarted() {
        let b = [6., 8.];
        for restart in [1, 2] {
            let s = solve(op, &b, &[0., 0.], 1e-12, restart, 80).unwrap();
            assert!(s.residual <= 1e-12 && (s.field[1] - 2.).abs() < 1e-10);
        }
        assert_eq!(solve(op, &b, &[1., 2.], 1e-12, 2, 2).unwrap().iterations, 0);
        assert!(solve(op, &b, &[0., 0.], 1e-12, 1, 1).is_err());
    }
    #[test]
    fn breakdown_and_invalid_values() {
        assert!(solve(|_, y| y.fill(0.), &[1.], &[0.], 1e-8, 1, 2).is_err());
        assert!(solve(op, &[1., 2.], &[f64::NAN, 0.], 1e-8, 2, 2).is_err());
        assert!(solve(|_, y| y.fill(f64::NAN), &[1.], &[0.], 1e-8, 1, 2).is_err());
        assert_eq!(
            solve(op, &[0.; 2], &[0.; 2], 1e-8, 2, 2)
                .unwrap()
                .iterations,
            0
        );
    }
}

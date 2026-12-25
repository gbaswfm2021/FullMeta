use super::*;
use crate::solver_common::{SolverCache, gmres, solve_linear_system};
use std::sync::{Arc, Mutex};

#[derive(Default)]
struct Log {
    dimensions: Vec<usize>,
    decisions: Vec<&'static str>,
    proposals: Vec<usize>,
    finishes: Vec<bool>,
}
struct Example {
    log: Arc<Mutex<Log>>,
}
impl Policy for Example {
    fn begin(&mut self, s: System<'_>) {
        assert_eq!(s.matrix.len(), s.rhs_re.len());
        self.log.lock().unwrap().dimensions.push(s.matrix.len());
    }
    fn finish(&mut self, outcome: &Outcome) {
        self.log.lock().unwrap().finishes.push(outcome.is_ok());
    }
}
impl Monitor for Example {
    fn observe(&mut self, event: Event<'_>) {
        if let Event::Trial { decision, .. } = event {
            self.log.lock().unwrap().decisions.push(decision);
        }
    }
    fn propose(&mut self, s: State<'_>) -> Option<Vec<f64>> {
        self.log.lock().unwrap().proposals.push(s.iteration);
        Some(s.residual.to_vec())
    }
}

fn read_traces(dir: &Path) -> Vec<Vec<Value>> {
    let mut files = std::fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .collect::<Vec<_>>();
    files.sort();
    files
        .iter()
        .map(|path| {
            std::fs::read_to_string(path)
                .unwrap()
                .lines()
                .map(|line| serde_json::from_str(line).unwrap())
                .collect()
        })
        .collect()
}

#[test]
fn linear_experiment_traces_across_backends_and_sizes() {
    let dir = std::env::temp_dir().join(format!(
        "fullmeta-observation-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let mut cache = SolverCache::default();
    cache.experiment.directory = Some(dir.clone());
    let log = Arc::new(Mutex::new(Log::default()));
    cache.experiment.policy = Some(Box::new(Example { log: log.clone() }));
    // A = 2i. A real line search could never accept this direction.
    let a = vec![BTreeMap::from([(0, C { re: 0., im: 2. })])];
    let (re, im, r) =
        solve_linear_system(&a, &[4.], &[0.], 1e-10, "gmres", "default", 1, &mut cache).unwrap();
    assert_eq!((re, im, r), (vec![0.], vec![-2.], 0.));
    let a = vec![
        BTreeMap::from([(0, C { re: 2., im: 0. })]),
        BTreeMap::from([(1, C { re: 4., im: 0. })]),
    ];
    let (_, _, r) = crate::solver_common::solve_field_system(
        Some(2),
        &a,
        &[2., 4.],
        &[0.; 2],
        1e-10,
        "faer",
        "default",
        1,
        &mut cache,
    )
    .unwrap();
    assert!(r < 1e-10);
    assert!(
        solve_linear_system(
            &[BTreeMap::new()],
            &[1.],
            &[0.],
            1e-10,
            "gmres",
            "default",
            1,
            &mut cache
        )
        .is_err()
    );
    let files = read_traces(&dir);
    assert_eq!(files.len(), 3);
    assert!(files[0][0]["fieldComponents"].is_null());
    assert_eq!(files[1][0]["fieldComponents"], 2);
    assert!(files[2][0]["fieldComponents"].is_null());
    let first = &files[0];
    assert_eq!(
        first
            .iter()
            .map(|v| v["event"].as_str().unwrap())
            .collect::<Vec<_>>(),
        ["system", "checkpoint", "trial", "corrected", "solution"]
    );
    assert_eq!(first[0]["values"], json!([[0.], [2.]]));
    assert_eq!(first[1]["residual"], first[0]["rhs"]);
    assert_eq!(first[2]["decision"], "accepted");
    assert_eq!(first[4]["matvecs"], 3);
    assert_eq!(first[4]["iteration"], 0);
    assert_eq!(first[4]["x"], json!([[0.], [-2.]]));
    assert_eq!(files[1][0]["rowOffsets"], json!([0, 1, 2]));
    assert_eq!(files[1][0]["columns"], json!([0, 1]));
    assert_eq!(files[1].len(), 2);
    assert!(files[1][1]["matvecs"].is_null());
    assert_eq!(files[2].last().unwrap()["event"], "failure");
    let history = log.lock().unwrap();
    assert_eq!(history.dimensions, [1, 2, 1]);
    assert_eq!(history.decisions, ["accepted", "invalid-image"]);
    assert_eq!(history.finishes, [true, true, false]);
    for file in std::fs::read_dir(&dir).unwrap() {
        std::fs::remove_file(file.unwrap().path()).unwrap();
    }
    std::fs::remove_dir(dir).unwrap();
}

#[test]
fn linear_experiment_bad_directions_preserve_the_unassisted_solution() {
    struct Trial(Vec<f64>, Vec<&'static str>);
    impl Monitor for Trial {
        fn propose(&mut self, _: State<'_>) -> Option<Vec<f64>> {
            Some(self.0.clone())
        }
        fn observe(&mut self, event: Event<'_>) {
            if let Event::Trial { decision, .. } = event {
                self.1.push(decision);
            }
        }
    }
    let apply = |x: &[f64], y: &mut [f64]| y.copy_from_slice(x);
    let b = [1., 0.];
    let x = [0.; 2];
    let base = gmres::solve(apply, &b, &x, 1e-12, 1, 5).unwrap();
    for (direction, reason) in [
        (vec![1.], "invalid-direction"),
        (vec![f64::NAN, 0.], "invalid-direction"),
        (vec![0., 0.], "zero-direction"),
        (vec![0., 1.], "no-improvement"),
    ] {
        let mut hook = Trial(direction, vec![]);
        let result = gmres::solve_observed(
            apply,
            &b,
            &x,
            1e-12,
            1,
            5,
            gmres::Layout::Real,
            Some(&mut hook),
        )
        .unwrap();
        assert_eq!(hook.1, [reason]);
        assert_eq!(result.field, base.field);
        assert_eq!(result.iterations, base.iterations);
    }
}

#[test]
fn linear_experiment_restarts_and_terminal_states() {
    let log = Arc::new(Mutex::new(Log::default()));
    let mut hook = Example { log: log.clone() };
    let apply = |x: &[f64], y: &mut [f64]| {
        y[0] = x[0];
        y[1] = 2. * x[1];
    };
    let result = gmres::solve_observed(
        apply,
        &[1., 1.],
        &[0., 0.],
        1e-10,
        1,
        50,
        gmres::Layout::Real,
        Some(&mut hook),
    )
    .unwrap();
    assert!(result.iterations > 1);
    assert!(result.residual <= 1e-10);
    let before = log.lock().unwrap().proposals.clone();
    assert!(before.len() > 1 && before.windows(2).all(|p| p[1] == p[0] + 1));
    let exact = gmres::solve_observed(
        apply,
        &[1., 1.],
        &[1., 0.5],
        1e-10,
        1,
        50,
        gmres::Layout::Real,
        Some(&mut hook),
    )
    .unwrap();
    assert_eq!(exact.iterations, 0);
    assert_eq!(log.lock().unwrap().proposals, before);
}

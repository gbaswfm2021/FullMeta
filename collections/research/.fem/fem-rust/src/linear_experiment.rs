//! Solver-local instrumentation. No references to model, profile or mesh APIs.
use super::{
    C,
    gmres::{Event, Monitor, State},
};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::fs::{File, OpenOptions};
use std::io::{self, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Instant;

#[cfg(test)]
#[path = "linear_experiment_tests.rs"]
mod tests;

#[derive(Clone, Copy)]
pub(crate) struct System<'a> {
    /// Primary field components before constraints and real/imaginary splitting.
    pub field_components: Option<usize>,
    pub matrix: &'a [BTreeMap<usize, C>],
    pub rhs_re: &'a [f64],
    pub rhs_im: &'a [f64],
    pub tolerance: f64,
    pub backend: &'a str,
}

pub(crate) type Outcome = Result<(Vec<f64>, Vec<f64>, f64), String>;

/// One optional policy per solver cache. Can accumulate experience across
/// systems, but must accept a new dimension and sparsity pattern at begin.
pub(crate) trait Policy: Monitor + Send + Sync {
    fn begin(&mut self, system: System<'_>);
    fn finish(&mut self, outcome: &Outcome);
}

pub(crate) struct Session {
    pub policy: Option<Box<dyn Policy>>,
    pub directory: Option<PathBuf>,
    trace: Option<Trace>,
}

impl Default for Session {
    fn default() -> Self {
        Self {
            policy: None,
            directory: std::env::var_os("FULLMETA_FEM_OBSERVE_DIR")
                .filter(|v| !v.is_empty())
                .map(PathBuf::from),
            trace: None,
        }
    }
}

impl Session {
    pub(super) fn begin(&mut self, system: System<'_>) {
        if let Some(dir) = &self.directory {
            match Trace::create(dir, system) {
                Ok(trace) => self.trace = Some(trace),
                Err(e) => eprintln!("FEM observation unavailable: {e}"),
            }
        }
        if let Some(p) = self.policy.as_mut() {
            p.begin(system);
        }
    }

    pub(super) fn monitor(&mut self) -> Option<&mut dyn Monitor> {
        if self.policy.is_none() && self.trace.is_none() {
            None
        } else {
            Some(self)
        }
    }

    pub(super) fn finish(&mut self, result: &Outcome) {
        if let Some(mut trace) = self.trace.take() {
            if let Err(e) = trace.finish(result) {
                eprintln!("Incomplete FEM observation: {e}");
            }
        }
        if let Some(p) = self.policy.as_mut() {
            p.finish(result);
        }
    }
}

impl Monitor for Session {
    fn observe(&mut self, event: Event<'_>) {
        if let Some(trace) = self.trace.as_mut() {
            if let Err(e) = trace.event(&event) {
                self.trace = None;
                eprintln!("Incomplete FEM observation: {e}");
            }
        }
        if let Some(p) = self.policy.as_mut() {
            p.observe(event);
        }
    }

    fn propose(&mut self, state: State<'_>) -> Option<Vec<f64>> {
        self.policy.as_mut()?.propose(state)
    }
}

// One NDJSON file per assembled solve. The terminal record is the commit
// marker. A failed trace never changes a solver result or stops a simulation.
struct Trace {
    out: BufWriter<File>,
    start: Instant,
    iterations: usize,
    matvecs: usize,
    iterative: bool,
}

impl Trace {
    fn create(dir: &Path, s: System<'_>) -> io::Result<Self> {
        if !dir.is_absolute() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "FULLMETA_FEM_OBSERVE_DIR must be absolute",
            ));
        }
        std::fs::create_dir_all(dir)?;
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let file = loop {
            let id = NEXT.fetch_add(1, Ordering::Relaxed);
            let path = dir.join(format!("solve-{}-{id:08}.jsonl", std::process::id()));
            match OpenOptions::new().write(true).create_new(true).open(path) {
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
                other => break other?,
            }
        };
        let mut out = BufWriter::new(file);
        let mut offsets = vec![0usize];
        let mut columns = Vec::new();
        let mut re = Vec::new();
        let mut im = Vec::new();
        for row in s.matrix {
            for (&column, value) in row {
                columns.push(column);
                re.push(value.re);
                im.push(value.im);
            }
            offsets.push(columns.len());
        }
        // Stream numeric arrays directly, without building a JSON tree per entry.
        let mut header = json!({"format":"fullmeta-linear-system/1","event":"system",
            "size":s.matrix.len(),"backend":s.backend,"tolerance":s.tolerance,
            "layout":"split-complex","indexBase":0,"fieldComponents":s.field_components})
        .to_string();
        header.pop();
        write!(out, "{header},\"rowOffsets\":")?;
        serde_json::to_writer(&mut out, &offsets)?;
        write!(out, ",\"columns\":")?;
        serde_json::to_writer(&mut out, &columns)?;
        write!(out, ",\"values\":")?;
        serde_json::to_writer(&mut out, &(&re, &im))?;
        write!(out, ",\"rhs\":")?;
        serde_json::to_writer(&mut out, &(s.rhs_re, s.rhs_im))?;
        writeln!(out, "}}")?;
        out.flush()?;
        Ok(Self {
            out,
            start: Instant::now(),
            iterations: 0,
            matvecs: 0,
            iterative: s.backend == "gmres",
        })
    }

    fn record(&mut self, mut item: Value, state: Option<State<'_>>) -> io::Result<()> {
        item["elapsedUs"] = json!(self.start.elapsed().as_micros() as u64);
        item["iteration"] = json!(self.iterations);
        item["matvecs"] = if self.iterative {
            json!(self.matvecs)
        } else {
            Value::Null
        };
        if let Some(s) = state {
            let n = s.x.len() / 2;
            let mut line = item.to_string();
            line.pop();
            write!(self.out, "{line},\"x\":")?;
            serde_json::to_writer(&mut self.out, &s.x.split_at(n))?;
            write!(self.out, ",\"residual\":")?;
            serde_json::to_writer(&mut self.out, &s.residual.split_at(n))?;
            writeln!(self.out, "}}")
        } else {
            serde_json::to_writer(&mut self.out, &item)?;
            writeln!(self.out)
        }
    }

    fn event(&mut self, event: &Event<'_>) -> io::Result<()> {
        match *event {
            Event::Checkpoint(s) | Event::Corrected(s) => {
                self.iterations = s.iteration;
                self.matvecs = s.matvecs;
                let kind = if matches!(event, Event::Corrected(_)) {
                    "corrected"
                } else {
                    "checkpoint"
                };
                self.record(json!({"event":kind,"scaledNorm":s.scaled_norm}), Some(s))
            }
            Event::Estimate {
                iteration,
                matvecs,
                scaled_norm,
            } => {
                self.iterations = iteration;
                self.matvecs = matvecs;
                self.record(json!({"event":"estimate","scaledNorm":scaled_norm}), None)
            }
            Event::Trial {
                iteration,
                matvecs,
                before,
                candidate,
                decision,
            } => {
                self.iterations = iteration;
                self.matvecs = matvecs;
                self.record(json!({"event":"trial","before":before,"candidate":candidate,"decision":decision}),None)
            }
        }
    }

    fn finish(&mut self, result: &Outcome) -> io::Result<()> {
        match result {
            Ok((re, im, residual)) => {
                let mut line = json!({"event":"solution","scaledNorm":residual,
                    "iteration":self.iterations,"matvecs":self.iterative.then_some(self.matvecs),
                    "elapsedUs":self.start.elapsed().as_micros() as u64})
                .to_string();
                line.pop();
                write!(self.out, "{line},\"x\":")?;
                serde_json::to_writer(&mut self.out, &(re, im))?;
                writeln!(self.out, "}}")?;
            }
            Err(e) => self.record(json!({"event":"failure","message":e}), None)?,
        }
        self.out.flush()
    }
}

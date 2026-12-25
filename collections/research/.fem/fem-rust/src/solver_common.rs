use faer::Col;
#[cfg(feature = "rivrs-backend")]
use faer::Par;
use faer::complex::Complex as FaerComplex;
#[cfg(feature = "rivrs-backend")]
use faer::dyn_stack::{MemBuffer, MemStack};
use faer::prelude::Solve;
use faer::sparse::linalg::solvers::{Llt, Lu, SymbolicLlt, SymbolicLu};
use faer::sparse::{Argsort, Pair, SparseColMat, SymbolicSparseColMat};
use faer::Side;
#[cfg(feature = "rivrs-backend")]
use rivrs_sparse::symmetric::{AnalyzeOptions, FactorOptions, OrderingStrategy, SparseLDLT};
use std::collections::BTreeMap;
use std::time::Instant;

include!("simplex_rules.rs");

#[derive(Clone, Copy, Default, Debug, PartialEq)]
pub(crate) struct C {
    pub(crate) re: f64,
    pub(crate) im: f64,
}
impl C {
    pub(crate) fn div(self, b: C) -> C {
        let d = b.re * b.re + b.im * b.im;
        C {
            re: (self.re * b.re + self.im * b.im) / d,
            im: (self.im * b.re - self.re * b.im) / d,
        }
    }
}
pub(crate) fn c_add(a: C, b: C) -> C {
    C {
        re: a.re + b.re,
        im: a.im + b.im,
    }
}
pub(crate) fn c_mul(a: C, b: C) -> C {
    C {
        re: a.re * b.re - a.im * b.im,
        im: a.re * b.im + a.im * b.re,
    }
}
pub(crate) fn c_scale(a: C, s: f64) -> C {
    C {
        re: a.re * s,
        im: a.im * s,
    }
}
pub(crate) fn c_exp(a: C) -> C {
    let scale = a.re.exp();
    C {
        re: scale * a.im.cos(),
        im: scale * a.im.sin(),
    }
}
pub(crate) fn c_sqrt(a: C) -> C {
    let mag = c_abs(a);
    let re = ((mag + a.re) * 0.5).max(0.0).sqrt();
    let im = ((mag - a.re) * 0.5)
        .max(0.0)
        .sqrt()
        .copysign(if a.im < 0.0 { -1.0 } else { 1.0 });
    C { re, im }
}
pub(crate) fn c_abs(a: C) -> f64 {
    a.re.hypot(a.im)
}
pub(crate) fn c_conj(a: C) -> C {
    C {
        re: a.re,
        im: -a.im,
    }
}

/// With exp(+i omega t), translated traces satisfy u(x + delta) = exp(-i k.delta) u(x).
pub(crate) fn floquet_factor(wave_vector: [f64; 3], translation: [f64; 3]) -> Result<C, String> {
    if wave_vector
        .iter()
        .chain(&translation)
        .any(|value| !value.is_finite())
    {
        return Err("Floquet wave vectors and translations must be finite.".into());
    }
    let angle = wave_vector
        .iter()
        .zip(translation)
        .map(|(wave, delta)| wave * delta)
        .sum::<f64>();
    if !angle.is_finite() {
        return Err("Floquet phase angle is not finite.".into());
    }
    Ok(C {
        re: angle.cos(),
        im: -angle.sin(),
    })
}

/// Weighted equivalence classes: value[node] = weight[node] * value[class].
/// This preserves translations, orientations, and consistency at periodic corners.
pub(crate) struct PhaseUnionFind {
    parent: Vec<usize>,
    rank: Vec<usize>,
    weight: Vec<C>,
}

impl PhaseUnionFind {
    pub(crate) fn new(count: usize) -> Self {
        Self {
            parent: (0..count).collect(),
            rank: vec![0; count],
            weight: vec![C { re: 1.0, im: 0.0 }; count],
        }
    }

    fn find(&mut self, node: usize) -> (usize, C) {
        let parent = self.parent[node];
        if parent != node {
            let (root, parent_weight) = self.find(parent);
            self.weight[node] = c_mul(self.weight[node], parent_weight);
            self.parent[node] = root;
        }
        (self.parent[node], self.weight[node])
    }

    /// Impose value[upper] = phase * value[lower].
    pub(crate) fn constrain(&mut self, lower: usize, upper: usize, phase: C) -> Result<(), String> {
        if lower >= self.parent.len() || upper >= self.parent.len() {
            return Err(
                "A periodic constraint references an out-of-range degree of freedom.".into(),
            );
        }
        if !phase.re.is_finite() || !phase.im.is_finite() || c_abs(phase) < 1e-150 {
            return Err("A periodic constraint has a non-finite or zero phase factor.".into());
        }
        let (lower_root, lower_weight) = self.find(lower);
        let (upper_root, upper_weight) = self.find(upper);
        let expected = c_mul(phase, lower_weight);
        if lower_root == upper_root {
            let defect = (upper_weight.re - expected.re).hypot(upper_weight.im - expected.im);
            if defect > 1e-10 * c_abs(upper_weight).max(c_abs(expected)).max(1.0) {
                return Err(format!(
                    "Inconsistent Floquet constraints meet at periodic degree of freedom {upper} (phase defect {defect:.3e})."
                ));
            }
            return Ok(());
        }
        if self.rank[lower_root] >= self.rank[upper_root] {
            self.parent[upper_root] = lower_root;
            self.weight[upper_root] = expected.div(upper_weight);
            if self.rank[lower_root] == self.rank[upper_root] {
                self.rank[lower_root] += 1;
            }
        } else {
            self.parent[lower_root] = upper_root;
            self.weight[lower_root] = upper_weight.div(expected);
        }
        Ok(())
    }

    pub(crate) fn mapping(&mut self) -> (Vec<usize>, Vec<C>, usize) {
        let mut roots = BTreeMap::new();
        let mut dofs = Vec::with_capacity(self.parent.len());
        let mut weights = Vec::with_capacity(self.parent.len());
        for node in 0..self.parent.len() {
            let (root, weight) = self.find(node);
            let next = roots.len();
            dofs.push(*roots.entry(root).or_insert(next));
            weights.push(weight);
        }
        (dofs, weights, roots.len())
    }
}

#[cfg(test)]
mod floquet_tests {
    use super::*;

    fn close(first: C, second: C) {
        assert!(
            (first.re - second.re).hypot(first.im - second.im) < 1e-12,
            "{first:?} != {second:?}"
        );
    }

    #[test]
    fn floquet_sign_and_multiaxis_dot_product() {
        close(
            floquet_factor([std::f64::consts::FRAC_PI_2, 0.0, 0.0], [1.0, 0.0, 0.0]).unwrap(),
            C { re: 0.0, im: -1.0 },
        );
        close(
            floquet_factor([0.2, 0.3, 0.4], [2.0, -1.0, 0.5]).unwrap(),
            C {
                re: 0.3_f64.cos(),
                im: -0.3_f64.sin(),
            },
        );
        assert!(floquet_factor([f64::NAN, 0.0, 0.0], [1.0, 0.0, 0.0]).is_err());
    }

    #[test]
    fn phase_union_find_preserves_corner_products_and_rejects_conflicts() {
        let px = floquet_factor([0.4, 0.0, 0.0], [1.0, 0.0, 0.0]).unwrap();
        let py = floquet_factor([0.0, -0.7, 0.0], [0.0, 1.0, 0.0]).unwrap();
        let mut classes = PhaseUnionFind::new(5);
        classes.constrain(0, 1, px).unwrap();
        classes.constrain(0, 2, py).unwrap();
        classes.constrain(1, 3, py).unwrap();
        classes.constrain(2, 3, px).unwrap();
        let (dofs, weights, count) = classes.mapping();
        assert_eq!(count, 2);
        assert_eq!(dofs[0], dofs[3]);
        close(weights[3].div(weights[0]), c_mul(px, py));
        close(weights[4], C { re: 1.0, im: 0.0 });
        assert!(classes.constrain(0, 3, C { re: 1.0, im: 0.0 }).is_err());
        assert!(classes.constrain(0, 5, px).is_err());
    }

    #[test]
    fn phase_union_find_keeps_orientation_when_rank_reverses() {
        let mut classes = PhaseUnionFind::new(4);
        let phase = C { re: 0.0, im: -1.0 };
        classes.constrain(1, 2, C { re: 1.0, im: 0.0 }).unwrap();
        classes.constrain(0, 2, phase).unwrap();
        classes.constrain(2, 3, C { re: -1.0, im: 0.0 }).unwrap();
        let (_, weights, count) = classes.mapping();
        assert_eq!(count, 1);
        close(weights[2].div(weights[0]), phase);
        close(weights[3].div(weights[2]), C { re: -1.0, im: 0.0 });
    }
}

fn residual_vector(
    matrix: &[BTreeMap<usize, C>],
    xr: &[f64],
    xi: &[f64],
    br: &[f64],
    bi: &[f64],
) -> (Vec<f64>, Vec<f64>, f64) {
    let mut rr = vec![0.0; xr.len()];
    let mut ri = vec![0.0; xr.len()];
    let mut err = 0.0;
    let mut rhs = 0.0;
    for i in 0..xr.len() {
        let (mut sr, mut si) = (0.0, 0.0);
        for (&j, &a) in &matrix[i] {
            sr += a.re * xr[j] - a.im * xi[j];
            si += a.im * xr[j] + a.re * xi[j]
        }
        rr[i] = br[i] - sr;
        ri[i] = bi[i] - si;
        err += rr[i] * rr[i] + ri[i] * ri[i];
        rhs += br[i] * br[i] + bi[i] * bi[i]
    }
    (rr, ri, err.sqrt() / rhs.sqrt().max(1.0))
}

struct SymbolicCache {
    pattern: Vec<Vec<usize>>,
    argsort: Argsort<usize>,
    matrix_symbolic: SymbolicSparseColMat<usize>,
    symbolic: SymbolicLu<usize>,
    values: Vec<C>,
    factor: Option<Lu<usize, FaerComplex<f64>>>,
    factorizations: usize,
}

struct HermitianCache {
    pattern: Vec<Vec<usize>>,
    argsort: Argsort<usize>,
    matrix_symbolic: SymbolicSparseColMat<usize>,
    symbolic: SymbolicLlt<usize>,
    side: Side,
    values: Vec<C>,
    factor: Option<Llt<usize, FaerComplex<f64>>>,
    cholesky_attempted: bool,
    factorizations: usize,
}

#[cfg(feature = "rivrs-backend")]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum RivrsEncoding {
    RealSymmetric,
    ComplexSymmetric,
    Hermitian,
    General,
}

#[cfg(feature = "rivrs-backend")]
struct RivrsCache {
    pattern: Vec<Vec<usize>>,
    encoding: RivrsEncoding,
    ordering: String,
    threads: usize,
    symbolic: SymbolicSparseColMat<usize>,
    argsort: Argsort<usize>,
    values: Vec<f64>,
    factorized: bool,
    solver: SparseLDLT,
    factorizations: usize,
}

#[derive(Default)]
pub(crate) struct SolverCache {
    pub(crate) assembly: crate::assembler::SparseAssemblyWorkspace,
    pub(crate) experiment: experiment::Session,
    faer: Option<SymbolicCache>,
    faer_hermitian: Option<HermitianCache>,
    #[cfg(feature = "rivrs-backend")]
    rivrs: Option<RivrsCache>,
}

impl SolverCache {
    #[cfg(test)]
    pub(crate) fn numeric_factorizations(&self) -> usize {
        self.faer.as_ref().map_or(0, |cache| cache.factorizations)
            + self.faer_hermitian.as_ref().map_or(0, |cache| cache.factorizations)
            + {
                #[cfg(feature = "rivrs-backend")]
                { self.rivrs.as_ref().map_or(0, |cache| cache.factorizations) }
                #[cfg(not(feature = "rivrs-backend"))]
                { 0 }
            }
    }
}

enum ReusableFactor {
    Faer(Lu<usize, FaerComplex<f64>>),
    FaerHermitian(Llt<usize, FaerComplex<f64>>),
    #[cfg(feature = "rivrs-backend")]
    Rivrs { solver: SparseLDLT, encoding: RivrsEncoding, dimension: usize },
}

/// One numerical sparse factorization that serves multiple right-hand sides.
/// Iterative eigenvalue methods use this so each Arnoldi vector reuses the
/// same shifted pencil factor instead of refactoring the global matrix.
pub(crate) struct SparseDirectFactor {
    factor: ReusableFactor,
}

pub(crate) fn factor_sparse_system(
    matrix: &[BTreeMap<usize, C>],
    backend: &str,
    ordering: &str,
    threads: usize,
    cache: &mut SolverCache,
) -> Result<SparseDirectFactor, String> {
    let n = matrix.len();
    if n == 0
        || matrix.iter().any(|row| row.iter().any(|(&j, value)| {
            j >= n || !value.re.is_finite() || !value.im.is_finite()
        }))
    {
        return Err("Sparse factorization requires a nonempty square matrix with finite entries.".into());
    }
    match backend {
        "faer" => {
            let pattern = matrix_pattern(matrix);
            let numeric_values = matrix_numeric_values(matrix);
            if let Some(existing) = cache.faer.as_ref() {
                if existing.pattern == pattern
                    && existing.values == numeric_values
                    && existing.factor.is_some()
                {
                    return Ok(SparseDirectFactor {
                        factor: ReusableFactor::Faer(
                            existing.factor.as_ref().expect("checked cached LU").clone(),
                        ),
                    });
                }
            }
            let reused_pattern = cache.faer.as_ref().is_some_and(|value| value.pattern == pattern);
            let (indices, values) = faer_entries(matrix, !reused_pattern);
            let (matrix_symbolic, argsort) = if reused_pattern {
                let existing = cache.faer.as_ref().expect("matched Faer sparse pattern");
                (existing.matrix_symbolic.clone(), existing.argsort.clone())
            } else {
                SymbolicSparseColMat::<usize>::try_new_from_indices(n, n, &indices)
                    .map_err(|error| format!("Sparse CSC structure creation failed: {error:?}"))?
            };
            let sparse = SparseColMat::<usize, FaerComplex<f64>>::new_from_argsort(
                matrix_symbolic.clone(),
                &argsort,
                &values,
            ).map_err(|error| format!("Sparse CSC construction failed: {error:?}"))?;
            let symbolic = if reused_pattern {
                cache.faer.as_ref().expect("matched Faer sparse pattern").symbolic.clone()
            } else {
                SymbolicLu::try_new(sparse.symbolic())
                    .map_err(|error| format!("Sparse LU symbolic analysis failed: {error:?}"))?
            };
            let factor = Lu::try_new_with_symbolic(symbolic.clone(), sparse.as_ref())
                .map_err(|error| format!("Sparse LU factorization failed: {error:?}"))?;
            let factorizations = cache.faer.as_ref()
                .filter(|cached| cached.pattern == pattern)
                .map_or(1, |cached| cached.factorizations + 1);
            cache.faer = Some(SymbolicCache {
                pattern,
                argsort,
                matrix_symbolic,
                symbolic,
                values: numeric_values,
                factor: Some(factor.clone()),
                factorizations,
            });
            Ok(SparseDirectFactor { factor: ReusableFactor::Faer(factor) })
        }
        "rivrs" => {
            #[cfg(feature = "rivrs-backend")]
            {
                let force_legacy = std::env::var("FULLMETA_FEM_FORCE_GENERAL_SOLVER")
                    .is_ok_and(|value| value == "1" || value.eq_ignore_ascii_case("true"));
                let encoding = rivrs_encoding(matrix, force_legacy);
                let block_n = encoded_dimension(n, encoding)?;
                let (indices, values) = real_encoded_entries(matrix, encoding, true);
                let (symbolic, argsort) =
                    SymbolicSparseColMat::<usize>::try_new_from_indices(block_n, block_n, &indices)
                        .map_err(|error| format!("rivrs real-block sparse structure creation failed: {error:?}"))?;
                let real_block = SparseColMat::<usize, f64>::new_from_argsort(
                    symbolic, &argsort, &values,
                ).map_err(|error| format!("rivrs real-block CSC construction failed: {error:?}"))?;
                let strategy = match ordering {
                    "amd" => OrderingStrategy::Amd,
                    "metis" => OrderingStrategy::Metis,
                    _ => return Err(format!(
                        "Unknown rivrs solverOrdering '{ordering}'; use 'amd' or 'metis'."
                    )),
                };
                let mut solver = SparseLDLT::analyze_with_matrix(
                    &real_block, &AnalyzeOptions { ordering: strategy },
                ).map_err(|error| format!("rivrs symbolic analysis failed: {error}"))?;
                solver.refactor(
                    &real_block,
                    &FactorOptions { par: Par::rayon(threads.max(1)), ..FactorOptions::default() },
                ).map_err(|error| format!("rivrs numeric factorization failed: {error}"))?;
                Ok(SparseDirectFactor {
                    factor: ReusableFactor::Rivrs { solver, encoding, dimension: n },
                })
            }
            #[cfg(not(feature = "rivrs-backend"))]
            {
                let _ = (ordering, threads, cache);
                Err("solverBackend 'rivrs' requires building with --features rivrs-backend.".into())
            }
        }
        _ => Err(format!("Unknown solverBackend '{backend}'; use 'faer' or 'rivrs'.")),
    }
}
impl SparseDirectFactor {
    pub(crate) fn solve(&self, rhs: &[C], threads: usize) -> Result<Vec<C>, String> {
        #[cfg(not(feature = "rivrs-backend"))]
        let _ = threads;
        if rhs.is_empty() || rhs.iter().any(|value| !value.re.is_finite() || !value.im.is_finite()) {
            return Err("Sparse factor solve requires a nonempty finite right-hand side.".into());
        }
        match &self.factor {
            ReusableFactor::Faer(lu) => {
                let vector = Col::<FaerComplex<f64>>::from_fn(rhs.len(), |i| {
                    FaerComplex::new(rhs[i].re, rhs[i].im)
                });
                let solution = lu.solve(&vector);
                Ok((0..rhs.len()).map(|i| C { re: solution[i].re, im: solution[i].im }).collect())
            }
            ReusableFactor::FaerHermitian(llt) => {
                let vector = Col::<FaerComplex<f64>>::from_fn(rhs.len(), |i| {
                    FaerComplex::new(rhs[i].re, rhs[i].im)
                });
                let solution = llt.solve(&vector);
                Ok((0..rhs.len()).map(|i| C { re: solution[i].re, im: solution[i].im }).collect())
            }
            #[cfg(feature = "rivrs-backend")]
            ReusableFactor::Rivrs { solver, encoding, dimension } => {
                let n = *dimension;
                if rhs.len() != n {
                    return Err("Sparse factor right-hand side dimension differs from its matrix.".into());
                }
                let parallelism = Par::rayon(threads.max(1));
                let solve_real = |values: &[f64]| -> Result<Vec<f64>, String> {
                    let vector = Col::<f64>::from_fn(values.len(), |i| values[i]);
                    let mut memory = MemBuffer::new(solver.solve_scratch(1));
                    let solution = solver.solve(&vector, &mut MemStack::new(&mut memory), parallelism)
                        .map_err(|error| format!("rivrs repeated sparse solve failed: {error}"))?;
                    Ok((0..values.len()).map(|i| solution[i]).collect())
                };
                let result = if *encoding == RivrsEncoding::RealSymmetric {
                    let real = solve_real(&rhs.iter().map(|value| value.re).collect::<Vec<_>>())?;
                    let imaginary = solve_real(&rhs.iter().map(|value| value.im).collect::<Vec<_>>())?;
                    (0..n).map(|i| C { re: real[i], im: imaginary[i] }).collect()
                } else {
                    let vector = encoded_rhs(rhs, *encoding, true)?;
                    let mut memory = MemBuffer::new(solver.solve_scratch(1));
                    let solution = solver.solve(&vector, &mut MemStack::new(&mut memory), parallelism)
                        .map_err(|error| format!("rivrs repeated sparse solve failed: {error}"))?;
                    let size = encoded_dimension(n, *encoding)?;
                    let solution_values = (0..size).map(|i| solution[i]).collect::<Vec<_>>();
                    decode_solution(&solution_values, n, *encoding)
                };
                if result.iter().any(|value| !value.re.is_finite() || !value.im.is_finite()) {
                    return Err("rivrs repeated sparse solve returned non-finite values.".into());
                }
                Ok(result)
            }
        }
    }
}
pub(crate) fn complex_symmetry_defect(matrix: &[BTreeMap<usize, C>]) -> f64 {
    let mut defect: f64 = 0.0;
    for (i, row) in matrix.iter().enumerate() {
        for (&j, &a) in row {
            let b = matrix
                .get(j)
                .and_then(|row| row.get(&i))
                .copied()
                .unwrap_or_default();
            // Compare each mirrored pair at its own scale: a large conducting
            // interior must not hide asymmetric Floquet couplings in an air region.
            let scale = a.re.hypot(a.im).max(b.re.hypot(b.im));
            if scale > 0.0 {
                defect = defect.max((a.re - b.re).hypot(a.im - b.im) / scale);
            }
        }
    }
    defect
}

pub(crate) fn complex_hermitian_defect(matrix: &[BTreeMap<usize, C>]) -> f64 {
    let mut defect: f64 = 0.0;
    for (i, row) in matrix.iter().enumerate() {
        for (&j, &a) in row {
            let b = matrix
                .get(j)
                .and_then(|row| row.get(&i))
                .copied()
                .unwrap_or_default();
            let scale = a.re.hypot(a.im).max(b.re.hypot(b.im));
            if scale > 0.0 {
                defect = defect.max((a.re - b.re).hypot(a.im + b.im) / scale);
            }
        }
    }
    defect
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum MatrixStructure {
    RealSymmetric,
    ComplexSymmetric,
    Hermitian,
    General,
}

fn matrix_structure(matrix: &[BTreeMap<usize, C>]) -> MatrixStructure {
    let real = matrix.iter().flat_map(BTreeMap::values).all(|value| value.im == 0.0);
    let transpose_defect = complex_symmetry_defect(matrix);
    if real && transpose_defect <= 1e-10 {
        MatrixStructure::RealSymmetric
    } else if complex_hermitian_defect(matrix) <= 1e-10 {
        MatrixStructure::Hermitian
    } else if transpose_defect <= 1e-10 {
        MatrixStructure::ComplexSymmetric
    } else {
        MatrixStructure::General
    }
}

fn positive_real_diagonal(matrix: &[BTreeMap<usize, C>]) -> bool {
    (0..matrix.len()).all(|index| {
        matrix[index].get(&index).is_some_and(|value| {
            value.re > 0.0 && value.im.abs() <= 1e-12 * value.re.abs().max(1.0)
        })
    })
}

#[cfg(feature = "rivrs-backend")]
fn rivrs_encoding(matrix: &[BTreeMap<usize, C>], force_legacy: bool) -> RivrsEncoding {
    if force_legacy {
        return if complex_symmetry_defect(matrix) <= 1e-10 {
            RivrsEncoding::ComplexSymmetric
        } else {
            RivrsEncoding::General
        };
    }
    match matrix_structure(matrix) {
        MatrixStructure::RealSymmetric => RivrsEncoding::RealSymmetric,
        MatrixStructure::ComplexSymmetric => RivrsEncoding::ComplexSymmetric,
        MatrixStructure::Hermitian => RivrsEncoding::Hermitian,
        MatrixStructure::General => RivrsEncoding::General,
    }
}

#[cfg(feature = "rivrs-backend")]
fn encoded_dimension(n: usize, encoding: RivrsEncoding) -> Result<usize, String> {
    match encoding {
        RivrsEncoding::RealSymmetric => Ok(n),
        RivrsEncoding::ComplexSymmetric | RivrsEncoding::Hermitian =>
            n.checked_mul(2).ok_or_else(|| "real-block dimension overflow".into()),
        RivrsEncoding::General => n.checked_mul(4)
            .ok_or_else(|| "augmented real-block dimension overflow".into()),
    }
}

fn matrix_pattern(matrix: &[BTreeMap<usize, C>]) -> Vec<Vec<usize>> {
    matrix.iter().map(|row| row.keys().copied().collect()).collect()
}

fn matrix_numeric_values(matrix: &[BTreeMap<usize, C>]) -> Vec<C> {
    matrix.iter().flat_map(|row| row.values().copied()).collect()
}

fn faer_entries(
    matrix: &[BTreeMap<usize, C>],
    include_indices: bool,
) -> (Vec<Pair<usize, usize>>, Vec<FaerComplex<f64>>) {
    let count = matrix.iter().map(BTreeMap::len).sum();
    let mut indices = if include_indices { Vec::with_capacity(count) } else { Vec::new() };
    let mut values = Vec::with_capacity(count);
    for (row_index, row) in matrix.iter().enumerate() {
        for (&column, &value) in row {
            if include_indices {
                indices.push(Pair::new(row_index, column));
            }
            values.push(FaerComplex::new(value.re, value.im));
        }
    }
    (indices, values)
}

#[cfg(feature = "rivrs-backend")]
fn real_encoded_entries(
    matrix: &[BTreeMap<usize, C>],
    encoding: RivrsEncoding,
    include_indices: bool,
) -> (Vec<Pair<usize, usize>>, Vec<f64>) {
    let n = matrix.len();
    let n2 = 2 * n;
    let entry_count = matrix.iter().map(BTreeMap::len).sum::<usize>();
    let multiplier = match encoding {
        RivrsEncoding::RealSymmetric => 1,
        RivrsEncoding::ComplexSymmetric | RivrsEncoding::Hermitian => 4,
        RivrsEncoding::General => 8,
    };
    let capacity = entry_count.saturating_mul(multiplier);
    let mut indices = if include_indices {
        Vec::with_capacity(capacity)
    } else {
        Vec::new()
    };
    let mut values = Vec::with_capacity(capacity);
    let mut push = |row, column, value| {
        if include_indices {
            indices.push(Pair::new(row, column));
        }
        values.push(value);
    };
    for (i, row) in matrix.iter().enumerate() {
        for (&j, &a) in row {
            if encoding == RivrsEncoding::RealSymmetric {
                push(i, j, a.re);
            } else if encoding == RivrsEncoding::General {
                for (row, column, value) in [
                    (i, j, a.re),
                    (i, n + j, -a.im),
                    (n + i, j, a.im),
                    (n + i, n + j, a.re),
                ] {
                    push(row, n2 + column, value);
                    push(n2 + column, row, value);
                }
            } else {
                let imaginary_sign = if encoding == RivrsEncoding::ComplexSymmetric { -1.0 } else { 1.0 };
                let lower_right_sign = if encoding == RivrsEncoding::ComplexSymmetric { -1.0 } else { 1.0 };
                for (row, column, value) in [
                    (i, j, a.re),
                    (i, n + j, -a.im),
                    (n + i, j, imaginary_sign * a.im),
                    (n + i, n + j, lower_right_sign * a.re),
                ] {
                    push(row, column, value);
                }
            }
        }
    }
    (indices, values)
}

#[cfg(feature = "rivrs-backend")]
fn encoded_rhs(rhs: &[C], encoding: RivrsEncoding, saddle_rhs: bool) -> Result<Col<f64>, String> {
    let n = rhs.len();
    let size = encoded_dimension(n, encoding)?;
    Ok(Col::<f64>::from_fn(size, |i| match encoding {
        RivrsEncoding::RealSymmetric if i < n => rhs[i].re,
        RivrsEncoding::RealSymmetric => 0.0,
        RivrsEncoding::ComplexSymmetric if i < n => rhs[i].re,
        RivrsEncoding::ComplexSymmetric => -rhs[i - n].im,
        RivrsEncoding::Hermitian if i < n => rhs[i].re,
        RivrsEncoding::Hermitian => rhs[i - n].im,
        RivrsEncoding::General if saddle_rhs && i < n => rhs[i].re,
        RivrsEncoding::General if saddle_rhs && i < 2 * n => rhs[i - n].im,
        RivrsEncoding::General => 0.0,
    }))
}

#[cfg(feature = "rivrs-backend")]
fn decode_solution(solution: &[f64], n: usize, encoding: RivrsEncoding) -> Vec<C> {
    match encoding {
        RivrsEncoding::RealSymmetric => (0..n).map(|i| C { re: solution[i], im: 0.0 }).collect(),
        RivrsEncoding::ComplexSymmetric | RivrsEncoding::Hermitian => (0..n)
            .map(|i| C { re: solution[i], im: solution[n + i] })
            .collect(),
        RivrsEncoding::General => (0..n)
            .map(|i| C { re: solution[2 * n + i], im: solution[3 * n + i] })
            .collect(),
    }
}

pub(crate) fn stage_started(stage: &str) {
    use std::io::{self, Write};
    let mut output = io::stdout().lock();
    let event = serde_json::json!({"event":"stage-start", "stage":stage});
    let _ = writeln!(output, "FULLMETA_STAGE {event}").and_then(|_| output.flush());
}

fn detailed_stage_started(stage: &str) {
    // Fine-grained factorization and solve events can repeat for every
    // transient step. Keep them opt-in so profiling does not add progress and
    // log traffic to normal simulations.
    static ENABLED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    if *ENABLED.get_or_init(|| {
        std::env::var_os("FULLMETA_FEM_DETAILED_STAGE_TIMINGS").is_some_and(|value| value == "1")
    }) {
        stage_started(stage);
    }
}

fn faer_sparse_from_master(
    matrix: &[BTreeMap<usize, C>],
    reuse: Option<(&SymbolicSparseColMat<usize>, &Argsort<usize>)>,
) -> Result<(SymbolicSparseColMat<usize>, Argsort<usize>, SparseColMat<usize, FaerComplex<f64>>), String> {
    let n = matrix.len();
    let (indices, values) = faer_entries(matrix, reuse.is_none());
    let (symbolic, argsort) = if let Some((symbolic, argsort)) = reuse {
        (symbolic.clone(), argsort.clone())
    } else {
        SymbolicSparseColMat::<usize>::try_new_from_indices(n, n, &indices)
            .map_err(|error| format!("Sparse CSC structure creation failed: {error:?}"))?
    };
    let sparse = SparseColMat::<usize, FaerComplex<f64>>::new_from_argsort(
        symbolic.clone(), &argsort, &values,
    ).map_err(|error| format!("Sparse CSC construction failed: {error:?}"))?;
    Ok((symbolic, argsort, sparse))
}

fn solve_faer_factor(
    factor: &ReusableFactor,
    matrix: &[BTreeMap<usize, C>],
    rhs_re: &[f64],
    rhs_im: &[f64],
    tolerance: f64,
) -> Result<(Vec<f64>, Vec<f64>, f64), String> {
    let n = matrix.len();
    let solve = |re: &[f64], im: &[f64]| {
        let rhs = Col::<FaerComplex<f64>>::from_fn(n, |i| FaerComplex::new(re[i], im[i]));
        let solution = match factor {
            ReusableFactor::Faer(lu) => lu.solve(&rhs),
            ReusableFactor::FaerHermitian(llt) => llt.solve(&rhs),
            #[cfg(feature = "rivrs-backend")]
            ReusableFactor::Rivrs { .. } => unreachable!("Faer solve received a rivrs factor"),
        };
        (0..n).map(|i| C { re: solution[i].re, im: solution[i].im }).collect::<Vec<_>>()
    };
    let mut solution = solve(rhs_re, rhs_im);
    if solution.iter().any(|value| !value.re.is_finite() || !value.im.is_finite()) {
        return Err("Faer sparse factorization returned non-finite values.".into());
    }
    let mut xr = solution.iter().map(|value| value.re).collect::<Vec<_>>();
    let mut xi = solution.drain(..).map(|value| value.im).collect::<Vec<_>>();
    let mut residual = residual_vector(matrix, &xr, &xi, rhs_re, rhs_im).2;
    for _ in 0..3 {
        if residual <= tolerance { break; }
        let (rr, ri, _) = residual_vector(matrix, &xr, &xi, rhs_re, rhs_im);
        let correction = solve(&rr, &ri);
        for i in 0..n {
            xr[i] += correction[i].re;
            xi[i] += correction[i].im;
        }
        residual = residual_vector(matrix, &xr, &xi, rhs_re, rhs_im).2;
    }
    if !residual.is_finite() || residual > tolerance {
        return Err(format!(
            "Faer sparse residual {:0.3e} exceeds tolerance {:0.3e}.",
            residual, tolerance
        ));
    }
    Ok((xr, xi, residual))
}

fn solve_faer_linear_system(
    matrix: &[BTreeMap<usize, C>],
    rhs_re: &[f64],
    rhs_im: &[f64],
    tolerance: f64,
    force_general: bool,
    cache: &mut SolverCache,
) -> Result<(Vec<f64>, Vec<f64>, f64), String> {
    let pattern = matrix_pattern(matrix);
    let numeric_values = matrix_numeric_values(matrix);
    let structure = matrix_structure(matrix);
    let factor_started = Instant::now();
    if !force_general
        && matches!(structure, MatrixStructure::Hermitian | MatrixStructure::RealSymmetric)
        && positive_real_diagonal(matrix)
    {
        let same_pattern = cache.faer_hermitian.as_ref()
            .is_some_and(|cached| cached.pattern == pattern);
        let cached_matches_values = cache.faer_hermitian.as_ref().is_some_and(|cached| {
            cached.values == numeric_values && cached.cholesky_attempted
        });
        if cached_matches_values {
            if let Some(factor) = cache.faer_hermitian.as_ref().and_then(|cached| cached.factor.as_ref()) {
                println!("  profile: reused Faer Hermitian positive-definite factor");
                detailed_stage_started("solve");
                return solve_faer_factor(
                    &ReusableFactor::FaerHermitian(factor.clone()),
                    matrix, rhs_re, rhs_im, tolerance,
                );
            }
        } else {
            let reuse = if same_pattern {
                cache.faer_hermitian.as_ref()
                    .map(|cached| (&cached.matrix_symbolic, &cached.argsort))
            } else { None };
            match faer_sparse_from_master(matrix, reuse) {
                Ok((matrix_symbolic, argsort, sparse)) => {
                    let side = if same_pattern {
                        cache.faer_hermitian.as_ref().expect("matched Hermitian pattern").side
                    } else if matrix.iter().enumerate()
                        .map(|(i, row)| row.keys().filter(|&&j| j <= i).count()).sum::<usize>()
                        >= matrix.iter().enumerate()
                            .map(|(i, row)| row.keys().filter(|&&j| j >= i).count()).sum::<usize>()
                    { Side::Lower } else { Side::Upper };
                    let symbolic_result = if same_pattern {
                        Ok(cache.faer_hermitian.as_ref().expect("matched Hermitian pattern").symbolic.clone())
                    } else {
                        SymbolicLlt::try_new(sparse.symbolic(), side)
                    };
                    if let Ok(symbolic) = symbolic_result {
                        detailed_stage_started("factorization");
                        let factor_result = Llt::try_new_with_symbolic(symbolic.clone(), sparse.as_ref(), side);
                        match factor_result {
                            Ok(factor) => {
                                let factorizations = cache.faer_hermitian.as_ref()
                                    .filter(|cached| cached.pattern == pattern)
                                    .map_or(1, |cached| cached.factorizations + 1);
                                cache.faer_hermitian = Some(HermitianCache {
                                    pattern: pattern.clone(), argsort, matrix_symbolic, symbolic,
                                    side, values: numeric_values.clone(), factor: Some(factor.clone()),
                                    cholesky_attempted: true,
                                    factorizations,
                                });
                                println!(
                                    "  profile: Faer sparse Hermitian LLᴴ factorization {:.3}s",
                                    factor_started.elapsed().as_secs_f64()
                                );
                                detailed_stage_started("solve");
                                match solve_faer_factor(
                                    &ReusableFactor::FaerHermitian(factor),
                                    matrix, rhs_re, rhs_im, tolerance,
                                ) {
                                    Ok(solution) => return Ok(solution),
                                    Err(error) => {
                                        println!("  profile: Hermitian LLᴴ residual check failed ({error}); retrying with sparse LU");
                                        if let Some(cached) = cache.faer_hermitian.as_mut() {
                                            cached.factor = None;
                                        }
                                    }
                                }
                            }
                            Err(error) => {
                                let factorizations = cache.faer_hermitian.as_ref()
                                    .filter(|cached| cached.pattern == pattern)
                                    .map_or(1, |cached| cached.factorizations + 1);
                                println!("  profile: Hermitian LLᴴ unavailable ({error:?}); using sparse LU");
                                cache.faer_hermitian = Some(HermitianCache {
                                    pattern: pattern.clone(), argsort, matrix_symbolic, symbolic,
                                    side, values: numeric_values.clone(), factor: None,
                                    cholesky_attempted: true,
                                    factorizations,
                                });
                            }
                        }
                    }
                }
                Err(error) => println!("  profile: Hermitian CSC preparation unavailable ({error}); using sparse LU"),
            }
        }
    }

    let same_pattern = cache.faer.as_ref().is_some_and(|cached| cached.pattern == pattern);
    if let Some(cached) = cache.faer.as_ref() {
        if cached.values == numeric_values {
            if let Some(factor) = cached.factor.as_ref() {
                println!("  profile: reused Faer sparse LU factor");
                stage_started("solve");
                return solve_faer_factor(
                    &ReusableFactor::Faer(factor.clone()),
                    matrix, rhs_re, rhs_im, tolerance,
                );
            }
        }
    }
    let reuse = if same_pattern {
        cache.faer.as_ref().map(|cached| (&cached.matrix_symbolic, &cached.argsort))
    } else { None };
    let (matrix_symbolic, argsort, sparse) = faer_sparse_from_master(matrix, reuse)?;
    let symbolic = if same_pattern {
        cache.faer.as_ref().expect("matched Faer pattern").symbolic.clone()
    } else {
        SymbolicLu::try_new(sparse.symbolic())
            .map_err(|error| format!("Sparse LU symbolic analysis failed: {error:?}"))?
    };
    detailed_stage_started("factorization");
    let factor = Lu::try_new_with_symbolic(symbolic.clone(), sparse.as_ref())
        .map_err(|error| format!("Sparse LU factorization failed: {error:?}"))?;
    let factorizations = cache.faer.as_ref()
        .filter(|cached| cached.pattern == pattern)
        .map_or(1, |cached| cached.factorizations + 1);
    cache.faer = Some(SymbolicCache {
        pattern, argsort, matrix_symbolic, symbolic,
        values: numeric_values, factor: Some(factor.clone()),
        factorizations,
    });
    println!("  profile: Faer sparse LU factorization {:.3}s", factor_started.elapsed().as_secs_f64());
    detailed_stage_started("solve");
    solve_faer_factor(&ReusableFactor::Faer(factor), matrix, rhs_re, rhs_im, tolerance)
}

#[cfg(feature = "rivrs-backend")]
fn solve_rivrs_vector(
    solver: &SparseLDLT,
    rhs_re: &[f64],
    rhs_im: &[f64],
    encoding: RivrsEncoding,
    threads: usize,
) -> Result<(Vec<f64>, Vec<f64>), String> {
    let n = rhs_re.len();
    let parallelism = Par::rayon(threads.max(1));
    let solve_real = |values: &[f64]| -> Result<Vec<f64>, String> {
        let vector = Col::<f64>::from_fn(values.len(), |i| values[i]);
        let mut memory = MemBuffer::new(solver.solve_scratch(1));
        let solution = solver.solve(&vector, &mut MemStack::new(&mut memory), parallelism)
            .map_err(|error| format!("rivrs solve failed: {error}"))?;
        Ok((0..values.len()).map(|i| solution[i]).collect())
    };
    if encoding == RivrsEncoding::RealSymmetric {
        return Ok((solve_real(rhs_re)?, solve_real(rhs_im)?));
    }
    let rhs = rhs_re.iter().zip(rhs_im)
        .map(|(&re, &im)| C { re, im })
        .collect::<Vec<_>>();
    let encoded = encoded_rhs(&rhs, encoding, true)?;
    let mut memory = MemBuffer::new(solver.solve_scratch(1));
    let solution = solver.solve(&encoded, &mut MemStack::new(&mut memory), parallelism)
        .map_err(|error| format!("rivrs solve failed: {error}"))?;
    let size = encoded_dimension(n, encoding)?;
    let solution_values = (0..size).map(|i| solution[i]).collect::<Vec<_>>();
    let decoded = decode_solution(&solution_values, n, encoding);
    Ok((
        decoded.iter().map(|value| value.re).collect(),
        decoded.iter().map(|value| value.im).collect(),
    ))
}

#[cfg(feature = "rivrs-backend")]
fn solve_rivrs_with_encoding(
    matrix: &[BTreeMap<usize, C>],
    rhs_re: &[f64],
    rhs_im: &[f64],
    tolerance: f64,
    ordering: &str,
    threads: usize,
    encoding: RivrsEncoding,
    cache: &mut SolverCache,
) -> Result<(Vec<f64>, Vec<f64>, f64), String> {
    let n = matrix.len();
    let pattern = matrix_pattern(matrix);
    let block_n = encoded_dimension(n, encoding)?;
    let same_pattern = cache.rivrs.as_ref().is_some_and(|cached| {
        cached.pattern == pattern && cached.encoding == encoding
            && cached.ordering == ordering && cached.threads == threads
    });
    let (indices, values) = real_encoded_entries(matrix, encoding, !same_pattern);
    let (symbolic, argsort) = if same_pattern {
        let cached = cache.rivrs.as_ref().expect("matched rivrs structure");
        (cached.symbolic.clone(), cached.argsort.clone())
    } else {
        SymbolicSparseColMat::<usize>::try_new_from_indices(block_n, block_n, &indices)
            .map_err(|error| format!("rivrs real-block structure creation failed: {error:?}"))?
    };
    let real_block = SparseColMat::<usize, f64>::new_from_argsort(
        symbolic.clone(), &argsort, &values,
    ).map_err(|error| format!("rivrs real-block CSC construction failed: {error:?}"))?;

    if !same_pattern {
        let strategy = match ordering {
            "amd" => OrderingStrategy::Amd,
            "metis" => OrderingStrategy::Metis,
            _ => return Err(format!("Unknown rivrs solverOrdering '{ordering}'; use 'amd' or 'metis'.")),
        };
        let solver = SparseLDLT::analyze_with_matrix(
            &real_block, &AnalyzeOptions { ordering: strategy },
        ).map_err(|error| format!("rivrs symbolic analysis failed: {error}"))?;
        cache.rivrs = Some(RivrsCache {
            pattern, encoding, ordering: ordering.to_owned(), threads, symbolic, argsort,
            values: Vec::new(), factorized: false, solver, factorizations: 0,
        });
    }

    let cached = cache.rivrs.as_mut().expect("rivrs symbolic solver exists");
    let factor_started = Instant::now();
    let reused_numeric = cached.factorized && cached.values == values;
    if !reused_numeric {
        detailed_stage_started("factorization");
        cached.solver.refactor(
            &real_block,
            &FactorOptions { par: Par::rayon(threads.max(1)), ..FactorOptions::default() },
        ).map_err(|error| format!("rivrs numeric factorization failed: {error}"))?;
        cached.values = values;
        cached.factorized = true;
        cached.factorizations += 1;
    }
    println!(
        "  profile: rivrs {}× sparse LDLᵀ {}numeric factor {:.3}s",
        block_n / n,
        if reused_numeric { "reused " } else { "" },
        factor_started.elapsed().as_secs_f64(),
    );
    let solver = &cached.solver;
    detailed_stage_started("solve");
    let (mut xr, mut xi) = solve_rivrs_vector(solver, rhs_re, rhs_im, encoding, threads)?;
    if xr.iter().chain(&xi).any(|value| !value.is_finite()) {
        return Err("rivrs LDLᵀ returned non-finite values.".into());
    }
    let mut residual = residual_vector(matrix, &xr, &xi, rhs_re, rhs_im).2;
    for _ in 0..3 {
        if residual <= tolerance { break; }
        let (rr, ri, _) = residual_vector(matrix, &xr, &xi, rhs_re, rhs_im);
        detailed_stage_started("solve");
        let (dr, di) = solve_rivrs_vector(solver, &rr, &ri, encoding, threads)?;
        for i in 0..n {
            xr[i] += dr[i];
            xi[i] += di[i];
        }
        residual = residual_vector(matrix, &xr, &xi, rhs_re, rhs_im).2;
    }
    if !residual.is_finite() || residual > tolerance {
        return Err(format!(
            "rivrs sparse LDLᵀ residual {:0.3e} exceeds tolerance {:0.3e}.",
            residual, tolerance
        ));
    }
    Ok((xr, xi, residual))
}

#[path = "gmres.rs"]
pub(crate) mod gmres;
#[path = "linear_experiment.rs"]
pub(crate) mod experiment;

/// Use the same real/imaginary ordering as the assembled right-hand side.
pub(crate) fn solve_gmres(
    matrix: &[BTreeMap<usize, C>], br: &[f64], bi: &[f64],
    initial: Option<&[C]>, tolerance: f64,
    monitor: Option<&mut dyn gmres::Monitor>,
) -> Result<(Vec<f64>, Vec<f64>, f64, usize), String> {
    let n = matrix.len();
    if br.len()!=n || bi.len()!=n || initial.is_some_and(|v|v.len()!=n)
        || matrix.iter().any(|row| row.keys().any(|&j|j>=n)) {
        return Err("Incompatible GMRES matrix or field dimensions".into());
    }
    let mut start = vec![0.;2*n];
    if let Some(field) = initial {
        for (i,v) in field.iter().enumerate() { start[i]=v.re; start[i+n]=v.im; }
    }
    let result = gmres::solve_observed(|x,y| {
        y.fill(0.);
        for (i,row) in matrix.iter().enumerate() {
            for (&j,a) in row {
                y[i] += a.re*x[j] - a.im*x[j+n];
                y[i+n] += a.im*x[j] + a.re*x[j+n];
            }
        }
    }, &[br,bi].concat(), &start, tolerance, 40, 2000, gmres::Layout::SplitComplex, monitor)?;
    Ok((result.field[..n].to_vec(),result.field[n..].to_vec(),result.residual,result.iterations))
}

pub(crate) fn solve_linear_system(
    matrix: &[BTreeMap<usize, C>],
    rhs_re: &[f64],
    rhs_im: &[f64],
    tolerance: f64,
    backend: &str,
    ordering: &str,
    threads: usize,
    cache: &mut SolverCache,
) -> Result<(Vec<f64>, Vec<f64>, f64), String> {
    solve_field_system(None, matrix, rhs_re, rhs_im, tolerance, backend, ordering, threads, cache)
}

/// Field-aware assembly entry point. Pass the count with this solve only,
/// since the same cache may serve a different formulation on the next call.
pub(crate) fn solve_field_system(
    field_components: Option<usize>,
    matrix: &[BTreeMap<usize, C>],
    rhs_re: &[f64], rhs_im: &[f64], tolerance: f64,
    backend: &str, ordering: &str, threads: usize, cache: &mut SolverCache,
) -> Result<(Vec<f64>, Vec<f64>, f64), String> {
    let n = matrix.len();
    let setup_started = Instant::now();
    if n == 0
        || rhs_re.len() != n
        || rhs_im.len() != n
        || !tolerance.is_finite()
        || tolerance <= 0.0
        || rhs_re.iter().chain(rhs_im).any(|value| !value.is_finite())
        || matrix.iter().any(|row| row.iter().any(|(&column, value)| {
            column >= n || !value.re.is_finite() || !value.im.is_finite()
        }))
    {
        return Err("The linear system must have finite coefficients and matching nonempty matrix and RHS dimensions.".into());
    }
    cache.experiment.begin(experiment::System {field_components,matrix,rhs_re,rhs_im,tolerance,backend});
    let result = if backend == "gmres" {
        stage_started("solve");
        solve_gmres(matrix, rhs_re, rhs_im, None, tolerance,cache.experiment.monitor())
            .map(|(re,im,residual,iterations)| {
                println!("  profile: GMRES(40) {iterations} iterations, residual {residual:e}");
                (re,im,residual)
            })
    } else {
        solve_direct(matrix,rhs_re,rhs_im,tolerance,backend,ordering,threads,cache,setup_started)
    };
    cache.experiment.finish(&result);
    result
}

fn solve_direct(
    matrix: &[BTreeMap<usize, C>], rhs_re: &[f64], rhs_im: &[f64],
    tolerance: f64, backend: &str, ordering: &str, threads: usize,
    cache: &mut SolverCache, setup_started: Instant,
) -> Result<(Vec<f64>, Vec<f64>, f64), String> {
    stage_started("symbolic-analysis");
    let force_general = std::env::var("FULLMETA_FEM_FORCE_GENERAL_SOLVER")
        .is_ok_and(|value| value == "1" || value.eq_ignore_ascii_case("true"));
    match backend {
        "faer" => {
            let result = solve_faer_linear_system(matrix, rhs_re, rhs_im, tolerance, force_general, cache);
            println!("  profile: Faer CSC, factor, solve and residual {:.3}s", setup_started.elapsed().as_secs_f64());
            result
        }
        "rivrs" => {
            #[cfg(feature = "rivrs-backend")]
            {
                let encoding = rivrs_encoding(matrix, force_general);
                let optimized = solve_rivrs_with_encoding(
                    matrix, rhs_re, rhs_im, tolerance, ordering, threads, encoding, cache,
                );
                match optimized {
                    Ok(solution) => Ok(solution),
                    Err(optimized_error) if encoding != RivrsEncoding::General => {
                        println!("  profile: {encoding:?} LDLᵀ route failed ({optimized_error}); retrying exact general sparse route");
                        match solve_rivrs_with_encoding(
                            matrix, rhs_re, rhs_im, tolerance, ordering, threads,
                            RivrsEncoding::General, cache,
                        ) {
                            Ok(solution) => Ok(solution),
                            Err(general_error) => Err(format!(
                                "Structured rivrs solve failed ({optimized_error}); exact general fallback failed ({general_error})."
                            )),
                        }
                    }
                    Err(error) => Err(error),
                }
            }
            #[cfg(not(feature = "rivrs-backend"))]
            {
                let _ = (ordering, threads, force_general);
                Err("solverBackend 'rivrs' requires building with --features rivrs-backend.".into())
            }
        }
        _ => Err(format!("Unknown solverBackend '{backend}'; use 'faer', 'rivrs' or 'gmres'.")),
    }
}
#[cfg(test)]
mod faer_structure_tests {
    use super::*;

    fn rhs_for(matrix: &[BTreeMap<usize, C>], expected: &[C]) -> (Vec<f64>, Vec<f64>) {
        let rhs = matrix.iter().map(|row| row.iter().fold(C::default(), |sum, (&j, &a)| {
            c_add(sum, c_mul(a, expected[j]))
        })).collect::<Vec<_>>();
        (rhs.iter().map(|value| value.re).collect(), rhs.iter().map(|value| value.im).collect())
    }

    #[test]
    fn gmres_complex_nonsymmetric_and_exact_warm_start() {
        let matrix = vec![
            BTreeMap::from([(0,C{re:3.,im:1.}),(1,C{re:0.,im:2.})]),
            BTreeMap::from([(0,C{re:-1.,im:1.}),(1,C{re:2.,im:0.})]),
        ];
        let exact = [C{re:0.5,im:-0.3}, C{re:0.2,im:0.7}];
        let (br,bi) = rhs_for(&matrix,&exact);
        let (xr,xi,r,steps) = solve_gmres(&matrix,&br,&bi,None,1e-12,None).unwrap();
        assert!(steps>0 && r<=1e-12);
        for i in 0..2 {
            assert!((xr[i]-exact[i].re).abs()<1e-11 && (xi[i]-exact[i].im).abs()<1e-11);
        }
        assert_eq!(solve_gmres(&matrix,&br,&bi,Some(&exact),1e-12,None).unwrap().3,0);
    }

    fn assert_solution(matrix: &[BTreeMap<usize, C>], expected: &[C]) -> SolverCache {
        let (rhs_re, rhs_im) = rhs_for(matrix, expected);
        let mut cache = SolverCache::default();
        let (re, im, residual) = solve_linear_system(
            matrix, &rhs_re, &rhs_im, 1e-10, "faer", "amd", 1, &mut cache,
        ).unwrap();
        assert!(residual <= 1e-10, "relative residual was {residual:e}");
        for i in 0..expected.len() {
            assert!((re[i] - expected[i].re).abs() < 1e-9);
            assert!((im[i] - expected[i].im).abs() < 1e-9);
        }
        cache
    }

    #[test]
    fn faer_structure_aware_routes_match_the_forced_general_route() {
        let matrices = [
            vec![
                BTreeMap::from([(0, C { re: 4.0, im: 0.0 }), (1, C { re: 1.0, im: 0.0 })]),
                BTreeMap::from([(0, C { re: 1.0, im: 0.0 }), (1, C { re: 3.0, im: 0.0 })]),
            ],
            vec![
                BTreeMap::from([(0, C { re: 4.0, im: 1.0 }), (1, C { re: 1.0, im: 2.0 })]),
                BTreeMap::from([(0, C { re: 1.0, im: 2.0 }), (1, C { re: 3.0, im: -1.0 })]),
            ],
            vec![
                BTreeMap::from([(0, C { re: 4.0, im: 0.0 }), (1, C { re: 1.0, im: 1.0 })]),
                BTreeMap::from([(0, C { re: 1.0, im: -1.0 }), (1, C { re: 3.0, im: 0.0 })]),
            ],
            vec![
                BTreeMap::from([(0, C { re: 4.0, im: 0.0 }), (1, C { re: 1.0, im: 1.0 })]),
                BTreeMap::from([(0, C { re: 2.0, im: -1.0 }), (1, C { re: 3.0, im: 0.0 })]),
            ],
        ];
        let expected = [C { re: 0.5, im: -0.3 }, C { re: 0.2, im: 0.7 }];

        for matrix in matrices {
            let (rhs_re, rhs_im) = rhs_for(&matrix, &expected);
            let mut structured_cache = SolverCache::default();
            let structured = solve_faer_linear_system(
                &matrix, &rhs_re, &rhs_im, 1e-10, false, &mut structured_cache,
            ).unwrap();
            let mut general_cache = SolverCache::default();
            let general = solve_faer_linear_system(
                &matrix, &rhs_re, &rhs_im, 1e-10, true, &mut general_cache,
            ).unwrap();

            assert!(structured.2 < 1e-10, "structured route residual was {:e}", structured.2);
            assert!(general.2 < 1e-10, "general route residual was {:e}", general.2);
            for index in 0..expected.len() {
                assert!((structured.0[index] - expected[index].re).abs() < 1e-9);
                assert!((structured.1[index] - expected[index].im).abs() < 1e-9);
                assert!((general.0[index] - expected[index].re).abs() < 1e-9);
                assert!((general.1[index] - expected[index].im).abs() < 1e-9);
                assert!((structured.0[index] - general.0[index]).abs() < 1e-9);
                assert!((structured.1[index] - general.1[index]).abs() < 1e-9);
            }
        }
    }

    #[test]
    fn matrix_classifier_distinguishes_real_symmetric_complex_symmetric_hermitian_and_general() {
        let real_symmetric = vec![
            BTreeMap::from([(0, C { re: 3.0, im: 0.0 }), (1, C { re: 1.0, im: 0.0 })]),
            BTreeMap::from([(0, C { re: 1.0, im: 0.0 }), (1, C { re: 4.0, im: 0.0 })]),
        ];
        let complex_symmetric = vec![
            BTreeMap::from([(0, C { re: 3.0, im: 1.0 }), (1, C { re: 1.0, im: 2.0 })]),
            BTreeMap::from([(0, C { re: 1.0, im: 2.0 }), (1, C { re: 4.0, im: -1.0 })]),
        ];
        let hermitian = vec![
            BTreeMap::from([(0, C { re: 3.0, im: 0.0 }), (1, C { re: 1.0, im: 2.0 })]),
            BTreeMap::from([(0, C { re: 1.0, im: -2.0 }), (1, C { re: 4.0, im: 0.0 })]),
        ];
        let general = vec![
            BTreeMap::from([(0, C { re: 3.0, im: 0.0 }), (1, C { re: 1.0, im: 2.0 })]),
            BTreeMap::from([(0, C { re: 2.0, im: -1.0 }), (1, C { re: 4.0, im: 0.0 })]),
        ];
        assert_eq!(matrix_structure(&real_symmetric), MatrixStructure::RealSymmetric);
        assert_eq!(matrix_structure(&complex_symmetric), MatrixStructure::ComplexSymmetric);
        assert_eq!(matrix_structure(&hermitian), MatrixStructure::Hermitian);
        assert_eq!(matrix_structure(&general), MatrixStructure::General);
    }

    #[test]
    fn faer_uses_sparse_cholesky_for_real_spd_and_reuses_unchanged_numeric_factor() {
        let matrix = vec![
            BTreeMap::from([(0, C { re: 4.0, im: 0.0 }), (1, C { re: 1.0, im: 0.0 })]),
            BTreeMap::from([(0, C { re: 1.0, im: 0.0 }), (1, C { re: 3.0, im: 0.0 })]),
        ];
        let expected = [C { re: 0.5, im: 0.25 }, C { re: -0.2, im: 0.4 }];
        let mut cache = assert_solution(&matrix, &expected);
        assert_eq!(cache.faer_hermitian.as_ref().unwrap().factorizations, 1);
        let (mut rhs_re, mut rhs_im) = rhs_for(&matrix, &expected);
        rhs_re.iter_mut().for_each(|value| *value *= 2.0);
        rhs_im.iter_mut().for_each(|value| *value *= 2.0);
        let (re, im, residual) = solve_linear_system(
            &matrix, &rhs_re, &rhs_im, 1e-10, "faer", "amd", 1, &mut cache,
        ).unwrap();
        assert!(residual <= 1e-10);
        assert_eq!(cache.faer_hermitian.as_ref().unwrap().factorizations, 1);
        for i in 0..2 {
            assert!((re[i] - 2.0 * expected[i].re).abs() < 1e-9);
            assert!((im[i] - 2.0 * expected[i].im).abs() < 1e-9);
        }
    }

    #[test]
    fn faer_uses_complex_hermitian_cholesky_and_falls_back_for_indefinite_input() {
        let hermitian = vec![
            BTreeMap::from([(0, C { re: 4.0, im: 0.0 }), (1, C { re: 1.0, im: 1.0 })]),
            BTreeMap::from([(0, C { re: 1.0, im: -1.0 }), (1, C { re: 3.0, im: 0.0 })]),
        ];
        let expected = [C { re: 0.5, im: -0.3 }, C { re: 0.2, im: 0.7 }];
        let cache = assert_solution(&hermitian, &expected);
        assert!(cache.faer_hermitian.as_ref().unwrap().factor.is_some());

        let indefinite = vec![
            BTreeMap::from([(0, C { re: 1.0, im: 0.0 })]),
            BTreeMap::from([(1, C { re: -2.0, im: 0.0 })]),
        ];
        let expected = [C { re: 2.0, im: 0.5 }, C { re: -1.0, im: 0.3 }];
        let cache = assert_solution(&indefinite, &expected);
        assert!(cache.faer_hermitian.is_none());

        let positive_diagonal_indefinite = vec![
            BTreeMap::from([(0, C { re: 1.0, im: 0.0 }), (1, C { re: 2.0, im: 0.0 })]),
            BTreeMap::from([(0, C { re: 2.0, im: 0.0 }), (1, C { re: 1.0, im: 0.0 })]),
        ];
        let expected = [C { re: 2.0, im: 0.5 }, C { re: -1.0, im: 0.3 }];
        let cache = assert_solution(&positive_diagonal_indefinite, &expected);
        assert!(cache.faer_hermitian.as_ref().unwrap().factor.is_none());
        assert!(cache.faer.as_ref().unwrap().factor.is_some());
    }
}

#[cfg(all(test, feature = "rivrs-backend"))]
mod floquet_linear_solver_tests {
    use super::*;

    #[test]
    fn small_floquet_couplings_are_not_hidden_by_a_large_material_coefficient() {
        let matrix = vec![
            BTreeMap::from([(0, C { re: 1e12, im: 0.0 })]),
            BTreeMap::from([(1, C { re: 1.0, im: 0.0 }), (2, C { re: 1.0, im: 0.0 })]),
            BTreeMap::from([(1, C { re: 2.0, im: 0.0 }), (2, C { re: 3.0, im: 0.0 })]),
        ];
        let mut cache = SolverCache::default();
        let (re, im, _) = solve_linear_system(
            &matrix,
            &[1e12, 2.0, 5.0],
            &[0.0; 3],
            1e-10,
            "rivrs",
            "amd",
            1,
            &mut cache,
        )
        .unwrap();
        assert_eq!(cache.rivrs.as_ref().unwrap().encoding, RivrsEncoding::General);
        for value in re {
            assert!(
                (value - 1.0).abs() < 1e-10,
                "Incorrect small-row solution: {value}"
            );
        }
        for value in im {
            assert!(value.abs() < 1e-10);
        }
    }

    #[test]
    fn nonsymmetric_floquet_operator_solves_without_changing_backend() {
        let nonsymmetric = vec![
            BTreeMap::from([(0, C { re: 3.0, im: 1.0 }), (1, C { re: 2.0, im: 2.0 })]),
            BTreeMap::from([(0, C { re: 4.0, im: -1.0 }), (1, C { re: 5.0, im: -2.0 })]),
        ];
        let symmetric = vec![
            BTreeMap::from([(0, C { re: 3.0, im: 1.0 }), (1, C { re: 2.0, im: 2.0 })]),
            BTreeMap::from([(0, C { re: 2.0, im: 2.0 }), (1, C { re: 5.0, im: -2.0 })]),
        ];
        let expected = [C { re: 1.0, im: 0.3 }, C { re: -0.2, im: 0.7 }];
        let mut cache = SolverCache::default();
        // Reuse the same pattern across symmetry changes, as in a k sweep.
        for (matrix, encoding) in [
            (&nonsymmetric, RivrsEncoding::General),
            (&symmetric, RivrsEncoding::ComplexSymmetric),
            (&nonsymmetric, RivrsEncoding::General),
        ] {
            let rhs = matrix
                .iter()
                .map(|row| {
                    row.iter().fold(C::default(), |sum, (&column, &value)| {
                        c_add(sum, c_mul(value, expected[column]))
                    })
                })
                .collect::<Vec<_>>();
            let br = rhs.iter().map(|value| value.re).collect::<Vec<_>>();
            let bi = rhs.iter().map(|value| value.im).collect::<Vec<_>>();
            let (re, im, residual) =
                solve_linear_system(matrix, &br, &bi, 1e-10, "rivrs", "amd", 1, &mut cache)
                    .unwrap();
            assert!(residual < 1e-10);
            for i in 0..2 {
                assert!((re[i] - expected[i].re).abs() < 1e-10);
                assert!((im[i] - expected[i].im).abs() < 1e-10);
            }
            assert_eq!(cache.rivrs.as_ref().unwrap().encoding, encoding);
        }
    }

    #[test]
    fn real_symmetric_and_hermitian_encodings_solve_and_reuse_numeric_factors() {
        let systems = [
            (
                vec![
                    BTreeMap::from([(0, C { re: 4.0, im: 0.0 }), (1, C { re: 1.0, im: 0.0 })]),
                    BTreeMap::from([(0, C { re: 1.0, im: 0.0 }), (1, C { re: 3.0, im: 0.0 })]),
                ],
                vec![C { re: 0.5, im: 0.25 }, C { re: -0.2, im: 0.4 }],
                RivrsEncoding::RealSymmetric,
            ),
            (
                vec![
                    BTreeMap::from([(0, C { re: 4.0, im: 0.0 }), (1, C { re: 1.0, im: 1.0 })]),
                    BTreeMap::from([(0, C { re: 1.0, im: -1.0 }), (1, C { re: 3.0, im: 0.0 })]),
                ],
                vec![C { re: 0.5, im: -0.3 }, C { re: 0.2, im: 0.7 }],
                RivrsEncoding::Hermitian,
            ),
        ];
        for (matrix, expected, encoding) in systems {
            let rhs = matrix.iter().map(|row| row.iter().fold(C::default(), |sum, (&j, &a)| {
                c_add(sum, c_mul(a, expected[j]))
            })).collect::<Vec<_>>();
            let rhs_re = rhs.iter().map(|value| value.re).collect::<Vec<_>>();
            let rhs_im = rhs.iter().map(|value| value.im).collect::<Vec<_>>();
            let mut cache = SolverCache::default();
            for scale in [1.0, 2.0] {
                let br = rhs_re.iter().map(|value| scale * value).collect::<Vec<_>>();
                let bi = rhs_im.iter().map(|value| scale * value).collect::<Vec<_>>();
                let (re, im, residual) = solve_linear_system(
                    &matrix, &br, &bi, 1e-10, "rivrs", "amd", 1, &mut cache,
                ).unwrap();
                assert!(residual < 1e-10);
                for i in 0..expected.len() {
                    assert!((re[i] - scale * expected[i].re).abs() < 1e-9);
                    assert!((im[i] - scale * expected[i].im).abs() < 1e-9);
                }
                let cached = cache.rivrs.as_ref().unwrap();
                assert_eq!(cached.encoding, encoding);
                assert_eq!(cached.factorizations, 1);
            }
        }
    }

    #[test]
    fn transient_effective_factor_rebuilds_for_step_constraints_backend_and_ordering() {
        use crate::transient_step::{DerivativeTerm, TimeDerivative, backward_euler_terms};

        let real = |re| C { re, im: 0.0 };
        let mass = vec![
            BTreeMap::from([(0, real(2.0))]),
            BTreeMap::from([(1, real(3.0))]),
        ];
        let spatial = vec![
            BTreeMap::from([(0, real(4.0)), (1, real(-1.0))]),
            BTreeMap::from([(0, real(-1.0)), (1, real(5.0))]),
        ];
        let mut cache = SolverCache::default();
        let solve = |step, load, prescribed, backend, ordering, cache: &mut SolverCache| {
            let (mut matrix, rhs) = backward_euler_terms(
                &[DerivativeTerm { previous: &mass, current: &mass, derivative: TimeDerivative::State }],
                &spatial, &[real(0.0), real(0.0)], &[real(load), real(1.0)], step,
            ).unwrap();
            let mut re_rhs = rhs.iter().map(|value| value.re).collect::<Vec<_>>();
            let mut im_rhs = vec![0.0; 2];
            crate::constraints::apply_essential(&mut matrix, &mut re_rhs, &mut im_rhs, &prescribed).unwrap();
            let (solution, _, residual) = solve_linear_system(
                &matrix, &re_rhs, &im_rhs, 1e-10, backend, ordering, 1, cache,
            ).unwrap();
            assert!(residual < 1e-10);
            solution
        };

        let first = solve(0.25, 1.0, Default::default(), "rivrs", "amd", &mut cache);
        let rhs_only = solve(0.25, 3.0, Default::default(), "rivrs", "amd", &mut cache);
        assert_ne!(first, rhs_only);
        assert_eq!(cache.rivrs.as_ref().unwrap().factorizations, 1);

        let shorter_step = solve(0.125, 1.0, Default::default(), "rivrs", "amd", &mut cache);
        assert_ne!(first, shorter_step);
        assert_eq!(cache.rivrs.as_ref().unwrap().factorizations, 2);

        let reordered = solve(0.125, 1.0, Default::default(), "rivrs", "metis", &mut cache);
        let rivrs = cache.rivrs.as_ref().unwrap();
        assert_eq!(rivrs.ordering, "metis");
        assert_eq!(rivrs.factorizations, 1);
        let before_constraint = rivrs.pattern.clone();
        let prescribed = std::collections::HashMap::from([(0, real(0.75))]);
        let constrained = solve(0.125, 1.0, prescribed, "rivrs", "metis", &mut cache);
        assert!((constrained[0] - 0.75).abs() < 1e-10);
        let rivrs = cache.rivrs.as_ref().unwrap();
        assert_ne!(rivrs.pattern, before_constraint);
        assert_eq!(rivrs.factorizations, 1);

        let other_backend = solve(0.125, 1.0, Default::default(), "faer", "amd", &mut cache);
        assert_eq!(cache.numeric_factorizations(), 2);
        for ((short, metis), faer) in shorter_step.iter().zip(reordered).zip(other_backend) {
            assert!((short - metis).abs() < 1e-10);
            assert!((short - faer).abs() < 1e-10);
        }
    }

    #[test]
    fn optimized_rivrs_routes_match_the_legacy_general_routes_on_each_matrix_class() {
        let matrices = [
            vec![
                BTreeMap::from([(0, C { re: 4.0, im: 0.0 }), (1, C { re: 1.0, im: 0.0 })]),
                BTreeMap::from([(0, C { re: 1.0, im: 0.0 }), (1, C { re: 3.0, im: 0.0 })]),
            ],
            vec![
                BTreeMap::from([(0, C { re: 4.0, im: 1.0 }), (1, C { re: 1.0, im: 2.0 })]),
                BTreeMap::from([(0, C { re: 1.0, im: 2.0 }), (1, C { re: 3.0, im: -1.0 })]),
            ],
            vec![
                BTreeMap::from([(0, C { re: 4.0, im: 0.0 }), (1, C { re: 1.0, im: 1.0 })]),
                BTreeMap::from([(0, C { re: 1.0, im: -1.0 }), (1, C { re: 3.0, im: 0.0 })]),
            ],
            vec![
                BTreeMap::from([(0, C { re: 4.0, im: 0.0 }), (1, C { re: 1.0, im: 1.0 })]),
                BTreeMap::from([(0, C { re: 2.0, im: -1.0 }), (1, C { re: 3.0, im: 0.0 })]),
            ],
        ];
        let expected = [C { re: 0.5, im: -0.3 }, C { re: 0.2, im: 0.7 }];
        for matrix in matrices {
            let rhs = matrix.iter().map(|row| row.iter().fold(C::default(), |sum, (&j, &a)| {
                c_add(sum, c_mul(a, expected[j]))
            })).collect::<Vec<_>>();
            let rhs_re = rhs.iter().map(|value| value.re).collect::<Vec<_>>();
            let rhs_im = rhs.iter().map(|value| value.im).collect::<Vec<_>>();
            let mut optimized_cache = SolverCache::default();
            let optimized_encoding = rivrs_encoding(&matrix, false);
            let optimized = solve_rivrs_with_encoding(
                &matrix, &rhs_re, &rhs_im, 1e-10, "amd", 1,
                optimized_encoding, &mut optimized_cache,
            ).unwrap();
            let mut legacy_cache = SolverCache::default();
            let legacy_encoding = rivrs_encoding(&matrix, true);
            let legacy = solve_rivrs_with_encoding(
                &matrix, &rhs_re, &rhs_im, 1e-10, "amd", 1,
                legacy_encoding, &mut legacy_cache,
            ).unwrap();
            assert!(optimized.2 < 1e-10 && legacy.2 < 1e-10);
            for i in 0..expected.len() {
                assert!((optimized.0[i] - legacy.0[i]).abs() < 1e-9);
                assert!((optimized.1[i] - legacy.1[i]).abs() < 1e-9);
                assert!((optimized.0[i] - expected[i].re).abs() < 1e-9);
                assert!((optimized.1[i] - expected[i].im).abs() < 1e-9);
            }
        }
    }
}

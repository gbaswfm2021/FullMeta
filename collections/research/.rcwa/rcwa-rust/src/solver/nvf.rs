//! Normal-vector factorization with a passive auxiliary-field closure.
use super::{
    li::{invert, Shape},
    Matrix, Result,
};
use faer::{c64, Mat, Side};
use std::f64::consts::PI;

// Coordinates are fractions of a period in the positive quadrant.
// Return Nx² and Nx Ny. The complementary projector is Ny² = 1 - Nx².
fn projector(shape: &Shape, periods: [f64; 2], x: f64, y: f64) -> [f64; 2] {
    let [u, v] = match *shape {
        Shape::Disk(_) => [x * periods[0], y * periods[1]],
        Shape::Rectangle([_, 1.0]) => return [1.0, 0.0],
        Shape::Rectangle([1.0, _]) => return [0.0, 0.0],
        Shape::Rectangle([a, b]) => {
            // Blend side normals by distance to the opposite family of edges.
            // On a vertical face v vanishes and on a horizontal face u vanishes.
            let dx = (x - 0.5 * a).abs() * periods[0];
            let dy = (y - 0.5 * b).abs() * periods[1];
            [dy * (2.0 * PI * x).sin(), dx * (2.0 * PI * y).sin()]
        }
    };
    let d = u * u + v * v;
    if d == 0.0 {
        [0.5, 0.0]
    } else {
        [u * u / d, u * v / d]
    }
}

fn coefficients(shape: &Shape, periods: [f64; 2], nx: usize, ny: usize) -> Vec<[f64; 2]> {
    // Midpoint Fourier integration. Even-even xx uses cos cos, odd-odd xy
    // uses -sin sin. Separate the transforms so cost stays linear in ny.
    let grid = (4 * nx.max(ny)).max(128);
    let angle = |i: usize| PI * (i as f64 + 0.5) / grid as f64;
    let trig: Vec<_> = (0..grid)
        .map(|i| {
            (0..nx.max(ny))
                .map(|h| (angle(i) * h as f64).sin_cos())
                .collect::<Vec<_>>()
        })
        .collect();
    let mut result = vec![[0.0; 2]; nx * ny];
    let weight = 1.0 / (grid * grid) as f64;
    for j in 0..grid {
        let mut row = vec![[0.0; 2]; nx];
        for i in 0..grid {
            let [xx, xy] = projector(shape, periods, angle(i) / (2.0 * PI), angle(j) / (2.0 * PI));
            for (entry, &(s, c)) in row.iter_mut().zip(&trig[i]) {
                entry[0] += xx * c;
                entry[1] -= xy * s;
            }
        }
        for (m, [xx, xy]) in row.into_iter().enumerate() {
            for n in 0..ny {
                let (s, c) = trig[j][n];
                result[m * ny + n][0] += xx * c * weight;
                result[m * ny + n][1] += xy * s * weight;
            }
        }
    }
    result
}

pub(super) fn blocks(
    orders: &[[i32; 2]],
    shape: Shape,
    periods: [f64; 2],
    epsilon: &Matrix,
    inside: c64,
    outside: c64,
) -> Result<([Matrix; 2], Matrix)> {
    let n = orders.len();
    let [nx, ny] = orders[0].map(|m| (1 - 2 * m) as usize);
    let coeff = coefficients(&shape, periods, nx, ny);
    // X is the compression of the binary indicator. The omitted Fourier
    // modes couple through W = sqrt(X-X²), since the indicator squares to itself.
    let contrast = inside - outside;
    let x = Mat::<f64>::from_fn(n, n, |i, j| {
        ((epsilon[(i, j)] - if i == j { outside } else { c64::default() }) / contrast).re
    });
    let eig = x
        .self_adjoint_eigen(Side::Lower)
        .map_err(|e| format!("NVF indicator eigensolve: {e:?}"))?;
    let uw = Mat::<f64>::from_fn(n, n, |i, j| {
        let t = eig.S().column_vector()[j].clamp(0.0, 1.0);
        eig.U()[(i, j)] * (t * (1.0 - t)).sqrt()
    });
    let w = &uw * eig.U().transpose();
    let p = Mat::<f64>::from_fn(2 * n, 2 * n, |i, j| {
        let m = orders[i % n][0] - orders[j % n][0];
        let l = orders[i % n][1] - orders[j % n][1];
        let [xx, xy] = coeff[m.unsigned_abs() as usize * ny + l.unsigned_abs() as usize];
        match (i / n, j / n) {
            (0, 0) => xx,
            (1, 1) => {
                if i == j {
                    1.0 - xx
                } else {
                    -xx
                }
            }
            _ => xy * f64::from(m.signum() * l.signum()),
        }
    });
    // P=[N N^T] is a contraction. Compress the auxiliary channel of the
    // projection [[X,W],[W,I-X]] by P, filling the complement with background.
    // Both material weights remain positive semidefinite. Eliminate the
    // auxiliary field by a Schur complement. For constant normals this gives
    // exactly [1/epsilon]^-1 in the normal direction and [epsilon] tangent.
    let times_p = |a: &Mat<f64>| {
        let top = a * p.submatrix(0, 0, n, 2 * n);
        let bottom = a * p.submatrix(n, 0, n, 2 * n);
        Mat::<f64>::from_fn(2 * n, 2 * n, |i, j| {
            if i < n {
                top[(i, j)]
            } else {
                bottom[(i - n, j)]
            }
        })
    };
    let pxp = &p * times_p(&(Mat::<f64>::identity(n, n) - &x));
    let h = Matrix::from_fn(2 * n, 2 * n, |i, j| {
        let diag = if i == j { outside } else { c64::default() };
        diag + contrast * pxp[(i, j)]
    });
    let wp = times_p(&w);
    let coupling = Matrix::from_fn(2 * n, 2 * n, |i, j| contrast * wp[(i, j)]);
    let d = &coupling * invert(&h)? * coupling.transpose();
    let diagonal =
        |offset| Matrix::from_fn(n, n, |i, j| epsilon[(i, j)] - d[(i + offset, j + offset)]);
    Ok((
        [diagonal(0), diagonal(n)],
        Matrix::from_fn(n, n, |i, j| -d[(i, j + n)]),
    ))
}

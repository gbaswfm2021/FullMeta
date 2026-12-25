//! Li's crossed-grating factorization in Cartesian coordinates (JOSA A 14, 2758).
//! Invert the 1/epsilon Toeplitz matrix on a normal cut FIRST, then expand
//! that matrix along the other direction. Ez is tangential and uses [epsilon].
use super::{finite, Matrix, Result};
use faer::{c64, prelude::Solve};
use std::f64::consts::PI;

fn interval(h: usize, fill: f64) -> f64 {
    if h == 0 {
        return fill;
    }
    if fill == 1.0 {
        return 0.0;
    }
    let x = PI * h as f64;
    (x * fill).sin() / x
}

pub(super) fn stripe(n: usize, inside: c64, outside: c64, fill: f64) -> Matrix {
    let coeff: Vec<_> = (0..n)
        .map(|h| (inside - outside) * interval(h, fill))
        .collect();
    Matrix::from_fn(n, n, |i, j| {
        let c = coeff[i.abs_diff(j)];
        if i == j {
            c + outside
        } else {
            c
        }
    })
}

pub(super) fn invert(a: &Matrix) -> Result<Matrix> {
    let inv = a
        .partial_piv_lu()
        .solve(Matrix::identity(a.nrows(), a.nrows()));
    finite(&inv, "Li Fourier matrix inversion")?;
    Ok(inv)
}

pub(super) enum Shape {
    Rectangle([f64; 2]),
    Disk([f64; 2]), // radius divided by period in each direction
}

pub(super) fn transverse(
    orders: &[[i32; 2]],
    inside: c64,
    outside: c64,
    shape: Shape,
) -> Result<[Matrix; 2]> {
    let axis = |d: usize| -> Result<Matrix> {
        let other = 1 - d;
        let offset = -orders[0][d];
        let size = (2 * offset + 1) as usize;
        let harmonics = (1 - 2 * orders[0][other]) as usize;
        let mut blocks = vec![Matrix::zeros(size, size); harmonics];
        let mut add_cut = |fill: f64, weight: &dyn Fn(usize) -> f64| -> Result<()> {
            let mut delta = invert(&stripe(size, inside.inv(), outside.inv(), fill))?;
            for i in 0..size {
                delta[(i, i)] -= outside;
            }
            for (h, block) in blocks.iter_mut().enumerate() {
                let w = weight(h);
                for j in 0..size {
                    for i in 0..size {
                        block[(i, j)] += delta[(i, j)] * w;
                    }
                }
            }
            Ok(())
        };
        match shape {
            Shape::Rectangle(fill) => add_cut(fill[d], &|h| interval(h, fill[other]))?,
            Shape::Disk(r) => {
                // Integrate the even chord profile with y/Py = ry sin(t).
                // Composite 8-point Gauss-Legendre quadrature on the positive half.
                const QUAD: [(f64, f64); 4] = [
                    (0.1834346424956498, 0.3626837833783620),
                    (0.5255324099163290, 0.3137066458778873),
                    (0.7966664774136267, 0.2223810344533745),
                    (0.9602898564975363, 0.1012285362903763),
                ];
                let panels = 8 + (size + harmonics) / 2;
                let half = PI / (4.0 * panels as f64);
                for panel in 0..panels {
                    for (node, weight) in QUAD {
                        for sign in [-1.0, 1.0] {
                            let t = (2.0 * panel as f64 + 1.0 + sign * node) * half;
                            let y = r[other] * t.sin();
                            let w = 2.0 * half * weight * r[other] * t.cos();
                            add_cut(2.0 * r[d] * t.cos(), &|h| {
                                w * (2.0 * PI * h as f64 * y).cos()
                            })?;
                        }
                    }
                }
            }
        }
        Ok(Matrix::from_fn(orders.len(), orders.len(), |i, j| {
            let h = orders[i][other].abs_diff(orders[j][other]) as usize;
            let value = blocks[h][(
                (orders[i][d] + offset) as usize,
                (orders[j][d] + offset) as usize,
            )];
            if i == j {
                outside + value
            } else {
                value
            }
        }))
    };
    Ok([axis(0)?, axis(1)?])
}

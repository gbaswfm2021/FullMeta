//! Mirror sectors for centered, axis-aligned layers under normal incidence.
//! E and (Hy,-Hx) have identical parities. For x incidence Ex is even in
//! both coordinates and Ey odd in both. Exchange x/y for y incidence.
use super::{c64, Matrix};

#[derive(Default)]
pub(super) struct Basis(Vec<Vec<(usize, f64)>>);

impl Basis {
    pub(super) fn new(orders: &[[i32; 2]], axis: usize) -> Self {
        let mut sectors = vec![];
        let [mx, my] = orders[0].map(|v| -v);
        for component in 0..2 {
            let odd = component != axis;
            for x in i32::from(odd)..=mx {
                for y in i32::from(odd)..=my {
                    let mut orbit = vec![];
                    for u in [x, -x].into_iter().take(if x == 0 { 1 } else { 2 }) {
                        for v in [y, -y].into_iter().take(if y == 0 { 1 } else { 2 }) {
                            let i = component * orders.len()
                                + ((u + mx) * (2 * my + 1) + v + my) as usize;
                            orbit.push((i, if odd && u * v < 0 { -1.0 } else { 1.0 }));
                        }
                    }
                    sectors.push(orbit);
                }
            }
        }
        Self(sectors)
    }

    // An invariant operator maps a sector into itself. It suffices to
    // retain the positive-quadrant row and sum signed column images.
    pub(super) fn reduce(&self, a: Matrix) -> Matrix {
        if self.0.is_empty() {
            return a;
        }
        Matrix::from_fn(self.0.len(), self.0.len(), |i, j| {
            let row = self.0[i][0].0;
            self.0[j].iter().map(|&(k, s)| a[(row, k)] * s).sum::<c64>()
        })
    }

    pub(super) fn restrict<T: Copy>(&self, v: Vec<T>) -> Vec<T> {
        if self.0.is_empty() {
            return v;
        }
        self.0.iter().map(|orbit| v[orbit[0].0]).collect()
    }

    pub(super) fn inputs(&self, a: &Matrix) -> Matrix {
        if self.0.is_empty() {
            return a.clone();
        }
        Matrix::from_fn(self.0.len(), a.ncols(), |i, j| a[(self.0[i][0].0, j)])
    }

    pub(super) fn accumulate(&self, a: &Matrix, full: &mut Matrix) {
        if self.0.is_empty() {
            *full = a.clone();
            return;
        }
        for (i, orbit) in self.0.iter().enumerate() {
            for &(k, s) in orbit {
                for j in 0..a.ncols() {
                    full[(k, j)] += a[(i, j)] * s;
                }
            }
        }
    }
}

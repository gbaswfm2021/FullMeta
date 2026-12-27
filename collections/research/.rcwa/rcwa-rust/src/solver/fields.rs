//! Fields inside the stack: the modal amplitudes of every layer, turned into E(x, z) on a grid, and the power
//! flowing through each layer boundary (absorption per layer).
//!
//! In every region (half-space or layer) the tangential harmonics at depth z' below its top are
//!     F(z') = W (X(z') c+ + X(d - z') c-),   G(z') = V (X(z') c+ - X(d - z') c-),   X(s) = exp(-q k0 s),
//! with c+ the forward amplitudes at the top and c- the backward amplitudes at the bottom. Both exponentials stay
//! at or below one, so evanescent modes cannot overflow.
use super::{Matrix, Result, I};
use faer::c64;
use serde::{Deserialize, Serialize};
use std::f64::consts::TAU;

pub(super) const MAX_POINTS: usize = 160_000;

/// A field monitor: an x-z plane over one period (at y = yUm in a 2D-periodic cell).
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct FieldRequest {
    pub wavelength_um: f64,
    pub x_points: usize,
    pub z_points: usize,
    pub z_start_um: f64,
    pub z_end_um: f64,
    #[serde(default)]
    pub y_um: f64,
}

impl FieldRequest {
    pub(super) fn validate(&self) -> Result<()> {
        super::positive(self.wavelength_um, "Field map wavelength")?;
        if !(2..=401).contains(&self.x_points) || !(2..=801).contains(&self.z_points)
            || self.x_points * self.z_points > MAX_POINTS
        {
            return Err(format!(
                "Use 2 to 401 x points and 2 to 801 z points, at most {MAX_POINTS} in all."
            ));
        }
        if !(self.z_start_um.is_finite() && self.z_end_um.is_finite() && self.z_start_um < self.z_end_um) {
            return Err("The field map needs a finite z range with start below end.".into());
        }
        if !self.y_um.is_finite() {
            return Err("The field map y position must be finite.".into());
        }
        Ok(())
    }

    pub(super) fn z(&self) -> Vec<f64> {
        let step = (self.z_end_um - self.z_start_um) / (self.z_points - 1) as f64;
        (0..self.z_points).map(|k| self.z_start_um + step * k as f64).collect()
    }

    /// One period, centred on the pattern (ridges and inclusions are centred at x = 0).
    pub(super) fn x(&self, period: f64) -> Vec<f64> {
        let step = period / (self.x_points - 1) as f64;
        (0..self.x_points).map(|k| -0.5 * period + step * k as f64).collect()
    }
}

/// How the normal field Ez follows from the tangential fields in a region.
pub(super) enum Normal {
    /// 1D TE: no Ez.
    None,
    /// A homogeneous region with this permittivity.
    Uniform(c64),
    /// A patterned region: the inverse of its permittivity convolution matrix.
    Pattern(Matrix),
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Kind {
    /// 1D TE: F = Ey.
    Te,
    /// 1D TM: F = Hy (normalized), Ex = -i G.
    Tm,
    /// 2D: F = (Ex, Ey), G = (Hy, -Hx).
    Vector,
}

pub(super) struct Slab {
    pub top: f64,
    pub thickness: f64,
    pub w: Matrix,
    pub v: Matrix,
    pub q: Vec<c64>,
    /// Forward amplitudes at the top, one column per incident polarization.
    pub plus: Matrix,
    /// Backward amplitudes at the bottom.
    pub minus: Matrix,
    pub normal: Normal,
}

/// One layer's modes with the amplitudes that the incident wave excites in them.
pub(super) struct Amplitudes {
    pub w: Matrix,
    pub v: Matrix,
    pub q: Vec<c64>,
    /// Forward amplitudes at the top, one column per incident polarization.
    pub plus: Matrix,
    /// Backward amplitudes at the bottom.
    pub minus: Matrix,
}

impl Amplitudes {
    pub(super) fn slab(self, top: f64, thickness: f64, normal: Normal) -> Slab {
        let Self { w, v, q, plus, minus } = self;
        Slab { top, thickness, w, v, q, plus, minus, normal }
    }
}

/// The incident half-space from `top` (<= 0) to the stack: `incident` arrives at z = 0, `reflected` leaves it.
pub(super) fn incident_slab(top: f64, v: Matrix, q: Vec<c64>, k0: f64, incident: &Matrix, reflected: Matrix, normal: Normal) -> Slab {
    let thickness = -top;
    // Only nonzero (propagating) incident amplitudes are carried back to the top: |exp(q k0 d)| = 1 for them.
    let plus = Matrix::from_fn(incident.nrows(), incident.ncols(), |i, j| {
        let value = incident[(i, j)];
        if value == c64::new(0.0, 0.0) { value } else { value * (q[i] * k0 * thickness).exp() }
    });
    let n = q.len();
    Slab { top, thickness, w: Matrix::identity(n, n), v, q, plus, minus: reflected, normal }
}

pub(super) fn exit_slab(top: f64, bottom: f64, v: Matrix, q: Vec<c64>, transmitted: Matrix, normal: Normal) -> Slab {
    let n = q.len();
    let minus = Matrix::zeros(n, transmitted.ncols());
    Slab { top, thickness: (bottom - top).max(0.0), w: Matrix::identity(n, n), v, q, plus: transmitted, minus, normal }
}

impl Slab {
    /// Tangential harmonics (F, G) at depth `depth` below the top, for one polarization column.
    fn tangential(&self, depth: f64, column: usize, k0: f64) -> (Matrix, Matrix) {
        let n = self.q.len();
        let down = Matrix::from_fn(n, 1, |j, _| (-self.q[j] * k0 * depth).exp() * self.plus[(j, column)]);
        let up = Matrix::from_fn(n, 1, |j, _| {
            (-self.q[j] * k0 * (self.thickness - depth)).exp() * self.minus[(j, column)]
        });
        let (sum, difference) = (&down + &up, &down - &up);
        (&self.w * &sum, &self.v * &difference)
    }
}

/// Net downward power through a plane, per unit incident power. `phase` is -i in 1D (G = i x admittance x E)
/// and 1 in 2D (G is the magnetic field itself).
pub(super) fn flux(f: &Matrix, g: &Matrix, phase: c64, incident_flux: f64) -> Vec<f64> {
    (0..f.ncols())
        .map(|c| {
            (0..f.nrows())
                .map(|i| (f[(i, c)].conj() * phase * g[(i, c)]).re)
                .sum::<f64>()
                / incident_flux
        })
        .collect()
}

/// Absorption of each layer group from the flux into its top: the first is 1 - R, the last below is T.
pub(super) fn absorption(reflectance: f64, inner: &[f64], transmittance: f64) -> Vec<f64> {
    let mut fluxes = Vec::with_capacity(inner.len() + 2);
    fluxes.push(1.0 - reflectance);
    fluxes.extend_from_slice(inner);
    fluxes.push(transmittance);
    fluxes.windows(2).map(|pair| pair[0] - pair[1]).collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FieldComponent {
    name: &'static str,
    real: Vec<f32>,
    imag: Vec<f32>,
}

/// One polarization: |E|^2 / |E_incident|^2 and the complex E components (single precision), row-major with z
/// rows and x columns.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FieldGrid {
    intensity: Vec<f64>,
    components: Vec<FieldComponent>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FieldMap {
    pub wavelength_um: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub y_um: Option<f64>,
    pub x_um: Vec<f64>,
    pub z_um: Vec<f64>,
    /// z of the boundaries between the named layers, from the top of the stack to its bottom.
    pub interfaces_um: Vec<f64>,
    pub te: Option<FieldGrid>,
    pub tm: Option<FieldGrid>,
}

pub(super) struct Basis<'a> {
    pub kx: &'a [f64],
    pub ky: &'a [f64],
    pub kind: Kind,
    /// Multiplies every E component so that the incident |E| is one (1D TM carries Hy = 1, so |E| = 1/n).
    pub scale: f64,
}

impl Basis<'_> {
    fn electric(&self, slab: &Slab, f: &Matrix, g: &Matrix) -> Vec<Vec<c64>> {
        let count = self.kx.len();
        let normal = |source: Vec<c64>| -> Vec<c64> {
            match &slab.normal {
                Normal::None => vec![c64::new(0.0, 0.0); count],
                Normal::Uniform(epsilon) => source.iter().map(|value| -*value / *epsilon).collect(),
                Normal::Pattern(inverse) => {
                    let column = Matrix::from_fn(count, 1, |i, _| source[i]);
                    let product = inverse * &column;
                    (0..count).map(|i| -product[(i, 0)]).collect()
                }
            }
        };
        match self.kind {
            Kind::Te => vec![(0..count).map(|i| f[(i, 0)]).collect()],
            Kind::Tm => {
                let ex = (0..count).map(|i| -I * g[(i, 0)]).collect();
                let ez = normal((0..count).map(|i| f[(i, 0)] * self.kx[i]).collect());
                vec![ex, ez]
            }
            Kind::Vector => {
                let ex = (0..count).map(|i| f[(i, 0)]).collect();
                let ey = (0..count).map(|i| f[(i + count, 0)]).collect();
                let ez = normal(
                    (0..count)
                        .map(|i| g[(i, 0)] * self.kx[i] + g[(i + count, 0)] * self.ky[i])
                        .collect(),
                );
                vec![ex, ey, ez]
            }
        }
    }
}

/// E on the monitor grid for one polarization column. `slabs` run from the incident half-space to the exit one.
pub(super) fn grid(
    request: &FieldRequest,
    period_x: f64,
    wavelength: f64,
    basis: &Basis,
    slabs: &[Slab],
    column: usize,
) -> FieldGrid {
    let k0 = TAU / wavelength;
    let xs = request.x(period_x);
    let zs = request.z();
    let count = basis.kx.len();
    let phases: Vec<Vec<c64>> = xs
        .iter()
        .map(|&x| {
            (0..count)
                .map(|m| (-I * (k0 * (basis.kx[m] * x + basis.ky[m] * request.y_um))).exp())
                .collect()
        })
        .collect();
    let names: &[&'static str] = match basis.kind {
        Kind::Te => &["Ey"],
        Kind::Tm => &["Ex", "Ez"],
        Kind::Vector => &["Ex", "Ey", "Ez"],
    };
    let size = xs.len() * zs.len();
    let mut components: Vec<FieldComponent> = names
        .iter()
        .map(|&name| FieldComponent { name, real: Vec::with_capacity(size), imag: Vec::with_capacity(size) })
        .collect();
    let mut intensity = vec![0.0; size];
    for (row, &z) in zs.iter().enumerate() {
        // The region holding z: the last one whose top is at or above it (an interface belongs to the lower one).
        let slab = slabs.iter().rev().find(|slab| slab.top <= z).unwrap_or(&slabs[0]);
        let depth = (z - slab.top).clamp(0.0, slab.thickness);
        let (f, g) = slab.tangential(depth, column, k0);
        let harmonics = basis.electric(slab, &f, &g);
        for (component, values) in components.iter_mut().zip(&harmonics) {
            for (col, phase) in phases.iter().enumerate() {
                let field: c64 = values.iter().zip(phase).map(|(a, b)| *a * *b).sum::<c64>() * basis.scale;
                component.real.push(field.re as f32);
                component.imag.push(field.im as f32);
                intensity[row * xs.len() + col] += field.norm_sqr();
            }
        }
    }
    FieldGrid { intensity, components }
}

#[cfg(test)]
pub(super) fn intensity_at(grid: &FieldGrid, index: usize) -> f64 {
    grid.intensity[index]
}

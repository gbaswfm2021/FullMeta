mod parity;
use super::li;
use super::{
    diag, fields, finite, homogeneous_root, modal_root, positive, wdl, Convolution, CustomLayer,
    Efficiencies, FieldRequest, Matrix, OrderDirection, OrderDirections, Polarization, Result,
    Sample, Setup, Spectrum, I,
};
use faer::{c64, prelude::Solve, Mat};
use parity::Basis;
use std::f64::consts::{PI, TAU};

pub(super) const MAX_HARMONICS: usize = 625;
const MAX_LAYERS: usize = 32;
const CUTOFF: f64 = 1e-12;

enum Dielectric {
    Uniform(c64),
    Pattern {
        epsilon: Matrix,
        inverse: Matrix,
        transverse: Option<[Matrix; 2]>,
        cross: Option<Matrix>,
    },
}

struct Layer {
    thickness: f64,
    dielectric: Dielectric,
}

fn sinc_pi(x: f64) -> f64 {
    if x == 0.0 {
        1.0
    } else if x.fract() == 0.0 {
        0.0
    } else {
        (PI * x).sin() / (PI * x)
    }
}

fn disk_overlap(radius: f64, periods: [f64; 2], m: i32, n: i32) -> f64 {
    let rx = radius / periods[0];
    let ry = radius / periods[1];
    let argument = TAU * (f64::from(m) * rx).hypot(f64::from(n) * ry);
    let area_fraction = PI * rx * ry;
    // Integral of a centered disk over one cell. The zero harmonic is its area fraction.
    if argument <= f64::EPSILON {
        area_fraction
    } else {
        area_fraction * (2.0 * libm::j1(argument) / argument)
    }
}

fn patterned_dielectric(
    orders: &[[i32; 2]],
    inside: c64,
    background: c64,
    shape: li::Shape,
    periods: [f64; 2],
    method: Convolution,
    coefficient: impl Fn(i32, i32) -> f64,
) -> Result<Dielectric> {
    let n = orders.len();
    let contrast = inside - background;
    let epsilon = Mat::from_fn(n, n, |i, j| {
        let [mi, ni] = orders[i];
        let [mj, nj] = orders[j];
        (if i == j {
            background
        } else {
            c64::new(0.0, 0.0)
        }) + contrast * coefficient(mi - mj, ni - nj)
    });
    let inverse = epsilon.partial_piv_lu().solve(Mat::identity(n, n));
    finite(&inverse, "Permittivity matrix inversion")?;
    let (transverse, cross) = match method {
        Convolution::Nvf => {
            let (diagonal, xy) =
                super::nvf::blocks(orders, shape, periods, &epsilon, inside, background)?;
            (Some(diagonal), Some(xy))
        }
        Convolution::Li => (
            Some(li::transverse(orders, inside, background, shape)?),
            None,
        ),
        _ => (None, None),
    };
    Ok(Dielectric::Pattern {
        epsilon,
        inverse,
        transverse,
        cross,
    })
}

fn permittivity(n: f64, k: f64) -> Result<c64> {
    positive(n, "Refractive index")?;
    if !k.is_finite() || k < 0.0 {
        return Err("The extinction coefficient must be finite and nonnegative.".into());
    }
    let index = c64::new(n, -k);
    Ok(index * index)
}

fn make_layer(
    layer: &CustomLayer,
    orders: &[[i32; 2]],
    periods: [f64; 2],
    method: Convolution,
) -> Result<Layer> {
    let (thickness, dielectric) = match *layer {
        CustomLayer::Uniform {
            thickness_um,
            refractive_index_real: n,
            refractive_index_imag: k,
        } => (thickness_um, Dielectric::Uniform(permittivity(n, k)?)),
        CustomLayer::Rectangular2d {
            thickness_um,
            ridge_index,
            ridge_extinction,
            groove_index,
            groove_extinction,
            fill_x,
            fill_y,
        } => {
            if ![fill_x, fill_y]
                .into_iter()
                .all(|fill| (0.0..=1.0).contains(&fill))
            {
                return Err("Pillar fill fractions must be between 0 and 1.".into());
            }
            let ridge = permittivity(ridge_index, ridge_extinction)?;
            let background = permittivity(groove_index, groove_extinction)?;
            let dielectric = if fill_x == 0.0 || fill_y == 0.0 || ridge == background {
                Dielectric::Uniform(background)
            } else if fill_x == 1.0 && fill_y == 1.0 {
                Dielectric::Uniform(ridge)
            } else {
                let shape = li::Shape::Rectangle([fill_x, fill_y]);
                patterned_dielectric(orders, ridge, background, shape, periods, method, |m, n| {
                    fill_x
                        * fill_y
                        * sinc_pi(f64::from(m) * fill_x)
                        * sinc_pi(f64::from(n) * fill_y)
                })?
            };
            (thickness_um, dielectric)
        }
        CustomLayer::Circular2d {
            thickness_um,
            ridge_index,
            ridge_extinction,
            groove_index,
            groove_extinction,
            radius_um,
        } => {
            if !(0.0..=0.5 * periods[0].min(periods[1])).contains(&radius_um) {
                return Err(
                    "The circle radius must be between zero and half the smaller lattice period."
                        .into(),
                );
            }
            let inside = permittivity(ridge_index, ridge_extinction)?;
            let background = permittivity(groove_index, groove_extinction)?;
            let dielectric = if radius_um == 0.0 || inside == background {
                Dielectric::Uniform(background)
            } else {
                let shape = li::Shape::Disk(periods.map(|period| radius_um / period));
                patterned_dielectric(
                    orders,
                    inside,
                    background,
                    shape,
                    periods,
                    method,
                    |m, n| disk_overlap(radius_um, periods, m, n),
                )?
            };
            (thickness_um, dielectric)
        }
        _ => return Err(
            "Use uniform films, rectangular regions or circular regions in a 2D-periodic stack."
                .into(),
        ),
    };
    positive(thickness, "Layer thickness")?;
    Ok(Layer {
        thickness,
        dielectric,
    })
}

fn uniform_modes(epsilon: c64, k: &[[f64; 2]]) -> Result<(Matrix, Vec<c64>)> {
    let n = k.len();
    let q: Vec<_> = k
        .iter()
        .map(|[x, y]| homogeneous_root(epsilon, x * x + y * y))
        .collect();
    if q.iter().any(|value| value.norm() <= CUTOFF) {
        return Err("A homogeneous diffraction order is at cutoff. Move the wavelength slightly away from cutoff.".into());
    }
    let admittance = Matrix::from_fn(2 * n, 2 * n, |i, j| {
        let order = i % n;
        if order != j % n {
            return c64::new(0.0, 0.0);
        }
        let beta = -I * q[order];
        let [x, y] = k[order];
        let transverse = [x, y];
        let diagonal = if i / n == j / n {
            beta
        } else {
            c64::new(0.0, 0.0)
        };
        diagonal + c64::new(transverse[i / n] * transverse[j / n], 0.0) / beta
    });
    let q = q.iter().copied().chain(q.iter().copied()).collect();
    Ok((admittance, q))
}

fn layer_modes(layer: &Layer, k: &[[f64; 2]], basis: &Basis) -> Result<(Matrix, Matrix, Vec<c64>)> {
    let n = k.len();
    let (epsilon, inverse, transverse, cross) = match &layer.dielectric {
        Dielectric::Uniform(epsilon) => {
            let (v, q) = uniform_modes(*epsilon, k)?;
            let q = basis.restrict(q);
            return Ok((Matrix::identity(q.len(), q.len()), basis.reduce(v), q));
        }
        Dielectric::Pattern {
            epsilon,
            inverse,
            transverse,
            cross,
        } => (epsilon, inverse, transverse, cross),
    };

    // Dimensionless Maxwell blocks for E = (Ex, Ey), U = (Hy, -Hx).
    // beta E = P U, beta U = Q E. The z dependence is exp(-i k0 beta z).
    let p = Mat::from_fn(2 * n, 2 * n, |i, j| {
        c64::new(if i == j { 1.0 } else { 0.0 }, 0.0)
            - inverse[(i % n, j % n)] * (k[i % n][i / n] * k[j % n][j / n])
    });
    let q_block = Mat::from_fn(2 * n, 2 * n, |i, j| {
        let same_component = i / n == j / n;
        let order = i % n;
        let [x, y] = k[order];
        let coupling = if order != j % n {
            0.0
        } else {
            match (i / n, j / n) {
                (0, 0) => -y * y,
                (1, 1) => -x * x,
                _ => x * y,
            }
        };
        (if same_component {
            let block = transverse.as_ref().map_or(epsilon, |blocks| &blocks[i / n]);
            block[(order, j % n)]
        } else {
            cross.as_ref().map_or(c64::default(), |xy| {
                if i < n {
                    xy[(order, j % n)]
                } else {
                    xy[(j % n, order)]
                }
            })
        }) + coupling
    });
    let p = basis.reduce(p);
    let q_block = basis.reduce(q_block);
    let size = p.nrows();
    let eigen = (&p * &q_block)
        .eigen()
        .map_err(|err| format!("Vector eigensolve failed: {err:?}"))?;
    let w = eigen.U().to_owned();
    let q: Vec<_> = (0..size)
        .map(|i| modal_root(-eigen.S().column_vector()[i]))
        .collect();
    if q.iter().any(|value| value.norm() <= CUTOFF) {
        return Err(
            "A vector layer mode is at cutoff. Move the wavelength slightly away from cutoff."
                .into(),
        );
    }
    let v = &q_block * &w;
    let v = Matrix::from_fn(size, size, |i, j| v[(i, j)] / (-I * q[j]));
    Ok((w, v, q))
}

fn field_efficiencies(
    r: &Matrix,
    t: &Matrix,
    column: usize,
    selected: usize,
    setup: &Setup,
    directions: &OrderDirections,
    inner_fluxes: &[Vec<f64>],
    layered: bool,
) -> Result<Efficiencies> {
    let count = directions.reflected.len();
    let incident_flux = setup.incident_index * setup.incidence_angle_deg.to_radians().cos();
    positive(incident_flux, "Incident flux")?;
    let powers = |field: &Matrix, orders: &[OrderDirection], index: f64| {
        let open: Vec<_> = orders
            .iter()
            .map(|order| order.state == super::OrderState::Propagating)
            .collect();
        let values: Vec<_> = orders
            .iter()
            .enumerate()
            .map(|(i, order)| {
                if !open[i] {
                    return [0.0, 0.0];
                }
                let azimuth = order
                    .azimuth_deg
                    .unwrap_or(setup.azimuth_angle_deg)
                    .to_radians();
                let (sin, cos) = azimuth.sin_cos();
                let ex = field[(i, column)];
                let ey = field[(i + count, column)];
                let es = -ex * sin + ey * cos;
                let ep_tangent = ex * cos + ey * sin;
                let kz = order.kz_over_k0[0].abs();
                // The tangential p component is smaller than the full p field by |cos(theta)|.
                [
                    es.norm_sqr() * kz / incident_flux,
                    ep_tangent.norm_sqr() * index.powi(2) / (kz * incident_flux),
                ]
            })
            .collect();
        let total = values.iter().map(|[s, p]| s + p).collect::<Vec<_>>();
        (open, total, values)
    };
    let (reflected_propagating, reflected, reflected_sp) =
        powers(r, &directions.reflected, setup.incident_index);
    let (transmitted_propagating, transmitted, transmitted_sp) =
        powers(t, &directions.transmitted, setup.exit_index);
    let reflectance: f64 = reflected.iter().sum();
    let transmittance: f64 = transmitted.iter().sum();
    let power_balance = reflectance + transmittance;
    if !power_balance.is_finite() {
        return Err("Vector diffraction efficiency is nonfinite.".into());
    }
    let fields = |matrix: &Matrix| {
        (0..count)
            .map(|i| {
                let ex = matrix[(i, column)];
                let ey = matrix[(i + count, column)];
                [[ex.re, ex.im], [ey.re, ey.im]]
            })
            .collect()
    };
    let inner: Vec<f64> = inner_fluxes.iter().map(|fluxes| fluxes[column]).collect();
    Ok(Efficiencies {
        layer_absorption: if layered {
            fields::absorption(reflectance, &inner, transmittance)
        } else {
            Vec::new()
        },
        reflectance,
        transmittance,
        power_balance,
        selected_transmittance: transmitted[selected],
        reflected,
        transmitted,
        reflected_propagating,
        transmitted_propagating,
        reflected_amplitudes: vec![],
        transmitted_amplitudes: vec![],
        reflected_electric_xy: fields(r),
        transmitted_electric_xy: fields(t),
        reflected_sp,
        transmitted_sp,
    })
}

fn solve_sample(
    s: &Setup,
    field_reference: super::FieldReference,
    layers: &[Layer],
    orders: &[[i32; 2]],
    selected: usize,
    wavelength: f64,
    monitor: Option<&FieldRequest>,
) -> Result<(Sample, Option<fields::FieldMap>)> {
    let count = orders.len();
    let n = 2 * count;
    let theta = s.incidence_angle_deg.to_radians();
    let (sphi, cphi) = s.azimuth_angle_deg.to_radians().sin_cos();
    let transverse = s.incident_index * theta.sin();
    let k: Vec<_> = orders
        .iter()
        .map(|&[m, n]| {
            [
                transverse * cphi - f64::from(m) * wavelength / s.period_um,
                transverse * sphi - f64::from(n) * wavelength / field_reference.period_y_um,
            ]
        })
        .collect();
    let (on, q_in) = uniform_modes(c64::new(s.incident_index.powi(2), 0.0), &k)?;
    let (out, q_out) = uniform_modes(c64::new(s.exit_index.powi(2), 0.0), &k)?;
    let mut inputs = Matrix::zeros(n, 2);
    let zero = count / 2;
    inputs[(zero, 0)] = c64::new(-sphi, 0.0);
    inputs[(zero + count, 0)] = c64::new(cphi, 0.0);
    inputs[(zero, 1)] = c64::new(theta.cos() * cphi, 0.0);
    inputs[(zero + count, 1)] = c64::new(theta.cos() * sphi, 0.0);
    // All current geometry primitives share both mirror planes. A field map keeps every order.
    let Propagated { r, t, interfaces, layers: amplitudes } = if theta == 0.0 && count >= 25 && monitor.is_none() {
        let mut total = Propagated {
            r: Matrix::zeros(n, 2),
            t: Matrix::zeros(n, 2),
            interfaces: (1..layers.len()).map(|_| [Matrix::zeros(n, 2), Matrix::zeros(n, 2)]).collect(),
            layers: Vec::new(),
        };
        for axis in 0..2 {
            let basis = Basis::new(orders, axis);
            let sector = propagate(
                layers,
                &k,
                wavelength,
                &basis,
                basis.reduce(on.clone()),
                basis.reduce(out.clone()),
                basis.inputs(&inputs),
                false,
            )?;
            basis.accumulate(&sector.r, &mut total.r);
            basis.accumulate(&sector.t, &mut total.t);
            for (part, full) in sector.interfaces.iter().zip(&mut total.interfaces) {
                for (part, full) in part.iter().zip(full) {
                    basis.accumulate(part, full);
                }
            }
        }
        total
    } else {
        propagate(
            layers, &k, wavelength, &Basis::default(), on.clone(), out.clone(), inputs.clone(), monitor.is_some(),
        )?
    };
    let incident_flux = s.incident_index * theta.cos();
    let inner: Vec<_> = interfaces
        .iter()
        .map(|[f, g]| fields::flux(f, g, c64::new(1.0, 0.0), incident_flux))
        .collect();
    let directions = OrderDirections::new(k.iter().copied(), s.incident_index, s.exit_index);
    let efficiencies = |column| {
        field_efficiencies(&r, &t, column, selected, s, &directions, &inner, !layers.is_empty())
    };
    let te = (!matches!(s.polarization, Polarization::TM))
        .then(|| efficiencies(0))
        .transpose()?;
    let tm = (!matches!(s.polarization, Polarization::TE))
        .then(|| efficiencies(1))
        .transpose()?;
    let field_map = monitor.map(|request| {
        let uniform = |index: f64| fields::Normal::Uniform(c64::new(index * index, 0.0));
        let mut slabs = vec![fields::incident_slab(
            request.z_start_um.min(0.0),
            on,
            q_in,
            TAU / wavelength,
            &inputs,
            r.clone(),
            uniform(s.incident_index),
        )];
        let mut interfaces_um = vec![0.0];
        let mut top = 0.0;
        for (layer, amplitudes) in layers.iter().zip(amplitudes) {
            let normal = match &layer.dielectric {
                Dielectric::Uniform(epsilon) => fields::Normal::Uniform(*epsilon),
                Dielectric::Pattern { inverse, .. } => fields::Normal::Pattern(inverse.clone()),
            };
            slabs.push(amplitudes.slab(top, layer.thickness, normal));
            top += layer.thickness;
            interfaces_um.push(top);
        }
        slabs.push(fields::exit_slab(top, request.z_end_um, out, q_out, t.clone(), uniform(s.exit_index)));
        let kx: Vec<_> = k.iter().map(|value| value[0]).collect();
        let ky: Vec<_> = k.iter().map(|value| value[1]).collect();
        let basis = fields::Basis { kx: &kx, ky: &ky, kind: fields::Kind::Vector, scale: 1.0 };
        let grid = |column| fields::grid(request, s.period_um, wavelength, &basis, &slabs, column);
        fields::FieldMap {
            wavelength_um: wavelength,
            y_um: Some(request.y_um),
            x_um: request.x(s.period_um),
            z_um: request.z(),
            interfaces_um,
            te: te.as_ref().map(|_| grid(0)),
            tm: tm.as_ref().map(|_| grid(1)),
        }
    });
    Ok((Sample {
        wavelength_um: wavelength,
        te,
        tm,
        pdl_db: None,
        order_directions: directions,
        field_reference: Some(field_reference),
        phase_reference: None,
    }, field_map))
}

struct Propagated {
    r: Matrix,
    t: Matrix,
    /// Tangential E and H harmonics at the top of every layer but the first, one column per input.
    interfaces: Vec<[Matrix; 2]>,
    /// Modes and amplitudes of every layer, kept only for a field map.
    layers: Vec<fields::Amplitudes>,
}

#[allow(clippy::too_many_arguments)]
fn propagate(
    layers: &[Layer],
    k: &[[f64; 2]],
    wavelength: f64,
    basis: &Basis,
    on: Matrix,
    out: Matrix,
    inputs: Matrix,
    keep: bool,
) -> Result<Propagated> {
    let n = inputs.nrows();
    let identity = Matrix::identity(n, n);
    let mut f = identity.clone();
    let mut g = out.clone();
    let mut forward_steps = Vec::with_capacity(layers.len());
    let mut kept = Vec::new();
    // f and g at the top of every layer but the first, from the bottom up.
    let mut boundaries = Vec::with_capacity(layers.len().saturating_sub(1));
    for (index, layer) in layers.iter().enumerate().rev() {
        let (w, v, q) =
            layer_modes(layer, k, basis).map_err(|err| format!("Layer {}: {err}", index + 1))?;
        let x: Vec<_> = q
            .iter()
            .map(|value| (-value * (TAU * layer.thickness / wavelength)).exp())
            .collect();
        let u = w.partial_piv_lu().solve(&f);
        let h = v.partial_piv_lu().solve(&g);
        let a = Mat::from_fn(n, n, |i, j| (u[(i, j)] + h[(i, j)]) * 0.5);
        let b = Mat::from_fn(n, n, |i, j| (u[(i, j)] - h[(i, j)]) * 0.5);
        let forward = a.partial_piv_lu().solve(diag(&x));
        finite(&forward, "Vector layer transmission")?;
        let product = &b * &forward;
        let feedback = Mat::from_fn(n, n, |i, j| x[i] * product[(i, j)]);
        f = &w * (&identity + &feedback);
        g = &v * (&identity - &feedback);
        if index > 0 {
            boundaries.push((f.clone(), g.clone()));
        }
        forward_steps.push(forward);
        if keep {
            kept.push((w, v, q, b));
        }
    }
    let boundary = g + &on * &f;
    let incident = &on * &inputs;
    let rhs = Mat::from_fn(n, 2, |i, j| incident[(i, j)] * 2.0);
    let mut t = boundary.partial_piv_lu().solve(rhs);
    let r = &f * &t - &inputs;
    let mut interfaces = Vec::with_capacity(boundaries.len());
    let mut amplitudes = Vec::with_capacity(kept.len());
    for forward in forward_steps.iter().rev() {
        let below = forward * &t;
        if let Some((w, v, q, b)) = kept.pop() {
            amplitudes.push(fields::Amplitudes { w, v, q, minus: &b * &below, plus: t });
        }
        t = below;
        if let Some((f, g)) = boundaries.pop() {
            interfaces.push([f * &t, g * &t]);
        }
    }
    finite(&r, "Vector reflection")?;
    finite(&t, "Vector transmission")?;
    Ok(Propagated { r, t, interfaces, layers: amplitudes })
}

pub(super) fn solve(
    s: &Setup,
    period_y: f64,
    definitions: &[CustomLayer],
    wavelengths: &[f64],
    monitor: Option<&FieldRequest>,
) -> Result<Spectrum> {
    positive(period_y, "Y period")?;
    if !s.azimuth_angle_deg.is_finite() {
        return Err("Azimuth must be finite.".into());
    }
    if matches!(s.convolution, Convolution::MatlabLegacy) {
        return Err("A 2D-periodic stack requires full, li or nvf convolution.".into());
    }
    let m = s.fourier_order;
    let n = s.fourier_order_y;
    if n > 100
        || (2 * m + 1) * (2 * n + 1) > MAX_HARMONICS
        || s.transmitted_order_y.unsigned_abs() as usize > n
    {
        return Err(format!("Use at most {MAX_HARMONICS} Fourier harmonics and select a diffraction order within the x/y truncation."));
    }
    if definitions.len() > MAX_LAYERS {
        return Err(format!(
            "Use at most {MAX_LAYERS} layers in a 2D-periodic stack."
        ));
    }
    let (m, n) = (m as i32, n as i32);
    let order_pairs: Vec<_> = (-m..=m)
        .flat_map(|m| (-n..=n).map(move |n| [m, n]))
        .collect();
    let selected = order_pairs
        .iter()
        .position(|&order| order == [s.transmitted_order, s.transmitted_order_y])
        .ok_or("The selected vector diffraction order is outside the truncation.")?;
    let layers: Vec<_> = definitions
        .iter()
        .map(|definition| {
            make_layer(
                definition,
                &order_pairs,
                [s.period_um, period_y],
                s.convolution,
            )
        })
        .collect::<Result<_>>()?;
    if monitor.is_some() {
        super::check_monitor_memory(layers.len(), 2 * order_pairs.len())?;
    }
    let field_reference = super::FieldReference {
        incident_index: s.incident_index,
        exit_index: s.exit_index,
        incident_angle_deg: s.incidence_angle_deg,
        incident_azimuth_deg: s.azimuth_angle_deg,
        period_x_um: s.period_um,
        period_y_um: period_y,
        exit_z_um: layers.iter().map(|layer| layer.thickness).sum(),
    };
    let mut field_map = None;
    let samples: Vec<_> = wavelengths
        .iter()
        .map(|&wavelength| {
            let (sample, map) = solve_sample(
                s,
                field_reference,
                &layers,
                &order_pairs,
                selected,
                wavelength,
                monitor,
            )
            .map_err(|err| format!("Vector RCWA at {wavelength:.9} um: {err}"))?;
            field_map = map;
            Ok(sample)
        })
        .collect::<Result<_>>()?;
    Ok(Spectrum {
        format: "fullmeta-rcwa-spectrum/1",
        orders: vec![],
        order_pairs,
        transmitted_order: s.transmitted_order,
        transmitted_order_y: Some(s.transmitted_order_y),
        layer_count: layers.len(),
        convolution: s.convolution,
        wdl_te_db: wdl(&samples, |sample| sample.te.as_ref()),
        wdl_tm_db: wdl(&samples, |sample| sample.tm.as_ref()),
        parameter_sweep: None,
        convergence: None,
        absorption_layers: (1..=layers.len()).map(|i| format!("Layer {i}")).collect(),
        field_map,
        samples,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const WAVELENGTH: f64 = 0.53;

    fn setup() -> Setup {
        Setup {
            wavelength_start_um: WAVELENGTH,
            wavelength_end_um: WAVELENGTH,
            wavelength_step_um: 0.01,
            period_um: 0.8,
            fourier_order: 2,
            fourier_order_y: 2,
            incidence_angle_deg: 13.0,
            azimuth_angle_deg: 31.0,
            polarization: Polarization::Both,
            incident_index: 1.0,
            exit_index: 1.45,
            transmitted_order: 0,
            transmitted_order_y: 0,
            convolution: Convolution::Full,
        }
    }

    fn near(a: f64, b: f64) {
        assert!((a - b).abs() < 1e-8, "expected {b}, got {a}");
    }

    const PILLAR_HEIGHT: f64 = 0.25;
    const N_PILLAR: f64 = 2.1;
    const FILL_X: f64 = 0.5;

    fn pillar(fill_y: f64) -> CustomLayer {
        CustomLayer::Rectangular2d {
            thickness_um: PILLAR_HEIGHT,
            ridge_index: N_PILLAR,
            ridge_extinction: 0.0,
            groove_index: 1.0,
            groove_extinction: 0.0,
            fill_x: FILL_X,
            fill_y,
        }
    }

    #[test]
    fn oblique_interface_matches_fresnel() {
        let input = setup();
        let output = solve(&input, 0.7, &[], &[WAVELENGTH], None).unwrap();
        let plane = &output.samples[0];
        let theta = input.incidence_angle_deg.to_radians();
        let n = input.exit_index;
        let cos_in = theta.cos();
        let cos_out = (1.0 - (theta.sin() / n).powi(2)).sqrt();
        let rs = (cos_in - n * cos_out) / (cos_in + n * cos_out);
        let rp = (n * cos_in - cos_out) / (n * cos_in + cos_out);
        near(plane.te.as_ref().unwrap().reflectance, rs * rs);
        near(plane.tm.as_ref().unwrap().reflectance, rp * rp);
    }

    #[test]
    fn dielectric_pillar_diffracts_into_y_and_conserves_power() {
        let output = solve(&setup(), 0.7, &[pillar(0.4)], &[WAVELENGTH], None).unwrap();
        let i = output
            .order_pairs
            .iter()
            .position(|&key| key == [0, 1])
            .unwrap();
        let sample = &output.samples[0];
        for pol in [sample.te.as_ref().unwrap(), sample.tm.as_ref().unwrap()] {
            assert!(pol.transmitted[i] > 0.01);
            near(pol.power_balance, 1.0);
        }
    }

    #[test]
    fn circular_holes_open_first_orders_below_the_square_period() {
        let mut input = setup();
        input.period_um = 0.7;
        input.exit_index = 1.0;
        input.incidence_angle_deg = 0.0;
        input.azimuth_angle_deg = 0.0;
        let membrane = CustomLayer::Circular2d {
            thickness_um: 0.3,
            ridge_index: 1.0,
            ridge_extinction: 0.0,
            groove_index: 2.0,
            groove_extinction: 0.0,
            radius_um: 0.18,
        };
        let output = solve(&input, 0.7, &[membrane], &[0.65, 0.7, 0.75], None).unwrap();
        let order = |key| {
            output
                .order_pairs
                .iter()
                .position(|&pair| pair == key)
                .unwrap()
        };
        let (x, y) = (order([1, 0]), order([0, 1]));
        let te = output.samples[0].te.as_ref().unwrap();
        let tm = output.samples[0].tm.as_ref().unwrap();
        assert!(te.transmitted_propagating[x] && te.transmitted[x] > 1e-4);
        near(te.transmitted[x], tm.transmitted[y]);
        near(te.reflected[x], tm.reflected[y]);
        near(te.power_balance, 1.0);
        near(tm.power_balance, 1.0);
        let grazing = &output.samples[1];
        for pol in [grazing.te.as_ref().unwrap(), grazing.tm.as_ref().unwrap()] {
            assert!(!pol.transmitted_propagating[x]);
            assert_eq!(pol.transmitted[x], 0.0);
            assert_eq!(pol.reflected[x], 0.0);
            assert!((pol.power_balance - 1.0).abs() < 1e-6);
        }
        let at_cutoff = &grazing.order_directions.transmitted[x];
        assert_eq!(at_cutoff.state, super::super::OrderState::Grazing);
        assert_eq!(at_cutoff.kz_over_k0, [0.0, 0.0]);
        assert_eq!(at_cutoff.polar_angle_deg, Some(90.0));
        let above = output.samples[2].te.as_ref().unwrap();
        assert!(!above.transmitted_propagating[x]);
        assert_eq!(above.transmitted[x], 0.0);
        let direction = &output.samples[0].order_directions.transmitted[x];
        near(
            direction.polar_angle_deg.unwrap(),
            (0.65_f64 / 0.7).asin().to_degrees(),
        );
        let direction = &output.samples[2].order_directions.transmitted[x];
        assert!(direction.polar_angle_deg.is_none() && direction.kz_over_k0[1] < 0.0);
        near(te.transmitted[x], te.transmitted_sp[x].iter().sum());
        near(above.power_balance, 1.0);
    }

    #[test]
    fn disk_transform_has_expected_dc_and_square_symmetry() {
        let periods = [0.7, 0.7];
        let radius = 0.18;
        near(
            disk_overlap(radius, periods, 0, 0),
            PI * (radius / periods[0]).powi(2),
        );
        near(
            disk_overlap(radius, periods, 1, 2),
            disk_overlap(radius, periods, -2, 1),
        );
    }

    #[test]
    fn lossy_pattern_absorbs_incident_power() {
        let membrane = CustomLayer::Circular2d {
            thickness_um: 0.3,
            ridge_index: 1.0,
            ridge_extinction: 0.0,
            groove_index: 2.0,
            groove_extinction: 0.04,
            radius_um: 0.18,
        };
        let output = solve(&setup(), 0.7, &[membrane], &[WAVELENGTH], None).unwrap();
        let sample = &output.samples[0];
        for pol in [sample.te.as_ref().unwrap(), sample.tm.as_ref().unwrap()] {
            assert!(
                (0.0..0.99).contains(&pol.power_balance),
                "{}",
                pol.power_balance
            );
        }
    }

    #[test]
    fn stripe_limit_matches_both_scalar_polarizations() {
        let mut input = setup();
        input.azimuth_angle_deg = 0.0;
        input.fourier_order_y = 0;
        let vector = solve(&input, 0.7, &[pillar(1.0)], &[WAVELENGTH], None).unwrap();
        let scalar = [CustomLayer::Rectangular {
            thickness_um: PILLAR_HEIGHT,
            ridge_index: N_PILLAR,
            ridge_extinction: 0.0,
            groove_index: 1.0,
            groove_extinction: 0.0,
            fill: FILL_X,
        }];
        let (layers, groups) = super::super::make_custom_layers(&input, &scalar).unwrap();
        let kx: Vec<_> = (-2..=2)
            .map(|m| {
                input.incidence_angle_deg.to_radians().sin()
                    - f64::from(m) * WAVELENGTH / input.period_um
            })
            .collect();
        let sample = &vector.samples[0];
        for (tm, result) in [(false, &sample.te), (true, &sample.tm)] {
            let (one, _) = super::super::solve_polarization(
                &input,
                &layers,
                &groups,
                WAVELENGTH,
                &kx,
                &sample.order_directions,
                tm,
                None,
            )
            .unwrap();
            let two = result.as_ref().unwrap();
            for (&a, &b) in one
                .transmitted
                .iter()
                .zip(&two.transmitted)
                .chain(one.reflected.iter().zip(&two.reflected))
            {
                near(a, b);
            }
        }
    }
}

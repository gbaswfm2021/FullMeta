use super::{solve, vector::MAX_HARMONICS, Efficiencies, OrderState, Project, Result, Spectrum};
use serde::{Deserialize, Serialize};

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Configuration {
    wavelength_um: f64,
    target_order: [i32; 2],
    truncations: Vec<[usize; 2]>,
    #[serde(default)]
    auto_stop: bool,
    tolerance_percentage_points: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Comparison {
    wavelength_um: f64,
    target_order: [i32; 2],
    tolerance_percentage_points: f64,
    reflection_state: OrderState,
    transmission_state: OrderState,
    cases: Vec<Case>,
    status: &'static str,
    worst_span_percentage_points: Option<f64>,
    stopped_early: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    truncation: [usize; 2],
    harmonics: usize,
    te: Option<Efficiency>,
    tm: Option<Efficiency>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Efficiency {
    reflection: f64,
    transmission: f64,
    total_r: f64,
    total_t: f64,
}

// Use the full range, so two small steps in the same direction add up.
fn assess(cases: &[Case], open: bool, tolerance: f64) -> (&'static str, Option<f64>) {
    if !open {
        return ("noPropagatingOrder", None);
    }
    if cases.len() < 3 {
        return ("insufficient", None);
    }
    let window = &cases[cases.len() - 3..];
    let mut worst = 0.0_f64;
    for tm in [false, true] {
        let mut low = [f64::INFINITY; 4];
        let mut high = [f64::NEG_INFINITY; 4];
        for case in window {
            let Some(p) = (if tm { &case.tm } else { &case.te }) else {
                continue;
            };
            if p.total_r + p.total_t > 1.0 + 1e-7 {
                return ("nonPassive", None);
            }
            for (j, x) in [p.reflection, p.transmission, p.total_r, p.total_t]
                .into_iter()
                .enumerate()
            {
                low[j] = low[j].min(x);
                high[j] = high[j].max(x);
                worst = worst.max(100.0 * (high[j] - low[j]));
            }
        }
    }
    (
        if worst <= tolerance {
            "converged"
        } else {
            "unconverged"
        },
        Some(worst),
    )
}

pub(crate) fn run(mut project: Project, config: Configuration) -> Result<Spectrum> {
    super::positive(config.wavelength_um, "Convergence wavelength")?;
    super::positive(config.tolerance_percentage_points, "Convergence tolerance")?;
    if !(2..=16).contains(&config.truncations.len()) || config.tolerance_percentage_points > 100.0 {
        return Err(
            "Use 2 to 16 truncations and a tolerance in (0, 100] percentage points.".into(),
        );
    }
    let vector = matches!(&project.model.structure, super::Structure::Vector(..));
    let [m, n] = config.target_order;
    let mut previous: Option<[usize; 2]> = None;
    for &[mx, my] in &config.truncations {
        if mx > 100 || my > 100 || (!vector && (my != 0 || n != 0)) {
            return Err("Use truncations from 0 to 100. A 1D study has no y order.".into());
        }
        if vector && (2 * mx + 1) * (2 * my + 1) > MAX_HARMONICS {
            return Err(format!(
                "Truncation ({mx}, {my}) exceeds {MAX_HARMONICS} harmonics."
            ));
        }
        if (m.unsigned_abs() as usize) > mx || (n.unsigned_abs() as usize) > my {
            return Err("Every truncation must retain the target diffraction order.".into());
        }
        if previous.is_some_and(|[x, y]| mx < x || my < y || [mx, my] == [x, y]) {
            return Err("Increase at least one truncation order per row and keep the other unchanged or higher.".into());
        }
        previous = Some([mx, my]);
    }
    let setup = &mut project.model.setup;
    setup.wavelength_start_um = config.wavelength_um;
    setup.wavelength_end_um = config.wavelength_um;
    setup.wavelength_step_um = config.wavelength_um;
    setup.transmitted_order = m;
    setup.transmitted_order_y = n;

    let count = config.truncations.len();
    if config.auto_stop && count < 3 {
        return Err("Auto stop needs at least three truncations.".into());
    }
    let mut verdict = ("insufficient", None);
    let mut cases = Vec::with_capacity(config.truncations.len());
    let mut last = None;
    for [mx, my] in config.truncations {
        project.model.setup.fourier_order = mx;
        project.model.setup.fourier_order_y = my;
        let spectrum =
            solve(&project).map_err(|error| format!("Truncation ({mx}, {my}): {error}"))?;
        let (order_index, harmonics) = if vector {
            (
                spectrum
                    .order_pairs
                    .iter()
                    .position(|order| *order == [m, n]),
                spectrum.order_pairs.len(),
            )
        } else {
            (
                spectrum.orders.iter().position(|order| *order == m),
                spectrum.orders.len(),
            )
        };
        let i = order_index.ok_or("Missing target diffraction order.")?;
        let sample = &spectrum.samples[0];
        let efficiency = |mode: &Efficiencies| Efficiency {
            reflection: mode.reflected[i],
            transmission: mode.transmitted[i],
            total_r: mode.reflectance,
            total_t: mode.transmittance,
        };
        cases.push(Case {
            truncation: [mx, my],
            harmonics,
            te: sample.te.as_ref().map(efficiency),
            tm: sample.tm.as_ref().map(efficiency),
        });
        let d = &sample.order_directions;
        let open = d.reflected[i].state == OrderState::Propagating
            || d.transmitted[i].state == OrderState::Propagating;
        verdict = assess(&cases, open, config.tolerance_percentage_points);
        last = Some((spectrum, i));
        if config.auto_stop && verdict.0 == "converged" {
            break;
        }
    }
    let (mut spectrum, i) = last.ok_or("No convergence cases were solved.")?;
    let directions = &spectrum.samples[0].order_directions;
    spectrum.convergence = Some(Comparison {
        wavelength_um: config.wavelength_um,
        target_order: config.target_order,
        tolerance_percentage_points: config.tolerance_percentage_points,
        reflection_state: directions.reflected[i].state,
        transmission_state: directions.transmitted[i].state,
        status: verdict.0,
        worst_span_percentage_points: verdict.1,
        stopped_early: cases.len() < count,
        cases,
    });
    Ok(spectrum)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn three_case_range_checks_totals_and_passivity() {
        let mut rows: Vec<_> = (1..=3)
            .map(|m| Case {
                truncation: [m, 0],
                harmonics: 2 * m + 1,
                te: None,
                tm: Some(Efficiency {
                    reflection: 0.05,
                    transmission: 0.25,
                    total_r: 0.1,
                    total_t: 0.5 + 0.0008 * m as f64,
                }),
            })
            .collect();
        assert_eq!(assess(&rows[..2], true, 0.1).0, "insufficient");
        let (status, span) = assess(&rows, true, 0.1);
        assert_eq!(status, "unconverged");
        assert!((span.unwrap() - 0.16).abs() < 1e-10);
        rows[2].tm.as_mut().unwrap().total_t = 0.95;
        assert_eq!(assess(&rows, true, 100.0).0, "nonPassive");
    }
}

use super::{solve, vector::MAX_HARMONICS, Efficiencies, OrderState, Project, Result, Spectrum};
use serde::{Deserialize, Serialize};

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Configuration {
    wavelength_um: f64,
    target_order: [i32; 2],
    truncations: Vec<[usize; 2]>,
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
struct Efficiency {
    reflection: f64,
    transmission: f64,
}

pub(crate) fn run(mut project: Project, config: Configuration) -> Result<Spectrum> {
    super::positive(config.wavelength_um, "Convergence wavelength")?;
    super::positive(config.tolerance_percentage_points, "Convergence tolerance")?;
    if !(2..=8).contains(&config.truncations.len()) || config.tolerance_percentage_points > 100.0 {
        return Err("Use 2 to 8 truncations and a tolerance in (0, 100] percentage points.".into());
    }
    let vector = matches!(&project.model.structure, super::Structure::Vector(..));
    let [m, n] = config.target_order;
    let mut previous: Option<[usize; 2]> = None;
    for &[mx, my] in &config.truncations {
        if mx > 100 || my > 100 || (!vector && (my != 0 || n != 0)) {
            return Err("Use truncations from 0 to 100. A 1D study has no y order.".into());
        }
        if vector && (2 * mx + 1) * (2 * my + 1) > MAX_HARMONICS {
            return Err(format!("Truncation ({mx}, {my}) exceeds {MAX_HARMONICS} harmonics."));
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

    let mut cases = Vec::with_capacity(config.truncations.len());
    let mut last = None;
    for [mx, my] in config.truncations {
        project.model.setup.fourier_order = mx;
        project.model.setup.fourier_order_y = my;
        let spectrum = solve(&project).map_err(|error| format!("Truncation ({mx}, {my}): {error}"))?;
        let (order_index, harmonics) = if vector {
            (spectrum.order_pairs.iter().position(|order| *order == [m, n]), spectrum.order_pairs.len())
        } else {
            (spectrum.orders.iter().position(|order| *order == m), spectrum.orders.len())
        };
        let i = order_index.ok_or("Missing target diffraction order.")?;
        let sample = &spectrum.samples[0];
        let efficiency = |mode: &Efficiencies| Efficiency {
            reflection: mode.reflected[i],
            transmission: mode.transmitted[i],
        };
        cases.push(Case {
            truncation: [mx, my],
            harmonics,
            te: sample.te.as_ref().map(efficiency),
            tm: sample.tm.as_ref().map(efficiency),
        });
        last = Some((spectrum, i));
    }
    let (mut spectrum, i) = last.ok_or("No convergence cases were solved.")?;
    let directions = &spectrum.samples[0].order_directions;
    spectrum.convergence = Some(Comparison {
        wavelength_um: config.wavelength_um,
        target_order: config.target_order,
        tolerance_percentage_points: config.tolerance_percentage_points,
        reflection_state: directions.reflected[i].state,
        transmission_state: directions.transmitted[i].state,
        cases,
    });
    Ok(spectrum)
}

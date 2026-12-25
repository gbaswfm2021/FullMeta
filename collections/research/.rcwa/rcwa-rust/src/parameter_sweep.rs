use crate::solver::{solve, GridAxis, ParameterAxis, Spectrum, MAX_SAMPLES};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;

fn no_column_input(request: &Value) -> Option<Value> {
    let mut reference = request.clone();
    let model = reference.get_mut("model")?.as_object_mut()?;
    let patterns: Vec<String> = model
        .get("customGeometry")?
        .get("layers")?
        .as_array()?
        .iter()
        .filter(|layer| matches!(layer.get("type").and_then(Value::as_str), Some("rectangular" | "rectangular2d" | "circular2d" | "tapered")))
        .map(|layer| layer.get("id")?.as_str().map(str::to_owned))
        .collect::<Option<_>>()?;
    if patterns.is_empty() {
        return None;
    }
    let mut assigned = HashSet::new();
    if let Some(materials) = model.get_mut("materialLibrary").and_then(Value::as_array_mut) {
        for material in materials {
            let Some(regions) = material.get_mut("regions").and_then(Value::as_array_mut) else { continue };
            for id in &patterns {
                let groove_region = format!("layer/{id}/groove");
                let bulk_region = format!("layer/{id}/bulk");
                if regions.iter().any(|region| region.as_str() == Some(&groove_region)) {
                    if !regions.iter().any(|region| region.as_str() == Some(&bulk_region)) {
                        regions.push(json!(bulk_region));
                    }
                    assigned.insert(id.clone());
                }
            }
        }
    }
    let layers = model.get_mut("customGeometry")?.get_mut("layers")?.as_array_mut()?;
    for layer in layers {
        let kind = layer.get("type").and_then(Value::as_str)?;
        if !matches!(kind, "rectangular" | "rectangular2d" | "circular2d" | "tapered") { continue; }
        let id = layer.get("id")?.as_str()?.to_owned();
        let thickness = layer.get("thicknessUm")?.clone();
        let mut uniform = json!({ "id": id.clone(), "name": "No-column background", "type": "uniform", "thicknessUm": thickness });
        if !assigned.contains(&id) {
            let background = layer.get("grooveIndex")?.clone();
            let extinction = layer.get("grooveExtinction").cloned().unwrap_or(json!(0));
            uniform["refractiveIndexReal"] = background;
            uniform["refractiveIndexImag"] = extinction;
        }
        *layer = uniform;
    }
    Some(reference)
}

pub(crate) fn attach_no_column_reference(
    request: &Value,
    spectrum: &mut Spectrum,
) -> Result<(), Box<dyn std::error::Error>> {
    let Some(reference_input) = no_column_input(request) else {
        return Ok(());
    };
    let reference_project = crate::numerical_project(reference_input)?;
    let reference = solve(&reference_project)?;
    spectrum.attach_phase_reference(reference)?;
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Range {
    symbol: String,
    start: f64,
    stop: f64,
    points: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Sweep {
    symbol: String,
    start: f64,
    stop: f64,
    points: usize,
    wavelength_um: Option<f64>,
    #[serde(default)]
    wavelength_sweep: bool,
    second_parameter: Option<Range>,
}

fn sweep_values(start: f64, stop: f64, points: usize) -> Result<Vec<f64>, Box<dyn std::error::Error>> {
    if !(2..=MAX_SAMPLES).contains(&points) || !start.is_finite() || !stop.is_finite() || start == stop {
        return Err(format!(
            "Provide distinct finite sweep endpoints and 2 to {MAX_SAMPLES} points."
        )
        .into());
    }
    let values: Vec<_> = (0..points)
        .map(|i| match i {
            0 => start,
            i if i == points - 1 => stop,
            i => {
                let fraction = i as f64 / (points - 1) as f64;
                start * (1.0 - fraction) + stop * fraction
            }
        })
        .collect();
    let ascending = stop > start;
    if values.iter().any(|value| !value.is_finite())
        || values.windows(2).any(|pair| {
            if ascending {
                pair[0] >= pair[1]
            } else {
                pair[0] <= pair[1]
            }
        })
    {
        return Err(
            "The sweep range cannot represent the requested number of distinct values.".into(),
        );
    }
    Ok(values)
}

fn axis(range: &Range, parameters: &[Value]) -> Result<(usize, GridAxis), Box<dyn std::error::Error>> {
    let values = sweep_values(range.start, range.stop, range.points)?;
    let (index, parameter) = parameters
        .iter()
        .enumerate()
        .find(|(_, parameter)| {
            parameter.get("symbol").and_then(Value::as_str) == Some(range.symbol.as_str())
        })
        .ok_or_else(|| format!("Parameter '{}' is missing from Definitions.", range.symbol))?;
    let unit = parameter
        .get("unit")
        .and_then(Value::as_str)
        .ok_or("The sweep parameter needs a unit.")?
        .to_owned();
    Ok((index, GridAxis { symbol: range.symbol.clone(), unit, values }))
}

fn solve_case(input: &Value) -> Result<Spectrum, Box<dyn std::error::Error>> {
    let project = crate::numerical_project(input.clone())?;
    let mut spectrum = solve(&project)?;
    attach_no_column_reference(input, &mut spectrum)?;
    Ok(spectrum)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AngleSweep {
    start_deg: f64,
    stop_deg: f64,
    points: usize,
    wavelength_um: f64,
}

pub fn run_angle(request: &Value, configuration: &Value) -> Result<Spectrum, Box<dyn std::error::Error>> {
    let sweep: AngleSweep = serde_json::from_value(configuration.clone())?;
    let valid_angle = |angle| -90.0 < angle && angle < 90.0;
    if !valid_angle(sweep.start_deg) || !valid_angle(sweep.stop_deg) {
        return Err("Incidence angles must be strictly between -90 and 90 degrees.".into());
    }
    if !sweep.wavelength_um.is_finite() || sweep.wavelength_um <= 0.0 {
        return Err("Choose a positive wavelength for the incidence angle sweep.".into());
    }
    let values = sweep_values(sweep.start_deg, sweep.stop_deg, sweep.points)?;
    let mut input = request.clone();
    let model = input.get_mut("model").and_then(Value::as_object_mut).ok_or("Missing RCWA model.")?;
    let (excitation, study) = if model.contains_key("customGeometry") {
        ("excitation", "customStudy")
    } else if model.contains_key("setup") {
        ("setup", "setup")
    } else {
        ("excitation", "study")
    };
    let settings = model.get_mut(study).and_then(Value::as_object_mut).ok_or("Missing RCWA study settings.")?;
    for key in ["wavelengthStartUm", "wavelengthEndUm"] {
        settings.insert(key.into(), json!(sweep.wavelength_um));
    }
    settings.insert("wavelengthStepUm".into(), json!(1.0));
    if !model.get(excitation).is_some_and(Value::is_object) {
        return Err("Missing RCWA illumination settings.".into());
    }
    let mut cases = values.iter().map(|&angle| {
        input["model"][excitation]["incidenceAngleDeg"] = json!(angle);
        solve_case(&input).map_err(|error| format!("Incidence angle {angle} deg: {error}"))
    });
    let mut spectrum = cases.next().ok_or("No incidence angles to solve.")??;
    for case in cases {
        spectrum.append_parameter_case(case?)?;
    }
    Ok(spectrum.with_parameter_axis(ParameterAxis {
        symbol: "Incidence angle".into(),
        unit: "deg".into(),
        wavelength_um: Some(sweep.wavelength_um),
        wavelengths_um: None,
        second_axis: None,
        values,
    }))
}

pub fn run(request: &Value, configuration: &Value) -> Result<Spectrum, Box<dyn std::error::Error>> {
    let sweep: Sweep = serde_json::from_value(configuration.clone())?;
    let model = request
        .get("model")
        .and_then(Value::as_object)
        .ok_or("Missing RCWA model.")?;
    let parameters = model
        .get("parameters")
        .and_then(Value::as_array)
        .ok_or("Add a parameter in Definitions before running a parameter sweep.")?;
    let primary = Range { symbol: sweep.symbol, start: sweep.start, stop: sweep.stop, points: sweep.points };
    let (index, first) = axis(&primary, parameters)?;
    let second = sweep.second_parameter.as_ref().map(|range| axis(range, parameters)).transpose()?;
    if let Some((other_index, other)) = &second {
        if *other_index == index {
            return Err("Choose two different parameters for a two-parameter sweep.".into());
        }
        if sweep.wavelength_sweep {
            return Err("A two-parameter sweep requires a fixed wavelength.".into());
        }
        if first.values.len() > MAX_SAMPLES / other.values.len() {
            return Err(format!("The parameter grid exceeds {MAX_SAMPLES} total samples.").into());
        }
    }
    let section = if model.contains_key("customGeometry") {
        "customStudy"
    } else if model.contains_key("setup") {
        "setup"
    } else {
        "study"
    };
    if !model.get(section).is_some_and(Value::is_object) {
        return Err("Missing RCWA study settings.".into());
    }
    let ([start_um, end_um, step_um], wavelengths_um) = match (
        sweep.wavelength_sweep,
        sweep.wavelength_um,
    ) {
        (false, Some(wavelength)) if wavelength.is_finite() && wavelength > 0.0 => {
            ([wavelength, wavelength, 1.0], None)
        }
        (true, None) => {
            let (range, wavelengths) =
                crate::numerical_project(request.clone())?.study_wavelengths()?;
            if wavelengths.len() < 2 {
                return Err(
                    "Set at least two wavelengths in Study to use its wavelength range.".into(),
                );
            }
            if sweep.points > MAX_SAMPLES / wavelengths.len() {
                return Err(format!(
                    "{} parameter points × {} wavelengths exceeds {MAX_SAMPLES} total samples. Reduce the number of points or increase the wavelength step.",
                    sweep.points, wavelengths.len()
                ).into());
            }
            (range, Some(wavelengths))
        }
        _ => {
            return Err(
                "Choose a positive fixed wavelength or use the wavelength range from Study.".into(),
            )
        }
    };

    let mut cases = first.values.iter().flat_map(|value| {
        let other_values = second.as_ref().into_iter()
            .flat_map(|(other_index, other)| other.values.iter().map(move |other_value| Some((*other_index, other_value))));
        let single_case = second.is_none().then_some(None).into_iter();
        other_values.chain(single_case).map(move |other| (value, other))
    }).map(|(value, other)| {
        let mut input = request.clone();
        input["model"]["parameters"][index]["expression"] = json!(value.to_string());
        let mut point = format!("{} = {value} {}", first.symbol, first.unit);
        if let Some((other_index, other_value)) = other {
            input["model"]["parameters"][other_index]["expression"] = json!(other_value.to_string());
            let other = &second.as_ref().expect("second axis exists").1;
            point.push_str(&format!(", {} = {other_value} {}", other.symbol, other.unit));
        }
        let study = &mut input["model"][section];
        study["wavelengthStartUm"] = json!(start_um);
        study["wavelengthEndUm"] = json!(end_um);
        study["wavelengthStepUm"] = json!(step_um);
        solve_case(&input).map_err(|error| format!("{point}: {error}"))
    });
    let mut spectrum = cases
        .next()
        .ok_or("The parameter sweep has no samples.")??;
    for case in cases {
        spectrum.append_parameter_case(case?)?;
    }
    Ok(spectrum.with_parameter_axis(ParameterAxis {
        symbol: first.symbol,
        unit: first.unit,
        wavelength_um: sweep.wavelength_um,
        wavelengths_um,
        second_axis: second.map(|(_, axis)| axis),
        values: first.values,
    }))
}

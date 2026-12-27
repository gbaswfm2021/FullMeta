use crate::materials::PresetMaterialRegions;
use faer::{c64, prelude::Solve, Mat, Side};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::f64::consts::{PI, TAU};

pub(crate) mod convergence;
mod fields;
mod li;
mod nvf;
#[cfg(test)]
mod metal_tests;
mod vector;

pub(crate) use fields::FieldRequest;

type Matrix = Mat<c64>;
type Result<T> = std::result::Result<T, String>;
const I: c64 = c64::new(0.0, 1.0);
const MAX_SLICES: usize = 4096;
pub(crate) const MAX_SAMPLES: usize = 2000;

#[derive(Deserialize)]
pub struct Project {
    #[serde(skip)]
    pub(crate) dispersion: Option<crate::dispersion::Dispersion>,
    application: String,
    format: String,
    model: Model,
}

impl Project {
    pub(crate) fn study_wavelengths(&self) -> Result<([f64; 3], Vec<f64>)> {
        let setup = &self.model.setup;
        let range = [
            setup.wavelength_start_um,
            setup.wavelength_end_um,
            setup.wavelength_step_um,
        ];
        Ok((range, setup.wavelengths()?))
    }
}

#[derive(Deserialize)]
#[serde(try_from = "StoredModel")]
struct Model {
    setup: Setup,
    structure: Structure,
}

enum Structure {
    Preset(PresetSetup, Vec<HomogeneousLayer>),
    Custom(Vec<CustomLayer>),
    Vector(f64, Vec<CustomLayer>),
}

type Fields = serde_json::Map<String, Value>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CustomGeometry {
    period_um: f64,
    period_y_um: Option<f64>,
    layers: Vec<CustomLayer>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredModel {
    setup: Option<PresetInput>,
    geometry: Option<Fields>,
    materials: Option<Fields>,
    excitation: Option<Fields>,
    study: Option<Fields>,
    custom_geometry: Option<CustomGeometry>,
    ports: Option<Fields>,
    custom_study: Option<Fields>,
    #[serde(default)]
    layers: Vec<HomogeneousLayer>,
}

impl TryFrom<StoredModel> for Model {
    type Error = String;

    fn try_from(model: StoredModel) -> Result<Self> {
        let preset_sections = [
            ("geometry", model.geometry),
            ("materials", model.materials),
            ("excitation", model.excitation),
            ("study", model.study),
        ];
        if let Some(geometry) = model.custom_geometry {
            if model.setup.is_some()
                || preset_sections
                    .iter()
                    .any(|(key, value)| *key != "excitation" && value.is_some())
                || !model.layers.is_empty()
            {
                return Err("A custom stack cannot also include a preset stack.".into());
            }
            let excitation = preset_sections
                .into_iter()
                .find_map(|(key, value)| (key == "excitation").then_some(value))
                .flatten();
            let fields = combine_fields([
                (
                    "custom geometry",
                    Some(Fields::from_iter([(
                        "periodUm".into(),
                        json!(geometry.period_um),
                    )])),
                ),
                ("ports", model.ports),
                ("excitation", excitation),
                ("study", model.custom_study),
            ])?;
            return Ok(Self {
                setup: serde_json::from_value(Value::Object(fields))
                    .map_err(|err| err.to_string())?,
                structure: match geometry.period_y_um {
                    Some(period_y) => Structure::Vector(period_y, geometry.layers),
                    None => Structure::Custom(geometry.layers),
                },
            });
        }
        if model.ports.is_some() || model.custom_study.is_some() {
            return Err("Add a custom geometry to use custom stack settings.".into());
        }
        if let Some(setup) = model.setup {
            if preset_sections.iter().any(|(_, fields)| fields.is_some()) {
                return Err("Use either the legacy setup or the four RCWA sections.".into());
            }
            return Ok(Self {
                setup: setup.common,
                structure: Structure::Preset(setup.preset, model.layers),
            });
        }

        let setup: PresetInput =
            serde_json::from_value(Value::Object(combine_fields(preset_sections)?))
                .map_err(|err| err.to_string())?;
        Ok(Self {
            setup: setup.common,
            structure: Structure::Preset(setup.preset, model.layers),
        })
    }
}

fn combine_fields(
    sections: impl IntoIterator<Item = (&'static str, Option<Fields>)>,
) -> Result<Fields> {
    let mut fields = Fields::new();
    for (section, values) in sections {
        for (key, value) in values.ok_or_else(|| format!("Missing RCWA {section} section."))? {
            if fields.insert(key.clone(), value).is_some() {
                return Err(format!("Repeated RCWA setting: {key}."));
            }
        }
    }
    Ok(fields)
}

#[derive(Deserialize)]
struct PresetInput {
    #[serde(flatten)]
    common: Setup,
    #[serde(flatten)]
    preset: PresetSetup,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Setup {
    wavelength_start_um: f64,
    wavelength_step_um: f64,
    wavelength_end_um: f64,
    period_um: f64,
    fourier_order: usize,
    #[serde(default)]
    fourier_order_y: usize,
    incidence_angle_deg: f64,
    #[serde(default)]
    azimuth_angle_deg: f64,
    polarization: Polarization,
    incident_index: f64,
    exit_index: f64,
    transmitted_order: i32,
    #[serde(default)]
    transmitted_order_y: i32,
    #[serde(default)]
    convolution: Convolution,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PresetSetup {
    air_index: f64,
    silica_index: f64,
    titania_index: f64,
    bottom_length_um: f64,
    sidewall_angle_deg: f64,
    slice_thickness_um: f64,
    bottom_slice_count: usize,
    middle_slice_count: usize,
    top_slice_count: usize,
    bottom_grating_height_um: Option<f64>,
    middle_grating_height_um: Option<f64>,
    top_grating_height_um: Option<f64>,
    substrate_thickness_um: f64,
    spacer_thicknesses_um: [f64; 14],
    preset_material_regions: Option<PresetMaterialRegions>,
}

#[derive(Clone, Copy, Deserialize)]
enum Polarization {
    TE,
    TM,
    #[serde(rename = "TE+TM")]
    Both,
}

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum Convolution {
    #[default]
    Full,
    Li,
    Nvf,
    MatlabLegacy,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HomogeneousLayer {
    thickness_nm: f64,
    refractive_index_real: f64,
    refractive_index_imag: f64,
}

#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum CustomLayer {
    Uniform {
        thickness_um: f64,
        refractive_index_real: f64,
        refractive_index_imag: f64,
    },
    Rectangular {
        thickness_um: f64,
        ridge_index: f64,
        #[serde(default)]
        ridge_extinction: f64,
        groove_index: f64,
        #[serde(default)]
        groove_extinction: f64,
        fill: f64,
    },
    Rectangular2d {
        thickness_um: f64,
        ridge_index: f64,
        #[serde(default)]
        ridge_extinction: f64,
        groove_index: f64,
        #[serde(default)]
        groove_extinction: f64,
        fill_x: f64,
        fill_y: f64,
    },
    Circular2d {
        thickness_um: f64,
        ridge_index: f64,
        #[serde(default)]
        ridge_extinction: f64,
        groove_index: f64,
        #[serde(default)]
        groove_extinction: f64,
        radius_um: f64,
    },
    Tapered {
        thickness_um: f64,
        ridge_index: f64,
        #[serde(default)]
        ridge_extinction: f64,
        groove_index: f64,
        #[serde(default)]
        groove_extinction: f64,
        entrance_fill: f64,
        exit_fill: f64,
        slices: usize,
    },
}

enum Permittivity {
    Homogeneous(c64),
    ComplexGrating {
        epsilon: Matrix,
        inverse: Matrix,
        normal_inverse: Matrix,
    },
    Grating {
        epsilon: Mat<f64>,
        inverse: Option<Mat<f64>>,
    },
}

struct Layer {
    thickness: f64,
    material: Permittivity,
}

/// A named part of the stack (a film, the substrate, one custom layer) made of consecutive solver slices from
/// `start`. Absorption is reported per group.
struct Group {
    name: String,
    start: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Spectrum {
    format: &'static str,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    orders: Vec<i32>,
    transmitted_order: i32,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    order_pairs: Vec<[i32; 2]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    transmitted_order_y: Option<i32>,
    layer_count: usize,
    convolution: Convolution,
    wdl_te_db: Option<f64>,
    wdl_tm_db: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    parameter_sweep: Option<ParameterAxis>,
    #[serde(skip_serializing_if = "Option::is_none")]
    convergence: Option<convergence::Comparison>,
    /// Names of the layers in each sample's layerAbsorption, from the incident side.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    absorption_layers: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    field_map: Option<fields::FieldMap>,
    samples: Vec<Sample>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ParameterAxis {
    pub symbol: String,
    pub unit: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wavelength_um: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wavelengths_um: Option<Vec<f64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub second_axis: Option<GridAxis>,
    pub values: Vec<f64>,
}

#[derive(Serialize)]
pub(crate) struct GridAxis {
    pub symbol: String,
    pub unit: String,
    pub values: Vec<f64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Sample {
    wavelength_um: f64,
    te: Option<Efficiencies>,
    tm: Option<Efficiencies>,
    pdl_db: Option<f64>,
    order_directions: OrderDirections,
    #[serde(skip_serializing_if = "Option::is_none")]
    field_reference: Option<FieldReference>,
    #[serde(skip_serializing_if = "Option::is_none")]
    phase_reference: Option<PhaseReference>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PhaseReference {
    #[serde(skip_serializing_if = "Option::is_none")]
    te: Option<PhaseReferenceMode>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tm: Option<PhaseReferenceMode>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PhaseReferenceMode {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    transmitted_amplitudes: Vec<[f64; 2]>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    transmitted_electric_xy: Vec<[[f64; 2]; 2]>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    reflected_amplitudes: Vec<[f64; 2]>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    reflected_electric_xy: Vec<[[f64; 2]; 2]>,
}

impl From<&Efficiencies> for PhaseReferenceMode {
    fn from(data: &Efficiencies) -> Self {
        Self {
            transmitted_amplitudes: data.transmitted_amplitudes.clone(),
            transmitted_electric_xy: data.transmitted_electric_xy.clone(),
            reflected_amplitudes: data.reflected_amplitudes.clone(),
            reflected_electric_xy: data.reflected_electric_xy.clone(),
        }
    }
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
struct FieldReference {
    incident_index: f64,
    exit_index: f64,
    incident_angle_deg: f64,
    incident_azimuth_deg: f64,
    period_x_um: f64,
    period_y_um: f64,
    exit_z_um: f64,
}

#[derive(Serialize)]
struct OrderDirections {
    reflected: Vec<OrderDirection>,
    transmitted: Vec<OrderDirection>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OrderDirection {
    kx_over_k0: f64,
    ky_over_k0: f64,
    kz_over_k0: [f64; 2],
    polar_angle_deg: Option<f64>,
    azimuth_deg: Option<f64>,
    state: OrderState,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum OrderState {
    Propagating,
    Grazing,
    Evanescent,
}

fn longitudinal_squared(index_sq: f64, transverse_sq: f64) -> f64 {
    let difference = index_sq - transverse_sq;
    if difference.abs() <= 32.0 * f64::EPSILON * index_sq.max(transverse_sq) {
        0.0
    } else {
        difference
    }
}

fn homogeneous_root(epsilon: c64, transverse_sq: f64) -> c64 {
    if epsilon.im == 0.0 && longitudinal_squared(epsilon.re, transverse_sq) == 0.0 {
        // The forward/backward modal basis is singular at beta = 0. Use the
        // propagating-side limit for this basis only. Physical normal flux
        // and wavevectors are evaluated independently at the requested point.
        return I * (epsilon.re * f64::EPSILON).sqrt();
    }
    modal_root(c64::new(transverse_sq, 0.0) - epsilon)
}

impl OrderDirection {
    fn new(kx: f64, ky: f64, n: f64, outward: f64) -> Self {
        let longitudinal_sq = longitudinal_squared(n * n, kx * kx + ky * ky);
        let state = if longitudinal_sq > 0.0 {
            OrderState::Propagating
        } else if longitudinal_sq < 0.0 {
            OrderState::Evanescent
        } else {
            OrderState::Grazing
        };
        let longitudinal = longitudinal_sq.abs().sqrt();
        let lateral = kx.hypot(ky);
        Self {
            kx_over_k0: kx,
            ky_over_k0: ky,
            kz_over_k0: if longitudinal_sq < 0.0 {
                [0.0, -outward * longitudinal]
            } else {
                [outward * longitudinal, 0.0]
            },
            polar_angle_deg: (state != OrderState::Evanescent)
                .then(|| lateral.atan2(longitudinal).to_degrees()),
            azimuth_deg: (state != OrderState::Evanescent && lateral > 1e-14)
                .then(|| ky.atan2(kx).to_degrees()),
            state,
        }
    }
}

impl OrderDirections {
    fn new(transverse: impl Iterator<Item = [f64; 2]> + Clone, incident: f64, exit: f64) -> Self {
        let reflected = transverse
            .clone()
            .map(|[x, y]| OrderDirection::new(x, y, incident, -1.0))
            .collect();
        let transmitted = transverse
            .map(|[x, y]| OrderDirection::new(x, y, exit, 1.0))
            .collect();
        Self {
            reflected,
            transmitted,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Efficiencies {
    reflectance: f64,
    transmittance: f64,
    power_balance: f64,
    reflected: Vec<f64>,
    transmitted: Vec<f64>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    reflected_amplitudes: Vec<[f64; 2]>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    transmitted_amplitudes: Vec<[f64; 2]>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    reflected_electric_xy: Vec<[[f64; 2]; 2]>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    transmitted_electric_xy: Vec<[[f64; 2]; 2]>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    reflected_sp: Vec<[f64; 2]>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    transmitted_sp: Vec<[f64; 2]>,
    reflected_propagating: Vec<bool>,
    transmitted_propagating: Vec<bool>,
    selected_transmittance: f64,
    /// Fraction of the incident power absorbed in each layer (Spectrum.absorptionLayers), from the power
    /// flowing through its top and bottom.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    layer_absorption: Vec<f64>,
}

impl Spectrum {
    pub(crate) fn attach_phase_reference(&mut self, reference: Self) -> Result<()> {
        if self.samples.len() != reference.samples.len()
            || self.orders != reference.orders
            || self.order_pairs != reference.order_pairs
        {
            return Err("The no-column reference does not match the solved RCWA samples.".into());
        }
        for (sample, reference_sample) in self.samples.iter_mut().zip(&reference.samples) {
            if sample.wavelength_um != reference_sample.wavelength_um {
                return Err("The no-column reference wavelengths do not match the solved samples.".into());
            }
            sample.phase_reference = Some(PhaseReference {
                te: reference_sample.te.as_ref().map(PhaseReferenceMode::from),
                tm: reference_sample.tm.as_ref().map(PhaseReferenceMode::from),
            });
        }
        Ok(())
    }

    pub(crate) fn append_parameter_case(&mut self, mut case: Self) -> Result<()> {
        if self.orders != case.orders
            || self.order_pairs != case.order_pairs
            || self.transmitted_order != case.transmitted_order
            || self.transmitted_order_y != case.transmitted_order_y
        {
            return Err("Keep the Fourier order and reported diffraction order fixed during a parameter sweep.".into());
        }
        self.layer_count = self.layer_count.max(case.layer_count);
        self.samples.append(&mut case.samples);
        Ok(())
    }

    /// Uses the project's layer names for the absorption report (custom stacks report "Layer N" until named).
    pub(crate) fn name_layers(&mut self, names: &[String]) {
        if names.len() == self.absorption_layers.len() {
            self.absorption_layers = names.to_vec();
        }
    }

    pub(crate) fn with_parameter_axis(mut self, axis: ParameterAxis) -> Self {
        self.wdl_te_db = None;
        self.wdl_tm_db = None;
        self.parameter_sweep = Some(axis);
        self
    }

    pub fn summary(&self) -> Value {
        let samples: Vec<_> = self
            .samples
            .iter()
            .map(|sample| {
                json!([
                    sample.wavelength_um,
                    sample.te.as_ref().map(|p| p.selected_transmittance),
                    sample.tm.as_ref().map(|p| p.selected_transmittance),
                    sample.pdl_db,
                    sample.te.as_ref().map(|p| p.power_balance),
                    sample.tm.as_ref().map(|p| p.power_balance),
                ])
            })
            .collect();
        let mut summary = json!({
            "format": "fullmeta-rcwa-spectrum-summary/1",
            "transmittedOrder": self.transmitted_order,
            "layerCount": self.layer_count,
            "convolution": self.convolution,
            "wdlTeDb": self.wdl_te_db,
            "wdlTmDb": self.wdl_tm_db,
            "samples": samples
        });
        if let Some(axis) = &self.parameter_sweep {
            summary["parameterSweep"] = json!(axis);
        }
        if let Some(comparison) = &self.convergence {
            summary["convergence"] = json!(comparison);
        }
        if let Some(order_y) = self.transmitted_order_y {
            summary["transmittedOrderY"] = json!(order_y);
        }
        if !self.absorption_layers.is_empty() {
            summary["absorptionLayers"] = json!(self.absorption_layers);
        }
        if let Some(map) = &self.field_map {
            summary["fieldMap"] = json!({
                "wavelengthUm": map.wavelength_um, "xPoints": map.x_um.len(), "zPoints": map.z_um.len()
            });
        }
        summary
    }
}

fn positive(value: f64, label: &str) -> Result<()> {
    if value.is_finite() && value > 0.0 {
        Ok(())
    } else {
        Err(format!("{label} must be finite and greater than zero."))
    }
}

impl Setup {
    fn wavelengths(&self) -> Result<Vec<f64>> {
        positive(self.wavelength_start_um, "Sweep start")?;
        positive(self.wavelength_end_um, "Sweep end")?;
        positive(self.wavelength_step_um, "Sweep step")?;
        let steps = (self.wavelength_end_um - self.wavelength_start_um) / self.wavelength_step_um;
        if steps < 0.0 || !steps.is_finite() || steps >= MAX_SAMPLES as f64 {
            return Err(format!(
                "The wavelength sweep must be ascending with at most {MAX_SAMPLES} samples."
            ));
        }
        // Include an endpoint that falls on the grid to floating-point precision.
        let roundoff =
            (8.0 * f64::EPSILON * self.wavelength_end_um / self.wavelength_step_um).min(1e-7);
        let last = (steps + roundoff).floor() as usize;
        if last >= MAX_SAMPLES {
            return Err(format!(
                "The wavelength sweep exceeds {MAX_SAMPLES} samples."
            ));
        }
        Ok((0..=last)
            .map(|i| self.wavelength_start_um + i as f64 * self.wavelength_step_um)
            .collect())
    }

    fn validate(&self) -> Result<()> {
        for (value, label) in [
            (self.period_um, "Period"),
            (self.incident_index, "Incident index"),
            (self.exit_index, "Exit index"),
        ] {
            positive(value, label)?;
        }
        if self.fourier_order > 100
            || self.transmitted_order.unsigned_abs() as usize > self.fourier_order
        {
            return Err(
                "Use Fourier order 0 through 100 and select an order within that truncation."
                    .into(),
            );
        }
        if !(-90.0 < self.incidence_angle_deg && self.incidence_angle_deg < 90.0) {
            return Err("Incidence angle must be strictly between -90 and 90 degrees.".into());
        }
        Ok(())
    }
}

fn make_preset_layers(
    common: &Setup,
    s: &PresetSetup,
    exit_layers: &[HomogeneousLayer],
) -> Result<(Vec<Layer>, Vec<Group>)> {
    for (value, label) in [
        (s.air_index, "Groove index"),
        (s.silica_index, "Silica index"),
        (s.titania_index, "Titania index"),
        (s.bottom_length_um, "Bottom width"),
        (s.slice_thickness_um, "Slice thickness"),
        (s.substrate_thickness_um, "Substrate thickness"),
    ] {
        positive(value, label)?;
    }
    if !(0.0 < s.sidewall_angle_deg && s.sidewall_angle_deg <= 90.0) {
        return Err("Sidewall angle must be within (0, 90] degrees.".into());
    }
    for thickness in s.spacer_thicknesses_um {
        positive(thickness, "Spacer thickness")?;
    }

    let counts = [
        s.bottom_slice_count,
        s.middle_slice_count,
        s.top_slice_count,
    ];
    let physical_heights = [
        s.bottom_grating_height_um,
        s.middle_grating_height_um,
        s.top_grating_height_um,
    ];
    if counts.iter().any(|&n| n == 0 || n > MAX_SLICES)
        || counts.iter().sum::<usize>() > MAX_SLICES
        || exit_layers.len() > MAX_SLICES
    {
        return Err(format!("Set positive region slice counts totaling at most {MAX_SLICES} and at most {MAX_SLICES} extra layers."));
    }
    let heights = std::array::from_fn::<_, 3, _>(|region| {
        physical_heights[region].unwrap_or(s.slice_thickness_um * counts[region] as f64)
    });
    for height in heights {
        positive(height, "Grating region height")?;
    }
    let mut layers = Vec::new();
    let mut groups = Vec::new();
    let materials = s.preset_material_regions.as_ref();
    for (i, &thickness) in s.spacer_thicknesses_um.iter().enumerate().rev() {
        groups.push(Group { name: format!("Film f{}", i + 1), start: layers.len() });
        let legacy_n = if i % 2 == 0 {
            s.titania_index
        } else {
            s.silica_index
        };
        let (n, k) = materials
            .map(|regions| (regions.film_indices[i].n, regions.film_indices[i].k))
            .unwrap_or((legacy_n, 0.0));
        layers.push(uniform_layer(thickness, n, k)?);
    }
    let (substrate_n, substrate_k) = materials
        .map(|regions| (regions.substrate.n, regions.substrate.k))
        .unwrap_or((s.silica_index, 0.0));
    groups.push(Group { name: "Substrate".into(), start: layers.len() });
    layers.push(uniform_layer(
        s.substrate_thickness_um,
        substrate_n,
        substrate_k,
    )?);

    check_stack_memory(
        common,
        15 + counts.iter().sum::<usize>() + exit_layers.len(),
    )?;
    let slope = if s.sidewall_angle_deg == 90.0 {
        0.0
    } else {
        2.0 / s.sidewall_angle_deg.to_radians().tan()
    };
    if s.bottom_length_um > common.period_um
        || s.bottom_length_um - slope * heights.iter().sum::<f64>() < 0.0
    {
        return Err(
            "The tapered grating width must stay between zero and one period over its full depth."
                .into(),
        );
    }
    let mut z = 0.0;
    let mut layer_number = 16;
    for region in 0..counts.len() {
        let legacy_ridge = if region == 1 {
            s.titania_index
        } else {
            s.silica_index
        };
        let (ridge, groove) = materials
            .map(|regions| {
                (
                    regions.ridge_indices[region],
                    regions.groove_indices[region],
                )
            })
            .unwrap_or((legacy_ridge, s.air_index));
        let thickness = physical_heights[region]
            .map(|height| height / counts[region] as f64)
            .unwrap_or(s.slice_thickness_um);
        let band = ["bottom", "middle", "top"][region];
        groups.push(Group { name: format!("Grating ({band})"), start: layers.len() });
        for i in 0..counts[region] {
            let center = z + (i as f64 + 0.5) * thickness;
            let fill = (s.bottom_length_um - slope * center) / common.period_um;
            layers.push(grating_slice(
                common,
                thickness,
                c64::new(ridge, 0.0),
                c64::new(groove, 0.0),
                fill,
                layer_number,
            )?);
            layer_number += 1;
        }
        z += heights[region];
    }
    for (i, layer) in exit_layers.iter().enumerate() {
        groups.push(Group { name: format!("Exit layer {}", i + 1), start: layers.len() });
        layers.push(uniform_layer(
            layer.thickness_nm / 1000.0,
            layer.refractive_index_real,
            layer.refractive_index_imag,
        )?);
    }
    Ok((layers, groups))
}

fn check_stack_memory(common: &Setup, count: usize) -> Result<()> {
    let harmonics = (2 * common.fourier_order + 1) * (2 * common.fourier_order_y + 1);
    let bytes = count * harmonics * harmonics * size_of::<c64>();
    if bytes > 384 * 1024 * 1024 {
        return Err("The layer stack and Fourier order exceed the dense solver memory budget. Reduce the Fourier order or number of slices.".into());
    }
    Ok(())
}

fn homogeneous_layer(thickness: f64, index: c64) -> Layer {
    Layer {
        thickness,
        material: Permittivity::Homogeneous(index * index),
    }
}

fn uniform_layer(thickness: f64, n: f64, k: f64) -> Result<Layer> {
    positive(thickness, "Layer thickness")?;
    positive(n, "Layer real index")?;
    if !k.is_finite() || k < 0.0 {
        return Err("Layer extinction coefficient must be finite and nonnegative.".into());
    }
    // Decaying waves follow exp(-i kz z) in the MATLAB convention.
    Ok(homogeneous_layer(thickness, c64::new(n, -k)))
}

fn grating_slice(
    common: &Setup,
    thickness: f64,
    ridge: c64,
    groove: c64,
    fill: f64,
    layer_number: usize,
) -> Result<Layer> {
    if fill == 0.0 || fill == 1.0 || ridge == groove {
        let index = if fill == 0.0 { groove } else { ridge };
        return Ok(homogeneous_layer(thickness, index));
    }
    let n = 2 * common.fourier_order + 1;
    if matches!(common.convolution, Convolution::Li | Convolution::Nvf) || ridge.im != 0.0 || groove.im != 0.0 {
        if matches!(common.convolution, Convolution::MatlabLegacy) {
            return Err("Lossy gratings require full or li convolution.".into());
        }
        let a = ridge * ridge;
        let b = groove * groove;
        let epsilon = li::stripe(n, a, b, fill);
        let inverse = li::invert(&epsilon)?;
        let normal_inverse = if matches!(common.convolution, Convolution::Li | Convolution::Nvf) {
            li::stripe(n, a.inv(), b.inv(), fill)
        } else {
            inverse.clone()
        };
        return Ok(Layer { thickness, material: Permittivity::ComplexGrating {
            epsilon, inverse, normal_inverse,
        }});
    }
    let (ridge, groove) = (ridge.re, groove.re);
    let groove_eps = groove.powi(2);
    let contrast = ridge.powi(2) - groove_eps;
    let coefficients: Vec<_> = (0..n)
        .map(|h| {
            if h == 0 {
                groove_eps + contrast * fill
            } else if matches!(common.convolution, Convolution::MatlabLegacy)
                && h > common.fourier_order
            {
                0.0
            } else {
                let x = PI * h as f64;
                contrast * (x * fill).sin() / x
            }
        })
        .collect();
    let epsilon = Mat::from_fn(n, n, |row: usize, col: usize| {
        coefficients[row.abs_diff(col)]
    });
    let inverse = if matches!(common.polarization, Polarization::TE) {
        None
    } else {
        let inverse = epsilon.partial_piv_lu().solve(Mat::<f64>::identity(n, n));
        if (0..n).any(|j| (0..n).any(|i| !inverse[(i, j)].is_finite())) {
            return Err(format!(
                "Slice {} has a singular permittivity matrix.",
                layer_number
            ));
        }
        Some(inverse)
    };
    Ok(Layer {
        thickness,
        material: Permittivity::Grating { epsilon, inverse },
    })
}

fn make_custom_layers(common: &Setup, definitions: &[CustomLayer]) -> Result<(Vec<Layer>, Vec<Group>)> {
    let mut count = 0;
    for definition in definitions {
        let slices = match definition {
            CustomLayer::Tapered { slices, .. } => *slices,
            _ => 1,
        };
        if slices == 0 || slices > MAX_SLICES - count {
            return Err(format!("Use 1 through {MAX_SLICES} slices per taper and at most {MAX_SLICES} total solver layers."));
        }
        count += slices;
    }
    check_stack_memory(common, count)?;
    let mut layers = Vec::with_capacity(count);
    let mut groups = Vec::with_capacity(definitions.len());
    for (i, definition) in definitions.iter().enumerate() {
        let layer_number = i + 1;
        groups.push(Group { name: format!("Layer {layer_number}"), start: layers.len() });
        let mut append_patterned =
            |thickness, ridge_index: c64, groove_index: c64, first_fill, last_fill, slices| -> Result<()> {
                positive(thickness, "Layer thickness")?;
                positive(ridge_index.re, "Ridge refractive index")?;
                positive(groove_index.re, "Groove refractive index")?;
                if ![ridge_index.im, groove_index.im].iter().all(|k| k.is_finite() && *k <= 0.0) {
                    return Err("Extinction coefficients must be finite and nonnegative.".into());
                }
                if !(0.0..=1.0).contains(&first_fill) || !(0.0..=1.0).contains(&last_fill) {
                    return Err("Fill fractions must be between 0 and 1.".into());
                }
                for slice in 0..slices {
                    let fraction = (slice as f64 + 0.5) / slices as f64;
                    let fill = first_fill + (last_fill - first_fill) * fraction;
                    layers.push(grating_slice(
                        common,
                        thickness / slices as f64,
                        ridge_index,
                        groove_index,
                        fill,
                        layer_number,
                    )?);
                }
                Ok(())
            };
        let result = match *definition {
            CustomLayer::Uniform {
                thickness_um,
                refractive_index_real,
                refractive_index_imag,
            } => uniform_layer(thickness_um, refractive_index_real, refractive_index_imag)
                .map(|layer| layers.push(layer)),
            CustomLayer::Rectangular {
                thickness_um,
                ridge_index,
                groove_index,
                ridge_extinction,
                groove_extinction,
                fill,
            } => append_patterned(thickness_um, c64::new(ridge_index, -ridge_extinction),
                c64::new(groove_index, -groove_extinction), fill, fill, 1),
            CustomLayer::Rectangular2d { .. } | CustomLayer::Circular2d { .. } => {
                Err("A two-dimensional patterned layer requires a y period.".into())
            }
            CustomLayer::Tapered {
                thickness_um,
                ridge_index,
                groove_index,
                ridge_extinction,
                groove_extinction,
                entrance_fill,
                exit_fill,
                slices,
            } => append_patterned(
                thickness_um,
                c64::new(ridge_index, -ridge_extinction),
                c64::new(groove_index, -groove_extinction),
                entrance_fill,
                exit_fill,
                slices,
            ),
        };
        result.map_err(|err| format!("Custom layer {layer_number}: {err}"))?;
    }
    Ok((layers, groups))
}

fn diag(values: &[c64]) -> Matrix {
    Mat::from_fn(values.len(), values.len(), |i, j| {
        if i == j {
            values[i]
        } else {
            c64::new(0.0, 0.0)
        }
    })
}

fn finite(matrix: &Matrix, label: &str) -> Result<()> {
    if (0..matrix.ncols()).all(|j| {
        (0..matrix.nrows()).all(|i| {
            let v = matrix[(i, j)];
            v.re.is_finite() && v.im.is_finite()
        })
    }) {
        Ok(())
    } else {
        Err(format!("{label} produced nonfinite values."))
    }
}

fn modes(layer: &Layer, kx: &[f64], tm: bool) -> Result<(Matrix, Matrix, Vec<c64>)> {
    let n = kx.len();
    match &layer.material {
        Permittivity::Homogeneous(epsilon) => {
            let q: Vec<_> = kx
                .iter()
                .map(|x| homogeneous_root(*epsilon, x * x))
                .collect();
            let v: Vec<_> = q
                .iter()
                .map(|&q| if tm { q / epsilon } else { q })
                .collect();
            Ok((Matrix::identity(n, n), diag(&v), q))
        }
        Permittivity::ComplexGrating { epsilon, inverse, normal_inverse } => {
            // For TM, Ez is tangential but Ex is normal to the stripe.
            // Solve [1/epsilon] A = Kx [epsilon]^-1 Kx - I.
            let a = if tm {
                let b = Matrix::from_fn(n, n, |i, j| inverse[(i,j)] * (kx[i]*kx[j])
                    - if i == j { 1.0 } else { 0.0 });
                normal_inverse.partial_piv_lu().solve(b)
            } else {
                Matrix::from_fn(n, n, |i, j| -epsilon[(i,j)] + if i == j { kx[i]*kx[i] } else { 0.0 })
            };
            finite(&a, "Complex grating operator")?;
            let eigen = a.eigen().map_err(|e| format!("Grating eigensolve failed: {e:?}"))?;
            let w = eigen.U().to_owned();
            let q: Vec<_> = (0..n).map(|i| modal_root(eigen.S().column_vector()[i])).collect();
            let mut v = if tm { normal_inverse * &w } else { w.clone() };
            for j in 0..n {
                for i in 0..n { v[(i,j)] *= q[j]; }
            }
            Ok((w, v, q))
        }
        Permittivity::Grating { epsilon, inverse } => {
            if tm {
                let inverse = inverse
                    .as_ref()
                    .ok_or("TM permittivity inverse is missing.")?;
                // MATLAB: B = Kx / E * Kx - I and A_TM = E * B.
                let b = Mat::from_fn(n, n, |i, j| {
                    kx[i] * inverse[(i, j)] * kx[j] - if i == j { 1.0 } else { 0.0 }
                });
                let a = epsilon * &b;
                let eigen = a
                    .eigen()
                    .map_err(|e| format!("TM eigensolve failed: {e:?}"))?;
                let w = eigen.U().to_owned();
                let q: Vec<_> = (0..n)
                    .map(|i| modal_root(eigen.S().column_vector()[i]))
                    .collect();
                let inverse_complex = Matrix::from_fn(n, n, |i, j| c64::new(inverse[(i, j)], 0.0));
                let v_unscaled = &inverse_complex * &w;
                let v = Matrix::from_fn(n, n, |i, j| v_unscaled[(i, j)] * q[j]);
                Ok((w, v, q))
            } else {
                // MATLAB: A_TE = Kx^2 - E, real and symmetric for this grating.
                let a = Mat::from_fn(n, n, |i, j| {
                    (if i == j { kx[i] * kx[i] } else { 0.0 }) - epsilon[(i, j)]
                });
                let eigen = a
                    .self_adjoint_eigen(Side::Lower)
                    .map_err(|e| format!("TE eigensolve failed: {e:?}"))?;
                let q: Vec<_> = (0..n)
                    .map(|i| modal_root(c64::new(eigen.S().column_vector()[i], 0.0)))
                    .collect();
                let w = Matrix::from_fn(n, n, |i, j| c64::new(eigen.U()[(i, j)], 0.0));
                let v = Matrix::from_fn(n, n, |i, j| w[(i, j)] * q[j]);
                Ok((w, v, q))
            }
        }
    }
}

fn modal_root(value: c64) -> c64 {
    // Real propagating eigenvalues use +i sqrt(-value), even with roundoff in Im(value).
    let value = if value.im.abs() <= 64.0 * f64::EPSILON * value.re.abs() {
        c64::new(value.re, 0.0)
    } else {
        value
    };
    value.sqrt()
}

fn port_admittance(index: f64, kx: &[f64], tm: bool) -> Vec<c64> {
    let scale = if tm { index * index } else { 1.0 };
    kx.iter()
        .map(|x| -I * homogeneous_root(c64::new(index * index, 0.0), x * x) / scale)
        .collect()
}

/// What one polarization's solve keeps for a field map: every region's modes and amplitudes.
type Captured = Option<Vec<fields::Slab>>;

#[allow(clippy::too_many_arguments)]
fn solve_polarization(
    s: &Setup,
    layers: &[Layer],
    groups: &[Group],
    wavelength: f64,
    kx: &[f64],
    directions: &OrderDirections,
    tm: bool,
    monitor: Option<&FieldRequest>,
) -> Result<(Efficiencies, Captured)> {
    let n = kx.len();
    let incident = s.fourier_order;
    let yc = port_admittance(s.incident_index, kx, tm);
    let ys = port_admittance(s.exit_index, kx, tm);
    let incident_flux = if tm {
        s.incidence_angle_deg.to_radians().cos() / s.incident_index
    } else {
        s.incident_index * s.incidence_angle_deg.to_radians().cos()
    };
    let identity = Matrix::identity(n, n);
    let mut f = identity.clone();
    let mut g = diag(&ys.iter().map(|&y| I * y).collect::<Vec<_>>());
    let mut forward_steps = Vec::with_capacity(layers.len());
    // f, g at the top of every group but the first, for the power flowing into it.
    let mut boundaries: Vec<Option<(Matrix, Matrix)>> = (0..groups.len()).map(|_| None).collect();
    let mut kept = Vec::with_capacity(if monitor.is_some() { layers.len() } else { 0 });
    for (index, layer) in layers.iter().enumerate().rev() {
        let step = || -> Result<_> {
            let (w, v, q) = modes(layer, kx, tm)?;
            if q.iter().any(|value| value.norm() <= 1e-13) {
                return Err(
                    "A layer mode is at cutoff. Move the wavelength slightly away from cutoff."
                        .into(),
                );
            }
            let x: Vec<_> = q
                .iter()
                .map(|q| (-q * (TAU / wavelength * layer.thickness)).exp())
                .collect();
            // [W W; V -V] [a; b] = [f; g], split into two N x N solves.
            let u = w.partial_piv_lu().solve(&f);
            let h = v.partial_piv_lu().solve(&g);
            let a = Matrix::from_fn(n, n, |i, j| (u[(i, j)] + h[(i, j)]) * 0.5);
            let b = Matrix::from_fn(n, n, |i, j| (u[(i, j)] - h[(i, j)]) * 0.5);
            let forward = a.partial_piv_lu().solve(diag(&x));
            finite(&forward, "Layer transmission solve")?;
            let product = &b * &forward;
            let feedback = Matrix::from_fn(n, n, |i, j| x[i] * product[(i, j)]);
            let f_new = &w * (&identity + &feedback);
            let g_new = &v * (&identity - &feedback);
            finite(&f_new, "Layer electric/magnetic mode recursion")?;
            finite(&g_new, "Layer electric/magnetic mode recursion")?;
            Ok((f_new, g_new, forward, (w, v, q, b)))
        };
        let (next_f, next_g, forward, layer_modes) =
            step().map_err(|err| format!("Layer {}: {err}", index + 1))?;
        f = next_f;
        g = next_g;
        if let Some(group) = groups.iter().position(|group| group.start == index).filter(|&i| i > 0) {
            boundaries[group] = Some((f.clone(), g.clone()));
        }
        forward_steps.push(forward);
        if monitor.is_some() {
            kept.push(layer_modes);
        }
    }

    // Eliminate R from the two entrance equations before solving for T1.
    let boundary = Matrix::from_fn(n, n, |i, j| g[(i, j)] + I * yc[i] * f[(i, j)]);
    let mut rhs = Matrix::zeros(n, 1);
    rhs[(incident, 0)] = 2.0 * I * yc[incident];
    let mut t = boundary.partial_piv_lu().solve(rhs);
    let mut r = &f * &t;
    r[(incident, 0)] -= c64::new(1.0, 0.0);
    // Forward amplitudes at the top of each layer, and the power into each group.
    let mut tops = Vec::with_capacity(if monitor.is_some() { layers.len() + 1 } else { 0 });
    let mut inner = Vec::with_capacity(groups.len().saturating_sub(1));
    for (index, forward) in forward_steps.iter().rev().enumerate() {
        if let Some((f, g)) = groups.iter().position(|group| group.start == index).and_then(|i| boundaries[i].as_ref()) {
            inner.push(fields::flux(&(f * &t), &(g * &t), -I, incident_flux)[0]);
        }
        if monitor.is_some() {
            tops.push(t.clone());
        }
        t = forward * &t;
    }
    finite(&r, "Reflected amplitudes")?;
    finite(&t, "Transmitted amplitudes")?;
    let power = |field: &Matrix, orders: &[OrderDirection], index: f64| {
        let scale = if tm { index * index } else { 1.0 };
        orders.iter().enumerate().map(|(i, order)| {
            field[(i, 0)].norm_sqr() * order.kz_over_k0[0].abs() / (scale * incident_flux)
        }).collect::<Vec<_>>()
    };
    let reflected = power(&r, &directions.reflected, s.incident_index);
    let transmitted = power(&t, &directions.transmitted, s.exit_index);
    let reflectance: f64 = reflected.iter().sum();
    let transmittance: f64 = transmitted.iter().sum();
    let power_balance = reflectance + transmittance;
    if !power_balance.is_finite() {
        return Err("Diffraction efficiency is nonfinite.".into());
    }
    let selected_transmittance = transmitted[(incident as i32 + s.transmitted_order) as usize];
    let amplitudes = |field: &Matrix| {
        (0..n)
            .map(|i| [field[(i, 0)].re, field[(i, 0)].im])
            .collect()
    };
    let propagating = |orders: &[OrderDirection]| {
        orders.iter().map(|order| order.state == OrderState::Propagating).collect()
    };
    let layer_absorption = if groups.is_empty() {
        Vec::new()
    } else {
        fields::absorption(reflectance, &inner, transmittance)
    };
    let captured = monitor.map(|request| {
        let k0 = TAU / wavelength;
        let roots = |index: f64| -> Vec<c64> {
            kx.iter().map(|x| homogeneous_root(c64::new(index * index, 0.0), x * x)).collect()
        };
        let normal = |epsilon: c64| if tm { fields::Normal::Uniform(epsilon) } else { fields::Normal::None };
        let mut incident_field = Matrix::zeros(n, 1);
        incident_field[(incident, 0)] = c64::new(1.0, 0.0);
        let mut slabs = vec![fields::incident_slab(
            request.z_start_um.min(0.0),
            diag(&yc.iter().map(|&y| I * y).collect::<Vec<_>>()),
            roots(s.incident_index),
            k0,
            &incident_field,
            r.clone(),
            normal(c64::new(s.incident_index.powi(2), 0.0)),
        )];
        let mut top = 0.0;
        for (index, (w, v, q, b)) in kept.into_iter().rev().enumerate() {
            let layer = &layers[index];
            let below = tops.get(index + 1).unwrap_or(&t);
            let material = match &layer.material {
                Permittivity::Homogeneous(epsilon) => normal(*epsilon),
                Permittivity::Grating { inverse: Some(inverse), .. } if tm => fields::Normal::Pattern(
                    Matrix::from_fn(n, n, |i, j| c64::new(inverse[(i, j)], 0.0)),
                ),
                Permittivity::ComplexGrating { inverse, .. } if tm => fields::Normal::Pattern(inverse.clone()),
                Permittivity::Grating { .. } | Permittivity::ComplexGrating { .. } => fields::Normal::None,
            };
            slabs.push(fields::Slab {
                top,
                thickness: layer.thickness,
                w,
                v,
                q,
                plus: tops[index].clone(),
                minus: &b * below,
                normal: material,
            });
            top += layer.thickness;
        }
        slabs.push(fields::exit_slab(
            top,
            request.z_end_um,
            diag(&ys.iter().map(|&y| I * y).collect::<Vec<_>>()),
            roots(s.exit_index),
            t.clone(),
            normal(c64::new(s.exit_index.powi(2), 0.0)),
        ));
        slabs
    });
    Ok((Efficiencies {
        reflected,
        transmitted,
        reflected_amplitudes: amplitudes(&r),
        transmitted_amplitudes: amplitudes(&t),
        reflected_electric_xy: Vec::new(),
        transmitted_electric_xy: Vec::new(),
        reflected_sp: Vec::new(),
        transmitted_sp: Vec::new(),
        reflected_propagating: propagating(&directions.reflected),
        transmitted_propagating: propagating(&directions.transmitted),
        reflectance,
        transmittance,
        power_balance,
        selected_transmittance,
        layer_absorption,
    }, captured))
}

fn log_ratio_db(a: f64, b: f64) -> Option<f64> {
    (a > 0.0 && b > 0.0).then(|| 10.0 * (a.log10() - b.log10()))
}

fn wdl(samples: &[Sample], select: impl Fn(&Sample) -> Option<&Efficiencies>) -> Option<f64> {
    let mut values = samples
        .iter()
        .filter_map(select)
        .map(|p| p.selected_transmittance);
    let first = values.next()?;
    let (min, max) = values.fold((first, first), |(lo, hi), v| (lo.min(v), hi.max(v)));
    log_ratio_db(max, min)
}

pub fn solve(project: &Project) -> Result<Spectrum> {
    solve_monitored(project, None)
}

/// Solves one wavelength and records E on an x-z monitor plane.
pub(crate) fn field_map(project: &Project, request: &FieldRequest) -> Result<Spectrum> {
    request.validate()?;
    solve_monitored(project, Some(request))
}

fn check_monitor_memory(slices: usize, size: usize) -> Result<()> {
    // Each slice keeps its W, V and backward coupling matrix for the field map.
    if 3 * slices * size * size * size_of::<c64>() > 1536 * 1024 * 1024 {
        return Err("The field map needs too much memory for this stack. Reduce the Fourier order or the number of slices.".into());
    }
    Ok(())
}

fn solve_monitored(project: &Project, monitor: Option<&FieldRequest>) -> Result<Spectrum> {
    if project.application != "rcwa" || project.format != "fullmeta-rcwa/1" {
        return Err("Expected a FullMeta RCWA task document.".into());
    }
    let s = &project.model.setup;
    s.validate()?;
    let wavelengths = match monitor {
        Some(request) => vec![request.wavelength_um],
        None => s.wavelengths()?,
    };
    if let Some(dispersion) = &project.dispersion {
        // The setup belongs to the active operation (including convergence overrides).
        // Only the optical properties of the structure vary across this grid.
        if wavelengths.len() > 1 {
            dispersion.at(*wavelengths.last().unwrap())?;
        }
        let mut cases = wavelengths.iter().map(|&wavelength| {
            let resolved: Project = serde_json::from_value(dispersion.at(wavelength)?)
                .map_err(|e| e.to_string())?;
            solve_fixed(s, &resolved.model.structure, &[wavelength], monitor)
        });
        let mut spectrum = cases.next().ok_or("Empty wavelength sweep.")??;
        for case in cases { spectrum.append_parameter_case(case?)?; }
        spectrum.wdl_te_db = wdl(&spectrum.samples, |sample| sample.te.as_ref());
        spectrum.wdl_tm_db = wdl(&spectrum.samples, |sample| sample.tm.as_ref());
        return Ok(spectrum);
    }
    solve_fixed(s, &project.model.structure, &wavelengths, monitor)
}

fn solve_fixed(
    s: &Setup,
    structure: &Structure,
    wavelengths: &[f64],
    monitor: Option<&FieldRequest>,
) -> Result<Spectrum> {
    let (layers, groups) = match structure {
        Structure::Preset(preset, exit_layers) => make_preset_layers(s, preset, exit_layers)?,
        Structure::Custom(definitions) => make_custom_layers(s, definitions)?,
        Structure::Vector(period_y, definitions) => {
            return vector::solve(s, *period_y, definitions, wavelengths, monitor)
        }
    };
    if s.fourier_order_y != 0 || s.transmitted_order_y != 0 || s.azimuth_angle_deg != 0.0 {
        return Err("A y Fourier order or nonzero azimuth requires a 2D-periodic stack.".into());
    }
    let order = s.fourier_order as i32;
    let orders: Vec<_> = (-order..=order).collect();
    if monitor.is_some() {
        check_monitor_memory(layers.len(), orders.len())?;
    }
    // Each wavelength reuses the same layer matrices and has an independent solve.
    // Limit concurrency because each recursion stores a dense forward matrix per layer (and f, g per group).
    let bytes_per_wavelength = (layers.len() + 2 * groups.len()) * orders.len().pow(2) * size_of::<c64>();
    let threads = (256 * 1024 * 1024 / bytes_per_wavelength.max(1)).clamp(1, 8);
    let incident_kx = s.incident_index * s.incidence_angle_deg.to_radians().sin();
    let kx_at = |wavelength: f64| -> Vec<f64> {
        orders.iter().map(|&m| incident_kx - m as f64 * wavelength / s.period_um).collect()
    };
    let solve_grid = || {
        wavelengths
            .par_iter()
            .map(|&wavelength| {
                let kx = kx_at(wavelength);
                let order_directions = OrderDirections::new(
                    kx.iter().map(|&x| [x, 0.0]), s.incident_index, s.exit_index,
                );
                let calculate = |tm| {
                    solve_polarization(s, &layers, &groups, wavelength, &kx, &order_directions, tm, monitor)
                        .map_err(|err| {
                            format!(
                                "{} at {wavelength:.9} um: {err}",
                                if tm { "TM" } else { "TE" }
                            )
                        })
                };
                let te = (!matches!(s.polarization, Polarization::TM))
                    .then(|| calculate(false))
                    .transpose()?;
                let tm = (!matches!(s.polarization, Polarization::TE))
                    .then(|| calculate(true))
                    .transpose()?;
                let (te, te_slabs) = te.map_or((None, None), |(e, c)| (Some(e), c));
                let (tm, tm_slabs) = tm.map_or((None, None), |(e, c)| (Some(e), c));
                let pdl_db = te
                    .as_ref()
                    .zip(tm.as_ref())
                    .and_then(|(te, tm)| {
                        log_ratio_db(te.selected_transmittance, tm.selected_transmittance)
                    })
                    .map(f64::abs);
                Ok((Sample {
                    wavelength_um: wavelength,
                    te,
                    tm,
                    pdl_db,
                    order_directions,
                    field_reference: None,
                    phase_reference: None,
                }, [te_slabs, tm_slabs]))
            })
            .collect::<Result<Vec<(Sample, [Captured; 2])>>>()
    };
    let solved = if wavelengths.len() == 1 {
        solve_grid()?
    } else {
        let pool = rayon::ThreadPoolBuilder::new()
            .num_threads(threads.min(std::thread::available_parallelism().map_or(1, |n| n.get())))
            .build()
            .map_err(|err| format!("Could not start the wavelength workers: {err}"))?;
        pool.install(solve_grid)?
    };
    let mut field_map = None;
    let mut samples = Vec::with_capacity(solved.len());
    for (sample, [te_slabs, tm_slabs]) in solved {
        if let Some(request) = monitor {
            let kx = kx_at(sample.wavelength_um);
            let ky = vec![0.0; kx.len()];
            let grid = |slabs: Captured, kind, scale| {
                slabs.map(|slabs| {
                    let basis = fields::Basis { kx: &kx, ky: &ky, kind, scale };
                    fields::grid(request, s.period_um, sample.wavelength_um, &basis, &slabs, 0)
                })
            };
            field_map = Some(fields::FieldMap {
                wavelength_um: sample.wavelength_um,
                y_um: None,
                x_um: request.x(s.period_um),
                z_um: request.z(),
                interfaces_um: group_interfaces(&layers, &groups),
                te: grid(te_slabs, fields::Kind::Te, 1.0),
                tm: grid(tm_slabs, fields::Kind::Tm, s.incident_index),
            });
        }
        samples.push(sample);
    }

    Ok(Spectrum {
        format: "fullmeta-rcwa-spectrum/1",
        orders,
        transmitted_order: s.transmitted_order,
        order_pairs: Vec::new(),
        transmitted_order_y: None,
        layer_count: layers.len(),
        convolution: s.convolution,
        wdl_te_db: wdl(&samples, |sample| sample.te.as_ref()),
        wdl_tm_db: wdl(&samples, |sample| sample.tm.as_ref()),
        parameter_sweep: None,
        convergence: None,
        absorption_layers: groups.into_iter().map(|group| group.name).collect(),
        field_map,
        samples,
    })
}

/// z of the top of every group and the bottom of the stack.
fn group_interfaces(layers: &[Layer], groups: &[Group]) -> Vec<f64> {
    let mut depth = 0.0;
    let mut tops = Vec::with_capacity(groups.len() + 1);
    for (index, layer) in layers.iter().enumerate() {
        if groups.iter().any(|group| group.start == index) {
            tops.push(depth);
        }
        depth += layer.thickness;
    }
    tops.push(depth);
    tops
}

#[cfg(test)]
mod tests {
    use super::*;

    const WAVELENGTH: f64 = 0.6;
    const THETA: f64 = 15.0;
    const FILM: (f64, f64, f64) = (0.05, 1.8, 0.2);

    fn project(layers: Value, polarization: &str, two_dimensional: bool) -> Project {
        let mut geometry = json!({"periodUm": 0.7, "layers": layers});
        let mut study = json!({"wavelengthStartUm": WAVELENGTH, "wavelengthEndUm": WAVELENGTH,
            "wavelengthStepUm": 0.01, "fourierOrder": 6, "transmittedOrder": 0, "convolution": "full"});
        let mut excitation = json!({"incidenceAngleDeg": THETA, "polarization": polarization});
        if two_dimensional {
            geometry["periodYUm"] = json!(0.5);
            study["fourierOrderY"] = json!(0);
            study["transmittedOrderY"] = json!(0);
            excitation["azimuthAngleDeg"] = json!(0.0);
        }
        serde_json::from_value(json!({"application": "rcwa", "format": "fullmeta-rcwa/1", "model": {
            "customGeometry": geometry, "ports": {"incidentIndex": 1.0, "exitIndex": 1.45},
            "excitation": excitation, "customStudy": study}}))
        .unwrap()
    }

    /// A lossless grating on an absorbing film, as a 1D stack or as y-invariant stripes in a 2D cell.
    fn grating_on_film(two_dimensional: bool) -> Value {
        let grating = if two_dimensional {
            json!({"type": "rectangular2d", "thicknessUm": 0.3, "ridgeIndex": 1.9, "grooveIndex": 1.0, "fillX": 0.5, "fillY": 1.0})
        } else {
            json!({"type": "rectangular", "thicknessUm": 0.3, "ridgeIndex": 1.9, "grooveIndex": 1.0, "fill": 0.5})
        };
        json!([grating, {"type": "uniform", "thicknessUm": FILM.0, "refractiveIndexReal": FILM.1, "refractiveIndexImag": FILM.2}])
    }

    fn monitor(x_points: usize, z_points: usize, z_start_um: f64, z_end_um: f64) -> FieldRequest {
        FieldRequest { wavelength_um: WAVELENGTH, x_points, z_points, z_start_um, z_end_um, y_um: 0.0 }
    }

    fn modes(spectrum: &Spectrum) -> [(&Efficiencies, &fields::FieldGrid); 2] {
        let sample = &spectrum.samples[0];
        let map = spectrum.field_map.as_ref().unwrap();
        [
            (sample.te.as_ref().unwrap(), map.te.as_ref().unwrap()),
            (sample.tm.as_ref().unwrap(), map.tm.as_ref().unwrap()),
        ]
    }

    #[test]
    fn layer_absorption_adds_up_and_lossless_layers_absorb_nothing() {
        let spectrum = solve(&project(grating_on_film(false), "TE+TM", false)).unwrap();
        assert_eq!(spectrum.absorption_layers, ["Layer 1", "Layer 2"]);
        for mode in [&spectrum.samples[0].te, &spectrum.samples[0].tm] {
            let mode = mode.as_ref().unwrap();
            let total: f64 = mode.layer_absorption.iter().sum();
            assert!((total - (1.0 - mode.power_balance)).abs() < 1e-12, "{total} vs {}", 1.0 - mode.power_balance);
            assert!(mode.layer_absorption[0].abs() < 1e-12, "grating absorbs {}", mode.layer_absorption[0]);
            assert!(mode.layer_absorption[1] > 0.1);
        }
    }

    /// Poynting's theorem in the film: the power lost between its top and bottom equals the volume integral of
    /// k0 |Im eps| |E|^2 over the field map (per unit incident power n_in cos(theta) |E_inc|^2).
    #[test]
    fn film_absorption_equals_the_field_map_volume_integral() {
        let (d, n, k) = FILM;
        let request = monitor(129, 801, 0.3, 0.3 + d - 1e-12);
        let spectrum = field_map(&project(grating_on_film(false), "TE+TM", false), &request).unwrap();
        let loss = 2.0 * n * k;
        let dz = d / 800.0;
        for (mode, grid) in modes(&spectrum) {
            // The mean over one period (128 distinct x samples resolve every harmonic of |E|^2 exactly).
            let mean = |row: usize| (0..128).map(|col| fields::intensity_at(grid, row * 129 + col)).sum::<f64>() / 128.0;
            let integral: f64 = (0..801).map(|row| mean(row) * if row == 0 || row == 800 { 0.5 } else { 1.0 }).sum::<f64>() * dz;
            let volume = TAU / WAVELENGTH * loss * integral / THETA.to_radians().cos();
            let flux = mode.layer_absorption[1];
            assert!((volume - flux).abs() < 1e-6 * flux, "volume {volume} vs flux {flux}");
        }
    }

    #[test]
    fn incident_field_far_above_a_bare_interface_is_the_fresnel_standing_wave() {
        let request = monitor(3, 41, -1.0, -0.01);
        let spectrum = field_map(&project(json!([]), "TE+TM", false), &request).unwrap();
        let map = spectrum.field_map.as_ref().unwrap();
        let theta = THETA.to_radians();
        let (n, cos_in) = (1.45_f64, theta.cos());
        let cos_out = (1.0 - (theta.sin() / n).powi(2)).sqrt();
        let rs = (cos_in - n * cos_out) / (cos_in + n * cos_out);
        let kz = TAU / WAVELENGTH * cos_in;
        let grid = map.te.as_ref().unwrap();
        for (row, &z) in map.z_um.iter().enumerate() {
            // |exp(-i kz z) + r exp(i kz z)|^2 for TE.
            let expected = 1.0 + rs * rs + 2.0 * rs * (2.0 * kz * z).cos();
            let got = fields::intensity_at(grid, row * 3 + 1);
            assert!((got - expected).abs() < 1e-12, "z {z}: {got} vs {expected}");
        }
    }

    #[test]
    fn stripes_in_a_2d_cell_give_the_1d_field_map_and_absorption() {
        let request = monitor(21, 61, -0.2, 0.6);
        let one = field_map(&project(grating_on_film(false), "TE+TM", false), &request).unwrap();
        let two = field_map(&project(grating_on_film(true), "TE+TM", true), &request).unwrap();
        assert_eq!(two.field_map.as_ref().unwrap().interfaces_um.len(), 3);
        for ((a, grid_a), (b, grid_b)) in modes(&one).into_iter().zip(modes(&two)) {
            for (x, y) in a.layer_absorption.iter().zip(&b.layer_absorption) {
                assert!((x - y).abs() < 1e-9, "absorption {x} vs {y}");
            }
            for index in 0..21 * 61 {
                let (x, y) = (fields::intensity_at(grid_a, index), fields::intensity_at(grid_b, index));
                assert!((x - y).abs() < 1e-8 * (1.0 + x), "point {index}: 1D {x} vs 2D {y}");
            }
        }
    }

    #[test]
    fn field_map_rejects_oversized_grids() {
        let error = field_map(&project(json!([]), "TE", false), &monitor(401, 801, -1.0, 1.0)).err().expect("an error");
        assert!(error.contains("at most"), "{error}");
    }
}

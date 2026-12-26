use crate::materials::PresetMaterialRegions;
use faer::{c64, prelude::Solve, Mat, Side};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::f64::consts::{PI, TAU};

pub(crate) mod convergence;
mod li;
mod nvf;
#[cfg(test)]
mod metal_tests;
mod vector;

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
) -> Result<Vec<Layer>> {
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
    let materials = s.preset_material_regions.as_ref();
    for (i, &thickness) in s.spacer_thicknesses_um.iter().enumerate().rev() {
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
    for layer in exit_layers {
        layers.push(uniform_layer(
            layer.thickness_nm / 1000.0,
            layer.refractive_index_real,
            layer.refractive_index_imag,
        )?);
    }
    Ok(layers)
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

fn make_custom_layers(common: &Setup, definitions: &[CustomLayer]) -> Result<Vec<Layer>> {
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
    for (i, definition) in definitions.iter().enumerate() {
        let layer_number = i + 1;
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
    Ok(layers)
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

fn solve_polarization(
    s: &Setup,
    layers: &[Layer],
    wavelength: f64,
    kx: &[f64],
    directions: &OrderDirections,
    tm: bool,
) -> Result<Efficiencies> {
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
            Ok((f_new, g_new, forward))
        };
        let (next_f, next_g, forward) =
            step().map_err(|err| format!("Layer {}: {err}", index + 1))?;
        f = next_f;
        g = next_g;
        forward_steps.push(forward);
    }

    // Eliminate R from the two entrance equations before solving for T1.
    let boundary = Matrix::from_fn(n, n, |i, j| g[(i, j)] + I * yc[i] * f[(i, j)]);
    let mut rhs = Matrix::zeros(n, 1);
    rhs[(incident, 0)] = 2.0 * I * yc[incident];
    let mut t = boundary.partial_piv_lu().solve(rhs);
    let mut r = &f * &t;
    r[(incident, 0)] -= c64::new(1.0, 0.0);
    for forward in forward_steps.iter().rev() {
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
    Ok(Efficiencies {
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
    })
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
    if project.application != "rcwa" || project.format != "fullmeta-rcwa/1" {
        return Err("Expected a FullMeta RCWA task document.".into());
    }
    let s = &project.model.setup;
    s.validate()?;
    let wavelengths = s.wavelengths()?;
    if let Some(dispersion) = &project.dispersion {
        // The setup belongs to the active operation (including convergence overrides).
        // Only the optical properties of the structure vary across this grid.
        if wavelengths.len() > 1 {
            dispersion.at(*wavelengths.last().unwrap())?;
        }
        let mut cases = wavelengths.iter().map(|&wavelength| {
            let resolved: Project = serde_json::from_value(dispersion.at(wavelength)?)
                .map_err(|e| e.to_string())?;
            solve_fixed(s, &resolved.model.structure, &[wavelength])
        });
        let mut spectrum = cases.next().ok_or("Empty wavelength sweep.")??;
        for case in cases { spectrum.append_parameter_case(case?)?; }
        spectrum.wdl_te_db = wdl(&spectrum.samples, |sample| sample.te.as_ref());
        spectrum.wdl_tm_db = wdl(&spectrum.samples, |sample| sample.tm.as_ref());
        return Ok(spectrum);
    }
    solve_fixed(s, &project.model.structure, &wavelengths)
}

fn solve_fixed(s: &Setup, structure: &Structure, wavelengths: &[f64]) -> Result<Spectrum> {
    let layers = match structure {
        Structure::Preset(preset, exit_layers) => make_preset_layers(s, preset, exit_layers)?,
        Structure::Custom(definitions) => make_custom_layers(s, definitions)?,
        Structure::Vector(period_y, definitions) => {
            return vector::solve(s, *period_y, definitions, wavelengths)
        }
    };
    if s.fourier_order_y != 0 || s.transmitted_order_y != 0 || s.azimuth_angle_deg != 0.0 {
        return Err("A y Fourier order or nonzero azimuth requires a 2D-periodic stack.".into());
    }
    let order = s.fourier_order as i32;
    let orders: Vec<_> = (-order..=order).collect();
    // Each wavelength reuses the same layer matrices and has an independent solve.
    // Limit concurrency because each recursion stores a dense forward matrix per layer.
    let bytes_per_wavelength = layers.len() * orders.len().pow(2) * size_of::<c64>();
    let threads = (256 * 1024 * 1024 / bytes_per_wavelength.max(1)).clamp(1, 8);
    let incident_kx = s.incident_index * s.incidence_angle_deg.to_radians().sin();
    let solve_grid = || {
        wavelengths
            .par_iter()
            .map(|&wavelength| {
                let kx: Vec<_> = orders
                    .iter()
                    .map(|&m| incident_kx - m as f64 * wavelength / s.period_um)
                    .collect();
                let order_directions = OrderDirections::new(
                    kx.iter().map(|&x| [x, 0.0]), s.incident_index, s.exit_index,
                );
                let calculate = |tm| {
                    solve_polarization(s, &layers, wavelength, &kx, &order_directions, tm).map_err(|err| {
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
                let pdl_db = te
                    .as_ref()
                    .zip(tm.as_ref())
                    .and_then(|(te, tm)| {
                        log_ratio_db(te.selected_transmittance, tm.selected_transmittance)
                    })
                    .map(f64::abs);
                Ok(Sample {
                    wavelength_um: wavelength,
                    te,
                    tm,
                    pdl_db,
                    order_directions,
                    field_reference: None,
                    phase_reference: None,
                })
            })
            .collect::<Result<Vec<Sample>>>()
    };
    let samples = if wavelengths.len() == 1 {
        solve_grid()?
    } else {
        let pool = rayon::ThreadPoolBuilder::new()
            .num_threads(threads.min(std::thread::available_parallelism().map_or(1, |n| n.get())))
            .build()
            .map_err(|err| format!("Could not start the wavelength workers: {err}"))?;
        pool.install(solve_grid)?
    };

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
        samples,
    })
}

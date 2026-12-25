use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

const BANDS: [&str; 3] = ["bottom", "middle", "top"];
const FILM_COUNT: usize = 14;
type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Copy, Deserialize, Serialize)]
pub struct MaterialIndex {
    pub n: f64,
    pub k: f64,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PresetMaterialRegions {
    pub substrate: MaterialIndex,
    pub film_indices: [MaterialIndex; FILM_COUNT],
    pub ridge_indices: [f64; 3],
    pub groove_indices: [f64; 3],
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Material {
    name: String,
    dispersion: Option<String>,
    refractive_index_real: f64,
    refractive_index_imag: f64,
    regions: Vec<String>,
}

struct Assignments<'a> {
    owners: HashMap<&'a str, Vec<&'a Material>>,
    used: HashSet<String>,
}

impl<'a> Assignments<'a> {
    fn new(library: &'a [Material]) -> Result<Self> {
        let mut owners: HashMap<_, Vec<_>> = HashMap::new();
        for material in library {
            if !material.refractive_index_real.is_finite()
                || material.refractive_index_real <= 0.0
                || !material.refractive_index_imag.is_finite()
                || material.refractive_index_imag < 0.0
            {
                return Err(format!(
                    "Material '{}' requires positive n and nonnegative k.",
                    material.name
                ));
            }
            for region in &material.regions {
                owners.entry(region.as_str()).or_default().push(material);
            }
        }
        Ok(Self {
            owners,
            used: HashSet::new(),
        })
    }

    fn index(&mut self, id: &str, label: &str, allows_loss: bool) -> Result<MaterialIndex> {
        if !self.used.insert(id.to_owned()) {
            return Err(format!("Duplicate RCWA layer ID in {label}."));
        }
        let material = match self.owners.get(id).map(Vec::as_slice) {
            Some([material]) => material,
            Some(_) => return Err(format!("Assign only one material to {label}.")),
            None => return Err(format!("Assign a material to {label} in Materials.")),
        };
        let k = material.refractive_index_imag;
        if !allows_loss && (k != 0.0 || material.dispersion.as_deref().is_some_and(|law| law != "constant")) {
            return Err(format!("{label} requires a constant lossless material (k = 0)."));
        }
        Ok(MaterialIndex {
            n: material.refractive_index_real,
            k,
        })
    }

    fn assign_layers(&mut self, layers: &mut [Value]) -> Result<()> {
        for layer in layers {
            let id = layer
                .get("id")
                .and_then(Value::as_str)
                .ok_or("A layer is missing its ID.")?;
            let name = layer.get("name").and_then(Value::as_str).unwrap_or(id);
            let layer_type = layer.get("type").and_then(Value::as_str);
            let vector = matches!(layer_type, Some("rectangular2d" | "circular2d"));
            if vector || matches!(layer_type, Some("rectangular" | "tapered")) {
                let ridge = self.index(
                    &format!("layer/{id}/ridge"),
                    &format!("{name} · {}", if vector { "Inclusion" } else { "Ridge" }),
                    true,
                )?;
                let groove = self.index(
                    &format!("layer/{id}/groove"),
                    &format!("{name} · {}", if vector { "Background" } else { "Groove" }),
                    true,
                )?;
                layer["ridgeIndex"] = json!(ridge.n);
                layer["grooveIndex"] = json!(groove.n);
                layer["ridgeExtinction"] = json!(ridge.k);
                layer["grooveExtinction"] = json!(groove.k);
            } else {
                let index = self.index(&format!("layer/{id}/bulk"), name, true)?;
                layer["refractiveIndexReal"] = json!(index.n);
                layer["refractiveIndexImag"] = json!(index.k);
            }
        }
        Ok(())
    }
}

pub fn resolve(document: &mut Value) -> Result<()> {
    let Some(model) = document.get_mut("model").and_then(Value::as_object_mut) else {
        return Ok(());
    };
    let Some(library) = model.remove("materialLibrary") else {
        return Ok(());
    };
    let library: Vec<Material> = serde_json::from_value(library)
        .map_err(|err| format!("Invalid RCWA material library: {err}"))?;
    let mut assignments = Assignments::new(&library)?;
    let incident = assignments.index("incident", "Incident half-space", false)?;
    let exit = assignments.index("exit", "Exit half-space", false)?;
    if let Some(custom) = model.get_mut("customGeometry") {
        let layers = custom
            .get_mut("layers")
            .and_then(Value::as_array_mut)
            .ok_or("Missing custom geometry layers.")?;
        assignments.assign_layers(layers)?;
        model.insert(
            "ports".into(),
            json!({ "incidentIndex": incident.n, "exitIndex": exit.n }),
        );
        return Ok(());
    }

    let mut film_indices = [MaterialIndex { n: 1.0, k: 0.0 }; FILM_COUNT];
    for (i, index) in film_indices.iter_mut().enumerate().rev() {
        let label = format!("f{}", i + 1);
        *index = assignments.index(&format!("film/{label}"), &format!("Film {label}"), true)?;
    }
    let substrate = assignments.index("substrate", "Finite substrate", true)?;
    let mut ridge_indices = [0.0; 3];
    let mut groove_indices = [0.0; 3];
    for (i, band) in BANDS.iter().enumerate() {
        ridge_indices[i] = assignments
            .index(
                &format!("grating/{band}/ridge"),
                &format!("{band} grating · Ridge"),
                false,
            )?
            .n;
        groove_indices[i] = assignments
            .index(
                &format!("grating/{band}/groove"),
                &format!("{band} grating · Groove"),
                false,
            )?
            .n;
    }
    let regions = PresetMaterialRegions {
        substrate,
        film_indices,
        ridge_indices,
        groove_indices,
    };
    let section = if model.contains_key("setup") {
        "setup"
    } else {
        "materials"
    };
    let preset = model
        .get_mut(section)
        .and_then(Value::as_object_mut)
        .ok_or("Missing preset material section.")?;
    preset.extend([
        ("incidentIndex".into(), json!(incident.n)),
        ("exitIndex".into(), json!(exit.n)),
        ("airIndex".into(), json!(groove_indices[0])),
        ("silicaIndex".into(), json!(substrate.n)),
        ("titaniaIndex".into(), json!(ridge_indices[1])),
        ("presetMaterialRegions".into(), json!(regions)),
    ]);
    if let Some(layers) = model.get_mut("layers").and_then(Value::as_array_mut) {
        assignments.assign_layers(layers)?;
    }
    Ok(())
}

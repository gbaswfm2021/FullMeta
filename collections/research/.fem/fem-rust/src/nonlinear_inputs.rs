//! Bind dimensioned model inputs to generic nonlinear quadrature samples.
use crate::nonlinear_setup::{self, ModelBoundaries};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

struct Coordinate {
    name: String,
    axis: usize,
}
struct Stabilization {
    name: String,
    diffusivity: String,
    factor: f64,
}

pub(crate) struct SampleInputs {
    by_tag: HashMap<usize, HashMap<String, f64>>,
    coordinates: Vec<Coordinate>,
    speed: Option<String>,
    stabilization: Vec<Stabilization>,
}

impl SampleInputs {
    pub(crate) fn prepare(
        mut materials: HashMap<usize, HashMap<String, f64>>,
        model: &Value,
        boundaries: &ModelBoundaries,
        parameters: &HashMap<String, crate::model_expression::Scalar>,
        declaration: &Value,
    ) -> Result<Self, String> {
        if materials.is_empty()
            || materials.values().any(|values| {
                values
                    .iter()
                    .any(|(name, value)| name.is_empty() || !value.is_finite())
            })
        {
            return Err("Nonlinear sampling needs finite, named material inputs.".into());
        }
        let mut global = HashMap::<String, f64>::new();
        if let Some(rows) = declaration.get("referenceInputs") {
            for row in rows
                .as_array()
                .ok_or("Nonlinear referenceInputs must be an array.")?
            {
                let name = row
                    .get("symbol")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty() && s.len() <= 128)
                    .ok_or("Nonlinear reference input needs a symbol.")?;
                let value =
                    nonlinear_setup::scalar_source(row, model, boundaries, parameters, &materials)?;
                if global.insert(name.to_owned(), value).is_some() {
                    return Err("Duplicate nonlinear reference input.".into());
                }
            }
        }
        if let Some(constants) = declaration.get("constants") {
            for (name, value) in constants
                .as_object()
                .ok_or("Nonlinear constants must be an object.")?
            {
                let value = value
                    .as_f64()
                    .filter(|v| v.is_finite())
                    .ok_or("Nonlinear constant must be finite.")?;
                if name.is_empty() || global.insert(name.clone(), value).is_some() {
                    return Err("Nonlinear constant is empty or duplicates an input.".into());
                }
            }
        }
        let derived = declaration
            .get("derivedCoefficients")
            .map(crate::coefficient_expr::CoefficientExpressions::from_json)
            .transpose()?;
        for values in materials.values_mut() {
            for (name, &value) in &global {
                if values.insert(name.clone(), value).is_some() {
                    return Err(format!(
                        "Nonlinear input {name:?} shadows a material symbol."
                    ));
                }
            }
            if let Some(derived) = &derived {
                for (name, value) in derived.evaluate_real_with_derivatives(values, &[])? {
                    if values.insert(name.clone(), value.value).is_some() {
                        return Err(format!(
                            "Derived nonlinear input {name:?} shadows another input."
                        ));
                    }
                }
            }
        }
        let mut coordinates = Vec::new();
        let mut names = HashSet::new();
        if let Some(rows) = declaration.get("coordinates") {
            for row in rows
                .as_array()
                .ok_or("Nonlinear coordinates must be an array.")?
            {
                let name = row
                    .get("symbol")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty() && s.len() <= 128)
                    .ok_or("Nonlinear coordinate needs a symbol.")?;
                let axis = match row.get("axis").and_then(Value::as_str) {
                    Some("x") => 0,
                    Some("y") => 1,
                    Some("z") => 2,
                    _ => return Err("Nonlinear coordinate axis must be x, y or z.".into()),
                };
                if !names.insert(name.to_owned())
                    || materials.values().any(|v| v.contains_key(name))
                {
                    return Err("Nonlinear coordinate shadows another input.".into());
                }
                coordinates.push(Coordinate {
                    name: name.into(),
                    axis,
                });
            }
        }
        let mut stabilization = Vec::new();
        let speed = if let Some(config) = declaration.get("stabilization") {
            let speed = config
                .get("speedSymbol")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .ok_or("Nonlinear stabilization needs speedSymbol.")?
                .to_owned();
            let rows = config
                .get("outputs")
                .and_then(Value::as_array)
                .filter(|v| !v.is_empty())
                .ok_or("Nonlinear stabilization needs outputs.")?;
            for row in rows {
                let name = row
                    .get("symbol")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .ok_or("Nonlinear stabilization output needs a symbol.")?;
                let diffusivity = row
                    .get("diffusivitySymbol")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .ok_or("Nonlinear stabilization output needs a diffusivity symbol.")?;
                let factor = row
                    .get("factor")
                    .and_then(Value::as_f64)
                    .filter(|v| v.is_finite() && *v >= 0.)
                    .ok_or("Nonlinear stabilization factor must be finite and nonnegative.")?;
                if !names.insert(name.to_owned())
                    || materials.values().any(|v| {
                        v.contains_key(name)
                            || !v.contains_key(diffusivity)
                            || !v.contains_key(&speed)
                    })
                {
                    return Err(
                        "Nonlinear stabilization names conflict or lack input values.".into(),
                    );
                }
                stabilization.push(Stabilization {
                    name: name.into(),
                    diffusivity: diffusivity.into(),
                    factor,
                });
            }
            Some(speed)
        } else {
            None
        };
        Ok(Self {
            by_tag: materials,
            coordinates,
            speed,
            stabilization,
        })
    }

    pub(crate) fn sample(
        &self,
        tag: usize,
        point: [f64; 3],
        length: f64,
    ) -> Result<HashMap<String, f64>, String> {
        if point.iter().any(|v| !v.is_finite()) {
            return Err("Nonlinear quadrature point must be finite.".into());
        }
        let mut values = self
            .by_tag
            .get(&tag)
            .cloned()
            .ok_or_else(|| format!("No nonlinear material for tag {tag}."))?;
        for coordinate in &self.coordinates {
            values.insert(coordinate.name.clone(), point[coordinate.axis]);
        }
        if let Some(speed) = &self.speed {
            let speed = values[speed];
            for rule in &self.stabilization {
                let tau = crate::stabilization::advection_diffusion_time(
                    length,
                    speed,
                    values[&rule.diffusivity],
                )? * rule.factor;
                if !tau.is_finite() {
                    return Err("Nonlinear stabilization is not finite.".into());
                }
                values.insert(rule.name.clone(), tau);
            }
        }
        Ok(values)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn combines_material_coordinate_and_element_stabilization_inputs() {
        let boundaries = ModelBoundaries {
            prescribed: vec![],
            normals: vec![],
            selected: vec![],
        };
        let config = json!({"referenceInputs":[{"symbol":"speed","constant":1.}],
            "constants":{"source":0.},"coordinates":[{"symbol":"radius","axis":"y"}],
            "derivedCoefficients":{"nu2":{"multiply":[2,{"symbol":"nu"}]}},
            "stabilization":{"speedSymbol":"speed","outputs":[{"symbol":"tau","diffusivitySymbol":"nu2","factor":0.5}]}});
        let source = SampleInputs::prepare(
            HashMap::from([(7, HashMap::from([("nu".into(), 0.01)]))]),
            &json!({}),
            &boundaries,
            &HashMap::new(),
            &config,
        )
        .unwrap();
        let values = source.sample(7, [0.2, 0.3, 0.], 0.1).unwrap();
        assert_eq!(values["radius"], 0.3);
        assert_eq!(values["nu2"], 0.02);
        assert!(
            (values["tau"]
                - 0.5 * crate::stabilization::advection_diffusion_time(0.1, 1., 0.02).unwrap())
            .abs()
                < 1e-14
        );
        assert!(source.sample(8, [0., 0., 0.], 0.1).is_err());
    }
}

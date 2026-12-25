//! Room-temperature Johnson & Christy data (1972), via refractiveindex.info (CC0).
//! Each row is vacuum wavelength in um, n, k. The solver uses n - i k.
use serde_json::Value;
use std::{collections::HashMap, sync::OnceLock};

type Table = Vec<[f64; 3]>;
type Result<T> = std::result::Result<T, String>;

fn metals() -> &'static HashMap<String, Table> {
    static TABLES: OnceLock<HashMap<String, Table>> = OnceLock::new();
    TABLES.get_or_init(|| {
        serde_json::from_str(include_str!("../../data/johnson-christy.json"))
            .expect("invalid embedded optical constants")
    })
}

fn parse_table(text: &str) -> Result<Table> {
    let mut table = Vec::new();
    for row in text.split([';', '\n']).filter(|s| !s.trim().is_empty()) {
        let fields = row
            .split(|c: char| c == ',' || c.is_whitespace())
            .filter(|s| !s.is_empty())
            .map(str::parse::<f64>)
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(|_| format!("Invalid n,k row '{row}'."))?;
        let [w, n, k]: [f64; 3] = fields
            .try_into()
            .map_err(|_| "Expected wavelength (um), n, k per row.")?;
        if ![w, n, k].iter().all(|v| v.is_finite())
            || w <= 0.0
            || n <= 0.0
            || k < 0.0
            || table.last().is_some_and(|prev: &[f64; 3]| w <= prev[0])
        {
            return Err("Use strictly increasing positive wavelengths, n > 0 and k >= 0.".into());
        }
        table.push([w, n, k]);
    }
    if !(2..=10000).contains(&table.len()) {
        return Err("Provide 2 to 10000 wavelength, n, k rows.".into());
    }
    Ok(table)
}

fn interpolate(table: &[[f64; 3]], wavelength: f64) -> Result<[f64; 2]> {
    let lo = table[0][0];
    let hi = table[table.len() - 1][0];
    let tolerance = 32.0 * f64::EPSILON * wavelength.abs();
    if !wavelength.is_finite() || wavelength < lo - tolerance || wavelength > hi + tolerance {
        return Err(format!(
            "Wavelength {wavelength:.9} um is outside {lo}–{hi} um. Extrapolation is disabled."
        ));
    }
    let x = wavelength.clamp(lo, hi);
    let i = table.partition_point(|row| row[0] < x);
    let [b, nb, kb] = table[i];
    if b == x {
        return Ok([nb, kb]);
    }
    let [a, na, ka] = table[i - 1];
    let t = (x - a) / (b - a);
    Ok([na + t * (nb - na), ka + t * (kb - ka)])
}

struct Curve {
    index: usize,
    name: String,
    rows: Table,
}

pub(crate) struct Dispersion {
    document: Value,
    curves: Vec<Curve>,
}

impl Dispersion {
    // Definitions have already been evaluated. Keep a copy only for dispersive runs.
    pub(crate) fn prepare(input: &mut Value) -> Result<Option<Self>> {
        let Some(library) = input
            .pointer_mut("/model/materialLibrary")
            .and_then(Value::as_array_mut)
        else {
            return Ok(None);
        };
        let mut curves = vec![];
        for (index, material) in library.iter_mut().enumerate() {
            if material["regions"].as_array().is_some_and(Vec::is_empty) {
                continue;
            }
            let law = material
                .get("dispersion")
                .map_or(Some("constant"), Value::as_str)
                .ok_or("Invalid material dispersion selection.")?;
            let name = format!(
                "{} ({law})",
                material["name"].as_str().unwrap_or("Material")
            );
            let rows = match law {
                "constant" => continue,
                "table" => parse_table(material["nkTable"].as_str().unwrap_or(""))
                    .map_err(|e| format!("{name}: {e}"))?,
                key => metals()
                    .get(key)
                    .ok_or_else(|| format!("Unknown optical model {name}."))?
                    .clone(),
            };
            // An initial assignment allows setup validation before a sweep or convergence
            // operation specifies its actual wavelengths. Never use it as a solved index.
            material["refractiveIndexReal"] = rows[0][1].into();
            material["refractiveIndexImag"] = rows[0][2].into();
            curves.push(Curve { index, name, rows });
        }
        Ok((!curves.is_empty()).then(|| Self {
            document: input.clone(),
            curves,
        }))
    }

    pub(crate) fn at(&self, wavelength: f64) -> Result<Value> {
        let mut document = self.document.clone();
        for curve in &self.curves {
            let [n, k] =
                interpolate(&curve.rows, wavelength).map_err(|e| format!("{}: {e}", curve.name))?;
            let material = &mut document["model"]["materialLibrary"][curve.index];
            material["refractiveIndexReal"] = n.into();
            material["refractiveIndexImag"] = k.into();
        }
        crate::materials::resolve(&mut document)?;
        Ok(document)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn measured_nodes_and_interpolation() {
        for (metal, pair) in [
            ("Au", [0.14, 4.542]),
            ("Ag", [0.03, 5.242]),
            ("Cu", [0.24, 4.665]),
        ] {
            let table = &metals()[metal];
            assert_eq!(table.len(), 49);
            assert_eq!(interpolate(table, 0.756).unwrap(), pair);
            assert!(interpolate(table, 1.937 + f64::EPSILON).is_ok());
            assert!(interpolate(table, 1.94).is_err());
            assert!(interpolate(table, 0.18).is_err());
        }
        let table = parse_table("0.5,1,2; 1 2 4").unwrap();
        assert_eq!(interpolate(&table, 0.75).unwrap(), [1.5, 3.0]);
        for bad in [
            "0.5 1 2",
            "0.5 1 2;0.5 1 2",
            "1 2 -3;2 3 4",
            "1 NaN 0;2 3 4",
        ] {
            assert!(parse_table(bad).is_err());
        }
    }
}

use super::*;
use crate::solve_request;

fn bars(metal: &str) -> Value {
    json!({"application":"rcwa", "format":"fullmeta-rcwa/1","model":{
        "customGeometry":{"periodUm":0.3,"periodYUm":0.32,"layers":[{
            "id":"bar","type":"rectangular2d","fillX":0.42,"fillY":0.6,"thicknessUm":0.035
        }]},
        "materialLibrary":[
            {"name":"Air","regions":["incident","layer/bar/groove"],"refractiveIndexReal":1,"refractiveIndexImag":0},
            {"name":"Glass","regions":["exit"],"refractiveIndexReal":1.45,"refractiveIndexImag":0},
            {"name":"Metal","dispersion":metal,"regions":["layer/bar/ridge"],"refractiveIndexReal":1,"refractiveIndexImag":0}
        ],
        "customStudy":{"convolution":"li","fourierOrder":1,"fourierOrderY":1,"transmittedOrder":0,"transmittedOrderY":0,
            "wavelengthStartUm":0.756,"wavelengthEndUm":0.8211,"wavelengthStepUm":0.03255},
        "excitation":{"polarization":"TE+TM","incidenceAngleDeg":0,"azimuthAngleDeg":0},
        "ports":{}
    }})
}

fn near(a: f64, b: f64) {
    assert!((a - b).abs() < 1e-8, "{a} differs from {b}");
}

// Fresnel slab between air and glass at normal incidence, independent of RCWA matrices.
fn slab(index: c64, wavelength: f64) -> (f64, f64) {
    let a = (1.0 - index) / (1.0 + index);
    let b = (index - 1.45) / (index + 1.45);
    let phase = (-I * index * (TAU * 0.035 / wavelength)).exp();
    let denominator = 1.0 + a * b * phase * phase;
    let r = (a + b * phase * phase) / denominator;
    let t = (1.0 + a) * (1.0 + b) * phase / denominator;
    (r.norm_sqr(), 1.45 * t.norm_sqr())
}

#[test]
fn dispersive_films_match_fresnel_at_nodes_and_midpoint() {
    for (metal, first, last) in [
        ("Au", (0.14, 4.542), (0.16, 5.083)),
        ("Ag", (0.03, 5.242), (0.04, 5.727)),
    ] {
        let mut request = bars(metal);
        let m = &mut request["model"];
        m["customGeometry"]["layers"][0] = json!({"id":"bar","type":"uniform","thicknessUm":0.035});
        m["materialLibrary"][2]["regions"] = json!(["layer/bar/bulk"]);
        let run = solve_request(&request).unwrap();
        assert_eq!(run.samples.len(), 3);
        for (j, s) in run.samples.iter().enumerate() {
            let x = j as f64 / 2.0;
            let nk = c64::new(
                first.0 * (1.0 - x) + last.0 * x,
                -(first.1 * (1.0 - x) + last.1 * x),
            );
            let (r, t) = slab(nk, s.wavelength_um);
            for mode in [&s.te, &s.tm] {
                let mode = mode.as_ref().unwrap();
                near(mode.reflectance, r);
                near(mode.transmittance, t);
                assert!(mode.power_balance < 1.0);
            }
        }
    }
}

#[test]
fn li_and_nvf_stripe_limits_match_scalar_and_harmonic_mean() {
    for method in ["li", "nvf"] {
        stripe_limit(method);
    }
}

fn stripe_limit(method: &str) {
    let mut request = bars("Au");
    request["model"]["customStudy"]["convolution"] = json!(method);
    for order in [0, 3] {
        request["model"]["customStudy"]["fourierOrder"] = json!(order);
        request["model"]["customStudy"]["fourierOrderY"] = json!(0);
        request["model"]["customGeometry"]["layers"][0]["fillY"] = json!(1);
        let vector = solve_request(&request).unwrap();
        let mut scalar = request.clone();
        let geometry = &mut scalar["model"]["customGeometry"];
        geometry.as_object_mut().unwrap().remove("periodYUm");
        geometry["layers"][0] =
            json!({"id":"bar","type":"rectangular","thicknessUm":0.035,"fill":0.42});
        let one = solve_request(&scalar).unwrap();
        for (s, v) in one.samples.iter().zip(&vector.samples) {
            for (a, b) in [(&s.tm, &v.tm), (&s.te, &v.te)] {
                let (a, b) = (a.as_ref().unwrap(), b.as_ref().unwrap());
                near(a.reflectance, b.reflectance);
                near(a.transmittance, b.transmittance);
            }
        }
        if order == 0 {
            let eps = c64::new(0.14, -4.542).powi(2);
            let s = &vector.samples[0];
            let harmon = (0.42 / eps + 0.58).inv();
            near(
                s.tm.as_ref().unwrap().transmittance,
                slab(harmon.sqrt(), 0.756).1,
            );
            near(
                s.te.as_ref().unwrap().transmittance,
                slab((eps * 0.42 + 0.58).sqrt(), 0.756).1,
            );
        }
    }
}

#[test]
fn circular_silver_respects_passivity_and_rotation() {
    let mut request = bars("Ag");
    request["model"]["customStudy"]["convolution"] = json!("nvf");
    request["model"]["customGeometry"]["periodYUm"] = json!(0.3);
    request["model"]["customGeometry"]["layers"][0] =
        json!({"type":"circular2d","id":"bar","radiusUm":0.09,"thicknessUm":0.035});
    for s in solve_request(&request).unwrap().samples {
        let (a, b) = (s.te.unwrap(), s.tm.unwrap());
        near(a.transmittance, b.transmittance);
        near(a.reflectance, b.reflectance);
        assert!(a.power_balance < 1.0 && a.transmittance > 0.0);
    }
}

#[test]
fn dispersion_follows_active_study_wavelength_and_rejects_extrapolation() {
    let mut request = bars("table");
    request["model"]["materialLibrary"][2]["nkTable"] = json!("0.5,1,2; 0.7,2,3");
    assert!(solve_request(&request)
        .err()
        .unwrap()
        .to_string()
        .contains("outside"));
    request["convergence"] = json!({"wavelengthUm":0.6,"truncations":[[0,0],[1,1]],
        "targetOrder":[0,0],"tolerancePercentagePoints":0.1});
    let run = solve_request(&request).unwrap();
    let mut fixed = bars("constant");
    fixed["model"]["materialLibrary"][2]["refractiveIndexReal"] = json!(1.5);
    fixed["model"]["materialLibrary"][2]["refractiveIndexImag"] = json!(2.5);
    fixed["model"]["customStudy"]["wavelengthStartUm"] = json!(0.6);
    fixed["model"]["customStudy"]["wavelengthEndUm"] = json!(0.6);
    let expected = solve_request(&fixed).unwrap();
    near(
        run.samples[0].tm.as_ref().unwrap().transmittance,
        expected.samples[0].tm.as_ref().unwrap().transmittance,
    );
}

#[test]
fn automatic_verdict_and_limits() {
    let mut request = bars("constant");
    request["convergence"] = json!({"wavelengthUm":0.75,"targetOrder":[0,0],"truncations":[[0,0],[1,1],[2,2],[3,3]],"tolerancePercentagePoints":0.1,"autoStop":true});
    let report = |r: &Value| serde_json::to_value(solve_request(r).unwrap().convergence).unwrap();
    let result = report(&request);
    assert_eq!(result["status"], "converged");
    assert_eq!(result["stoppedEarly"], true);
    assert_eq!(result["cases"].as_array().unwrap().len(), 3);
    request["convergence"]["targetOrder"] = json!([1, 0]);
    request["convergence"]["truncations"] = json!([[1, 1], [2, 2], [3, 3]]);
    assert_eq!(report(&request)["status"], "noPropagatingOrder");
    request["convergence"]["truncations"] = json!([[1, 1], [12, 12], [13, 13]]);
    assert!(solve_request(&request)
        .err()
        .unwrap()
        .to_string()
        .contains("625"));
}

#[test]
fn nvf_mirror_sectors_match_unreduced_oblique_limit() {
    let mut request = bars("Au");
    request["model"]["customStudy"] = json!({"wavelengthStartUm":0.75,"wavelengthEndUm":0.75,"wavelengthStepUm":0.01,"convolution":"nvf","fourierOrder":2,"fourierOrderY":2,"transmittedOrder":0,"transmittedOrderY":0});
    request["model"]["excitation"]["azimuthAngleDeg"] = json!(23.0);
    let a = solve_request(&request).unwrap();
    request["model"]["excitation"]["incidenceAngleDeg"] = json!(1e-8);
    let b = solve_request(&request).unwrap();
    for (m, v) in [
        (&a.samples[0].te, &b.samples[0].te),
        (&a.samples[0].tm, &b.samples[0].tm),
    ] {
        let (m, v) = (m.as_ref().unwrap(), v.as_ref().unwrap());
        assert!(m.power_balance <= 1.0 + 1e-9);
        near(m.transmittance, v.transmittance);
        near(m.reflectance, v.reflectance);
        for (e, f) in m
            .transmitted_electric_xy
            .iter()
            .flatten()
            .flatten()
            .zip(v.transmitted_electric_xy.iter().flatten().flatten())
        {
            near(*e, *f);
        }
    }
}

fn with_field_map(request: &Value) -> Spectrum {
    let mut request = request.clone();
    request["fieldMap"] = json!({"wavelengthUm":0.756,"xPoints":17,"zPoints":25,"zStartUm":-0.1,"zEndUm":0.15});
    solve_request(&request).unwrap()
}

fn same_absorption(a: &Option<Efficiencies>, b: &Option<Efficiencies>) {
    let (a, b) = (a.as_ref().unwrap(), b.as_ref().unwrap());
    assert_eq!(a.layer_absorption.len(), b.layer_absorption.len());
    for (x, y) in a.layer_absorption.iter().zip(&b.layer_absorption) {
        near(*x, *y);
    }
}

// The study uses mirror sectors here and the field map the full basis. Both take the metal at 0.756 um.
#[test]
fn layer_absorption_in_mirror_sectors_matches_the_full_basis() {
    for method in ["li", "nvf"] {
        let mut request = bars("Au");
        request["model"]["customStudy"]["convolution"] = json!(method);
        request["model"]["customStudy"]["fourierOrder"] = json!(2);
        request["model"]["customStudy"]["fourierOrderY"] = json!(2);
        request["model"]["excitation"]["azimuthAngleDeg"] = json!(23.0);
        let film = json!({"id":"film","name":"Gold film","type":"uniform","thicknessUm":0.02});
        request["model"]["customGeometry"]["layers"].as_array_mut().unwrap().push(film);
        request["model"]["materialLibrary"][2]["regions"] = json!(["layer/bar/ridge", "layer/film/bulk"]);
        let study = solve_request(&request).unwrap();
        let map = with_field_map(&request);
        assert_eq!(study.absorption_layers, ["Layer 1", "Gold film"]);
        assert_eq!(map.samples.len(), 1);
        same_absorption(&study.samples[0].te, &map.samples[0].te);
        same_absorption(&study.samples[0].tm, &map.samples[0].tm);
        for sample in &study.samples {
            for mode in [&sample.te, &sample.tm] {
                let mode = mode.as_ref().unwrap();
                near(mode.layer_absorption.iter().sum(), 1.0 - mode.power_balance);
                assert!(mode.layer_absorption.iter().all(|&value| value > 0.0));
            }
        }
    }
}

#[test]
fn metal_stripes_give_the_same_field_map_in_1d_and_2d() {
    let mut request = bars("Au");
    request["model"]["customStudy"]["fourierOrder"] = json!(3);
    request["model"]["customStudy"]["fourierOrderY"] = json!(0);
    request["model"]["customGeometry"]["layers"][0]["fillY"] = json!(1);
    let two = with_field_map(&request);
    let geometry = &mut request["model"]["customGeometry"];
    geometry.as_object_mut().unwrap().remove("periodYUm");
    geometry["layers"][0] = json!({"id":"bar","type":"rectangular","thicknessUm":0.035,"fill":0.42});
    let one = with_field_map(&request);
    same_absorption(&one.samples[0].te, &two.samples[0].te);
    same_absorption(&one.samples[0].tm, &two.samples[0].tm);
    let (one, two) = (one.field_map.unwrap(), two.field_map.unwrap());
    for (a, b) in [(one.te, two.te), (one.tm, two.tm)] {
        let (a, b) = (a.unwrap(), b.unwrap());
        for index in 0..17 * 25 {
            let (x, y) = (fields::intensity_at(&a, index), fields::intensity_at(&b, index));
            assert!((x - y).abs() < 1e-7 * (1.0 + x), "point {index}: 1D {x}, 2D {y}");
        }
    }
}

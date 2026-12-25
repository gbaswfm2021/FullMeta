//! Scenario-neutral nonlinear volume residual and consistent Jacobian.
//!
//! A declaration binds names to values or gradients of independently sampled
//! state fields, then contracts real coefficient expressions with declared
//! test operators. Quadrature weights (including any geometry measure), field
//! DOFs, units and boundary terms remain the caller's responsibility. This
//! primitive does not expose a Study or implement any particular physics.

use crate::C;
use crate::coefficient_expr::CoefficientExpressions;
use crate::nonlinear_step::{AssemblyMode, Sample};
use crate::weak_form::{BasisSample, VolumeLoadPlan};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap, HashSet};

struct Field {
    id: String,
    components: usize,
}

#[cfg(test)]
mod rans_form_verification_tests {
    use super::*;
    use crate::coefficient_expr::CoefficientExpressions;
    use serde_json::json;

    fn draft() -> Value {
        serde_json::from_str(include_str!(
            "../tests/fixtures/rans-axisymmetric-mean-form-draft.json"
        ))
        .unwrap()
    }

    fn material(radius: f64) -> HashMap<String, f64> {
        HashMap::from([
            ("radius".into(), radius),
            ("Rgas".into(), 287.),
            ("Cp".into(), 1004.5),
            ("mu".into(), 0.01),
            ("Cmu".into(), 0.09),
            ("Ce1".into(), 1.44),
            ("Ce2".into(), 1.92),
            ("sigmaK".into(), 1.),
            ("sigmaE".into(), 1.3),
            ("Pr".into(), 0.72),
            ("Prt".into(), 0.9),
            ("tauMomentum".into(), 0.),
            ("tauPressure".into(), 0.),
            ("tauEnergy".into(), 0.),
            ("tauK".into(), 0.),
            ("tauEps".into(), 0.),
            ("sourceMass".into(), 0.),
            ("sourceMomentumX".into(), 0.),
            ("sourceMomentumR".into(), 0.),
            ("sourceEnergy".into(), 0.),
            ("sourceK".into(), 0.),
            ("sourceEps".into(), 0.),
        ])
    }

    fn simple_shear() -> HashMap<String, f64> {
        let mut values = material(2.);
        values.extend([
            ("u".into(), 4.),
            ("ux".into(), 0.),
            ("ur".into(), 3.),
            ("v".into(), 0.),
            ("vx".into(), 0.),
            ("vr".into(), 0.),
            ("p".into(), 86100.),
            ("px".into(), 0.),
            ("pr".into(), 0.),
            ("T".into(), 300.),
            ("Tx".into(), 0.),
            ("Tr".into(), 0.),
            ("k".into(), 0.4),
            ("kx".into(), 0.),
            ("kr".into(), 0.),
            ("eps".into(), 0.2),
            ("epsx".into(), 0.),
            ("epsr".into(), 0.),
        ]);
        values
    }

    #[test]
    fn declared_standard_closure_matches_simple_shear_and_its_derivatives() {
        let declaration = draft();
        let expressions = CoefficientExpressions::from_json(&declaration["coefficients"]).unwrap();
        let out = expressions
            .evaluate_real_with_derivatives(&simple_shear(), &["k", "eps"])
            .unwrap();
        let tolerance = 1e-12;
        for (name, expected) in [
            ("rho", 1.),
            ("mu_t", 0.072),
            ("stress_xr", 0.246),
            ("production", 0.648),
            ("k_residual", -0.448),
            ("eps_residual", -0.27456),
            ("energy_r_flux", 0.984),
        ] {
            assert!((out[name].value - expected).abs() < tolerance, "{name}");
        }
        assert!((out["mu_t"].derivatives[0] - 0.36).abs() < tolerance);
        assert!((out["mu_t"].derivatives[1] + 0.36).abs() < tolerance);
        assert!((out["production"].derivatives[0] - 3.24).abs() < tolerance);
        assert!((out["production"].derivatives[1] + 3.24).abs() < tolerance);
    }

    #[test]
    fn cylindrical_isotropic_expansion_has_no_deviatoric_stress() {
        let declaration = draft();
        let expressions = CoefficientExpressions::from_json(&declaration["coefficients"]).unwrap();
        let mut values = simple_shear();
        for (name, value) in [
            ("u", 0.),
            ("ux", 0.2),
            ("ur", 0.),
            ("v", 0.4),
            ("vx", 0.),
            ("vr", 0.2),
        ] {
            values.insert(name.into(), value);
        }
        let out = expressions
            .evaluate_real_with_derivatives(&values, &[])
            .unwrap();
        assert!((out["dilatation"].value - 0.6).abs() < 1e-12);
        for name in ["stress_xx", "stress_rr", "stress_tt"] {
            assert!((out[name].value + 2. * 0.4 / 3.).abs() < 1e-12, "{name}");
        }
        assert!(out["stress_xr"].value.abs() < 1e-12);
        assert!((out["production"].value + 0.16).abs() < 1e-12);
    }

    #[test]
    fn element_strong_residuals_match_independent_flux_perturbations() {
        let declaration = draft();
        let expressions = CoefficientExpressions::from_json(&declaration["coefficients"]).unwrap();
        let mut state = simple_shear();
        for (name, value) in [
            ("ux", 0.4),
            ("ur", 0.5),
            ("v", 0.2),
            ("vx", -0.2),
            ("vr", 0.1),
            ("px", 30.),
            ("pr", -20.),
            ("Tx", 0.2),
            ("Tr", -0.4),
            ("kx", 0.03),
            ("kr", -0.02),
            ("epsx", -0.01),
            ("epsr", 0.015),
        ] {
            state.insert(name.into(), value);
        }
        let sample = |dx: f64, dr: f64| {
            let mut inputs = state.clone();
            for (value, x, r) in [
                ("u", "ux", "ur"),
                ("v", "vx", "vr"),
                ("p", "px", "pr"),
                ("T", "Tx", "Tr"),
                ("k", "kx", "kr"),
                ("eps", "epsx", "epsr"),
            ] {
                let next = state[value] + state[x] * dx + state[r] * dr;
                inputs.insert(value.into(), next);
            }
            inputs.insert("radius".into(), state["radius"] + dr);
            expressions
                .evaluate_real_with_derivatives(&inputs, &[])
                .unwrap()
        };
        let h = 1e-5;
        let (center, xp, xm, rp, rm) = (
            sample(0., 0.),
            sample(h, 0.),
            sample(-h, 0.),
            sample(0., h),
            sample(0., -h),
        );
        let dx = |name: &str| (xp[name].value - xm[name].value) / (2. * h);
        let dr = |name: &str| (rp[name].value - rm[name].value) / (2. * h);
        let radius = state["radius"];
        let flux_checks = [
            (
                "stress_div_x",
                dx("stress_xx") + dr("stress_xr") + center["stress_xr"].value / radius,
            ),
            (
                "stress_div_r",
                dx("stress_xr")
                    + dr("stress_rr")
                    + (center["stress_rr"].value - center["stress_tt"].value) / radius,
            ),
            (
                "k_diffusion_div",
                dx("k_x_flux") + dr("k_r_flux") + center["k_r_flux"].value / radius,
            ),
            (
                "eps_diffusion_div",
                dx("eps_x_flux") + dr("eps_r_flux") + center["eps_r_flux"].value / radius,
            ),
            (
                "energy_diffusion_div",
                dx("energy_x_flux") + dr("energy_r_flux") + center["energy_r_flux"].value / radius,
            ),
        ];
        for (name, finite_difference) in flux_checks {
            let analytic = center[name].value;
            assert!(
                (analytic - finite_difference).abs() < 1e-6 * (1. + finite_difference.abs()),
                "{name}: {analytic} versus {finite_difference}"
            );
        }
    }

    #[test]
    fn constant_mean_state_balances_axisymmetric_momentum_on_an_actual_mesh() {
        let plan = NonlinearVolumePlan::from_json(&draft()).unwrap();
        let nodes = [
            [0., 0., 0.],
            [1., 0., 0.],
            [1., 1., 0.],
            [0., 1., 0.],
            [0.5, 0.5, 0.],
        ];
        let cells = [
            ([0, 1, 4], 1),
            ([1, 2, 4], 1),
            ([2, 3, 4], 1),
            ([3, 0, 4], 1),
        ];
        let mesh = NonlinearTriangleMesh::prepare(
            &plan,
            &nodes,
            &cells,
            &json!({"integrationMeasure":{"radiusCoordinate":"y"}}),
            "standard",
        )
        .unwrap();
        assert_eq!(mesh.dof_count(), 30);
        let mut state = vec![0.; 30];
        for node in 0..5 {
            state[2 * node] = 4.;
            state[10 + node] = 86100.;
            state[15 + node] = 300.;
            state[20 + node] = 0.4;
            state[25 + node] = 0.2;
        }
        let sample = mesh
            .assemble(&plan, &state, |_, _, point| Ok(material(point[1])))
            .unwrap();
        // The radial equation separately contains large pressure-flux and
        // hoop contributions; they must cancel at the interior node.
        for dof in [8, 9, 14, 19] {
            assert!(
                sample.residual[dof].abs() < 1e-8,
                "interior DOF {dof} residual {}",
                sample.residual[dof]
            );
        }
        // Homogeneous turbulence without production is not stationary:
        // positive k/epsilon destruction must not be silently omitted.
        assert!(sample.residual[24] > 0.);
        assert!(sample.residual[29] > 0.);
    }

    #[test]
    fn outlet_pressure_traction_balances_a_uniform_stress_state() {
        let plan = NonlinearVolumePlan::from_json(&draft()).unwrap();
        let outlet: Value = serde_json::from_str(include_str!(
            "../tests/fixtures/rans-axisymmetric-outlet-form-draft.json"
        ))
        .unwrap();
        let outlet = NonlinearVolumePlan::from_json(&outlet).unwrap();
        let nodes = [
            [0., 0., 0.],
            [1., 0., 0.],
            [1., 1., 0.],
            [0., 1., 0.],
            [0.5, 0.5, 0.],
        ];
        let cells = [
            ([0, 1, 4], 1),
            ([1, 2, 4], 1),
            ([2, 3, 4], 1),
            ([3, 0, 4], 1),
        ];
        let mesh = NonlinearTriangleMesh::prepare(
            &plan,
            &nodes,
            &cells,
            &json!({"integrationMeasure":{"radiusCoordinate":"y"}}),
            "standard",
        )
        .unwrap();
        let mut state = vec![0.; 30];
        for node in 0..5 {
            state[2 * node] = 4.;
            state[10 + node] = 86100.;
            state[15 + node] = 300.;
            state[20 + node] = 0.4;
            state[25 + node] = 0.2;
        }
        let mut system = mesh
            .assemble(&plan, &state, |_, _, point| Ok(material(point[1])))
            .unwrap();
        mesh.accumulate_boundary(
            &outlet,
            &state,
            &[([1, 2], 7)],
            |_, _, _, normal| {
                Ok(HashMap::from([
                    ("pressureOut".into(), 86100. + 2. * 0.4 / 3.),
                    ("normalX".into(), normal[0]),
                    ("normalR".into(), normal[1]),
                ]))
            },
            &mut system,
        )
        .unwrap();
        for dof in [2, 4] {
            assert!(
                system.residual[dof].abs() < 1e-8,
                "outlet DOF {dof}: {}",
                system.residual[dof]
            );
        }
    }

    #[test]
    fn stabilized_coupled_rans_form_has_a_consistent_mesh_jacobian() {
        let plan = NonlinearVolumePlan::from_json(&draft()).unwrap();
        let nodes = [
            [0., 0., 0.],
            [1., 0., 0.],
            [1., 1., 0.],
            [0., 1., 0.],
            [0.5, 0.5, 0.],
        ];
        let cells = [
            ([0, 1, 4], 1),
            ([1, 2, 4], 1),
            ([2, 3, 4], 1),
            ([3, 0, 4], 1),
        ];
        let mesh = NonlinearTriangleMesh::prepare(
            &plan,
            &nodes,
            &cells,
            &json!({"integrationMeasure":{"radiusCoordinate":"y"}}),
            "standard",
        )
        .unwrap();
        let mut state = vec![0.; 30];
        for (node, point) in nodes.iter().enumerate() {
            let (x, r) = (point[0], point[1]);
            state[2 * node] = 4. + 0.5 * x + r;
            state[2 * node + 1] = 0.2 * r;
            state[10 + node] = 86100. + 50. * x + 20. * r;
            state[15 + node] = 300. + x + 0.5 * r;
            state[20 + node] = 0.4 + 0.01 * x + 0.02 * r;
            state[25 + node] = 0.2 + 0.01 * x + 0.005 * r;
        }
        let assemble = |x: &[f64]| {
            mesh.assemble(&plan, x, |_, _, point| {
                let mut values = material(point[1]);
                for name in ["tauMomentum", "tauPressure", "tauEnergy", "tauK", "tauEps"] {
                    values.insert(name.into(), 0.001);
                }
                Ok(values)
            })
            .unwrap()
        };
        let actual = assemble(&state);
        for column in [8, 9, 14, 19, 24, 29] {
            let h = if column == 14 { 1e-2 } else { 1e-5 };
            let mut plus = state.clone();
            plus[column] += h;
            let mut minus = state.clone();
            minus[column] -= h;
            let (p, m) = (assemble(&plus), assemble(&minus));
            for row in [8, 9, 14, 19, 24, 29] {
                let numerical = (p.residual[row] - m.residual[row]) / (2. * h);
                let derivative = actual.jacobian[row].get(&column).copied().unwrap_or(0.);
                assert!(
                    (numerical - derivative).abs() < 2e-4 * (1. + derivative.abs()),
                    "row {row}, column {column}: {numerical} versus {derivative}"
                );
            }
        }
    }

    #[test]
    fn logarithmic_rans_form_has_a_consistent_coupled_mesh_jacobian() {
        let declaration: Value = serde_json::from_str(include_str!(
            "../tests/fixtures/rans-axisymmetric-log-form-draft.json")).unwrap();
        let plan = NonlinearVolumePlan::from_json(&declaration).unwrap();
        let nodes = [[0.,0.,0.],[1.,0.,0.],[1.,1.,0.],[0.,1.,0.],[0.5,0.5,0.]];
        let cells = [([0,1,4],1),([1,2,4],1),([2,3,4],1),([3,0,4],1)];
        let mesh = NonlinearTriangleMesh::prepare(&plan,&nodes,&cells,
            &json!({"integrationMeasure":{"radiusCoordinate":"y"}}),"standard").unwrap();
        let mut state = vec![0.;30];
        for (node,point) in nodes.iter().enumerate() {
            let (x,r) = (point[0],point[1]);
            state[2*node] = 4. + 0.5*x + r;
            state[2*node+1] = 0.2*r;
            state[10+node] = 86100. + 50.*x + 20.*r;
            state[15+node] = 300. + x + 0.5*r;
            state[20+node] = (0.4_f64 + 0.01*x + 0.02*r).ln();
            state[25+node] = (0.2_f64 + 0.01*x + 0.005*r).ln();
        }
        let assemble = |values: &[f64]| mesh.assemble(&plan,values,|_,_,point| {
            let mut inputs = material(point[1]);
            for name in ["tauMomentum","tauPressure","tauEnergy","tauK","tauEps"] {
                inputs.insert(name.into(),0.001);
            }
            Ok(inputs)
        }).unwrap();
        let actual = assemble(&state);
        for column in [8,9,14,19,24,29] {
            let h = if column == 14 { 1e-2 } else { 1e-5 };
            let mut plus=state.clone(); plus[column]+=h;
            let mut minus=state.clone(); minus[column]-=h;
            let (p,m)=(assemble(&plus),assemble(&minus));
            for row in [8,9,14,19,24,29] {
                let numeric=(p.residual[row]-m.residual[row])/(2.*h);
                let derivative=actual.jacobian[row].get(&column).copied().unwrap_or(0.);
                assert!((numeric-derivative).abs() < 2e-4*(1.+derivative.abs()),
                    "row {row}, column {column}: {numeric} versus {derivative}");
            }
        }
    }

    #[test]
    fn newton_solves_the_coupled_axisymmetric_rans_manufactured_case() {
        use crate::nonlinear_step::{self, Options};
        use crate::solver_common::SolverCache;
        let plan = NonlinearVolumePlan::from_json(&draft()).unwrap();
        let nodes = [
            [0., 0., 0.],
            [1., 0., 0.],
            [1., 1., 0.],
            [0., 1., 0.],
            [0.5, 0.5, 0.],
        ];
        let cells = [
            ([0, 1, 4], 1),
            ([1, 2, 4], 1),
            ([2, 3, 4], 1),
            ([3, 0, 4], 1),
        ];
        let mesh = NonlinearTriangleMesh::prepare(
            &plan,
            &nodes,
            &cells,
            &json!({"integrationMeasure":{"radiusCoordinate":"y"}}),
            "standard",
        )
        .unwrap();
        let mut exact = vec![0.; 30];
        for node in 0..5 {
            exact[2 * node] = 4.;
            exact[10 + node] = 86100.;
            exact[15 + node] = 300.;
            exact[20 + node] = 0.4;
            exact[25 + node] = 0.2;
        }
        let free = [8usize, 9, 14, 19, 24, 29];
        let assemble = |x: &[f64]| {
            let mut state = exact.clone();
            for (&dof, &value) in free.iter().zip(x) {
                state[dof] = value;
            }
            let full = mesh.assemble(&plan, &state, |_, _, point| {
                let mut values = material(point[1]);
                // Manufactured sources balance uniform turbulence destruction.
                values.insert("sourceK".into(), 0.2);
                values.insert("sourceEps".into(), 0.192);
                for name in ["tauMomentum", "tauPressure", "tauEnergy", "tauK", "tauEps"] {
                    values.insert(name.into(), 0.001);
                }
                Ok(values)
            })?;
            Ok(Sample {
                residual: free.iter().map(|&row| full.residual[row]).collect(),
                jacobian: free
                    .iter()
                    .map(|&row| {
                        free.iter()
                            .enumerate()
                            .filter_map(|(column, &dof)| {
                                full.jacobian[row].get(&dof).map(|&value| (column, value))
                            })
                            .collect()
                    })
                    .collect(),
            })
        };
        let reference = [4., 0., 86100., 300., 0.4, 0.2];
        let reference_residual = assemble(&reference).unwrap();
        assert!(reference_residual.residual.iter().all(|v| v.abs() < 1e-8));
        let options = Options {
            absolute_tolerance: 1e-10,
            relative_tolerance: 1e-10,
            max_iterations: 25,
            armijo: 1e-4,
            minimum_step: 1. / 65536.,
            linear_tolerance: 1e-10,
            backend: "faer",
            ordering: "amd",
            threads: 1,
        };
        let solution = nonlinear_step::solve(
            &[4.1, 0.02, 86090., 301., 0.42, 0.19],
            &[16., 16., 4., 1000., 0.8, 0.4],
            assemble,
            |x| x[2] > 0. && x[3] > 0. && x[4] > 0. && x[5] > 0.,
            &options,
            &mut SolverCache::default(),
        )
        .unwrap();
        for (&actual, &expected) in solution.state.iter().zip(&reference) {
            assert!(
                (actual - expected).abs() < 1e-7 * (1. + expected.abs()),
                "{actual} vs {expected}"
            );
        }
    }

    #[test]
    fn newton_solves_coupled_log_rans_manufactured_case() {
        use crate::nonlinear_step::{self, Options};
        use crate::solver_common::SolverCache;
        let declaration: Value = serde_json::from_str(include_str!(
            "../tests/fixtures/rans-axisymmetric-log-form-draft.json")).unwrap();
        let plan = NonlinearVolumePlan::from_json(&declaration).unwrap();
        let nodes = [[0.,0.,0.],[1.,0.,0.],[1.,1.,0.],[0.,1.,0.],[0.5,0.5,0.]];
        let cells = [([0,1,4],1),([1,2,4],1),([2,3,4],1),([3,0,4],1)];
        let mesh = NonlinearTriangleMesh::prepare(&plan,&nodes,&cells,
            &json!({"integrationMeasure":{"radiusCoordinate":"y"}}),"standard").unwrap();
        let mut exact = vec![0.;30];
        for node in 0..5 {
            exact[2*node]=4.; exact[10+node]=86100.; exact[15+node]=300.;
            exact[20+node]=0.4_f64.ln(); exact[25+node]=0.2_f64.ln();
        }
        let free = [8usize,9,14,19,24,29];
        let assemble = |x: &[f64]| {
            let mut state=exact.clone();
            for (&dof,&value) in free.iter().zip(x) { state[dof]=value; }
            let full=mesh.assemble(&plan,&state,|_,_,point| {
                let mut values=material(point[1]);
                values.insert("sourceK".into(),0.2);
                values.insert("sourceEps".into(),0.192);
                for name in ["tauMomentum","tauPressure","tauEnergy","tauK","tauEps"] {
                    values.insert(name.into(),0.001);
                }
                Ok(values)
            })?;
            Ok(Sample {residual:free.iter().map(|&row|full.residual[row]).collect(),
                jacobian:free.iter().map(|&row|free.iter().enumerate()
                    .filter_map(|(column,&dof)|full.jacobian[row].get(&dof).map(|&v|(column,v)))
                    .collect()).collect()})
        };
        let reference=[4.,0.,86100.,300.,0.4_f64.ln(),0.2_f64.ln()];
        assert!(assemble(&reference).unwrap().residual.iter().all(|v|v.abs()<1e-8));
        let options=Options {absolute_tolerance:1e-10,relative_tolerance:1e-10,max_iterations:25,
            armijo:1e-4,minimum_step:1./65536.,linear_tolerance:1e-10,
            backend:"faer",ordering:"amd",threads:1};
        let solution=nonlinear_step::solve(&[4.1,0.02,86090.,301.,0.42_f64.ln(),0.19_f64.ln()],
            &[16.,16.,4.,1000.,0.8,0.4],assemble,
            |x|x.iter().all(|v|v.is_finite()) && x[2]>0. && x[3]>0.,
            &options,&mut SolverCache::default()).unwrap();
        for (&actual,&expected) in solution.state.iter().zip(&reference) {
            assert!((actual-expected).abs()<1e-7*(1.+expected.abs()));
        }
    }

    #[test]
    fn manufactured_axisymmetric_pipe_flow_improves_with_mesh_refinement() {
        use crate::nonlinear_step::{self, Options};
        use crate::solver_common::SolverCache;

        fn solve_pipe(subdivisions: usize) -> Result<f64, String> {
            let plan = NonlinearVolumePlan::from_json(&draft())?;
            let n = subdivisions;
            let mut nodes = Vec::new();
            for j in 0..=n {
                for i in 0..=n {
                    nodes.push([i as f64 / n as f64, j as f64 / n as f64, 0.]);
                }
            }
            let mut cells = Vec::new();
            for j in 0..n {
                for i in 0..n {
                    let a = j * (n + 1) + i;
                    let b = a + 1;
                    let d = a + n + 1;
                    let c = d + 1;
                    cells.push(([a, b, c], 1));
                    cells.push(([a, c, d], 1));
                }
            }
            let mesh = NonlinearTriangleMesh::prepare(
                &plan,
                &nodes,
                &cells,
                &json!({"integrationMeasure":{"radiusCoordinate":"y"}}),
                "standard",
            )?;
            let count = nodes.len();
            let rho = 1.;
            let k = 0.4;
            let eps = 0.2;
            let c_mu = 0.09;
            let mu_t = c_mu * rho * k * k / eps;
            let mu_eff = 0.01 + mu_t;
            let dpdx = -4. * mu_eff;
            let dtdx = dpdx / 287.;
            let mut exact = vec![0.; 6 * count];
            let mut interior = Vec::new();
            for (node, point) in nodes.iter().enumerate() {
                let (x, r) = (point[0], point[1]);
                let pressure = 86100. + dpdx * (x - 1.);
                exact[2 * node] = 1. - r * r;
                exact[2 * count + node] = pressure;
                exact[3 * count + node] = pressure / 287.;
                exact[4 * count + node] = k;
                exact[5 * count + node] = eps;
                if x > 0. && x < 1. && r > 0. && r < 1. {
                    interior.push(node);
                }
            }
            let mut free = Vec::new();
            for &node in &interior {
                free.extend([2 * node, 2 * node + 1]);
            }
            for field in 2..6 {
                for &node in &interior {
                    free.push(field * count + node);
                }
            }
            let h = mesh.element_length(0)?;
            let tau_pressure =
                0.1 * crate::stabilization::advection_diffusion_time(h, 1., mu_eff / rho)?;
            let assemble = |x: &[f64]| {
                let mut state = exact.clone();
                for (&dof, &value) in free.iter().zip(x) {
                    state[dof] = value;
                }
                let full = mesh.assemble(&plan, &state, |_, _, point| {
                    let r = point[1];
                    let u = 1. - r * r;
                    let production = mu_t * 4. * r * r;
                    let mut values = material(r);
                    values.insert("sourceK".into(), rho * eps - production);
                    values.insert(
                        "sourceEps".into(),
                        1.92 * rho * eps * eps / k - 1.44 * eps * production / k,
                    );
                    values.insert(
                        "sourceEnergy".into(),
                        rho * u * 1004.5 * dtdx - mu_eff * (4. * r * r - 4. * u),
                    );
                    values.insert("tauPressure".into(), tau_pressure);
                    Ok(values)
                })?;
                Ok(Sample {
                    residual: free.iter().map(|&row| full.residual[row]).collect(),
                    jacobian: free
                        .iter()
                        .map(|&row| {
                            free.iter()
                                .enumerate()
                                .filter_map(|(column, &dof)| {
                                    full.jacobian[row].get(&dof).map(|&value| (column, value))
                                })
                                .collect()
                        })
                        .collect(),
                })
            };
            let mut initial = free.iter().map(|&dof| exact[dof]).collect::<Vec<_>>();
            let mut scales = Vec::new();
            for (index, &dof) in free.iter().enumerate() {
                let scale = if dof < 2 * count {
                    1.
                } else if dof < 3 * count {
                    1.
                } else if dof < 4 * count {
                    1000.
                } else if dof < 5 * count {
                    0.2
                } else {
                    0.2
                };
                scales.push(scale);
                initial[index] += if dof < 2 * count {
                    0.005
                } else if dof < 3 * count {
                    0.01
                } else if dof < 4 * count {
                    0.005
                } else {
                    0.001
                };
            }
            let options = Options {
                absolute_tolerance: 1e-8,
                relative_tolerance: 1e-9,
                max_iterations: 25,
                armijo: 1e-4,
                minimum_step: 1. / 65536.,
                linear_tolerance: 1e-9,
                backend: "faer",
                ordering: "amd",
                threads: 1,
            };
            let solution = nonlinear_step::solve(
                &initial,
                &scales,
                assemble,
                |state| {
                    free.iter()
                        .zip(state)
                        .all(|(&dof, &value)| value.is_finite() && (dof < 2 * count || value > 0.))
                },
                &options,
                &mut SolverCache::default(),
            )?;
            let mut sum = 0.;
            for (index, &dof) in free.iter().enumerate() {
                if dof < 2 * count && dof % 2 == 0 {
                    sum += (solution.state[index] - exact[dof]).powi(2);
                }
            }
            Ok((sum / interior.len() as f64).sqrt())
        }

        let coarse = solve_pipe(2).unwrap();
        let refined = solve_pipe(4).unwrap();
        println!(
            "manufactured pipe RMS axial-velocity errors: n=2 {coarse:.6e}, n=4 {refined:.6e}"
        );
        assert!(
            refined < coarse && refined < 0.1,
            "coarse {coarse}, refined {refined}"
        );
    }
}
enum SampleKind {
    Value,
    Gradient(usize),
}
struct Binding {
    name: String,
    field: usize,
    component: usize,
    kind: SampleKind,
}
struct Term {
    field: usize,
    form: VolumeLoadPlan,
    sources: Vec<String>,
}

pub(crate) struct NonlinearVolumePlan {
    dimension: usize,
    fields: Vec<Field>,
    bindings: Vec<Binding>,
    coefficients: CoefficientExpressions,
    terms: Vec<Term>,
}

/// Local DOFs and their sampled, physical basis functions for one field.
/// The number and ordering of basis functions must match the DOF list.
pub(crate) struct LocalField<'a> {
    pub(crate) dofs: &'a [usize],
    pub(crate) basis: &'a [BasisSample<'a>],
}

fn name<'a>(row: &'a Value, key: &str) -> Result<&'a str, String> {
    row.get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .ok_or_else(|| format!("Nonlinear volume declaration needs a valid {key}."))
}

fn integer(row: &Value, key: &str) -> Result<usize, String> {
    row.get(key)
        .and_then(Value::as_u64)
        .and_then(|x| usize::try_from(x).ok())
        .ok_or_else(|| format!("Nonlinear volume declaration needs an integer {key}."))
}

impl NonlinearVolumePlan {
    pub(crate) fn from_json(value: &Value) -> Result<Self, String> {
        if value.get("format").and_then(Value::as_str) != Some("fullmeta-nonlinear-volume/1") {
            return Err("Nonlinear volume form must use fullmeta-nonlinear-volume/1.".into());
        }
        let dimension = integer(value, "dimension")?;
        if !(2..=3).contains(&dimension) {
            return Err("Nonlinear volume dimension must be 2 or 3.".into());
        }
        let entries = value
            .get("fields")
            .and_then(Value::as_array)
            .filter(|v| !v.is_empty())
            .ok_or("Nonlinear volume form needs state fields.")?;
        let mut fields = Vec::with_capacity(entries.len());
        let mut indices = HashMap::new();
        for row in entries {
            let id = name(row, "id")?;
            let components = integer(row, "components")?;
            if !(1..=3).contains(&components)
                || indices.insert(id.to_owned(), fields.len()).is_some()
            {
                return Err(format!(
                    "Nonlinear state field {id:?} has invalid components or a duplicate id."
                ));
            }
            fields.push(Field {
                id: id.to_owned(),
                components,
            });
        }
        let get_field = |row: &Value| -> Result<usize, String> {
            let id = name(row, "field")?;
            indices
                .get(id)
                .copied()
                .ok_or_else(|| format!("Unknown nonlinear field {id:?}."))
        };
        let entries = value
            .get("bindings")
            .and_then(Value::as_array)
            .filter(|v| !v.is_empty() && v.len() <= 64)
            .ok_or("Nonlinear volume form needs 1–64 state bindings.")?;
        let mut bindings = Vec::with_capacity(entries.len());
        let mut names = HashSet::new();
        for row in entries {
            let symbol = name(row, "symbol")?;
            let field = get_field(row)?;
            let component = integer(row, "component")?;
            if !names.insert(symbol.to_owned()) || component >= fields[field].components {
                return Err(format!(
                    "Nonlinear state binding {symbol:?} is duplicated or has an invalid component."
                ));
            }
            let kind = match name(row, "operator")? {
                "value" => SampleKind::Value,
                "gradient" => {
                    let axis = integer(row, "axis")?;
                    if axis >= dimension {
                        return Err("Nonlinear state gradient axis is out of range.".into());
                    }
                    SampleKind::Gradient(axis)
                }
                other => return Err(format!("Unsupported nonlinear state operator {other:?}.")),
            };
            bindings.push(Binding {
                name: symbol.to_owned(),
                field,
                component,
                kind,
            });
        }
        let coefficients = CoefficientExpressions::from_json(
            value
                .get("coefficients")
                .ok_or("Nonlinear volume coefficients are required.")?,
        )?;
        let entries = value
            .get("terms")
            .and_then(Value::as_array)
            .filter(|v| !v.is_empty())
            .ok_or("Nonlinear volume form needs residual terms.")?;
        let mut terms = Vec::with_capacity(entries.len());
        for row in entries {
            let field = get_field(row)?;
            let form = VolumeLoadPlan::from_json(&json!({"dimension":dimension,
                "fieldComponents":fields[field].components,"test":name(row, "test")?}))?;
            let sources = row
                .get("sources")
                .and_then(Value::as_array)
                .ok_or("A nonlinear residual term needs source coefficient names.")?
                .iter()
                .map(|item| {
                    item.as_str()
                        .filter(|s| !s.is_empty())
                        .map(str::to_owned)
                        .ok_or("A nonlinear residual source name is invalid.")
                })
                .collect::<Result<Vec<_>, _>>()?;
            if sources.len() != form.source_components()?
                || sources.iter().any(|source| !coefficients.declares(source))
            {
                return Err(format!(
                    "Nonlinear residual term for {:?} has missing sources or the wrong shape.",
                    fields[field].id
                ));
            }
            terms.push(Term {
                field,
                form,
                sources,
            });
        }
        Ok(Self {
            dimension,
            fields,
            bindings,
            coefficients,
            terms,
        })
    }

    /// Add one quadrature contribution to a residual and, if requested, its
    /// sparse Jacobian. Check both before mutating `system`.
    /// Coefficient constants and state values must already be unit checked.
    pub(crate) fn accumulate(
        &self,
        fields: &[LocalField<'_>],
        state: &[f64],
        constants: &HashMap<String, f64>,
        weight: f64,
        system: &mut Sample,
    ) -> Result<(), String> {
        let n = state.len();
        if n == 0
            || !system.matches_state(n)
            || fields.len() != self.fields.len()
            || !weight.is_finite()
            || constants.values().any(|v| !v.is_finite())
        {
            return Err("Invalid nonlinear quadrature state, layout, constants or weight.".into());
        }
        for (declared, local) in self.fields.iter().zip(fields) {
            if local.dofs.is_empty()
                || local.dofs.len() != local.basis.len()
                || local
                    .dofs
                    .iter()
                    .any(|&dof| dof >= n || !state[dof].is_finite())
                || local.basis.iter().any(|basis| {
                    basis.value.len() != declared.components
                        || basis.gradient.len() != declared.components * self.dimension
                        || basis
                            .value
                            .iter()
                            .chain(basis.gradient)
                            .any(|v| !v.is_finite())
                })
            {
                return Err(format!(
                    "Invalid local basis or DOFs for nonlinear field {:?}.",
                    declared.id
                ));
            }
        }
        let mut symbols = constants.clone();
        let full = system.mode() == AssemblyMode::Full;
        let mut partials = Vec::new();
        for binding in &self.bindings {
            let local = &fields[binding.field];
            let weights = local.basis.iter().map(|basis| match binding.kind {
                SampleKind::Value => basis.value[binding.component],
                SampleKind::Gradient(axis) => {
                    basis.gradient[binding.component * self.dimension + axis]
                }
            });
            let value = local
                .dofs
                .iter()
                .zip(weights.clone())
                .map(|(&dof, basis)| state[dof] * basis)
                .sum::<f64>();
            if !value.is_finite() || symbols.insert(binding.name.clone(), value).is_some() {
                return Err(format!(
                    "Nonlinear state symbol {:?} is non-finite or shadows an input.",
                    binding.name
                ));
            }
            if full {
                partials.push(weights.collect::<Vec<_>>());
            }
        }
        // Zero derivative lanes run the same real f64 coefficient program and
        // skip differentiation without changing any residual arithmetic.
        let variables = self
            .bindings
            .iter()
            .zip(&partials)
            .map(|(binding, _)| binding.name.as_str())
            .collect::<Vec<_>>();
        let evaluated = self
            .coefficients
            .evaluate_real_with_derivatives(&symbols, &variables)?;
        let mut residual = BTreeMap::<usize, f64>::new();
        let mut jacobian = BTreeMap::<(usize, usize), f64>::new();
        for term in &self.terms {
            let local = &fields[term.field];
            let sources = term
                .sources
                .iter()
                .map(|name| {
                    evaluated
                        .get(name)
                        .ok_or_else(|| format!("Missing nonlinear coefficient {name:?}."))
                })
                .collect::<Result<Vec<_>, _>>()?;
            let values = sources
                .iter()
                .map(|v| C {
                    re: v.value,
                    im: 0.,
                })
                .collect::<Vec<_>>();
            let mut row = vec![C::default(); local.dofs.len()];
            term.form
                .accumulate(local.basis, &values, weight, &mut row)?;
            for (&dof, value) in local.dofs.iter().zip(row) {
                *residual.entry(dof).or_default() += value.re;
            }
            for (variable, (binding, partials)) in self.bindings.iter().zip(&partials).enumerate() {
                let derivatives = sources
                    .iter()
                    .map(|v| C {
                        re: v.derivatives[variable],
                        im: 0.,
                    })
                    .collect::<Vec<_>>();
                if derivatives.iter().all(|v| v.re == 0.) {
                    continue;
                }
                let mut row = vec![C::default(); local.dofs.len()];
                term.form
                    .accumulate(local.basis, &derivatives, weight, &mut row)?;
                for (&test, value) in local.dofs.iter().zip(row) {
                    for (&trial, &basis) in fields[binding.field].dofs.iter().zip(partials) {
                        *jacobian.entry((test, trial)).or_default() += value.re * basis;
                    }
                }
            }
        }
        if residual
            .iter()
            .any(|(&row, &v)| !(system.residual[row] + v).is_finite())
            || jacobian.iter().any(|(&(row, col), &v)| {
                !(system.jacobian[row].get(&col).copied().unwrap_or(0.) + v).is_finite()
            })
        {
            return Err("Nonlinear quadrature accumulation produced a non-finite entry.".into());
        }
        for (row, value) in residual {
            system.residual[row] += value;
        }
        for ((row, col), value) in jacobian {
            if value != 0. {
                *system.jacobian[row].entry(col).or_default() += value;
            }
        }
        Ok(())
    }
}

struct TriangleElement {
    nodes: [usize; 3],
    tag: usize,
    area: f64,
    characteristic_length: f64,
    gradients: Vec<Vec<f64>>,
}

/// Prepared P1 triangle geometry for any declared set of nodal fields.
/// This is an internal assembly adapter, not a registered Study route.
pub(crate) struct NonlinearTriangleMesh {
    nodes: Vec<[f64; 3]>,
    elements: Vec<TriangleElement>,
    topology: crate::simplex_topology::SimplexTopology<2>,
    fields: Vec<(String, usize, usize)>, // id, component count, global offset
    dimension: usize,
    quadrature: Vec<[f64; 4]>,
    measure: crate::quadrature::IntegrationMeasure,
}

/// Geometry of a unique exterior edge, independent of boundary selection tags.
pub(crate) struct ExteriorEdge {
    pub(crate) nodes: [usize; 2],
    pub(crate) owner_cell: usize,
    pub(crate) normal: [f64; 2],
    pub(crate) length: f64,
}

impl NonlinearTriangleMesh {
    pub(crate) fn prepare(
        plan: &NonlinearVolumePlan,
        nodes: &[[f64; 3]],
        cells: &[([usize; 3], usize)],
        integration_policy: &Value,
        quadrature: &str,
    ) -> Result<Self, String> {
        if plan.dimension != 2 || nodes.is_empty() {
            return Err("Nonlinear triangle assembly needs a nonempty 2D mesh and form.".into());
        }
        let connectivity = cells.iter().map(|cell| cell.0).collect::<Vec<_>>();
        let policy = crate::simplex_topology::TopologyPolicy {
            reject_duplicate_cells: true,
            reject_non_manifold_facets: true,
            require_all_nodes_used: true,
            require_nonempty_cells: true,
            determinant_tolerance: None,
        };
        let topology = crate::simplex_topology::triangles(nodes, &connectivity, &[], policy)?;
        let measure = crate::quadrature::IntegrationMeasure::from_policy(integration_policy)?;
        measure.validate(2, nodes)?;
        let quadrature = crate::quadrature::triangle(quadrature)?;
        let mut elements = Vec::with_capacity(cells.len());
        for &(vertices, tag) in cells {
            let (area, gradients) = crate::mesh2d::triangle_geometry(vertices.map(|i| nodes[i]))?;
            let longest_edge = [(0, 1), (1, 2), (2, 0)]
                .into_iter()
                .map(|(a, b)| {
                    let pa = nodes[vertices[a]];
                    let pb = nodes[vertices[b]];
                    (pa[0] - pb[0]).hypot(pa[1] - pb[1])
                })
                .fold(0.0_f64, f64::max);
            let characteristic_length = 2. * area / longest_edge;
            if !characteristic_length.is_finite() || characteristic_length <= 0. {
                return Err("Nonlinear triangle characteristic length is invalid.".into());
            }
            elements.push(TriangleElement {
                nodes: vertices,
                tag,
                area,
                characteristic_length,
                gradients: gradients.iter().map(|g| g.to_vec()).collect(),
            });
        }
        let mut dimension = 0usize;
        let mut fields = Vec::with_capacity(plan.fields.len());
        for field in &plan.fields {
            fields.push((field.id.clone(), field.components, dimension));
            dimension = dimension
                .checked_add(
                    nodes
                        .len()
                        .checked_mul(field.components)
                        .ok_or("Nonlinear field DOF count overflow.")?,
                )
                .ok_or("Nonlinear state DOF count overflow.")?;
        }
        Ok(Self {
            nodes: nodes.to_vec(),
            elements,
            topology,
            fields,
            dimension,
            quadrature,
            measure,
        })
    }

    pub(crate) fn dof_count(&self) -> usize {
        self.dimension
    }

    /// Minimum altitude, used as a conservative isotropic element length.
    pub(crate) fn element_length(&self, cell: usize) -> Result<f64, String> {
        self.elements
            .get(cell)
            .map(|element| element.characteristic_length)
            .ok_or_else(|| "Nonlinear triangle cell index is out of range.".into())
    }

    pub(crate) fn field_dof(
        &self,
        field: &str,
        node: usize,
        component: usize,
    ) -> Result<usize, String> {
        let (_, components, offset) = self
            .fields
            .iter()
            .find(|(id, _, _)| id == field)
            .ok_or_else(|| format!("Unknown nonlinear field {field:?}."))?;
        if node >= self.nodes.len() || component >= *components {
            return Err("Nonlinear field node or component is out of range.".into());
        }
        Ok(offset + node * components + component)
    }

    pub(crate) fn nodes(&self) -> &[[f64; 3]] {
        &self.nodes
    }

    pub(crate) fn field_layout(&self) -> Vec<(String, usize)> {
        self.fields
            .iter()
            .map(|(id, components, _)| (id.clone(), *components))
            .collect()
    }

    pub(crate) fn cells(&self) -> Vec<([usize; 3], usize)> {
        self.elements
            .iter()
            .map(|element| (element.nodes, element.tag))
            .collect()
    }

    /// Nodal rows for a declared scalar or vector field, in model coordinates.
    pub(crate) fn nodal_values(&self, field: &str, state: &[f64]) -> Result<Vec<Vec<f64>>, String> {
        if state.len() != self.dimension {
            return Err("Nonlinear result state has the wrong size.".into());
        }
        let (_, components, offset) = self
            .fields
            .iter()
            .find(|(id, _, _)| id == field)
            .ok_or_else(|| format!("Unknown nonlinear result field {field:?}."))?;
        let mut result = Vec::with_capacity(self.nodes.len());
        for node in 0..self.nodes.len() {
            let start = offset + node * components;
            let row = state[start..start + components].to_vec();
            if row.iter().any(|v| !v.is_finite()) {
                return Err("Nonlinear result contains non-finite values.".into());
            }
            result.push(row);
        }
        Ok(result)
    }

    pub(crate) fn exterior_edges(&self) -> Result<Vec<ExteriorEdge>, String> {
        self.topology
            .facets
            .iter()
            .filter(|facet| facet.owners.len() == 1)
            .map(|facet| {
                let (normal, length) = crate::simplex_topology::edge_normal(&self.nodes, facet, 0)?;
                Ok(ExteriorEdge {
                    nodes: facet.vertices,
                    owner_cell: facet.owners[0].cell,
                    normal: [normal[0], normal[1]],
                    length,
                })
            })
            .collect()
    }

    /// Assemble all volume terms. The callback supplies already unit-checked
    /// constants for each cell and physical quadrature point.
    pub(crate) fn assemble(
        &self,
        plan: &NonlinearVolumePlan,
        state: &[f64],
        constants: impl FnMut(usize, usize, [f64; 3]) -> Result<HashMap<String, f64>, String>,
    ) -> Result<Sample, String> {
        self.assemble_with_mode(plan, state, AssemblyMode::Full, constants)
    }

    pub(crate) fn assemble_with_mode(
        &self,
        plan: &NonlinearVolumePlan,
        state: &[f64],
        mode: AssemblyMode,
        mut constants: impl FnMut(usize, usize, [f64; 3]) -> Result<HashMap<String, f64>, String>,
    ) -> Result<Sample, String> {
        if state.len() != self.dimension
            || state.iter().any(|v| !v.is_finite())
            || plan.dimension != 2
            || self.fields.len() != plan.fields.len()
            || self
                .fields
                .iter()
                .zip(&plan.fields)
                .any(|((id, count, _), field)| id != &field.id || *count != field.components)
        {
            return Err(
                "Nonlinear triangle state or form does not match its prepared layout.".into(),
            );
        }
        let mut result = Sample::new(self.dimension, mode);
        for (cell, element) in self.elements.iter().enumerate() {
            let dofs = self
                .fields
                .iter()
                .map(|(_, components, offset)| {
                    element
                        .nodes
                        .iter()
                        .flat_map(|node| {
                            (0..*components)
                                .map(move |component| offset + node * components + component)
                        })
                        .collect::<Vec<_>>()
                })
                .collect::<Vec<_>>();
            for q in &self.quadrature {
                let barycentric = [q[0], q[1], q[2]];
                let point = std::array::from_fn(|axis| {
                    (0..3)
                        .map(|i| barycentric[i] * self.nodes[element.nodes[i]][axis])
                        .sum()
                });
                let owned = self
                    .fields
                    .iter()
                    .map(|(_, count, _)| {
                        crate::weak_form::NodalP1Samples::new(
                            2,
                            *count,
                            &barycentric,
                            &element.gradients,
                        )
                    })
                    .collect::<Result<Vec<_>, _>>()?;
                let basis = owned
                    .iter()
                    .map(|samples| samples.samples())
                    .collect::<Vec<_>>();
                let fields = dofs
                    .iter()
                    .zip(&basis)
                    .map(|(dofs, basis)| LocalField { dofs, basis })
                    .collect::<Vec<_>>();
                let weight = element.area * q[3] * self.measure.factor(point);
                plan.accumulate(
                    &fields,
                    state,
                    &constants(cell, element.tag, point)?,
                    weight,
                    &mut result,
                )?;
            }
        }
        Ok(result)
    }

    /// Assemble declared nonlinear surface terms over selected exterior edges.
    /// The callback receives the edge tag, adjacent cell tag, point and outward
    /// unit normal. No implicit physical boundary condition is selected here.
    pub(crate) fn accumulate_boundary(
        &self,
        plan: &NonlinearVolumePlan,
        state: &[f64],
        edges: &[([usize; 2], usize)],
        mut constants: impl FnMut(
            usize,
            usize,
            [f64; 3],
            [f64; 3],
        ) -> Result<HashMap<String, f64>, String>,
        system: &mut Sample,
    ) -> Result<(), String> {
        if state.len() != self.dimension
            || state.iter().any(|v| !v.is_finite())
            || !system.matches_state(self.dimension)
            || plan.dimension != 2
            || self.fields.len() != plan.fields.len()
            || self
                .fields
                .iter()
                .zip(&plan.fields)
                .any(|((id, count, _), field)| id != &field.id || *count != field.components)
        {
            return Err(
                "Nonlinear boundary state or form does not match its prepared layout.".into(),
            );
        }
        let selected = self.topology.bind_selected_facets(
            edges,
            &[],
            crate::simplex_topology::SelectedFacetPolicy {
                ownership: crate::simplex_topology::SelectedFacetOwnership::ExteriorOnly,
                duplicates: crate::simplex_topology::SelectedFacetDuplicates::Reject,
                require_positive_tag: true,
            },
        )?;
        let mut staged = Sample::new(self.dimension, system.mode());
        for selected in selected {
            let facet = &self.topology.facets[selected.facet_index];
            let cell = facet.owners[0].cell;
            let element = &self.elements[cell];
            let (normal, length) = crate::simplex_topology::edge_normal(&self.nodes, facet, 0)?;
            let dofs = self
                .fields
                .iter()
                .map(|(_, components, offset)| {
                    element
                        .nodes
                        .iter()
                        .flat_map(|node| {
                            (0..*components)
                                .map(move |component| offset + node * components + component)
                        })
                        .collect::<Vec<_>>()
                })
                .collect::<Vec<_>>();
            for (t, q_weight) in crate::quadrature::segment_gauss5() {
                let barycentric = element.nodes.map(|node| {
                    if node == facet.vertices[0] {
                        1. - t
                    } else if node == facet.vertices[1] {
                        t
                    } else {
                        0.
                    }
                });
                let point = std::array::from_fn(|axis| {
                    (0..3)
                        .map(|i| barycentric[i] * self.nodes[element.nodes[i]][axis])
                        .sum()
                });
                let owned = self
                    .fields
                    .iter()
                    .map(|(_, count, _)| {
                        crate::weak_form::NodalP1Samples::new(
                            2,
                            *count,
                            &barycentric,
                            &element.gradients,
                        )
                    })
                    .collect::<Result<Vec<_>, _>>()?;
                let basis = owned
                    .iter()
                    .map(|samples| samples.samples())
                    .collect::<Vec<_>>();
                let fields = dofs
                    .iter()
                    .zip(&basis)
                    .map(|(dofs, basis)| LocalField { dofs, basis })
                    .collect::<Vec<_>>();
                let weight = length * q_weight * self.measure.factor(point);
                let inputs = constants(selected.tag, element.tag, point, normal)?;
                plan.accumulate(&fields, state, &inputs, weight, &mut staged)?;
            }
        }
        if staged
            .residual
            .iter()
            .zip(&system.residual)
            .any(|(&a, &b)| !(a + b).is_finite())
            || staged
                .jacobian
                .iter()
                .zip(&system.jacobian)
                .any(|(new, old)| {
                    new.iter()
                        .any(|(&col, &v)| !(v + old.get(&col).copied().unwrap_or(0.)).is_finite())
                })
        {
            return Err("Nonlinear boundary accumulation produced a non-finite entry.".into());
        }
        for (old, value) in system.residual.iter_mut().zip(staged.residual) {
            *old += value;
        }
        for (old, entries) in system.jacobian.iter_mut().zip(staged.jacobian) {
            for (col, value) in entries {
                *old.entry(col).or_default() += value;
            }
        }
        Ok(())
    }
}

/// Impose prescribed values as residual equations F_i = x_i - value. Keeping
/// the remaining Jacobian columns makes this correct even when the initial
/// state does not yet satisfy its prescribed values.
pub(crate) fn apply_essential(
    system: &mut Sample,
    state: &[f64],
    constraints: &[(usize, f64)],
) -> Result<(), String> {
    if !system.matches_state(state.len()) {
        return Err("Nonlinear essential constraints do not match the system size.".into());
    }
    let mut seen = HashSet::new();
    for &(dof, value) in constraints {
        if dof >= state.len()
            || !value.is_finite()
            || !state[dof].is_finite()
            || !(state[dof] - value).is_finite()
            || !seen.insert(dof)
        {
            return Err("Nonlinear essential constraint is invalid or duplicated.".into());
        }
    }
    for &(dof, value) in constraints {
        system.residual[dof] = state[dof] - value;
        if let Some(row) = system.jacobian.get_mut(dof) {
            row.clear();
            row.insert(dof, 1.);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::nonlinear_step::{self, Options};
    use crate::solver_common::SolverCache;
    use crate::weak_form::NodalP1Samples;

    fn declaration() -> Value {
        json!({"format":"fullmeta-nonlinear-volume/1", "dimension":2,
        "fields":[{"id":"u","components":1},{"id":"v","components":1}],
        "bindings":[
            {"symbol":"u","field":"u","operator":"value","component":0},
            {"symbol":"ux","field":"u","operator":"gradient","component":0,"axis":0},
            {"symbol":"uy","field":"u","operator":"gradient","component":0,"axis":1},
            {"symbol":"v","field":"v","operator":"value","component":0},
            {"symbol":"vx","field":"v","operator":"gradient","component":0,"axis":0},
            {"symbol":"vy","field":"v","operator":"gradient","component":0,"axis":1}
        ],
        "coefficients":{
            "a":{"add":[1,{"multiply":[{"symbol":"u"},{"symbol":"u"}]}]},
            "ufx":{"multiply":[{"symbol":"a"},{"symbol":"ux"}]},
            "ufy":{"multiply":[{"symbol":"a"},{"symbol":"uy"}]},
            "ur":{"multiply":[{"symbol":"u"},{"symbol":"v"}]},
            "vfx":{"symbol":"vx"}, "vfy":{"symbol":"vy"},
            "vr":{"add":[{"symbol":"v"},{"multiply":[{"symbol":"u"},{"symbol":"u"}]}]}
        },
        "terms":[
            {"field":"u","test":"gradient","sources":["ufx","ufy"]},
            {"field":"u","test":"value","sources":["ur"]},
            {"field":"v","test":"gradient","sources":["vfx","vfy"]},
            {"field":"v","test":"value","sources":["vr"]}
        ]})
    }

    fn assemble(plan: &NonlinearVolumePlan, state: &[f64]) -> Result<Sample, String> {
        let mut result = Sample {
            residual: vec![0.; 6],
            jacobian: vec![BTreeMap::new(); 6],
        };
        let gradients = vec![vec![-1., -1.], vec![1., 0.], vec![0., 1.]];
        for barycentric in [
            [2. / 3., 1. / 6., 1. / 6.],
            [1. / 6., 2. / 3., 1. / 6.],
            [1. / 6., 1. / 6., 2. / 3.],
        ] {
            let owned = NodalP1Samples::new(2, 1, &barycentric, &gradients)?;
            let basis = owned.samples();
            let fields = [
                LocalField {
                    dofs: &[0, 1, 2],
                    basis: &basis,
                },
                LocalField {
                    dofs: &[3, 4, 5],
                    basis: &basis,
                },
            ];
            // Triangle area / 3, including a cylindrical 2*pi*r measure.
            let radius = 0.2 + barycentric[2];
            plan.accumulate(
                &fields,
                state,
                &HashMap::new(),
                0.5 / 3. * 2. * std::f64::consts::PI * radius,
                &mut result,
            )?;
        }
        Ok(result)
    }

    #[test]
    fn coupled_fem_jacobian_matches_independent_residual_perturbations() {
        let plan = NonlinearVolumePlan::from_json(&declaration()).unwrap();
        let state = [0.8, 0.7, 1.1, 0.3, 0.5, 0.6];
        let result = assemble(&plan, &state).unwrap();
        let h = 1e-6;
        for column in 0..state.len() {
            let mut plus = state;
            plus[column] += h;
            let mut minus = state;
            minus[column] -= h;
            let p = assemble(&plan, &plus).unwrap();
            let m = assemble(&plan, &minus).unwrap();
            for row in 0..state.len() {
                let difference = (p.residual[row] - m.residual[row]) / (2. * h);
                let actual = result.jacobian[row].get(&column).copied().unwrap_or(0.);
                assert!(
                    (difference - actual).abs() < 1e-8,
                    "row {row}, column {column}: {difference} vs {actual}"
                );
            }
        }
    }

    #[test]
    fn newton_solves_a_manufactured_coupled_fem_system() {
        let plan = NonlinearVolumePlan::from_json(&declaration()).unwrap();
        let fixed = [0.8, 0.7, 1.1, 0.3, 0.5, 0.6];
        let target = assemble(&plan, &fixed).unwrap();
        let assemble_reduced = |x: &[f64]| {
            let mut state = fixed;
            state[2] = x[0];
            state[5] = x[1];
            let full = assemble(&plan, &state)?;
            let rows = [2, 5];
            Ok(Sample {
                residual: rows
                    .iter()
                    .map(|&i| full.residual[i] - target.residual[i])
                    .collect(),
                jacobian: rows
                    .iter()
                    .map(|&i| {
                        rows.iter()
                            .enumerate()
                            .filter_map(|(j, &k)| full.jacobian[i].get(&k).map(|&v| (j, v)))
                            .collect()
                    })
                    .collect(),
            })
        };
        let options = Options {
            absolute_tolerance: 1e-11,
            relative_tolerance: 1e-10,
            max_iterations: 25,
            armijo: 1e-4,
            minimum_step: 1. / 65536.,
            linear_tolerance: 1e-10,
            backend: "faer",
            ordering: "amd",
            threads: 1,
        };
        let solution = nonlinear_step::solve(
            &[0.9, 0.4],
            &[1., 1.],
            assemble_reduced,
            |x| x.iter().all(|v| *v > 0.),
            &options,
            &mut SolverCache::default(),
        )
        .unwrap();
        assert!((solution.state[0] - fixed[2]).abs() < 1e-9);
        assert!((solution.state[1] - fixed[5]).abs() < 1e-9);
    }

    #[test]
    fn rejects_invalid_declarations_and_shadowed_inputs() {
        let mut duplicate = declaration();
        duplicate["bindings"][1]["symbol"] = json!("u");
        assert!(
            NonlinearVolumePlan::from_json(&duplicate)
                .err()
                .unwrap()
                .contains("duplicated")
        );
        let mut wrong_source = declaration();
        wrong_source["terms"][0]["sources"] = json!(["ufx"]);
        assert!(
            NonlinearVolumePlan::from_json(&wrong_source)
                .err()
                .unwrap()
                .contains("wrong shape")
        );
        let plan = NonlinearVolumePlan::from_json(&declaration()).unwrap();
        let gradients = vec![vec![-1., -1.], vec![1., 0.], vec![0., 1.]];
        let owned = NodalP1Samples::new(2, 1, &[1. / 3.; 3], &gradients).unwrap();
        let basis = owned.samples();
        let fields = [
            LocalField {
                dofs: &[0, 1, 2],
                basis: &basis,
            },
            LocalField {
                dofs: &[3, 4, 5],
                basis: &basis,
            },
        ];
        let mut system = Sample {
            residual: vec![0.; 6],
            jacobian: vec![BTreeMap::new(); 6],
        };
        assert!(
            plan.accumulate(
                &fields,
                &[1.; 6],
                &HashMap::from([("u".into(), 1.)]),
                1.,
                &mut system
            )
            .unwrap_err()
            .contains("shadows")
        );
        assert!(system.residual.iter().all(|v| *v == 0.));
        assert!(system.jacobian.iter().all(BTreeMap::is_empty));
    }

    #[test]
    fn triangle_mesh_solves_an_analytic_nonlinear_diffusion_problem() {
        // u = 1 + x + y obeys -div((1 + u^2) grad u) + 4u = 0.
        let definition = json!({"format":"fullmeta-nonlinear-volume/1", "dimension":2,
            "fields":[{"id":"u","components":1}],
            "bindings":[
                {"symbol":"u","field":"u","operator":"value","component":0},
                {"symbol":"ux","field":"u","operator":"gradient","component":0,"axis":0},
                {"symbol":"uy","field":"u","operator":"gradient","component":0,"axis":1}],
            "coefficients":{
                "a":{"add":[1,{"multiply":[{"symbol":"u"},{"symbol":"u"}]}]},
                "fx":{"multiply":[{"symbol":"a"},{"symbol":"ux"}]},
                "fy":{"multiply":[{"symbol":"a"},{"symbol":"uy"}]},
                "source":{"multiply":[4,{"symbol":"u"}]}},
            "terms":[{"field":"u","test":"gradient","sources":["fx","fy"]},
                     {"field":"u","test":"value","sources":["source"]}]});
        let plan = NonlinearVolumePlan::from_json(&definition).unwrap();
        let nodes = [
            [0., 0., 0.],
            [1., 0., 0.],
            [1., 1., 0.],
            [0., 1., 0.],
            [0.5, 0.5, 0.],
        ];
        // Deliberately mix triangle orientations.
        let cells = [
            ([0, 1, 4], 1),
            ([2, 1, 4], 1),
            ([2, 3, 4], 1),
            ([0, 3, 4], 1),
        ];
        let mesh =
            NonlinearTriangleMesh::prepare(&plan, &nodes, &cells, &json!({}), "standard").unwrap();
        assert_eq!(mesh.dof_count(), 5);
        assert!((mesh.element_length(0).unwrap() - 0.5).abs() < 1e-12);
        assert!(mesh.element_length(4).is_err());
        assert_eq!(mesh.field_dof("u", 4, 0).unwrap(), 4);
        assert!(mesh.field_dof("u", 4, 1).is_err());
        let exterior = mesh.exterior_edges().unwrap();
        assert_eq!(exterior.len(), 4);
        assert!((exterior.iter().map(|edge| edge.length).sum::<f64>() - 4.).abs() < 1e-12);
        let exact = [1., 2., 3., 2., 2.];
        let constraints = [(0, 1.), (1, 2.), (2, 3.), (3, 2.)];
        let assemble = |state: &[f64]| {
            let mut sample = mesh.assemble(&plan, state, |_, _, _| Ok(HashMap::new()))?;
            apply_essential(&mut sample, state, &constraints)?;
            Ok(sample)
        };
        let sample = assemble(&exact).unwrap();
        assert!(sample.residual.iter().all(|v| v.abs() < 1e-12));
        let options = Options {
            absolute_tolerance: 1e-11,
            relative_tolerance: 1e-10,
            max_iterations: 25,
            armijo: 1e-4,
            minimum_step: 1. / 65536.,
            linear_tolerance: 1e-10,
            backend: "faer",
            ordering: "amd",
            threads: 1,
        };
        // Boundary values also start away from their prescribed values; their
        // retained Jacobian columns correctly affect the interior update.
        let result = nonlinear_step::solve(
            &[1.1, 1.9, 2.8, 2.1, 1.2],
            &[1.; 5],
            assemble,
            |x| x.iter().all(|v| *v > 0.),
            &options,
            &mut SolverCache::default(),
        )
        .unwrap();
        assert!(
            result
                .state
                .iter()
                .zip(exact)
                .all(|(a, b)| (a - b).abs() < 1e-9)
        );
    }

    #[test]
    fn triangle_mesh_integrates_the_axisymmetric_measure_and_rejects_bad_geometry() {
        let definition = json!({"format":"fullmeta-nonlinear-volume/1", "dimension":2,
            "fields":[{"id":"u","components":1}],
            "bindings":[{"symbol":"u","field":"u","operator":"value","component":0}],
            "coefficients":{"one":1},
            "terms":[{"field":"u","test":"value","sources":["one"]}]});
        let plan = NonlinearVolumePlan::from_json(&definition).unwrap();
        let nodes = [[0., 0., 0.], [1., 0., 0.], [1., 1., 0.], [0., 1., 0.]];
        let cells = [([0, 1, 2], 1), ([0, 3, 2], 1)];
        let axis = json!({"integrationMeasure":{"radiusCoordinate":"y"}});
        let mesh =
            NonlinearTriangleMesh::prepare(&plan, &nodes, &cells, &axis, "standard").unwrap();
        let result = mesh
            .assemble(&plan, &[0.; 4], |_, _, _| Ok(HashMap::new()))
            .unwrap();
        assert!((result.residual.iter().sum::<f64>() - std::f64::consts::PI).abs() < 1e-12);
        let mut boundary = Sample {
            residual: vec![0.; 4],
            jacobian: vec![BTreeMap::new(); 4],
        };
        mesh.accumulate_boundary(
            &plan,
            &[0.; 4],
            &[([3, 2], 7)],
            |tag, _, _, normal| {
                assert_eq!(tag, 7);
                assert!((normal[1] - 1.).abs() < 1e-12);
                Ok(HashMap::new())
            },
            &mut boundary,
        )
        .unwrap();
        assert!((boundary.residual.iter().sum::<f64>() - 2. * std::f64::consts::PI).abs() < 1e-12);
        assert!(
            mesh.accumulate_boundary(
                &plan,
                &[0.; 4],
                &[([0, 2], 7)],
                |_, _, _, _| Ok(HashMap::new()),
                &mut boundary
            )
            .is_err()
        ); // interior edge
        let negative = [[0., -1., 0.], [1., -1., 0.], [1., 1., 0.], [0., 1., 0.]];
        assert!(
            NonlinearTriangleMesh::prepare(&plan, &negative, &cells, &axis, "standard").is_err()
        );
        assert!(
            NonlinearTriangleMesh::prepare(&plan, &nodes, &[cells[0], cells[0]], &axis, "standard")
                .is_err()
        );
        let mut system = Sample {
            residual: vec![0.; 4],
            jacobian: vec![BTreeMap::new(); 4],
        };
        assert!(apply_essential(&mut system, &[0.; 4], &[(0, 0.), (0, 1.)]).is_err());
        assert!(system.jacobian.iter().all(BTreeMap::is_empty));
    }

    #[test]
    fn axisymmetric_mesh_solves_a_cylindrical_nonlinear_manufactured_solution() {
        // On 1 <= r <= 2, u=1+x+r solves -div_axis((1+u^2)grad u)
        // + 4u + (1+u^2)/r = 0. The annulus avoids a coordinate singularity.
        let definition = json!({"format":"fullmeta-nonlinear-volume/1", "dimension":2,
            "fields":[{"id":"u","components":1}],
            "bindings":[
                {"symbol":"u","field":"u","operator":"value","component":0},
                {"symbol":"ux","field":"u","operator":"gradient","component":0,"axis":0},
                {"symbol":"ur","field":"u","operator":"gradient","component":0,"axis":1}],
            "coefficients":{
                "a":{"add":[1,{"multiply":[{"symbol":"u"},{"symbol":"u"}]}]},
                "fx":{"multiply":[{"symbol":"a"},{"symbol":"ux"}]},
                "fr":{"multiply":[{"symbol":"a"},{"symbol":"ur"}]},
                "source":{"add":[{"multiply":[4,{"symbol":"u"}]},
                    {"divide":[{"symbol":"a"},{"symbol":"r"}]}]}},
            "terms":[{"field":"u","test":"gradient","sources":["fx","fr"]},
                     {"field":"u","test":"value","sources":["source"]}]});
        let plan = NonlinearVolumePlan::from_json(&definition).unwrap();
        let nodes = [
            [0., 1., 0.],
            [1., 1., 0.],
            [1., 2., 0.],
            [0., 2., 0.],
            [0.5, 1.5, 0.],
        ];
        let cells = [
            ([0, 1, 4], 1),
            ([1, 2, 4], 1),
            ([2, 3, 4], 1),
            ([3, 0, 4], 1),
        ];
        let mesh = NonlinearTriangleMesh::prepare(
            &plan,
            &nodes,
            &cells,
            &json!({"integrationMeasure":{"radiusCoordinate":"y"}}),
            "standard",
        )
        .unwrap();
        let constraints = [(0, 2.), (1, 3.), (2, 4.), (3, 3.)];
        let assemble = |state: &[f64]| {
            let mut sample = mesh.assemble(&plan, state, |_, _, point| {
                Ok(HashMap::from([("r".into(), point[1])]))
            })?;
            apply_essential(&mut sample, state, &constraints)?;
            Ok(sample)
        };
        let exact = [2., 3., 4., 3., 3.];
        assert!(
            assemble(&exact)
                .unwrap()
                .residual
                .iter()
                .all(|v| v.abs() < 1e-10)
        );
        let options = Options {
            absolute_tolerance: 1e-11,
            relative_tolerance: 1e-10,
            max_iterations: 25,
            armijo: 1e-4,
            minimum_step: 1. / 65536.,
            linear_tolerance: 1e-10,
            backend: "faer",
            ordering: "amd",
            threads: 1,
        };
        let result = nonlinear_step::solve(
            &[2., 3., 4., 3., 2.5],
            &[1.; 5],
            assemble,
            |x| x.iter().all(|v| *v > 0.),
            &options,
            &mut SolverCache::default(),
        )
        .unwrap();
        assert!(
            result
                .state
                .iter()
                .zip(exact)
                .all(|(a, b)| (a - b).abs() < 1e-9)
        );
    }

    #[test]
    fn logarithmic_transport_manufactured_solution_has_consistent_jacobian() {
        // k=exp(x) satisfies -div_axis(grad k)+k² = k(exp(x)-1).
        // Dividing by k and writing K=log(k) gives
        // -div_axis(grad K)-|grad K|²+exp(K)-(exp(x)-1)=0.
        let definition = json!({"format":"fullmeta-nonlinear-volume/1","dimension":2,
            "fields":[{"id":"K","components":1}],
            "bindings":[{"symbol":"K","field":"K","component":0,"operator":"value"},
                {"symbol":"Kx","field":"K","component":0,"operator":"gradient","axis":0},
                {"symbol":"Kr","field":"K","component":0,"operator":"gradient","axis":1}],
            "coefficients":{"physical":{"exp":[{"symbol":"K"}]},
                "residual":{"add":[{"multiply":[-1,{"symbol":"Kx"},{"symbol":"Kx"}]},
                    {"multiply":[-1,{"symbol":"Kr"},{"symbol":"Kr"}]},
                    {"symbol":"physical"},{"multiply":[-1,{"symbol":"forcing"}]}]},
                "fluxX":{"symbol":"Kx"},"fluxR":{"symbol":"Kr"}},
            "terms":[{"field":"K","test":"value","sources":["residual"]},
                {"field":"K","test":"gradient","sources":["fluxX","fluxR"]}]});
        let plan = NonlinearVolumePlan::from_json(&definition).unwrap();
        let nodes = [[0.,1.,0.],[1.,1.,0.],[1.,2.,0.],[0.,2.,0.],[0.5,1.5,0.]];
        let cells = [([0,1,4],1),([1,2,4],1),([2,3,4],1),([3,0,4],1)];
        let mesh = NonlinearTriangleMesh::prepare(&plan, &nodes, &cells,
            &json!({"integrationMeasure":{"radiusCoordinate":"y"}}), "standard").unwrap();
        let constraints = [(0,0.),(1,1.),(2,1.),(3,0.)];
        let assemble = |state: &[f64]| {
            let mut sample = mesh.assemble(&plan, state, |_,_,point| {
                Ok(HashMap::from([("forcing".into(),point[0].exp()-1.)]))
            })?;
            apply_essential(&mut sample, state, &constraints)?;
            Ok(sample)
        };
        let exact = [0.,1.,1.,0.,0.5];
        let sample = assemble(&exact).unwrap();
        assert!(sample.residual.iter().all(|v| v.abs() < 1e-11));
        let step = 1e-6;
        let mut plus = exact;
        let mut minus = exact;
        plus[4] += step;
        minus[4] -= step;
        let numerical = (assemble(&plus).unwrap().residual[4] - assemble(&minus).unwrap().residual[4])/(2.*step);
        assert!((numerical-sample.jacobian[4][&4]).abs() < 1e-8);
        let options = Options {absolute_tolerance:1e-11,relative_tolerance:1e-10,max_iterations:25,
            armijo:1e-4,minimum_step:1./65536.,linear_tolerance:1e-10,
            backend:"faer",ordering:"amd",threads:1};
        let solution = nonlinear_step::solve(&[0.,1.,1.,0.,0.4], &[1.;5], assemble,
            |state| state.iter().all(|value| value.is_finite()), &options, &mut SolverCache::default()).unwrap();
        assert!((solution.state[4]-0.5).abs() < 1e-9);
    }

    #[test]
    fn mixed_vector_scalar_mesh_jacobian_matches_finite_differences() {
        let definition = json!({"format":"fullmeta-nonlinear-volume/1", "dimension":2,
            "fields":[{"id":"v","components":2},{"id":"p","components":1}],
            "bindings":[
                {"symbol":"u","field":"v","operator":"value","component":0},
                {"symbol":"v","field":"v","operator":"value","component":1},
                {"symbol":"ux","field":"v","operator":"gradient","component":0,"axis":0},
                {"symbol":"vy","field":"v","operator":"gradient","component":1,"axis":1},
                {"symbol":"p","field":"p","operator":"value","component":0}],
            "coefficients":{
                "fx":{"multiply":[{"symbol":"u"},{"symbol":"p"}]},
                "fy":{"multiply":[{"symbol":"v"},{"symbol":"p"}]},
                "continuity":{"add":[{"symbol":"ux"},{"symbol":"vy"},
                    {"multiply":[{"symbol":"p"},{"symbol":"p"}]}]}},
            "terms":[{"field":"v","test":"value","sources":["fx","fy"]},
                     {"field":"p","test":"value","sources":["continuity"]}]});
        let plan = NonlinearVolumePlan::from_json(&definition).unwrap();
        let nodes = [[0., 1., 0.], [1., 1., 0.], [1., 2., 0.], [0., 2., 0.]];
        let cells = [([0, 1, 2], 1), ([0, 2, 3], 1)];
        let mesh = NonlinearTriangleMesh::prepare(
            &plan,
            &nodes,
            &cells,
            &json!({"integrationMeasure":{"radiusCoordinate":"y"}}),
            "standard",
        )
        .unwrap();
        let state = [0.2, 0.4, 0.3, 0.5, 0.8, 0.6, 0.4, 0.7, 1.0, 1.1, 1.2, 1.3];
        let assemble = |x: &[f64]| {
            mesh.assemble(&plan, x, |_, _, _| Ok(HashMap::new()))
                .unwrap()
        };
        let actual = assemble(&state);
        let h = 1e-6;
        for column in 0..state.len() {
            let mut plus = state;
            plus[column] += h;
            let mut minus = state;
            minus[column] -= h;
            let (p, m) = (assemble(&plus), assemble(&minus));
            for row in 0..state.len() {
                let numerical = (p.residual[row] - m.residual[row]) / (2. * h);
                let derivative = actual.jacobian[row].get(&column).copied().unwrap_or(0.);
                assert!(
                    (numerical - derivative).abs() < 1e-8,
                    "row {row}, column {column}"
                );
            }
        }
    }

    #[test]
    fn nonlinear_boundary_flux_matches_an_analytic_mixed_boundary_problem() {
        let definition = json!({"format":"fullmeta-nonlinear-volume/1", "dimension":2,
            "fields":[{"id":"u","components":1}],
            "bindings":[
                {"symbol":"u","field":"u","operator":"value","component":0},
                {"symbol":"ux","field":"u","operator":"gradient","component":0,"axis":0},
                {"symbol":"uy","field":"u","operator":"gradient","component":0,"axis":1}],
            "coefficients":{
                "a":{"add":[1,{"multiply":[{"symbol":"u"},{"symbol":"u"}]}]},
                "fx":{"multiply":[{"symbol":"a"},{"symbol":"ux"}]},
                "fy":{"multiply":[{"symbol":"a"},{"symbol":"uy"}]},
                "source":{"multiply":[4,{"symbol":"u"}]}},
            "terms":[{"field":"u","test":"gradient","sources":["fx","fy"]},
                     {"field":"u","test":"value","sources":["source"]}]});
        let boundary = json!({"format":"fullmeta-nonlinear-volume/1", "dimension":2,
            "fields":[{"id":"u","components":1}],
            "bindings":[{"symbol":"u","field":"u","operator":"value","component":0}],
            "coefficients":{"flux":{"multiply":[-1,{"add":[1,
                {"multiply":[{"symbol":"u"},{"symbol":"u"}]}]}]}},
            "terms":[{"field":"u","test":"value","sources":["flux"]}]});
        let plan = NonlinearVolumePlan::from_json(&definition).unwrap();
        let boundary = NonlinearVolumePlan::from_json(&boundary).unwrap();
        let nodes = [
            [0., 0., 0.],
            [1., 0., 0.],
            [1., 1., 0.],
            [0., 1., 0.],
            [0.5, 0.5, 0.],
            [0.5, 1., 0.],
        ];
        let cells = [
            ([0, 1, 4], 1),
            ([1, 2, 4], 1),
            ([2, 5, 4], 1),
            ([5, 3, 4], 1),
            ([3, 0, 4], 1),
        ];
        let mesh =
            NonlinearTriangleMesh::prepare(&plan, &nodes, &cells, &json!({}), "standard").unwrap();
        let constraints = [(0, 1.), (1, 2.), (2, 3.), (3, 2.)];
        let assemble = |state: &[f64]| {
            let mut sample = mesh.assemble(&plan, state, |_, _, _| Ok(HashMap::new()))?;
            mesh.accumulate_boundary(
                &boundary,
                state,
                &[([2, 5], 7), ([3, 5], 7)],
                |_, _, _, normal| {
                    if (normal[1] - 1.).abs() > 1e-12 {
                        return Err("Incorrect outward normal.".into());
                    }
                    Ok(HashMap::new())
                },
                &mut sample,
            )?;
            apply_essential(&mut sample, state, &constraints)?;
            Ok(sample)
        };
        let exact = [1., 2., 3., 2., 2., 2.5];
        let at_exact = assemble(&exact).unwrap();
        assert!(at_exact.residual.iter().all(|v| v.abs() < 1e-11));
        let h = 1e-6;
        let mut p = exact;
        p[5] += h;
        let mut m = exact;
        m[5] -= h;
        let (p, m) = (assemble(&p).unwrap(), assemble(&m).unwrap());
        for row in [4, 5] {
            let numerical = (p.residual[row] - m.residual[row]) / (2. * h);
            let analytic = at_exact.jacobian[row].get(&5).copied().unwrap_or(0.);
            assert!((numerical - analytic).abs() < 1e-8);
        }
        let options = Options {
            absolute_tolerance: 1e-11,
            relative_tolerance: 1e-10,
            max_iterations: 25,
            armijo: 1e-4,
            minimum_step: 1. / 65536.,
            linear_tolerance: 1e-10,
            backend: "faer",
            ordering: "amd",
            threads: 1,
        };
        let result = nonlinear_step::solve(
            &[1., 2., 3., 2., 1.8, 2.3],
            &[1.; 6],
            assemble,
            |x| x.iter().all(|v| *v > 0.),
            &options,
            &mut SolverCache::default(),
        )
        .unwrap();
        assert!(
            result
                .state
                .iter()
                .zip(exact)
                .all(|(a, b)| (a - b).abs() < 1e-8)
        );
    }
}

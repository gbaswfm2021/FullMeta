//! Development-only in-memory preparation, solve, and field projection.
//! This does not register a Study route or publish artifacts.
use crate::model_expression::Scalar;
use crate::nonlinear_stationary_displacement::{self, StationaryStep};
use crate::nonlinear_step::Options;
use crate::simplex::DeterminantTolerance;
use crate::solver_common::SolverCache;
use crate::stationary_displacement_output::{self, Diagnostics, PreparedField};
use serde_json::Value;
use std::collections::HashMap;

pub(crate) struct PreparedRun {
    pub steps: Vec<StationaryStep>,
    pub field: PreparedField,
}

/// The caller selects a validated study, explicit continuation, and physical
/// equation scales. Failures return before constructing or writing artifacts.
pub(crate) fn prepare_run(
    package: &Value,
    formulation: &str,
    model: &Value,
    map: &Value,
    nodes: &[[f64; 3]],
    cells: &[([usize; 4], usize)],
    facets: &[([usize; 3], usize)],
    parameters: &HashMap<String, Scalar>,
    study_id: &str,
    factors: &[f64],
    force_scale: f64,
    displacement_scale: f64,
    determinant_tolerance: DeterminantTolerance,
    options: &Options<'_>,
    cache: &mut SolverCache,
) -> Result<PreparedRun, String> {
    let input = crate::nonlinear_solid_model::prepare(
        package,
        formulation,
        model,
        map,
        nodes,
        cells,
        facets,
        parameters,
    )?;
    let steps = nonlinear_stationary_displacement::solve(
        nodes,
        &input.elements,
        &input.materials,
        &input.prescribed,
        factors,
        force_scale,
        displacement_scale,
        determinant_tolerance,
        options,
        cache,
    )?;
    let last = steps
        .last()
        .ok_or("Solid continuation produced no completed steps.")?;
    let iterations: Vec<_> = steps
        .iter()
        .map(|step| step.history.len().saturating_sub(1))
        .collect();
    let diagnostics = Diagnostics {
        strain_energy_j: last.energy,
        max_free_residual_n: last.max_free_residual,
        max_constraint_error_m: last.max_constraint_error,
        min_det_f: last.min_det_f,
        continuation_factors: factors,
        newton_iterations: &iterations,
    };
    let field = stationary_displacement_output::prepare(
        nodes,
        &input.elements,
        &last.state,
        study_id,
        &diagnostics,
    )?;
    Ok(PreparedRun { steps, field })
}

/// Development quadratic companion using the same selection contracts and
/// continuation primitive. No Study route is registered by this function.
pub(crate) fn prepare_run_p2(
    package:&Value,formulation:&str,model:&Value,map:&Value,nodes:&[[f64;3]],
    cells:&[([usize;4],usize)],facets:&[([usize;3],usize)],parameters:&HashMap<String,Scalar>,
    study_id:&str,factors:&[f64],force_scale:f64,displacement_scale:f64,
    tolerance:DeterminantTolerance,options:&Options<'_>,cache:&mut SolverCache,
)->Result<PreparedRun,String> {
    let input=crate::nonlinear_solid_model::prepare_p2(package,formulation,model,map,nodes,cells,facets,parameters)?;
    let steps=nonlinear_stationary_displacement::solve_p2(&input.nodes,&input.elements,&input.materials,
        &input.prescribed,factors,force_scale,displacement_scale,tolerance,options,cache)?;
    let last=steps.last().ok_or("Solid continuation produced no completed steps.")?;
    let iterations:Vec<_>=steps.iter().map(|s|s.history.len().saturating_sub(1)).collect();
    let diagnostics=Diagnostics{strain_energy_j:last.energy,max_free_residual_n:last.max_free_residual,
        max_constraint_error_m:last.max_constraint_error,min_det_f:last.min_det_f,
        continuation_factors:factors,newton_iterations:&iterations};
    let field=stationary_displacement_output::prepare_p2(&input.nodes,&input.elements,&last.state,study_id,&diagnostics)?;
    Ok(PreparedRun{steps,field})
}

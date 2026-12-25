//! Experimental opt-in contact branch of a stationary nonlinear solid Study.
//! No files are written until this entire preparation and solve succeeds.
use crate::model_expression::Scalar;
use crate::nonlinear_step::Options;
use crate::simplex::DeterminantTolerance;
use crate::solver_common::SolverCache;
use crate::stationary_displacement_output::{self, Diagnostics, PreparedField};
use serde_json::Value;
use std::collections::HashMap;

pub(crate) struct ContactRun {
    pub field: PreparedField,
    pub csv: String,
}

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
    authored: &Value,
    force_scale: f64,
    tolerance: DeterminantTolerance,
    options: &Options<'_>,
    cache: &mut SolverCache,
) -> Result<ContactRun, String> {
    if package
        .get("preparedNonlinearSolid")
        .and_then(|x| x.get(formulation))
        .and_then(|x| x.get("rigidSphereContact"))
        .and_then(Value::as_bool)
        != Some(true)
    {
        return Err("Scenario does not declare rigid sphere contact support.".into());
    }
    let solid = crate::nonlinear_solid_model::prepare(
        package,
        formulation,
        model,
        map,
        nodes,
        cells,
        facets,
        parameters,
    )?;
    let si = crate::contact_quantity_input::to_prepared_si(authored, parameters)?;
    let contact = crate::contact_input::prepare(
        &si,
        model,
        map,
        nodes,
        &solid.elements,
        &solid.materials,
        facets,
        tolerance,
    )?;
    let prescribed: Vec<_> = solid.prescribed.iter().map(|p| (p.dof, p.value)).collect();
    let initial = vec![0.; nodes.len().checked_mul(3).ok_or("DOF count overflow.")?];
    let steps = crate::contact_continuation::solve(
        nodes,
        &solid.elements,
        &solid.materials,
        &contact,
        &prescribed,
        &initial,
        force_scale,
        tolerance,
        options,
        cache,
    )?;
    let last = steps
        .last()
        .ok_or("Contact continuation produced no completed steps.")?;
    let iterations: Vec<_> = steps
        .iter()
        .map(|s| s.history.len().saturating_sub(1))
        .collect();
    let diagnostics = Diagnostics {
        strain_energy_j: last.bulk_energy,
        max_free_residual_n: last.max_free_residual,
        max_constraint_error_m: 0.,
        min_det_f: last.minimum_det_f,
        continuation_factors: &contact.factors,
        newton_iterations: &iterations,
    };
    let field = stationary_displacement_output::prepare(
        nodes,
        &solid.elements,
        &last.state,
        study_id,
        &diagnostics,
    )?;
    let integration = contact
        .integration
        .unwrap_or_else(crate::quadrature::TriangleFaceIntegration::legacy_p1);
    let csv = contact_csv(&steps, integration);
    Ok(ContactRun { field, csv })
}

/// Shared diagnostic table for both linear and quadratic contact elements.
pub(crate) fn contact_csv(
    steps: &[crate::contact_continuation::ContactStep],
    integration: crate::quadrature::TriangleFaceIntegration,
) -> String {
    let mut csv = String::from(
        "continuation_factor,center_x_m,center_y_m,center_z_m,bulk_energy_J,contact_penalty_energy_J,max_free_residual_N,minimum_det_F,indenter_force_x_N,indenter_force_y_N,indenter_force_z_N,support_force_x_N,support_force_y_N,support_force_z_N,active_faces,active_quadrature_points,minimum_sample_gap_m,newton_iterations,contact_triangle_rule_id,contact_triangle_subdivisions\n",
    );
    for s in steps {
        let support: [f64; 3] = std::array::from_fn(|axis| {
            s.support_reactions
                .iter()
                .filter(|(i, _)| i % 3 == axis)
                .map(|(_, r)| r)
                .sum()
        });
        let gap = s
            .minimum_sample_gap
            .map(|x| format!("{x:.17e}"))
            .unwrap_or_default();
        csv.push_str(&format!("{:.17e},{:.17e},{:.17e},{:.17e},{:.17e},{:.17e},{:.17e},{:.17e},{:.17e},{:.17e},{:.17e},{:.17e},{:.17e},{:.17e},{},{},{},{},{},{}\n",s.factor,s.center[0],s.center[1],s.center[2],s.bulk_energy,s.contact_energy,s.max_free_residual,s.minimum_det_f,s.indenter_force[0],s.indenter_force[1],s.indenter_force[2],support[0],support[1],support[2],s.active_faces,s.active_quadrature_points,gap,s.history.len().saturating_sub(1),integration.rule.code(),integration.subdivisions));
    }
    csv
}

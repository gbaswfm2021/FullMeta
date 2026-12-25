//! Experimental contact continuation; not registered or published as a Study.
use crate::contact_input::PreparedContact;
use crate::exact_dirichlet_reduction::ExactDirichlet;
use crate::finite_strain_contact::ContactSystem;
use crate::finite_strain_tetra::IsotropicMaterial;
use crate::nonlinear_step::{self, AssemblyMode, Iteration, Options, VariableTransform};
use crate::rigid_sphere_contact::TangentMode;
use crate::simplex::DeterminantTolerance;
use crate::solver_common::SolverCache;

pub(crate) struct ContactStep {
    pub factor: f64,
    pub center: [f64; 3],
    pub state: Vec<f64>,
    pub support_reactions: Vec<(usize, f64)>,
    pub max_free_residual: f64,
    pub bulk_energy: f64,
    pub contact_energy: f64,
    pub minimum_det_f: f64,
    pub indenter_force: [f64; 3],
    pub active_faces: usize,
    pub active_quadrature_points: usize,
    pub minimum_sample_gap: Option<f64>,
    pub history: Vec<Iteration>,
}

/// Returns steps only when the entire path has succeeded; does not publish.
/// Prescribed values stay fixed throughout this indenter path. Initial states
/// supply warm-start free DOFs only; constraints are applied exactly.
pub(crate) fn solve(
    nodes: &[[f64; 3]],
    cells: &[[usize; 4]],
    materials: &[IsotropicMaterial],
    contact: &PreparedContact,
    prescribed: &[(usize, f64)],
    initial: &[f64],
    force_scale: f64,
    tolerance: DeterminantTolerance,
    options: &Options<'_>,
    cache: &mut SolverCache,
) -> Result<Vec<ContactStep>, String> {
    let size = nodes.len().checked_mul(3).ok_or("DOF count overflow.")?;
    let system = ContactSystem::prepare_with_integration(
        nodes,
        cells,
        materials,
        &contact.faces,
        tolerance,
        contact.integration,
    )?;
    solve_with_system(
        size,
        contact,
        prescribed,
        initial,
        force_scale,
        options,
        cache,
        |state, obstacle, penalty, mode| system.assemble(state, obstacle, penalty, mode),
        |state| {
            crate::finite_strain_assembly::orientation_preserving(nodes, cells, state, tolerance)
                .unwrap_or(false)
        },
    )
}

/// Shared continuation and exact Dirichlet reduction for a coupled contact
/// assembly. The caller validates mesh topology and supplies an admissibility
/// predicate appropriate to its element order.
pub(crate) fn solve_with_system<F, A>(
    size: usize,
    contact: &PreparedContact,
    prescribed: &[(usize, f64)],
    initial: &[f64],
    force_scale: f64,
    options: &Options<'_>,
    cache: &mut SolverCache,
    assemble: F,
    orientation: A,
) -> Result<Vec<ContactStep>, String>
where
    F: Fn(
        &[f64],
        crate::rigid_sphere_contact::RigidIndenter,
        f64,
        TangentMode,
    ) -> Result<crate::finite_strain_contact::CoupledAssembly, String>,
    A: Fn(&[f64]) -> bool,
{
    if contact.faces.is_empty() {
        return Err("No contact faces; use the no-contact route.".into());
    }
    if !force_scale.is_finite() || force_scale <= 0. {
        return Err("Force scale must be positive and finite.".into());
    }
    if contact.factors.is_empty()
        || contact
            .factors
            .iter()
            .any(|x| !x.is_finite() || *x <= 0. || *x > 1.)
        || contact.factors.windows(2).any(|x| x[0] >= x[1])
        || contact.factors.last() != Some(&1.)
    {
        return Err("Contact continuation factors must increase in (0,1] and end at 1.".into());
    }
    let reduction = ExactDirichlet::new(size, prescribed)?;
    let mut state = reduction.expand(&reduction.restrict_state(initial)?)?;
    if !orientation(&state) {
        return Err("Contact initial state is not orientation preserving.".into());
    }
    let free_count = reduction.free_dofs().len();
    let scales = vec![force_scale; free_count];
    let transforms = vec![VariableTransform::Identity; free_count];
    let mut complete = Vec::with_capacity(contact.factors.len());
    for &factor in &contact.factors {
        let obstacle = contact.indenter_at(factor)?;
        let start = reduction.restrict_state(&state)?;
        // Initial assembly validates both geometry and contact inputs before the
        // line search maps inadmissible geometric trial states to false.
        assemble(&state, obstacle, contact.penalty, TangentMode::ResidualOnly)
            .map_err(|e| format!("Contact factor {factor}, initial state: {e}"))?;
        let result = nonlinear_step::solve_transformed(
            &start,
            &scales,
            &transforms,
            |free, mode| {
                let physical = reduction.expand(free)?;
                let requested = match mode {
                    AssemblyMode::Full => TangentMode::Full,
                    AssemblyMode::ResidualOnly => TangentMode::ResidualOnly,
                };
                reduction.reduce(assemble(&physical, obstacle, contact.penalty, requested)?.sample)
            },
            |free| reduction.expand(free).ok().is_some_and(|u| orientation(&u)),
            options,
            cache,
        )
        .map_err(|e| format!("Contact factor {factor}: {e}"))?;
        let next = reduction.expand(&result.state)?;
        let physical = assemble(&next, obstacle, contact.penalty, TangentMode::ResidualOnly)?;
        let max_free_residual = reduction
            .free_dofs()
            .iter()
            .map(|&i| physical.sample.residual[i].abs())
            .fold(0., f64::max);
        let reactions = reduction.reactions(&physical.sample.residual)?;
        complete.push(ContactStep {
            factor,
            center: obstacle.center,
            state: next.clone(),
            support_reactions: reactions,
            max_free_residual,
            bulk_energy: physical.bulk_energy,
            contact_energy: physical.contact_energy,
            minimum_det_f: physical.minimum_det_f,
            indenter_force: physical.indenter_force,
            active_faces: physical.active_faces,
            active_quadrature_points: physical.active_quadrature_points,
            minimum_sample_gap: physical.minimum_sample_gap,
            history: result.history,
        });
        state = next;
    }
    Ok(complete)
}

//! Development P2 adapter to the shared exact-constraint contact continuation.
//! This does not register a FullMeta Study route or publish results.
use crate::contact_continuation::{self,ContactStep};
use crate::contact_input::PreparedContact;
use crate::finite_strain_tetra::IsotropicMaterial;
use crate::nonlinear_step::Options;
use crate::simplex::DeterminantTolerance;
use crate::solver_common::SolverCache;

pub(crate) fn solve(nodes:&[[f64;3]],cells:&[[usize;10]],materials:&[IsotropicMaterial],
    contact:&PreparedContact,prescribed:&[(usize,f64)],initial:&[f64],force_scale:f64,
    tolerance:DeterminantTolerance,options:&Options<'_>,cache:&mut SolverCache)
    ->Result<Vec<ContactStep>,String> {
    let size=nodes.len().checked_mul(3).ok_or("DOF count overflow.")?;
    let system=crate::finite_strain_contact_p2::ContactSystemP2::prepare_with_integration(
        nodes,cells,materials,&contact.faces,tolerance,contact.integration)?;
    contact_continuation::solve_with_system(size,contact,prescribed,initial,force_scale,options,cache,
        |state,obstacle,penalty,mode|system.assemble(state,obstacle,penalty,mode),
        |state|crate::finite_strain_assembly_p2::determinant_lower_bound(nodes,cells,state,tolerance).is_ok_and(|b|b>0.))
}

#[cfg(test)]
mod tests {
    use super::*;use crate::rigid_sphere_contact::{RigidIndenter,SphereSurface};
    #[test]
    fn solves_contact_with_exact_constraints_and_balanced_reactions() {
        let vertices=[[-0.2,-0.2,0.75],[0.2,-0.2,0.75],[-0.2,0.2,0.75],[-0.2,-0.2,1.15]];
        let (nodes,cells)=crate::simplex::tetra_p2_topology(&vertices,&[[0,1,2,3]]).unwrap();
        let material=[IsotropicMaterial{young:12.,poisson:0.25}];
        let center=[0.,0.,0.];
        let contact=PreparedContact{faces:vec![[0,1,2]],center0:center,increment:[0.,0.,-0.02],
            indenter:RigidIndenter{center,radius:1.,surface:SphereSurface::Full},penalty:13.,factors:vec![0.5,1.],integration:None};
        let free=3*cells[0][4]+2;
        let prescribed:Vec<_>=(0..3*nodes.len()).filter(|&i|i!=free).map(|i|(i,0.)).collect();
        let options=Options{absolute_tolerance:1e-10,relative_tolerance:1e-10,max_iterations:30,
            armijo:1e-4,minimum_step:1./65536.,linear_tolerance:1e-11,backend:"faer",ordering:"amd",threads:1};
        let steps=solve(&nodes,&cells,&material,&contact,&prescribed,&vec![0.;3*nodes.len()],1.,
            DeterminantTolerance::Relative(1e-14),&options,&mut SolverCache::default()).unwrap();
        assert_eq!(steps.len(),2);
        for step in steps {
            assert!(step.active_quadrature_points>0 && step.contact_energy>0. && step.bulk_energy>0.);
            assert!(step.max_free_residual<1e-9 && step.minimum_det_f>0.);
            assert!(step.state[free]>0.);
            for axis in 0..3 {
                let reaction:f64=step.support_reactions.iter().filter(|(dof,_)|dof%3==axis).map(|(_,v)|v).sum();
                assert!((reaction-step.indenter_force[axis]).abs()<1e-9);
            }
            for &(dof,value) in &prescribed {assert_eq!(step.state[dof],value);}
        }
    }
}

//! Development P2 bulk-plus-sphere contact system. No Study route is exposed.
//! Exterior selections are checked against the tetrahedral vertex topology;
//! quadratic face nodes are then obtained from the same bulk edge topology.
use crate::finite_strain_contact::CoupledAssembly;
use crate::finite_strain_tetra::IsotropicMaterial;
use crate::nonlinear_step::AssemblyMode;
use crate::rigid_sphere_contact::{RigidIndenter,TangentMode};
use crate::simplex::{DeterminantTolerance,TETRA_P2_EDGES};
use crate::simplex_topology::{self,SelectedFacetDuplicates,SelectedFacetOwnership,SelectedFacetPolicy,TopologyPolicy};
use std::collections::{BTreeMap,BTreeSet};

pub(crate) struct ContactSystemP2<'a> {
    nodes:&'a [[f64;3]], cells:&'a [[usize;10]], materials:&'a [IsotropicMaterial],
    faces:Vec<[usize;6]>, tolerance:DeterminantTolerance,
    integration:Option<crate::quadrature::TriangleFaceIntegration>,
}

impl<'a> ContactSystemP2<'a> {
    pub(crate) fn prepare(nodes:&'a [[f64;3]],cells:&'a [[usize;10]],materials:&'a [IsotropicMaterial],
        selected_faces:&[[usize;3]],tolerance:DeterminantTolerance)->Result<Self,String> {
        Self::prepare_with_integration(nodes,cells,materials,selected_faces,tolerance,None)
    }

    pub(crate) fn prepare_with_integration(nodes:&'a [[f64;3]],cells:&'a [[usize;10]],materials:&'a [IsotropicMaterial],
        selected_faces:&[[usize;3]],tolerance:DeterminantTolerance,
        integration:Option<crate::quadrature::TriangleFaceIntegration>)->Result<Self,String> {
        let size=nodes.len().checked_mul(3).ok_or("Node count exceeds DOF range.")?;
        crate::finite_strain_assembly_p2::assemble_mode(nodes,cells,materials,&vec![0.;size],tolerance,AssemblyMode::ResidualOnly)?;
        let vertices:Vec<[usize;4]>=cells.iter().map(|c|[c[0],c[1],c[2],c[3]]).collect();
        let vertex_set:BTreeSet<_>=vertices.iter().flatten().copied().collect();
        let midpoint_set:BTreeSet<_>=cells.iter().flat_map(|c|c[4..].iter().copied()).collect();
        if !vertex_set.is_disjoint(&midpoint_set) || vertex_set.len()+midpoint_set.len()!=nodes.len() {
            return Err("Quadratic solid must use each node as a vertex or edge midpoint, without orphans.".into());
        }
        let threshold=match tolerance {
            DeterminantTolerance::Relative(fraction)=>simplex_topology::DeterminantTolerance::Relative{fraction,reject_equal:true},
            DeterminantTolerance::Absolute(minimum)=>simplex_topology::DeterminantTolerance::Absolute{minimum,reject_equal:false},
        };
        let topology=simplex_topology::tetrahedra(nodes,&vertices,&[],TopologyPolicy{
            reject_duplicate_cells:true,reject_non_manifold_facets:true,require_all_nodes_used:false,
            require_nonempty_cells:true,determinant_tolerance:Some(threshold),
        })?;
        let tagged:Vec<_>=selected_faces.iter().copied().map(|face|(face,1)).collect();
        topology.bind_selected_facets(&tagged,&[1],SelectedFacetPolicy{
            ownership:SelectedFacetOwnership::ExteriorOnly,duplicates:SelectedFacetDuplicates::Reject,require_positive_tag:true,
        })?;
        let mut edges=BTreeMap::new();
        for cell in cells {for (edge,(i,j)) in TETRA_P2_EDGES.into_iter().enumerate() {
            edges.insert((cell[i].min(cell[j]),cell[i].max(cell[j])),cell[4+edge]);
        }}
        let mut faces=Vec::with_capacity(selected_faces.len());
        for face in selected_faces {
            let mut q=[face[0],face[1],face[2],0,0,0];
            for (edge,(i,j)) in [(0,1),(0,2),(1,2)].into_iter().enumerate() {
                q[3+edge]=*edges.get(&(face[i].min(face[j]),face[i].max(face[j]))).ok_or("Selected contact edge is missing from P2 bulk.")?;
            }
            faces.push(q);
        }
        Ok(Self{nodes,cells,materials,faces,tolerance,integration})
    }

    pub(crate) fn assemble(&self,state:&[f64],indenter:RigidIndenter,penalty:f64,mode:TangentMode)
        ->Result<CoupledAssembly,String> {
        let requested=if mode==TangentMode::Full {AssemblyMode::Full} else {AssemblyMode::ResidualOnly};
        let bulk=crate::finite_strain_assembly_p2::assemble_mode(self.nodes,self.cells,self.materials,state,self.tolerance,requested)?;
        let contact=crate::rigid_sphere_contact_assembly_p2::assemble_with_integration(
            self.nodes,&self.faces,state,indenter,penalty,mode,self.integration)?;
        let mut sample=bulk.sample;
        for (bulk,external) in sample.residual.iter_mut().zip(&contact.residual) {*bulk+=external;}
        if let Some(rows)=contact.jacobian {
            if rows.len()!=sample.jacobian.len() {return Err("Quadratic bulk and contact Jacobian sizes differ.".into());}
            for (target,row) in sample.jacobian.iter_mut().zip(rows) {for (column,value) in row {*target.entry(column).or_default()+=value;}}
        } else if mode==TangentMode::Full {return Err("Quadratic contact tangent is missing.".into());}
        if !bulk.energy.is_finite() || !contact.energy.is_finite() || !(bulk.energy+contact.energy).is_finite()
            || sample.residual.iter().any(|v|!v.is_finite())
            || sample.jacobian.iter().any(|row|row.values().any(|v|!v.is_finite())) {
            return Err("Quadratic coupled assembly is non-finite.".into());
        }
        Ok(CoupledAssembly{sample,bulk_energy:bulk.energy,contact_energy:contact.energy,minimum_det_f:bulk.min_det_f,
            indenter_force:contact.indenter_force,active_faces:contact.active_faces,
            active_quadrature_points:contact.active_quadrature_points,minimum_sample_gap:contact.minimum_sample_gap})
    }
}

#[cfg(test)]
mod tests {
    use super::*;use crate::rigid_sphere_contact::SphereSurface;
    #[test]
    fn coupled_derivatives_and_exterior_selection() {
        let vertices=[[-0.2,-0.2,0.75],[0.2,-0.2,0.75],[-0.2,0.2,0.75],[-0.2,-0.2,1.15]];
        let (nodes,cells)=crate::simplex::tetra_p2_topology(&vertices,&[[0,1,2,3]]).unwrap();
        let materials=[IsotropicMaterial{young:12.,poisson:0.25}];let tol=DeterminantTolerance::Relative(1e-14);
        let system=ContactSystemP2::prepare(&nodes,&cells,&materials,&[[0,1,2]],tol).unwrap();
        let state:Vec<f64>=nodes.iter().flat_map(|p|[0.005*p[0]*p[1],0.,0.004*p[0]*p[0]]).collect();
        let sphere=RigidIndenter{center:[0.;3],radius:1.,surface:SphereSurface::Full};
        let result=system.assemble(&state,sphere,13.,TangentMode::Full).unwrap();
        let residual=system.assemble(&state,sphere,13.,TangentMode::ResidualOnly).unwrap();
        assert!(residual.sample.jacobian.is_empty());
        assert!((result.bulk_energy-residual.bulk_energy).abs()<1e-14);
        for (a,b) in result.sample.residual.iter().zip(&residual.sample.residual) {assert!((a-b).abs()<1e-14);}
        let dof=3*cells[0][4]+2;let h=1e-6;let mut plus=state.clone();plus[dof]+=h;let mut minus=state.clone();minus[dof]-=h;
        let a=system.assemble(&plus,sphere,13.,TangentMode::ResidualOnly).unwrap();
        let b=system.assemble(&minus,sphere,13.,TangentMode::ResidualOnly).unwrap();
        let energy=|x:&CoupledAssembly|x.bulk_energy+x.contact_energy;
        assert!(((energy(&a)-energy(&b))/(2.*h)-result.sample.residual[dof]).abs()<1e-8);
        for row in 0..state.len() {let k=*result.sample.jacobian[row].get(&dof).unwrap_or(&0.);
            assert!(((a.sample.residual[row]-b.sample.residual[row])/(2.*h)-k).abs()<1e-8);}
        assert!(ContactSystemP2::prepare(&nodes,&cells,&materials,&[[0,1,2],[2,1,0]],tol).is_err());
        assert!(ContactSystemP2::prepare(&nodes,&cells,&materials,&[[0,1,4]],tol).is_err());
        let (shared_nodes,shared_cells)=crate::simplex::tetra_p2_topology(
            &[vertices[0],vertices[1],vertices[2],vertices[3],[-0.2,-0.2,0.35]],&[[0,1,2,3],[0,2,1,4]]).unwrap();
        assert!(ContactSystemP2::prepare(&shared_nodes,&shared_cells,&[materials[0];2],&[[0,1,2]],tol).is_err());
    }
}

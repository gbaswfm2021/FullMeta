//! Shared sparse assembly for straight ten-node tetrahedra (development).
//!
//! No boundary conditions, solver or Study route are registered here.
//! Determinants are checked at quadrature points, not throughout each cell.
use crate::finite_strain_tetra::IsotropicMaterial;
use crate::finite_strain_tetra_p2;
use crate::nonlinear_step::{Sample,AssemblyMode};
use crate::simplex::{DeterminantTolerance,TETRA_P2_EDGES};
use std::collections::{BTreeMap,BTreeSet};

pub(crate) type AssemblyP2 = crate::finite_strain_assembly::Assembly;

/// Sufficient elementwise determinant lower bound for validated topology.
/// A positive result is a conservative algebraic condition, subject to
/// floating-point rounding; nonpositive bounds do not prove inversion.
pub(crate) fn determinant_lower_bound(
    nodes:&[[f64;3]],elements:&[[usize;10]],state:&[f64],tolerance:DeterminantTolerance,
) -> Result<f64,String> {
    if nodes.is_empty() || elements.is_empty() || state.len()!=nodes.len().checked_mul(3).ok_or("DOF count overflow")? {
        return Err("Invalid quadratic determinant-bound inputs.".into());
    }
    let mut minimum=f64::INFINITY;
    for cell in elements {
        if cell.iter().any(|&node|node>=nodes.len()) {return Err("Invalid quadratic element node.".into());}
        let vertices=std::array::from_fn(|i|nodes[cell[i]]);
        let displacement=std::array::from_fn(|i|std::array::from_fn(|k|state[3*cell[i]+k]));
        minimum=minimum.min(finite_strain_tetra_p2::determinant_bernstein_lower_bound(vertices,displacement,tolerance)?);
    }
    Ok(minimum)
}

/// Assemble the 30 DOFs per element into the shared nonlinear sample format.
/// The six edge nodes must be geometric midpoints: curved elements are not
/// supported by this affine-geometry formulation.
pub(crate) fn assemble(
    nodes:&[[f64;3]], elements:&[[usize;10]], materials:&[IsotropicMaterial],
    state:&[f64], tolerance:DeterminantTolerance,
) -> Result<AssemblyP2,String> {
    assemble_mode(nodes,elements,materials,state,tolerance,AssemblyMode::Full)
}

pub(crate) fn assemble_mode(
    nodes:&[[f64;3]], elements:&[[usize;10]], materials:&[IsotropicMaterial],
    state:&[f64], tolerance:DeterminantTolerance, mode:AssemblyMode,
) -> Result<AssemblyP2,String> {
    let n=nodes.len().checked_mul(3).ok_or("Node count exceeds DOF range.")?;
    if nodes.is_empty() || elements.is_empty() || materials.len()!=elements.len() || state.len()!=n {
        return Err("Quadratic tetrahedral assembly requires nodes, elements, materials and three displacements per node.".into());
    }
    if nodes.iter().flatten().chain(state).any(|x|!x.is_finite()) { return Err("Coordinates and state must be finite.".into()); }
    let mut sample=Sample::new(n,mode);
    let mut energy=0.;let mut minimum=f64::INFINITY;let mut seen=BTreeSet::new();
    let mut edge_nodes=BTreeMap::new();let mut node_edges=BTreeMap::new();
    for (index,(&cell,&material)) in elements.iter().zip(materials).enumerate() {
        let mut all=cell;all.sort_unstable();
        if all[9]>=nodes.len() || all.windows(2).any(|pair|pair[0]==pair[1]) { return Err(format!("Quadratic element {index} has repeated or invalid nodes.")); }
        let mut vertices=[cell[0],cell[1],cell[2],cell[3]];vertices.sort_unstable();
        if !seen.insert(vertices) { return Err(format!("Quadratic element {index} duplicates another tetrahedron.")); }
        for (edge,(i,j)) in TETRA_P2_EDGES.into_iter().enumerate() {
            let key=(cell[i].min(cell[j]),cell[i].max(cell[j]));let midpoint_id=cell[4+edge];
            if edge_nodes.insert(key,midpoint_id).is_some_and(|old|old!=midpoint_id)
                || node_edges.insert(midpoint_id,key).is_some_and(|old|old!=key) {
                return Err(format!("Quadratic element {index} has inconsistent shared edge nodes."));
            }
            let a=nodes[cell[i]];let b=nodes[cell[j]];let midpoint=nodes[cell[4+edge]];
            let edge_length=((0..3).map(|k|(a[k]-b[k]).powi(2)).sum::<f64>()).sqrt();
            let error=((0..3).map(|k|(midpoint[k]-(a[k]/2.+b[k]/2.)).powi(2)).sum::<f64>()).sqrt();
            if edge_length==0. || error>1e-10*edge_length { return Err(format!("Quadratic element {index} is not straight-sided.")); }
        }
        let vertices=std::array::from_fn(|i|nodes[cell[i]]);
        let displacement=std::array::from_fn(|i|std::array::from_fn(|k|state[3*cell[i]+k]));
        let local=finite_strain_tetra_p2::evaluate_mode(vertices,displacement,material,tolerance,mode==AssemblyMode::Full)
            .map_err(|e|format!("Quadratic element {index}: {e}"))?;
        energy+=local.energy;minimum=minimum.min(local.min_det_f);
        for a in 0..10 {for i in 0..3 {
            let row=3*cell[a]+i;sample.residual[row]+=local.residual[a][i];
            if mode==AssemblyMode::Full {for b in 0..10 {for j in 0..3 {
                let value=local.tangent[a][i][b][j];
                if value!=0. {*sample.jacobian[row].entry(3*cell[b]+j).or_default()+=value;}
            }}}
        }}
    }
    if !energy.is_finite() || sample.residual.iter().any(|x|!x.is_finite())
        || sample.jacobian.iter().any(|row|row.values().any(|x|!x.is_finite())) {
        return Err("Quadratic assembly exceeds the finite numeric range.".into());
    }
    Ok(AssemblyP2{energy,sample,min_det_f:minimum})
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::simplex::tetra_p2_topology;
    const MAT:IsotropicMaterial=IsotropicMaterial{young:12.,poisson:0.27};
    fn close(a:f64,b:f64,tol:f64){assert!((a-b).abs()<=tol*(1.+a.abs().max(b.abs())),"{a} != {b}");}
    #[test]
    fn shared_edge_assembly_has_consistent_residual_and_tangent() {
        let vertices=[[0.,0.,0.],[1.,0.,0.],[0.,1.,0.],[0.,0.,1.],[0.,0.,-1.]];
        let (nodes,cells)=tetra_p2_topology(&vertices,&[[0,1,2,3],[2,1,0,4]]).unwrap();
        let state:Vec<f64>=nodes.iter().flat_map(|p|[0.02*p[0]*p[1],-0.01*p[1]*p[2],0.03*p[0]*p[0]]).collect();
        let sample=assemble(&nodes,&cells,&[MAT,MAT],&state,DeterminantTolerance::Relative(1e-14)).unwrap();
        let residual_only=assemble_mode(&nodes,&cells,&[MAT,MAT],&state,DeterminantTolerance::Relative(1e-14),AssemblyMode::ResidualOnly).unwrap();
        assert!(residual_only.sample.jacobian.is_empty());
        close(residual_only.energy,sample.energy,1e-14);
        for (a,b) in residual_only.sample.residual.iter().zip(&sample.sample.residual) {close(*a,*b,1e-14);}
        assert!(sample.min_det_f>0.9);
        let shared=3*cells[0][4]+1;let h=1e-6;
        let mut plus=state.clone();plus[shared]+=h;let mut minus=state.clone();minus[shared]-=h;
        let a=assemble(&nodes,&cells,&[MAT,MAT],&plus,DeterminantTolerance::Relative(1e-14)).unwrap();
        let b=assemble(&nodes,&cells,&[MAT,MAT],&minus,DeterminantTolerance::Relative(1e-14)).unwrap();
        close((a.energy-b.energy)/(2.*h),sample.sample.residual[shared],2e-7);
        for row in 0..state.len() {
            close((a.sample.residual[row]-b.sample.residual[row])/(2.*h),
                *sample.sample.jacobian[row].get(&shared).unwrap_or(&0.),2e-7);
        }
        let mut warped=nodes.clone();warped[cells[0][4]][2]+=0.1;
        assert!(assemble(&warped,&cells,&[MAT,MAT],&state,DeterminantTolerance::Relative(1e-14)).is_err());
        let mut split_nodes=nodes.clone();let mut split_cells=cells.clone();
        let common=cells[0][4];let position=split_cells[1].iter().position(|&node|node==common).unwrap();
        split_cells[1][position]=split_nodes.len();split_nodes.push(nodes[common]);
        let mut split_state=state.clone();split_state.extend_from_slice(&state[3*common..3*common+3]);
        assert!(assemble(&split_nodes,&split_cells,&[MAT,MAT],&split_state,DeterminantTolerance::Relative(1e-14)).is_err());
    }

    /// Optional cross-language benchmark; requires the independently solved
    /// small-strain fixture generated by reference_beam_tetra_p2.py --state.
    #[test]
    #[ignore = "requires HEX_BEAM_P2_STATE fixture and substantial memory"]
    fn independently_solved_beam_state_is_a_small_strain_limit() {
        // The fixture stores the displacement as a flat vector.
        let path=std::env::var("HEX_BEAM_P2_STATE").expect("set HEX_BEAM_P2_STATE");
        let fixture:serde_json::Value=serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        let nodes:Vec<[f64;3]>=serde_json::from_value(fixture["nodes"].clone()).unwrap();
        let elements:Vec<[usize;10]>=serde_json::from_value(fixture["elements"].clone()).unwrap();
        let displacement:Vec<f64>=serde_json::from_value(fixture["displacement"].clone()).unwrap();
        let fixed_dofs:Vec<usize>=serde_json::from_value(fixture["fixed_dofs"].clone()).unwrap();
        let material=IsotropicMaterial{young:9.8e6,poisson:0.45};
        let result=assemble(&nodes,&elements,&vec![material;elements.len()],
            &displacement,DeterminantTolerance::Relative(1e-14)).unwrap();
        let fixed:std::collections::BTreeSet<_>=fixed_dofs.into_iter().collect();
        let free_norm=result.sample.residual.iter().enumerate().filter(|(i,_)|!fixed.contains(i))
            .map(|(_,r)|r*r).sum::<f64>().sqrt();
        let reaction_norm=result.sample.residual.iter().enumerate().filter(|(i,_)|fixed.contains(i))
            .map(|(_,r)|r*r).sum::<f64>().sqrt();
        println!("energy_j={:.12e}, free_norm_n={:.12e}, reaction_norm_n={:.12e}, min_sampled_det_f={:.9}",
            result.energy,free_norm,reaction_norm,result.min_det_f);
        assert!((result.energy/7.131815429915659e-11-1.).abs()<0.01);
        assert!(result.min_det_f>0.9);
    }

    #[test]
    #[ignore = "requires HEX_BEAM_P2_STATE fixture and substantial memory"]
    fn nonlinear_equilibrium_on_independent_beam_fixture() {
        use crate::nonlinear_step::{self,Options};
        use crate::solver_common::SolverCache;
        let path=std::env::var("HEX_BEAM_P2_STATE").expect("set HEX_BEAM_P2_STATE");
        let input:serde_json::Value=serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        let nodes:Vec<[f64;3]>=serde_json::from_value(input["nodes"].clone()).unwrap();
        let elements:Vec<[usize;10]>=serde_json::from_value(input["elements"].clone()).unwrap();
        let initial:Vec<f64>=serde_json::from_value(input["displacement"].clone()).unwrap();
        let fixed:Vec<usize>=serde_json::from_value(input["fixed_dofs"].clone()).unwrap();
        let material=vec![IsotropicMaterial{young:9.8e6,poisson:0.45};elements.len()];
        let tolerance=DeterminantTolerance::Relative(1e-14);
        let mut scales=vec![1e-4;initial.len()];for &i in &fixed {scales[i]=1e-5;}
        let options=Options{absolute_tolerance:1e-9,relative_tolerance:1e-9,max_iterations:20,
            armijo:1e-4,minimum_step:1./65536.,linear_tolerance:1e-11,backend:"faer",ordering:"amd",threads:1};
        let solution=nonlinear_step::solve(&initial,&scales,|state|{
            let mut sample=assemble(&nodes,&elements,&material,state,tolerance)?.sample;
            for &i in &fixed {sample.residual[i]=state[i]-initial[i];sample.jacobian[i].clear();sample.jacobian[i].insert(i,1.);}
            Ok(sample)
        },|state|determinant_lower_bound(&nodes,&elements,state,tolerance).is_ok_and(|bound|bound>0.01),
        &options,&mut SolverCache::default()).unwrap();
        let physical=assemble(&nodes,&elements,&material,&solution.state,tolerance).unwrap();
        let fixed_set:std::collections::BTreeSet<_>=fixed.into_iter().collect();
        let free_norm=physical.sample.residual.iter().enumerate().filter(|(i,_)|!fixed_set.contains(i))
            .map(|(_,r)|r*r).sum::<f64>().sqrt();
        let lower=determinant_lower_bound(&nodes,&elements,&solution.state,tolerance).unwrap();
        println!("equilibrium_energy_j={:.12e}, free_norm_n={:.12e}, min_sampled_det_f={:.9}, bernstein_lower={:.9}, iterations={}",
            physical.energy,free_norm,physical.min_det_f,lower,solution.history.len());
        assert!(free_norm<1e-9 && lower>0.01);
    }
}

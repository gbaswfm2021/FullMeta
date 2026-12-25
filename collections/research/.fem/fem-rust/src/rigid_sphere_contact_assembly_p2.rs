//! Sparse P2 surface contact assembly, not registered as a Study route.
//! Culling uses the convex hull of quadratic Bernstein control points, not
//! only interpolation nodes: a curved P2 face can escape its nodal box.
use crate::rigid_sphere_contact::{self,RigidIndenter,TangentMode};
use crate::rigid_sphere_contact_assembly::{self,SurfaceAssembly};
use crate::rigid_sphere_contact_p2;
use std::collections::{BTreeMap,BTreeSet};

pub(crate) fn assemble(nodes:&[[f64;3]],faces:&[[usize;6]],state:&[f64],
    indenter:RigidIndenter,penalty:f64,mode:TangentMode)->Result<SurfaceAssembly,String> {
    assemble_with_integration(nodes,faces,state,indenter,penalty,mode,None)
}

pub(crate) fn assemble_with_integration(nodes:&[[f64;3]],faces:&[[usize;6]],state:&[f64],
    indenter:RigidIndenter,penalty:f64,mode:TangentMode,
    integration:Option<crate::quadrature::TriangleFaceIntegration>)->Result<SurfaceAssembly,String> {
    rigid_sphere_contact::validate_indenter(indenter,penalty)?;
    let n=nodes.len().checked_mul(3).ok_or("Contact DOF count overflow.")?;
    if nodes.is_empty() || faces.is_empty() || state.len()!=n
        || nodes.iter().flatten().chain(state).any(|v|!v.is_finite()) {
        return Err("Quadratic contact requires finite nodes, faces and three displacements per node.".into());
    }
    let mut out=SurfaceAssembly{energy:0.,residual:vec![0.;n],
        jacobian:if mode==TangentMode::Full {Some(vec![BTreeMap::new();n])} else {None},
        indenter_force:[0.;3],culled_faces:0,evaluated_faces:0,active_faces:0,
        active_quadrature_points:0,minimum_sample_gap:None};
    let mut seen=BTreeSet::new();let mut edge_nodes=BTreeMap::new();let mut node_edges=BTreeMap::new();
    for (index,&face) in faces.iter().enumerate() {
        let mut all=face;all.sort_unstable();
        if all[5]>=nodes.len() || all.windows(2).any(|p|p[0]==p[1]) {return Err(format!("Quadratic contact face {index} has invalid nodes."));}
        let mut vertices=[face[0],face[1],face[2]];vertices.sort_unstable();
        if !seen.insert(vertices) {return Err(format!("Quadratic contact face {index} is duplicated."));}
        for (edge,(i,j)) in [(0,1),(0,2),(1,2)].into_iter().enumerate() {
            let key=(face[i].min(face[j]),face[i].max(face[j]));let node=face[3+edge];
            if edge_nodes.insert(key,node).is_some_and(|old|old!=node)
                || node_edges.insert(node,key).is_some_and(|old|old!=key) {
                return Err(format!("Quadratic contact face {index} has inconsistent shared edge nodes."));
            }
        }
        let reference=face.map(|id|nodes[id]);
        rigid_sphere_contact_p2::reference_face_area(reference).map_err(|e|format!("Contact face {index}: {e}"))?;
        let displacement=face.map(|id|[state[3*id],state[3*id+1],state[3*id+2]]);
        let current:[[f64;3];6]=std::array::from_fn(|a|std::array::from_fn(|i|reference[a][i]+displacement[a][i]));
        let mut controls=current;
        for (edge,(a,b)) in [(0,1),(0,2),(1,2)].into_iter().enumerate() {
            controls[3+edge]=std::array::from_fn(|i|2.*current[3+edge][i]-0.5*(current[a][i]+current[b][i]));
        }
        if controls.iter().flatten().any(|v|!v.is_finite()) {return Err("Quadratic contact control point is non-finite.".into());}
        if rigid_sphere_contact_assembly::disjoint_from_sphere(controls,indenter)? {out.culled_faces+=1;continue;}
        let local=rigid_sphere_contact_p2::evaluate_with_integration(reference,displacement,indenter,penalty,mode,integration)
            .map_err(|e|format!("Contact face {index}: {e}"))?;
        out.evaluated_faces+=1;out.active_quadrature_points+=local.active_quadrature_points;
        if local.active_quadrature_points>0 {out.active_faces+=1;}
        out.minimum_sample_gap=Some(out.minimum_sample_gap.map_or(local.minimum_sample_gap,|g|g.min(local.minimum_sample_gap)));
        out.energy+=local.energy;
        for a in 0..6 {for i in 0..3 {
            let row=3*face[a]+i;out.residual[row]+=local.residual[a][i];
            if let Some(matrix)=&mut out.jacobian {
                let tangent=local.tangent.as_ref().ok_or("Missing quadratic contact tangent.")?;
                for b in 0..6 {for j in 0..3 {
                    let v=tangent[a][i][b][j];if v!=0. {*matrix[row].entry(3*face[b]+j).or_default()+=v;}
                }}
            }
        }}
    }
    out.indenter_force=std::array::from_fn(|i|(0..nodes.len()).map(|a|out.residual[3*a+i]).sum());
    if !out.energy.is_finite() || out.residual.iter().chain(out.indenter_force.iter()).any(|v|!v.is_finite())
        || out.jacobian.as_ref().is_some_and(|m|m.iter().any(|r|r.values().any(|v|!v.is_finite()))) {
        return Err("Quadratic contact assembly exceeds finite numeric range.".into());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;use crate::rigid_sphere_contact::SphereSurface;
    #[test]
    fn assembled_face_matches_local_response_and_culls_far_faces() {
        let nodes=[[0.05,0.1,0.75],[0.28,0.1,0.75],[0.05,0.35,0.75],
            [0.165,0.1,0.75],[0.05,0.225,0.75],[0.165,0.225,0.75]];
        let face=[0,1,2,3,4,5];let state=vec![0.;18];
        let sphere=RigidIndenter{center:[0.;3],radius:1.,surface:SphereSurface::Full};
        let result=assemble(&nodes,&[face],&state,sphere,13.,TangentMode::Full).unwrap();
        let local=rigid_sphere_contact_p2::evaluate(nodes,[[0.;3];6],sphere,13.,TangentMode::Full).unwrap();
        assert!((result.energy-local.energy).abs()<1e-15);assert_eq!(result.active_quadrature_points,7);
        for a in 0..6 {for i in 0..3 {assert!((result.residual[3*a+i]-local.residual[a][i]).abs()<1e-15);}}
        let far=RigidIndenter{center:[0.,0.,10.],..sphere};
        let empty=assemble(&nodes,&[face],&state,far,13.,TangentMode::Full).unwrap();
        assert_eq!(empty.culled_faces,1);assert_eq!(empty.energy,0.);
        assert!(assemble(&nodes,&[face,face],&state,sphere,13.,TangentMode::Full).is_err());
    }
    #[test]
    fn shared_edge_global_tangent_matches_finite_difference() {
        let mut nodes=vec![[0.05,0.1,0.75],[0.28,0.1,0.75],[0.05,0.35,0.75],[0.28,0.35,0.75],
            [0.165,0.1,0.75],[0.05,0.225,0.75],[0.165,0.225,0.75],
            [0.28,0.225,0.75],[0.165,0.35,0.75]];
        let faces=[[0,1,2,4,5,6],[1,3,2,7,6,8]];let state=vec![0.;nodes.len()*3];
        let sphere=RigidIndenter{center:[0.;3],radius:1.,surface:SphereSurface::Full};
        let result=assemble(&nodes,&faces,&state,sphere,13.,TangentMode::Full).unwrap();
        let dof=3*6+2;let h=1e-6;let mut plus=state.clone();plus[dof]+=h;let mut minus=state.clone();minus[dof]-=h;
        let p=assemble(&nodes,&faces,&plus,sphere,13.,TangentMode::ResidualOnly).unwrap();
        let m=assemble(&nodes,&faces,&minus,sphere,13.,TangentMode::ResidualOnly).unwrap();
        let jac=result.jacobian.unwrap();
        for row in 0..state.len() {
            let expected=*jac[row].get(&dof).unwrap_or(&0.);
            assert!(((p.residual[row]-m.residual[row])/(2.*h)-expected).abs()<1e-8);
        }
        nodes.push(nodes[6]);let mut split=faces;split[1][4]=9;let mut larger=state;larger.extend_from_slice(&[0.;3]);
        assert!(assemble(&nodes,&split,&larger,sphere,13.,TangentMode::Full).is_err());
    }
    #[test]
    fn curved_surface_is_not_culled_by_its_nodal_box() {
        let nodes=[[0.,0.,0.],[1.,0.,0.],[0.,1.,0.],[0.5,0.,0.],[0.,0.5,0.],[0.5,0.5,0.]];
        // All interpolation nodes are outside the unit sphere, but the
        // quadratic x(t) between vertices 0 and 1 dips below one.
        let current_x=[1.01,1.6,1.01,1.02,1.01,1.02];
        let state:Vec<f64>=(0..6).flat_map(|a|[current_x[a]-nodes[a][0],-nodes[a][1],0.]).collect();
        let sphere=RigidIndenter{center:[0.;3],radius:1.,surface:SphereSurface::Full};
        let out=assemble(&nodes,&[[0,1,2,3,4,5]],&state,sphere,13.,TangentMode::Full).unwrap();
        assert_eq!(out.culled_faces,0);assert!(out.active_quadrature_points>0);
    }
}

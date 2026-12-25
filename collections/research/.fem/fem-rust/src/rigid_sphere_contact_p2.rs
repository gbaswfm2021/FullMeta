//! Development frictionless contact on straight-reference P2 triangle faces.
//! Uses the shared sphere point law and shared configurable triangle-face
//! integration. Sphere gaps and active sets are non-polynomial; this is not
//! exact.

use crate::rigid_sphere_contact::{self as contact,RigidIndenter,SphereSurface,TangentMode};

pub(crate) struct Response {
    pub energy:f64, pub residual:[[f64;3];6],
    pub tangent:Option<[[[[f64;3];6];3];6]>, pub indenter_force:[f64;3],
    pub active_quadrature_points:usize, pub minimum_sample_gap:f64,
}

fn norm(v:[f64;3])->f64 {v[0].hypot(v[1]).hypot(v[2])}
fn shape(l:[f64;3])->[f64;6] {
    [l[0]*(2.*l[0]-1.),l[1]*(2.*l[1]-1.),l[2]*(2.*l[2]-1.),
        4.*l[0]*l[1],4.*l[0]*l[2],4.*l[1]*l[2]]
}
pub(crate) fn reference_face_area(reference:[[f64;3];6])->Result<f64,String> {
    let area=contact::reference_face_area([reference[0],reference[1],reference[2]])?;
    for (edge,(a,b)) in [(0,1),(0,2),(1,2)].into_iter().enumerate() {
        let length=norm(std::array::from_fn(|i|reference[a][i]-reference[b][i]));
        let error=norm(std::array::from_fn(|i|reference[3+edge][i]-(reference[a][i]/2.+reference[b][i]/2.)));
        if length==0. || error>1e-10*length {return Err("Quadratic contact reference face is not straight-sided.".into());}
    }
    Ok(area)
}

pub(crate) fn evaluate(reference:[[f64;3];6],displacement:[[f64;3];6],
    indenter:RigidIndenter,penalty:f64,mode:TangentMode)->Result<Response,String> {
    evaluate_with_integration(reference,displacement,indenter,penalty,mode,None)
}

pub(crate) fn evaluate_with_integration(reference:[[f64;3];6],displacement:[[f64;3];6],
    indenter:RigidIndenter,penalty:f64,mode:TangentMode,
    integration:Option<crate::quadrature::TriangleFaceIntegration>)->Result<Response,String> {
    contact::validate_indenter(indenter,penalty)?;
    if reference.iter().flatten().chain(displacement.iter().flatten()).any(|v|!v.is_finite()) {
        return Err("Quadratic contact coordinates and displacements must be finite.".into());
    }
    let area=reference_face_area(reference)?;
    let current:[[f64;3];6]=std::array::from_fn(|a|std::array::from_fn(|i|reference[a][i]+displacement[a][i]));
    if let SphereSurface::Hemisphere{pole_axis,equator_tolerance}=indenter.surface {
        let axis=pole_axis.map(|v|v/norm(pole_axis));
        let axial:[f64;6]=std::array::from_fn(|a|(0..3).map(|i|(current[a][i]-indenter.center[i])*axis[i]).sum());
        // Bernstein control coefficients of the quadratic axial field. A
        // positive minimum suffices to keep the entire curved face above the
        // equator in exact arithmetic; failure can be conservative.
        let mut lower=axial[0].min(axial[1]).min(axial[2]);
        for (edge,(a,b)) in [(0,1),(0,2),(1,2)].into_iter().enumerate() {
            lower=lower.min(2.*axial[3+edge]-0.5*(axial[a]+axial[b]));
        }
        if !lower.is_finite() || lower<=equator_tolerance {
            return Err("Quadratic contact face is outside or may intersect the hemisphere equator; rim and base contact are unsupported.".into());
        }
    }
    let mut out=Response{energy:0.,residual:[[0.;3];6],tangent:if mode==TangentMode::Full {Some([[[[0.;3];6];3];6])} else {None},
        indenter_force:[0.;3],active_quadrature_points:0,minimum_sample_gap:f64::INFINITY};
    let policy=integration.unwrap_or_else(crate::quadrature::TriangleFaceIntegration::legacy_p2);
    let quadrature=crate::quadrature::subdivided_triangle_face(policy)?;
    for (l,w) in quadrature {
        let n=shape(l);let x=std::array::from_fn(|i|(0..6).map(|a|n[a]*current[a][i]).sum());
        let point=contact::point_response(x,indenter,penalty)?;
        out.minimum_sample_gap=out.minimum_sample_gap.min(point.gap);
        if point.gap>=0. {continue;}out.active_quadrature_points+=1;
        let weight=area*w;out.energy+=weight*point.energy_density;
        for a in 0..6 {for i in 0..3 {
            out.residual[a][i]+=weight*n[a]*point.residual[i];
            if let Some(t)=&mut out.tangent {for b in 0..6 {for j in 0..3 {
                t[a][i][b][j]+=weight*n[a]*n[b]*point.tangent[i][j];
            }}}
        }}
    }
    out.indenter_force=std::array::from_fn(|i|(0..6).map(|a|out.residual[a][i]).sum());
    if !out.energy.is_finite() || !out.minimum_sample_gap.is_finite()
        || out.residual.iter().flatten().chain(out.indenter_force.iter()).any(|v|!v.is_finite())
        || out.tangent.as_ref().is_some_and(|t|t.iter().flatten().flatten().flatten().any(|v|!v.is_finite())) {
        return Err("Quadratic contact response exceeds the finite numeric range.".into());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn quadrature() -> Vec<([f64; 3], f64)> {
        crate::quadrature::subdivided_triangle_face(
            crate::quadrature::TriangleFaceIntegration::legacy_p2(),
        )
        .unwrap()
    }
    const X:[[f64;3];6]=[[0.05,0.1,0.75],[0.28,0.1,0.75],[0.05,0.35,0.75],
        [0.165,0.1,0.75],[0.05,0.225,0.75],[0.165,0.225,0.75]];
    const SPHERE:RigidIndenter=RigidIndenter{center:[0.;3],radius:1.,surface:SphereSurface::Full};
    #[test]
    fn integrates_barycentric_monomials_to_degree_five() {
        fn factorial(n:u32)->f64 {(1..=n).fold(1.,|v,i|v*i as f64)}
        for a in 0..=5 {for b in 0..=5-a {for c in 0..=5-a-b {
            let observed:f64=quadrature().iter().map(|(l,w)|w*l[0].powi(a as i32)*l[1].powi(b as i32)*l[2].powi(c as i32)).sum();
            let expected=2.*factorial(a)*factorial(b)*factorial(c)/factorial(a+b+c+2);
            assert!((observed-expected).abs()<1e-13,"{a} {b} {c}: {observed} {expected}");
        }}}
    }
    #[test]
    fn quadratic_contact_derivatives_and_force_balance() {
        let u=std::array::from_fn(|a|[0.001*a as f64,-0.002*a as f64,0.001*(a*a) as f64]);
        let result=evaluate(X,u,SPHERE,13.,TangentMode::Full).unwrap();
        assert_eq!(result.active_quadrature_points,7);
        let tangent=result.tangent.unwrap();let h=1e-6;
        for a in 0..6 {for i in 0..3 {
            let mut plus=u;plus[a][i]+=h;let mut minus=u;minus[a][i]-=h;
            let p=evaluate(X,plus,SPHERE,13.,TangentMode::ResidualOnly).unwrap();
            let m=evaluate(X,minus,SPHERE,13.,TangentMode::ResidualOnly).unwrap();
            assert!(((p.energy-m.energy)/(2.*h)-result.residual[a][i]).abs()<1e-8);
            for b in 0..6 {for j in 0..3 {
                assert!(((p.residual[b][j]-m.residual[b][j])/(2.*h)-tangent[b][j][a][i]).abs()<1e-8);
            }}
        }}
        for i in 0..3 {assert!((result.indenter_force[i]-(0..6).map(|a|result.residual[a][i]).sum::<f64>()).abs()<1e-14);}
    }
    #[test]
    fn hemisphere_guard_checks_curved_face_not_only_vertices() {
        let mut u=[[0.;3];6];u[3][2]=-1.;
        let hemisphere=RigidIndenter{surface:SphereSurface::Hemisphere{pole_axis:[0.,0.,1.],equator_tolerance:0.},..SPHERE};
        assert!(evaluate(X,u,hemisphere,13.,TangentMode::Full).is_err());
        assert!(evaluate(X,[[0.;3];6],hemisphere,13.,TangentMode::ResidualOnly).is_ok());
    }
}

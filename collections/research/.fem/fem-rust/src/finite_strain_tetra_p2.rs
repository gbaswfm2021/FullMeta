//! Straight-sided quadratic tetrahedral St Venant–Kirchhoff element kernel.
//!
//! Reuses the shared basis, topology ordering and material-point response.
//! This is not registered as a Study route. `min_det_f` is sampled at
//! quadrature points and is not proof of positivity throughout an element.

use crate::finite_strain_tetra::{IsotropicMaterial, stvk_response};
use crate::simplex::{DeterminantTolerance, tetra_p1, tetra_p2_basis, tetra_degree4_quadrature};

pub(crate) struct ElementResponseP2 {
    pub energy: f64,
    pub residual: [[f64; 3]; 10],
    pub tangent: [[[[f64; 3]; 10]; 3]; 10],
    pub min_det_f: f64,
}

/// Sufficient orientation test for affine-geometry P2 tetrahedra. Since F is
/// affine in barycentric coordinates, det(F) is cubic. Its cubic Bernstein
/// coefficients are averages of the mixed determinants of the vertex F's.
/// Their minimum is a lower bound in exact arithmetic. Positive coefficients
/// are sufficient, not necessary, and ordinary floating-point arithmetic
/// does not give a formally certified interval bound.
pub(crate) fn determinant_bernstein_lower_bound(
    vertices:[[f64;3];4], displacement:[[f64;3];10], tolerance:DeterminantTolerance,
) -> Result<f64,String> {
    if vertices.iter().flatten().chain(displacement.iter().flatten()).any(|x|!x.is_finite()) {
        return Err("Quadratic element coordinates and displacements must be finite.".into());
    }
    let (_,linear_gradients)=tetra_p1(vertices,tolerance)?;
    let mut vertex_f=[[[0.;3];3];4];
    for v in 0..4 {
        let mut bary=[0.;4];bary[v]=1.;
        let (_,g)=tetra_p2_basis(bary,linear_gradients)?;
        for i in 0..3 {for j in 0..3 {
            vertex_f[v][i][j]=if i==j {1.} else {0.};
            for a in 0..10 {vertex_f[v][i][j]+=displacement[a][i]*g[a][j];}
        }}
    }
    let mut coefficients=std::collections::BTreeMap::<[usize;3],(f64,usize)>::new();
    for a in 0..4 {for b in 0..4 {for c in 0..4 {
        let m=std::array::from_fn::<_,3,_>(|i|[vertex_f[a][i][0],vertex_f[b][i][1],vertex_f[c][i][2]]);
        let det=m[0][0]*(m[1][1]*m[2][2]-m[1][2]*m[2][1])
            -m[0][1]*(m[1][0]*m[2][2]-m[1][2]*m[2][0])
            +m[0][2]*(m[1][0]*m[2][1]-m[1][1]*m[2][0]);
        let mut key=[a,b,c];key.sort_unstable();
        let entry=coefficients.entry(key).or_default();entry.0+=det;entry.1+=1;
    }}}
    let bound=coefficients.values().map(|(sum,count)|sum/(*count as f64)).fold(f64::INFINITY,f64::min);
    if !bound.is_finite() {return Err("Quadratic determinant bound is non-finite.".into());}
    Ok(bound)
}

pub(crate) fn evaluate(
    vertices: [[f64; 3]; 4],
    displacement: [[f64; 3]; 10],
    material: IsotropicMaterial,
    tolerance: DeterminantTolerance,
) -> Result<ElementResponseP2, String> {
    evaluate_mode(vertices,displacement,material,tolerance,true)
}

pub(crate) fn evaluate_mode(
    vertices:[[f64;3];4],displacement:[[f64;3];10],material:IsotropicMaterial,
    tolerance:DeterminantTolerance,full_tangent:bool,
) -> Result<ElementResponseP2,String> {
    if vertices.iter().flatten().chain(displacement.iter().flatten()).any(|x| !x.is_finite()) {
        return Err("Quadratic element coordinates and displacements must be finite.".into());
    }
    let (volume, linear_gradients) = tetra_p1(vertices, tolerance)?;
    let mut result = ElementResponseP2 {energy:0.,residual:[[0.;3];10],tangent:[[[[0.;3];10];3];10],min_det_f:f64::INFINITY};
    for (barycentric, normalized_weight) in tetra_degree4_quadrature() {
        let (_, gradients) = tetra_p2_basis(barycentric, linear_gradients)?;
        let f: [[f64;3];3] = std::array::from_fn(|i| std::array::from_fn(|j|
            (if i==j {1.0} else {0.0}) + (0..10).map(|a| displacement[a][i]*gradients[a][j]).sum::<f64>()));
        let point = stvk_response(f, material)?;
        let weight = volume * normalized_weight;
        result.energy += weight*point.energy_density;
        result.min_det_f = result.min_det_f.min(point.det_f);
        // Contract the material tangent with each trial-function gradient
        // once, then reuse that result for all test functions.
        let mut trial=[[[[0.;3];10];3];3];
        if full_tangent {for i in 0..3 {for k in 0..3 {for b in 0..10 {for j in 0..3 {
            trial[i][k][b][j]=(0..3).map(|l|point.tangent[i][j][k][l]*gradients[b][l]).sum();
        }}}}}
        for a in 0..10 { for i in 0..3 {
            result.residual[a][i] += weight*(0..3).map(|j|point.first_piola[i][j]*gradients[a][j]).sum::<f64>();
            if full_tangent {for b in 0..10 { for k in 0..3 {
                result.tangent[a][i][b][k] += weight*(0..3).map(|j|gradients[a][j]*trial[i][k][b][j]).sum::<f64>();
            }}}
        }}
    }
    if !result.energy.is_finite() || result.residual.iter().flatten().any(|x| !x.is_finite())
        || result.tangent.iter().flatten().flatten().flatten().any(|x| !x.is_finite()) {
        return Err("Quadratic element response exceeds the finite numeric range.".into());
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::finite_strain_tetra;
    use crate::simplex::tetra_p2_topology;
    const X:[[f64;3];4]=[[0.1,0.2,-0.1],[1.2,0.1,0.3],[-0.1,1.4,0.2],[0.2,-0.2,1.5]];
    const MAT:IsotropicMaterial=IsotropicMaterial{young:12.,poisson:0.27};
    fn near(a:f64,b:f64,tol:f64){assert!((a-b).abs()<=tol*(1.+a.abs().max(b.abs())),"{a} != {b}");}
    fn nodes()->Vec<[f64;3]>{tetra_p2_topology(&X,&[[0,1,2,3]]).unwrap().0}

    #[test]
    fn affine_strain_agrees_with_linear_tetra_and_preserves_rigid_motion() {
        let points=nodes();
        let affine=|p:[f64;3]|[0.08*p[0]+0.02*p[1],-0.03*p[0]+0.04*p[2],0.05*p[1]];
        let u=std::array::from_fn(|i|affine(points[i]));
        let p2=evaluate(X,u,MAT,DeterminantTolerance::Relative(1e-14)).unwrap();
        let p1=finite_strain_tetra::evaluate(X,std::array::from_fn(|i|affine(X[i])),MAT,DeterminantTolerance::Relative(1e-14)).unwrap();
        near(p2.energy,p1.energy,2e-12);near(p2.min_det_f,p1.det_f,2e-12);
        // A shared affine virtual field yields the same first variation.
        for component in 0..3 {
            near(p2.residual.iter().map(|r|r[component]).sum(),0.,2e-12);
        }
        let angle:f64=0.7;let (s,c)=angle.sin_cos();
        let rigid=std::array::from_fn(|i|[c*points[i][0]-s*points[i][1]-points[i][0]+0.2,
            s*points[i][0]+c*points[i][1]-points[i][1]-0.4,0.3]);
        let response=evaluate(X,rigid,MAT,DeterminantTolerance::Relative(1e-14)).unwrap();
        near(response.energy,0.,2e-12);
        for value in response.residual.iter().flatten(){near(*value,0.,2e-12);}
    }

    #[test]
    fn nonlinear_energy_residual_and_tangent_match_finite_differences() {
        let points=nodes();
        let u=std::array::from_fn(|i|[0.025*points[i][0]*points[i][1],
            -0.017*points[i][1]*points[i][2],0.021*points[i][0]*points[i][0]]);
        let response=evaluate(X,u,MAT,DeterminantTolerance::Relative(1e-14)).unwrap();
        assert!(response.min_det_f>0.9);
        let h=1e-6;
        for node in 0..10 { for component in 0..3 {
            let mut plus=u;let mut minus=u;plus[node][component]+=h;minus[node][component]-=h;
            let a=evaluate(X,plus,MAT,DeterminantTolerance::Relative(1e-14)).unwrap();
            let b=evaluate(X,minus,MAT,DeterminantTolerance::Relative(1e-14)).unwrap();
            near((a.energy-b.energy)/(2.*h),response.residual[node][component],2e-7);
            for other in 0..10 { for axis in 0..3 {
                near((a.residual[other][axis]-b.residual[other][axis])/(2.*h),
                    response.tangent[other][axis][node][component],2e-7);
            }}
        }}
    }

    #[test]
    fn bernstein_bound_rejects_inversion_missed_by_quadrature() {
        let vertices=[[0.,0.,0.],[1.,0.,0.],[0.,1.,0.],[0.,0.,1.]];
        let points=tetra_p2_topology(&vertices,&[[0,1,2,3]]).unwrap().0;
        let u=std::array::from_fn(|i|[-0.505*points[i][0]*points[i][0],0.,0.]);
        let tolerance=DeterminantTolerance::Relative(1e-14);
        // det(F)=1-1.01*x: positive at every integration point, negative at x=1.
        let sampled=evaluate(vertices,u,MAT,tolerance).unwrap();
        assert!(sampled.min_det_f>0.);
        assert!(determinant_bernstein_lower_bound(vertices,u,tolerance).unwrap()<0.);
        let zero=[[0.;3];10];
        near(determinant_bernstein_lower_bound(vertices,zero,tolerance).unwrap(),1.,1e-12);
    }
}

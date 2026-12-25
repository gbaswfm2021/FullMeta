//! Isolated comparison of exact elimination and row replacement using the
//! snapshotted live Newton source and real faer/rivrs backends. Compile only
//! with the explicit flags documented in model/RESIDUAL_ONLY_REBASE.md.
#![cfg(all(live_newton_api, real_backend))]
#[path = "../src/simplex.rs"] mod simplex;
#[path = "../src/simplex_topology.rs"] mod simplex_topology;
#[path = "../src/finite_strain_tetra.rs"] mod finite_strain_tetra;
#[path = "../src/finite_strain_assembly.rs"] mod finite_strain_assembly;
#[path = "../src/finite_strain_residual.rs"] mod finite_strain_residual;
#[path = "../src/rigid_sphere_contact.rs"] mod rigid_sphere_contact;
#[path = "../src/rigid_sphere_contact_assembly.rs"] mod rigid_sphere_contact_assembly;
#[path = "../src/finite_strain_contact.rs"] mod finite_strain_contact;
#[path = "../src/exact_dirichlet_reduction.rs"] mod exact_dirichlet_reduction;
#[path = "../target/latest_newton_snapshot.rs"] mod nonlinear_step;
#[path = "../src/solver_common.rs"] mod solver_common;
mod assembler { #[derive(Default)] pub(crate) struct SparseAssemblyWorkspace; }

fn run(backend:&str, ordering:&str, eliminate:bool)->Vec<(Vec<f64>,[f64;3],f64)> {
    use finite_strain_contact::ContactSystem;
    use finite_strain_tetra::IsotropicMaterial;
    use nonlinear_step::{AssemblyMode,Options,VariableTransform};
    use rigid_sphere_contact::{RigidIndenter,SphereSurface,TangentMode};
    use simplex::DeterminantTolerance;
    let nodes=[[-0.2,-0.2,0.75],[0.2,-0.2,0.75],[-0.2,0.2,0.75],[0.,0.,1.5]];
    let cells=[[0,1,2,3]];let material=[IsotropicMaterial{young:12.,poisson:0.25}];let faces=[[0,1,2]];
    let tol=DeterminantTolerance::Relative(1e-14);
    let system=ContactSystem::prepare(&nodes,&cells,&material,&faces,tol).unwrap();
    let free=[2usize,5,8];
    // A nonzero fixed displacement exercises affine rather than homogeneous reduction.
    let fixed:Vec<_>=(0..12).filter(|i|!free.contains(i)).map(|i|(i,if i==11{-0.02}else{0.})).collect();
    let reduction=exact_dirichlet_reduction::ExactDirichlet::new(12,&fixed).unwrap();
    let options=Options{absolute_tolerance:1e-10,relative_tolerance:1e-10,max_iterations:60,armijo:1e-4,
        minimum_step:1./65536.,linear_tolerance:1e-10,backend,ordering,threads:1};
    let mut state=vec![0.;12];let mut output=Vec::new();
    for center_z in [-0.35,-0.20,-0.05,0.05]{
        let obstacle=RigidIndenter{center:[0.,0.,center_z],radius:1.,surface:SphereSurface::Hemisphere{pole_axis:[0.,0.,1.],equator_tolerance:0.}};
        if eliminate {
            let y=reduction.restrict_state(&state).unwrap();let scales=vec![1.;y.len()];let transforms=vec![VariableTransform::Identity;y.len()];
            let solved=nonlinear_step::solve_transformed(&y,&scales,&transforms,
                |y,mode|{
                    let full=reduction.expand(y)?;
                    let mode=if mode==AssemblyMode::Full{TangentMode::Full}else{TangentMode::ResidualOnly};
                    reduction.reduce(system.assemble(&full,obstacle,12.,mode)?.sample)
                },|y|reduction.expand(y).ok().is_some_and(|x|finite_strain_assembly::orientation_preserving(&nodes,&cells,&x,tol).unwrap_or(false)),
                &options,&mut solver_common::SolverCache::default()).unwrap();
            state=reduction.expand(&solved.state).unwrap();
        } else {
            let scales=vec![1.;12];let transforms=vec![VariableTransform::Identity;12];
            let solved=nonlinear_step::solve_transformed(&state,&scales,&transforms,
                |x,mode|{
                    let mode=if mode==AssemblyMode::Full{TangentMode::Full}else{TangentMode::ResidualOnly};
                    let mut s=system.assemble(x,obstacle,12.,mode)?.sample;
                    for &(i,value) in &fixed {s.residual[i]=x[i]-value;if !s.jacobian.is_empty(){s.jacobian[i].clear();s.jacobian[i].insert(i,1.);}}
                    Ok(s)
                },|x|finite_strain_assembly::orientation_preserving(&nodes,&cells,x,tol).unwrap_or(false),
                &options,&mut solver_common::SolverCache::default()).unwrap();
            state=solved.state;
        }
        let physical=system.assemble(&state,obstacle,12.,TangentMode::Full).unwrap();
        assert!((state[11]+0.02).abs()<1e-10);
        for &i in &free {assert!(physical.sample.residual[i].abs()<1e-8);}
        if eliminate {
            let check=system.assemble(&state,obstacle,12.,TangentMode::Full).unwrap();
            let reduced=reduction.reduce(check.sample).unwrap();
            for i in 0..reduced.jacobian.len(){for j in 0..reduced.jacobian.len(){
                let a=reduced.jacobian[i].get(&j).copied().unwrap_or(0.);
                let b=reduced.jacobian[j].get(&i).copied().unwrap_or(0.);
                assert!((a-b).abs()<1e-12,"reduced tangent lost symmetry: {i},{j}: {a} vs {b}");
            }}
        }
        let reactions=reduction.reactions(&physical.sample.residual).unwrap();
        for axis in 0..3 {let support:f64=reactions.iter().filter(|(i,_)|i%3==axis).map(|(_,v)|v).sum();
            assert!((support-physical.indenter_force[axis]).abs()<1e-8);}
        output.push((state.clone(),physical.indenter_force,physical.bulk_energy+physical.contact_energy));
        println!("method={} backend={backend} ordering={ordering} center_z={center_z:.3} max_face_uz={:.9} force={:.9}",
            if eliminate{"eliminated"}else{"row-replaced"}, free.iter().map(|&i|state[i]).fold(f64::NEG_INFINITY,f64::max),-physical.indenter_force[2]);
    }
    output
}

fn main(){
    for (backend,ordering) in [("faer","default"),("rivrs","amd"),("rivrs","metis")] {
        let old=run(backend,ordering,false);let reduced=run(backend,ordering,true);
        for ((a,fa,ea),(b,fb,eb)) in old.iter().zip(&reduced) {
            for (x,y) in a.iter().zip(b){assert!((x-y).abs()<1e-8,"state mismatch: {x} vs {y}");}
            for (x,y) in fa.iter().zip(fb){assert!((x-y).abs()<1e-8,"force mismatch: {x} vs {y}");}
            assert!((ea-eb).abs()<1e-8,"energy mismatch: {ea} vs {eb}");
        }
        println!("validated equivalent outcomes for {backend}/{ordering}");
    }
}

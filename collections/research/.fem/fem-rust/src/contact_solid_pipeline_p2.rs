//! Development P2 contact pipeline using shared model and selection contracts.
//! It is not registered as a Study route and publishes no artifacts itself.
use crate::contact_solid_pipeline::{self,ContactRun};
use crate::model_expression::Scalar;
use crate::nonlinear_step::Options;
use crate::simplex::DeterminantTolerance;
use crate::solver_common::SolverCache;
use crate::stationary_displacement_output::{self,Diagnostics};
use serde_json::Value;
use std::collections::HashMap;

pub(crate) fn prepare_run(package:&Value,formulation:&str,model:&Value,map:&Value,
    nodes:&[[f64;3]],cells:&[([usize;4],usize)],facets:&[([usize;3],usize)],
    parameters:&HashMap<String,Scalar>,study_id:&str,authored:&Value,force_scale:f64,
    tolerance:DeterminantTolerance,options:&Options<'_>,cache:&mut SolverCache)->Result<ContactRun,String> {
    if package.get("preparedNonlinearSolid").and_then(|x|x.get(formulation))
        .and_then(|x|x.get("rigidSphereContact")).and_then(Value::as_bool)!=Some(true) {
        return Err("Scenario does not declare rigid sphere contact support.".into());
    }
    let p1=crate::nonlinear_solid_model::prepare(package,formulation,model,map,nodes,cells,facets,parameters)?;
    let si=crate::contact_quantity_input::to_prepared_si(authored,parameters)?;
    let contact=crate::contact_input::prepare(&si,model,map,nodes,&p1.elements,&p1.materials,facets,tolerance)?;
    let solid=crate::nonlinear_solid_model::prepare_p2(package,formulation,model,map,nodes,cells,facets,parameters)?;
    let prescribed:Vec<_>=solid.prescribed.iter().map(|p|(p.dof,p.value)).collect();
    let steps=crate::contact_continuation_p2::solve(&solid.nodes,&solid.elements,&solid.materials,&contact,
        &prescribed,&vec![0.;solid.nodes.len().checked_mul(3).ok_or("DOF count overflow.")?],
        force_scale,tolerance,options,cache)?;
    let last=steps.last().ok_or("Contact continuation produced no completed steps.")?;
    let iterations:Vec<_>=steps.iter().map(|s|s.history.len().saturating_sub(1)).collect();
    let diagnostics=Diagnostics{strain_energy_j:last.bulk_energy,max_free_residual_n:last.max_free_residual,
        max_constraint_error_m:0.,min_det_f:last.minimum_det_f,
        continuation_factors:&contact.factors,newton_iterations:&iterations};
    let field=stationary_displacement_output::prepare_p2(&solid.nodes,&solid.elements,&last.state,study_id,&diagnostics)?;
    let integration=contact.integration.unwrap_or_else(crate::quadrature::TriangleFaceIntegration::legacy_p2);
    Ok(ContactRun{field,csv:contact_solid_pipeline::contact_csv(&steps,integration)})
}

#[cfg(test)]
mod tests {
    use super::*;use serde_json::json;
    #[test]
    fn selected_model_and_contact_produce_quadratic_field_and_history() {
        let q=|x:&str,u:&str|json!({"expression":x,"unit":u});
        let authored=json!({"schema":"fullmeta-rigid-sphere-contact-authoring/1","selectionId":"contact","surface":{"type":"sphere"},
            "center0":[q("0","m"),q("-1.2","m"),q("0.25","m")],"centerIncrement":[q("0","m"),q("0.2","m"),q("0","m")],
            "radius":q("1.1","m"),"penalty":q("12","N/m^3"),"continuationFactors":[0.5,1.]});
        let model=json!({"scenario":{"profileId":"finite-strain-3d"},"model":{
            "selections":[{"id":"contact","entity":"boundary"}],
            "materials":[{"id":"solid","selectionId":"domain","youngModulus":q("12","Pa"),"poissonRatio":"0.25"}],
            "physics":{"id":"elastic","type":"elasticity","formulation":"displacement",
                "fixed":{"id":"fixed","type":"dirichlet","selectionId":"fixed","value":q("0","m"),"fieldValues":[q("0","m"),q("0","m"),q("0","m")]}}
        }});
        let map=json!({"schema":"fullmeta-mesh-map/6","dimension":3,
            "physicalGroups":[{"selectionId":"domain","physicalTag":1}],
            "boundarySelections":[{"selectionId":"fixed","physicalTag":2},{"selectionId":"contact","physicalTag":3}],"domainCellSelections":{}});
        let mut package:Value=serde_json::from_str(include_str!("../tests/fixtures/finitestrain3d.json")).unwrap();
        package["preparedNonlinearSolid"]["displacement"]["rigidSphereContact"]=json!(true);
        let options=Options{absolute_tolerance:1e-10,relative_tolerance:1e-10,max_iterations:50,
            armijo:1e-4,minimum_step:1./65536.,linear_tolerance:1e-11,backend:"faer",ordering:"amd",threads:1};
        let run=prepare_run(&package,"displacement",&model,&map,
            &[[0.,0.,0.],[1.,0.,0.],[0.,1.,0.],[0.,0.,1.]],&[([0,1,2,3],1)],
            &[([0,1,2],2),([0,1,3],3)],&HashMap::new(),"study",&authored,1.,
            DeterminantTolerance::Relative(1e-14),&options,&mut SolverCache::default()).unwrap();
        assert_eq!(run.field.document["sourceElementOrder"],2);
        assert_eq!(run.field.document["nodes"].as_array().unwrap().len(),10);
        assert_eq!(run.field.document["tetrahedra"].as_array().unwrap().len(),8);
        assert_eq!(run.csv.lines().count(),3);
        let final_row:Vec<_>=run.csv.lines().last().unwrap().split(',').collect();
        assert!(final_row[5].parse::<f64>().unwrap()>0. && final_row[15].parse::<usize>().unwrap()>0);
        assert!(final_row[6].parse::<f64>().unwrap()<1e-8);
    }
}

//! Shared preparation and evaluation of configured model definitions.
//! Study-specific adapters supply mesh, field, material and environment data.
use std::collections::{BTreeSet,HashMap,HashSet};
use fullmeta_core::expression::AstNode;
use fullmeta_core::pointwise::ComplexValue;
use serde_json::{Map,Value};
use crate::integration::{IntegrationOperator,Simplex};
use crate::model_expression::Scalar;
use crate::transient_execution::MeshData;

pub(crate) struct DefinitionIntegration {
    pub(crate) variables:Vec<(String,AstNode)>, pub(crate) pointwise:Vec<(String,AstNode)>,
    pub(crate) operators:Vec<IntegrationOperator>, pub(crate) domains:Vec<Simplex>, pub(crate) boundaries:Vec<Simplex>,
}

impl DefinitionIntegration {
    pub(crate) fn prepare(model:&Value,map:&Value,mesh:&MeshData) -> Result<Option<Self>,String> {
        if model.pointer("/model/variables").and_then(Value::as_array).is_none_or(Vec::is_empty) {
            return Ok(None);
        }
        let (variables,pointwise)=crate::integration::model_expression_definitions(model)?;
        if variables.is_empty(){return Ok(None);}
        let component=model.pointer("/model").ok_or("Integration model component is missing.")?;
        let referenced=crate::integration::referenced_definition_operators(model)?;
        let operators=crate::integration::parse_operators_for_definitions(model,component,map,Some(&referenced))?;
        let rows=component.get("integrationOperators").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
        let selections=map.get("domainCellSelections").map(|value|value.as_object()
            .ok_or("Mesh map domainCellSelections must be an object.")).transpose()?;
        let mut probed=HashSet::new();
        if let Some(value)=map.get("domainEntityProbeIds") {
            for value in value.as_array().ok_or("Mesh map domainEntityProbeIds must be an array.")? {
                let id=value.as_str().filter(|id|!id.is_empty()).ok_or("Invalid domain entity probe ID.")?;
                if !probed.insert(id) {return Err("Mesh map repeats a domain entity probe ID.".into());}
            }
        }
        let mut domains=Vec::new();let mut boundaries=Vec::new();
        // Only boundary operators need a codimension-one owner index. Domain
        // integrals and point probes should not pay its 3D memory cost.
        let mut facet_owners=HashMap::<Vec<usize>,Vec<usize>>::new();
        if operators.iter().any(|operator|operator.kind=="boundaryIntegration") {
            let local: &[&[usize]]=match mesh.dimension {
                2=>&[&[0,1],&[1,2],&[2,0]],
                3=>&[&[0,1,2],&[0,1,3],&[0,2,3],&[1,2,3]],
                _=>return Err("Integration requires a 2D or 3D mesh.".into()),
            };
            for (index,cell) in mesh.cells.iter().enumerate() {
                if cell.nodes.len()!=mesh.dimension+1{return Err("Integration mesh has an invalid cell.".into());}
                for facet in local {
                    let mut nodes=facet.iter().map(|&i|cell.nodes[i]).collect::<Vec<_>>();nodes.sort_unstable();
                    facet_owners.entry(nodes).or_default().push(index);
                }
            }
        }
        for operator in &operators {
            let selection=rows.iter().find(|row|row.get("id").and_then(Value::as_str)==Some(operator.id.as_str()))
                .and_then(|row|row.get("selectionId")).and_then(Value::as_str).ok_or("Transient integration selection is missing.")?;
            match operator.kind.as_str() {
                "domainIntegration"|"pointEvaluation"=>{
                    if operator.kind=="domainIntegration" && probed.contains(selection)
                        && selections.and_then(|s|s.get(selection)).is_none() {
                        return Err(format!("Integration selection {selection:?} was probed but has no mesh-cell membership."));
                    }
                    let selected=selections.and_then(|s|s.get(selection))
                        .map(|value| {
                            let ids=value.as_array().ok_or("Integration cell selection must be an array.")?;
                            if ids.is_empty() {return Err("Integration selection has no mesh cells.");}
                            let mut seen=HashSet::new();
                            for id in ids {
                            let n=id.as_u64().and_then(|v|usize::try_from(v).ok())
                                .ok_or("Integration cell ID is invalid.")?;
                            if n>=mesh.cells.len(){return Err("Integration selection references a missing cell.");}
                            if !seen.insert(n){return Err("Integration selection repeats a mesh cell.");}
                            }
                            Ok(seen)
                        }).transpose()?;
                    for (index,cell) in mesh.cells.iter().enumerate() {
                        let included=operator.kind=="pointEvaluation" || selected.as_ref().map_or(Some(cell.tag)==operator.physical_tag,|ids|ids.contains(&index));
                        if included {domains.push(Simplex{nodes:cell.nodes.clone(),physical_tag:cell.tag,material_tag:Some(cell.tag),
                            operator_id:Some(operator.id.clone()),element_index:Some(index),adjacent_element_index:None, adjacent_material_tag:None});}
                    }
                }
                "boundaryIntegration"|"edgeIntegration"=>{
                    let expected_nodes=if operator.kind=="edgeIntegration"||mesh.dimension==2 {2}else{3};
                    let mut entities=BTreeSet::<Vec<usize>>::new();
                    for (nodes,tag) in mesh.facets.iter().map(|(nodes,tag)|(nodes.clone(),*tag))
                        .chain(mesh.integration_edges.iter().map(|(nodes,tag)|(nodes.to_vec(),*tag))) {
                        if Some(tag)==operator.physical_tag && nodes.len()==expected_nodes {
                            let mut key=nodes;key.sort_unstable();entities.insert(key);
                        }
                    }
                    if operator.kind=="boundaryIntegration" && map.get("internalFacetSelectionVersion").is_some() {
                        if map.get("internalFacetSelectionVersion").and_then(Value::as_str)!=Some("cad-owner/1") {
                            return Err("Unsupported internal facet selection version.".into());
                        }
                        let errors=map.get("internalFacetSelectionErrors").and_then(Value::as_object)
                            .ok_or("Mesh map internalFacetSelectionErrors must be an object.")?;
                        if let Some(error)=errors.get(selection) {
                            let error=error.as_str().filter(|s|!s.is_empty())
                                .ok_or("Internal facet selection error must be a nonempty string.")?;
                            return Err(format!("Integration selection {selection:?}: {error}"));
                        }
                        let mapped=map.get("internalFacetSelections").and_then(|v|v.get(selection)).and_then(Value::as_array)
                            .ok_or_else(||format!("Integration selection {selection:?} has no checked internal-facet map."))?;
                        let mut seen=HashSet::new();
                        for row in mapped {
                            let row=row.as_array().ok_or("Internal facet must be a node array.")?;
                            if row.len()!=expected_nodes{return Err("Internal facet has the wrong number of nodes.".into());}
                            let mut nodes=row.iter().map(|v|v.as_u64().and_then(|n|usize::try_from(n).ok())
                                .filter(|n|*n<mesh.nodes.len()).ok_or("Internal facet has an invalid node.".to_string()))
                                .collect::<Result<Vec<_>,_>>()?;
                            nodes.sort_unstable();
                            if nodes.windows(2).any(|pair|pair[0]==pair[1]) || !seen.insert(nodes.clone()) {
                                return Err("Internal facet repeats nodes or a selection entry.".into());
                            }
                            if facet_owners.get(&nodes).map(Vec::len)!=Some(2) {
                                return Err("Internal facet does not have exactly two adjacent mesh cells.".into());
                            }
                            entities.insert(nodes);
                        }
                    }
                    for nodes in entities {
                        let tag=operator.physical_tag.ok_or("Integration facet has no selection tag.")?;
                        let indexed=if operator.kind=="boundaryIntegration" {
                            facet_owners.get(&nodes).cloned().unwrap_or_default()
                        } else {
                            mesh.cells.iter().enumerate().filter(|(_,cell)|nodes.iter().all(|node|cell.nodes.contains(node))).map(|(i,_)|i).collect()
                        };
                        let mut owners=indexed.into_iter().map(|index|(index,&mesh.cells[index])).collect::<Vec<_>>();
                        if let Some(host)=operator.host_material_tag {owners.retain(|(_,cell)|cell.tag==host);}
                        let (index,cell)=owners.first().copied().ok_or("Transient integration entity has no compatible adjacent cell.")?;
                        if operator.kind=="boundaryIntegration" {
                            if owners.len()>2 || operator.host_material_tag.is_some() && owners.len()!=1 {
                                return Err("Integration entity has ambiguous adjacent cells; select one host domain.".into());
                            }
                        } else if owners.iter().any(|(_,other)|other.tag!=cell.tag) {
                            // A 3D edge can have any number of adjacent cells;
                            // retain the existing material-side rule for edges.
                            return Err("Transient integration entity has ambiguous material sides; select a host domain.".into());
                        }
                        boundaries.push(Simplex{nodes,physical_tag:tag,material_tag:Some(cell.tag),operator_id:Some(operator.id.clone()),
                            element_index:Some(index),adjacent_element_index:owners.get(1).map(|(index,_)|*index),
                            adjacent_material_tag:if operator.kind=="boundaryIntegration" {owners.get(1).map(|(_,other)|other.tag)} else {None}});
                    }
                }
                _=>return Err(format!("Unsupported transient integration kind {:?}.",operator.kind)),
            }
        }
        Ok(Some(Self{variables,pointwise,operators,domains,boundaries}))
    }

    pub(crate) fn evaluate(&self,mesh:&MeshData,parameters:&HashMap<String,Scalar>,time:f64,
        field:&(dyn Fn(&Simplex,&[f64],[f64;3])->Result<HashMap<String,ComplexValue>,String>+'_),
        material:&(dyn Fn(&Simplex,[f64;3])->Result<HashMap<String,ComplexValue>,String>+'_),
    )->Result<Map<String,Value>,String> {
        if !time.is_finite()||parameters.contains_key("t"){return Err("Transient integration requires a finite time and reserves t.".into());}
        let mut environment=parameters.iter().map(|(name,value)|(name.clone(),ComplexValue{re:value.value,im:0.})).collect::<HashMap<_,_>>();
        environment.insert("t".into(),ComplexValue{re:time,im:0.});
        self.evaluate_environment(mesh,environment,field,material)
    }

    pub(crate) fn evaluate_stationary(&self,mesh:&MeshData,parameters:&HashMap<String,Scalar>,
        field:&(dyn Fn(&Simplex,&[f64],[f64;3])->Result<HashMap<String,ComplexValue>,String>+'_),
        material:&(dyn Fn(&Simplex,[f64;3])->Result<HashMap<String,ComplexValue>,String>+'_),
    )->Result<Map<String,Value>,String> {
        let environment=parameters.iter().map(|(name,value)|(name.clone(),ComplexValue{re:value.value,im:0.})).collect();
        self.evaluate_environment(mesh,environment,field,material).map_err(|error| {
            let scope=if ["t","freq","frequency","omega"].iter()
                .any(|symbol|error.contains(&format!("undefined symbol {symbol:?}"))) {
                " Stationary studies do not provide time or frequency symbols."
            } else {""};
            format!("Stationary global-variable evaluation failed: {error}{scope}")
        })
    }

    fn evaluate_environment(&self,mesh:&MeshData,environment:HashMap<String,ComplexValue>,
        field:&(dyn Fn(&Simplex,&[f64],[f64;3])->Result<HashMap<String,ComplexValue>,String>+'_),
        material:&(dyn Fn(&Simplex,[f64;3])->Result<HashMap<String,ComplexValue>,String>+'_),
    )->Result<Map<String,Value>,String> {
        crate::integration::evaluate_variables_with_sampler(&self.variables,&self.pointwise,&self.operators,
            mesh.dimension,&mesh.nodes,&self.domains,&self.boundaries,environment,field,material,[0,1,2],[0.;3])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn internal_interface_accepts_equal_integrands_and_rejects_different_traces() {
        let mesh=MeshData::parse(2,"FULLMETA_MESH/2\nV,0,0,0,0\nV,1,1,0,0\nV,2,0,1,0\nV,3,1,1,0\nQ,0,0,1,2,1\nQ,1,1,3,2,2\n").unwrap();
        let mut model=json!({"model":{"variables":[{"symbol":"v","expression":"face(T)"}],"pointwiseVariables":[],
            "selections":[{"id":"interface","entity":"boundary"}],
            "integrationOperators":[{"id":"op","name":"face","selectionId":"interface"}]}});
        let mut map=json!({"physicalGroups":[],"boundarySelections":[{"id":"interface","physicalTag":9}],
            "internalFacetSelectionVersion":"cad-owner/1","internalFacetSelections":{"interface":[[1,2]]},
            "internalFacetSelectionErrors":{}});
        let fields=|_:&Simplex,_:&[f64],p:[f64;3]|Ok(HashMap::from([("T".into(),ComplexValue{re:p[0]+p[1],im:0.})]));
        let material=|cell:&Simplex,_:[f64;3]|Ok(HashMap::from([("k".into(),ComplexValue{re:cell.material_tag.unwrap() as f64,im:0.})]));
        let evaluate=|m:&Value,map:&Value|DefinitionIntegration::prepare(m,map,&mesh).unwrap().unwrap()
            .evaluate_stationary(&mesh,&HashMap::new(),&fields,&material);
        let result=evaluate(&model,&map).unwrap();
        assert!((result["v"]["re"].as_f64().unwrap()-2f64.sqrt()).abs()<1e-12);
        model["model"]["variables"][0]["expression"]=json!("face(k-k)");
        assert_eq!(evaluate(&model,&map).unwrap()["v"]["re"],json!(0.0));
        for expression in ["face(k*1e-18)","face(k*1e-25)"] {
            model["model"]["variables"][0]["expression"]=json!(expression);
            let error=evaluate(&model,&map).unwrap_err();
            assert!(error.contains("different traces")&&error.contains("side-specific integration"));
            assert!(!error.contains("time or frequency symbols"));
        }
        map["internalFacetSelectionErrors"]["interface"]=json!("unsupported filter");
        assert!(DefinitionIntegration::prepare(&model,&map,&mesh).err().unwrap().contains("unsupported filter"));
        for bad in [Value::Null,json!([]),json!({"interface":12}),json!({"interface":""})] {
            map["internalFacetSelectionErrors"]=bad;
            assert!(DefinitionIntegration::prepare(&model,&map,&mesh).is_err());
        }
        map["internalFacetSelectionErrors"]=json!({});map["internalFacetSelections"]["interface"]=json!([[0,1]]);
        assert!(DefinitionIntegration::prepare(&model,&map,&mesh).err().unwrap().contains("exactly two"));
    }

    #[test]
    fn internal_3d_triangle_is_integrated_without_an_exterior_face_record() {
        let mesh=MeshData::parse(3,"FULLMETA_MESH/1\nV,0,0,0,0\nV,1,1,0,0\nV,2,0,1,0\nV,3,0,0,1\nV,4,0,0,-1\nT,0,0,1,2,3,1\nT,1,0,1,2,4,2\nFULLMETA_MESH_DATA_END\n").unwrap();
        let model=json!({"model":{"variables":[{"symbol":"area","expression":"face(1)"}],"pointwiseVariables":[],
            "selections":[{"id":"interface","entity":"boundary"}],
            "integrationOperators":[{"id":"op","name":"face","selectionId":"interface"}]}});
        let map=json!({"physicalGroups":[],"boundarySelections":[{"id":"interface","physicalTag":9}],
            "internalFacetSelectionVersion":"cad-owner/1","internalFacetSelections":{"interface":[[0,1,2]]},
            "internalFacetSelectionErrors":{}});
        let empty=|_:&Simplex,_:[f64;3]|Ok(HashMap::new());
        let fields=|_:&Simplex,_:&[f64],_:[f64;3]|Ok(HashMap::new());
        let result=DefinitionIntegration::prepare(&model,&map,&mesh).unwrap().unwrap()
            .evaluate_stationary(&mesh,&HashMap::new(),&fields,&empty).unwrap();
        assert!((result["area"]["re"].as_f64().unwrap()-0.5).abs()<1e-12);
    }

    #[test]
    fn three_dimensional_edge_can_have_many_tetrahedron_owners() {
        let mesh=MeshData::parse(3,"FULLMETA_MESH/1\nV,0,0,0,0\nV,1,0,0,1\nV,2,1,0,0\nV,3,0,1,0\nV,4,-1,-1,0\nL,0,0,1,9\nT,0,0,1,2,3,7\nT,1,0,1,3,4,7\nT,2,0,1,4,2,7\nFULLMETA_MESH_DATA_END\n").unwrap();
        let model=json!({"model":{"variables":[{"symbol":"length","expression":"line(1)"}],"pointwiseVariables":[],
            "selections":[{"id":"edge","entity":"edge"}],
            "integrationOperators":[{"id":"op","name":"line","selectionId":"edge"}]}});
        let map=json!({"physicalGroups":[],"boundarySelections":[],"edgeSelections":[{"id":"edge","physicalTag":9}]});
        let fields=|_:&Simplex,_:&[f64],_:[f64;3]|Ok(HashMap::new());
        let material=|_:&Simplex,_:[f64;3]|Ok(HashMap::new());
        let result=DefinitionIntegration::prepare(&model,&map,&mesh).unwrap().unwrap()
            .evaluate_stationary(&mesh,&HashMap::new(),&fields,&material).unwrap();
        assert!((result["length"]["re"].as_f64().unwrap()-1.).abs()<1e-12);
    }

    #[test]
    fn integrates_time_dependent_fields_and_point_probes_on_declared_domains() {
        let mesh=MeshData::parse(2,"FULLMETA_MESH/2\nV,0,0,0,0\nV,1,1,0,0\nV,2,0,1,0\nQ,0,0,1,2,7\n").unwrap();
        let model=json!({"model":{"variables":[{"symbol":"total","expression":"dom(P*Cvol)+probe(P)+t"}],
            "pointwiseVariables":[{"symbol":"P","expression":"T+t"}],
            "selections":[{"id":"domain","entity":"domain"},{"id":"point","entity":"point"}],
            "integrationOperators":[{"id":"operator1","name":"dom","selectionId":"domain"},{"id":"operator2","name":"probe","selectionId":"point"}]}});
        let map=json!({"physicalGroups":[{"selectionId":"domain","physicalTag":99}],"boundarySelections":[],
            "pointSelections":[{"id":"point","coordinateM":[0.25,0.25]}],"domainCellSelections":{"domain":[0]}});
        let integration=DefinitionIntegration::prepare(&model,&map,&mesh).unwrap().unwrap();
        for (time,expected) in [(0.,1.75),(3.,16.75)] {
            let field=|_:&Simplex,_:&[f64],point:[f64;3]|Ok(HashMap::from([("T".into(),ComplexValue{re:point[0]+2.*point[1]+time,im:0.})]));
            let material=|_:&Simplex,_:[f64;3]|Ok(HashMap::from([("Cvol".into(),ComplexValue{re:2.,im:0.})]));
            let result=integration.evaluate(&mesh,&HashMap::new(),time,&field,&material).unwrap();
            assert!((result["total"]["re"].as_f64().unwrap()-expected).abs()<1e-10);
        }
        let mut invalid=map.clone();invalid["domainCellSelections"]["domain"]=json!([4]);
        assert!(DefinitionIntegration::prepare(&model,&invalid,&mesh).err().unwrap().contains("missing cell"));
        let mut duplicate=model.clone();duplicate["model"]["integrationOperators"][1]["name"]=json!("dom");
        assert!(DefinitionIntegration::prepare(&duplicate,&map,&mesh).err().unwrap().contains("ambiguous"));
    }

    #[test]
    fn unused_interface_operator_does_not_block_other_definitions() {
        let mesh=MeshData::parse(2,"FULLMETA_MESH/2\nV,0,0,0,0\nV,1,1,0,0\nV,2,0,1,0\nV,3,1,1,0\nE,0,1,2,9\nQ,0,0,1,2,7\nQ,1,1,3,2,8\n").unwrap();
        let mut model=json!({"model":{"variables":[{"symbol":"area","expression":"dom(1)"}],
            "pointwiseVariables":[],"selections":[{"id":"whole","entity":"domain"},{"id":"interface","entity":"boundary"}],
            "integrationOperators":[{"id":"op1","name":"dom","selectionId":"whole"},{"id":"op2","name":"side","selectionId":"interface"}]}});
        let map=json!({"physicalGroups":[{"selectionId":"whole","physicalTag":7}],
            "boundarySelections":[{"selectionId":"interface","physicalTag":9}],"domainCellSelections":{"whole":[0,1]}});
        let plan=DefinitionIntegration::prepare(&model,&map,&mesh).unwrap().unwrap();
        let empty=|_:&Simplex,_:[f64;3]|Ok(HashMap::new());
        let fields=|_:&Simplex,_:&[f64],_:[f64;3]|Ok(HashMap::new());
        let value=plan.evaluate_stationary(&mesh,&HashMap::new(),&fields,&empty).unwrap();
        assert!((value["area"]["re"].as_f64().unwrap()-1.).abs()<1e-12);
        model["model"]["variables"][0]["expression"]=json!("dom(1)+side(k)");
        let plan=DefinitionIntegration::prepare(&model,&map,&mesh).unwrap().unwrap();
        let material=|cell:&Simplex,_:[f64;3]|Ok(HashMap::from([("k".into(),ComplexValue{re:cell.material_tag.unwrap() as f64,im:0.})]));
        assert!(plan.evaluate_stationary(&mesh,&HashMap::new(),&fields,&material).unwrap_err().contains("different traces"));
    }

    #[test]
    fn stationary_time_dependent_global_reports_study_scope() {
        let mesh=MeshData::parse(2,"FULLMETA_MESH/2\nV,0,0,0,0\nV,1,1,0,0\nV,2,0,1,0\nQ,0,0,1,2,7\n").unwrap();
        let model=json!({"model":{"variables":[{"symbol":"clock","expression":"t"}],
            "pointwiseVariables":[],"selections":[],"integrationOperators":[]}});
        let map=json!({"physicalGroups":[],"boundarySelections":[]});
        let plan=DefinitionIntegration::prepare(&model,&map,&mesh).unwrap().unwrap();
        let empty=|_:&Simplex,_:[f64;3]|Ok(HashMap::new());
        let fields=|_:&Simplex,_:&[f64],_:[f64;3]|Ok(HashMap::new());
        let error=plan.evaluate_stationary(&mesh,&HashMap::new(),&fields,&empty).unwrap_err();
        assert!(error.contains("Stationary") && error.contains('t'),"{error}");
    }

    #[test]
    fn built_in_function_and_operator_name_collision_is_rejected() {
        let mesh=MeshData::parse(2,"FULLMETA_MESH/2\nV,0,0,0,0\nV,1,1,0,0\nV,2,0,1,0\nQ,0,0,1,2,7\n").unwrap();
        let model=json!({"model":{"variables":[{"symbol":"result","expression":"sqrt(4)"}],
            "pointwiseVariables":[],"selections":[{"id":"domain","entity":"domain"}],
            "integrationOperators":[{"id":"op","name":"sqrt","selectionId":"domain"}]}});
        let error=DefinitionIntegration::prepare(&model,&json!({"physicalGroups":[],"boundarySelections":[]}),&mesh).err().unwrap();
        assert!(error.contains("sqrt") && error.contains("built-in function"),"{error}");
    }

    #[test]
    fn domain_operator_uses_checked_cell_membership_without_material_tag() {
        let mesh=MeshData::parse(2,"FULLMETA_MESH/2\nV,0,0,0,0\nV,1,1,0,0\nV,2,0,1,0\nV,3,1,1,0\nQ,0,0,1,2,7\nQ,1,1,3,2,7\n").unwrap();
        let model=json!({"model":{"variables":[{"symbol":"averageX","expression":"region(x)/region(1)"}],
            "pointwiseVariables":[],"selections":[{"id":"subset","entity":"domain"}],
            "integrationOperators":[{"id":"op","name":"region","selectionId":"subset"}]}});
        let mut map=json!({"physicalGroups":[{"selectionId":"material","physicalTag":7}],
            "boundarySelections":[],"domainCellSelections":{"subset":[1]}});
        let plan=DefinitionIntegration::prepare(&model,&map,&mesh).unwrap().unwrap();
        let empty=|_:&Simplex,_:[f64;3]|Ok(HashMap::new());
        let fields=|_:&Simplex,_:&[f64],_:[f64;3]|Ok(HashMap::new());
        let value=plan.evaluate_stationary(&mesh,&HashMap::new(),&fields,&empty).unwrap();
        assert!((value["averageX"]["re"].as_f64().unwrap()-2./3.).abs()<1e-12);
        for bad in [json!([]),json!([1,1]),json!([2]),json!("invalid")] {
            map["domainCellSelections"]["subset"]=bad;
            assert!(DefinitionIntegration::prepare(&model,&map,&mesh).is_err());
        }
        map["domainCellSelections"]=json!({});
        assert!(DefinitionIntegration::prepare(&model,&map,&mesh).is_err());
        map["physicalGroups"]=json!([{"selectionId":"subset","physicalTag":7}]);
        map["domainCellSelections"]=json!("invalid");
        assert!(DefinitionIntegration::prepare(&model,&map,&mesh).is_err());
        map["domainCellSelections"]=json!({});
        map["domainEntityProbeIds"]=json!(["subset"]);
        assert!(DefinitionIntegration::prepare(&model,&map,&mesh).err().unwrap().contains("probed"));
        map.as_object_mut().unwrap().remove("domainEntityProbeIds");
        assert!(DefinitionIntegration::prepare(&model,&map,&mesh).is_ok());
    }
}

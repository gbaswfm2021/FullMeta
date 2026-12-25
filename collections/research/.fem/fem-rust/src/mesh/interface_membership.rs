//! CAD-owner membership for selected internal mesh facets.
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// Read the complete feature/entity table emitted by the geometry compiler.
pub(super) fn feature_table(stdout: &[u8], count: usize, entities: &[Option<usize>]) -> Result<BTreeMap<usize, Vec<bool>>, String> {
    let mut table = BTreeMap::<usize, Vec<Option<bool>>>::new();
    let mut sentinel = false;
    // Gmsh renders progress with bare carriage returns; the next Printf can
    // follow such a progress record before the next newline.
    for line in String::from_utf8_lossy(stdout).split(['\r','\n']) {
        let line=line.trim();
        if let Some(row)=line.strip_prefix("FULLMETA_FEATURE_TABLE ") {
            let fields=row.split_whitespace().collect::<Vec<_>>();
            if sentinel || fields.len()!=2 || fields[0]!="1" || fields[1].parse::<usize>().ok()!=Some(count) {
                return Err("Malformed or duplicate CAD feature table header.".into());
            }
            sentinel=true;
        } else if let Some(row)=line.strip_prefix("FULLMETA_FEATURE_ENTITY ") {
            let fields=row.split_whitespace().collect::<Vec<_>>();
            if fields.len()!=3 {return Err("Malformed CAD feature membership row.".into());}
            let feature=fields[0].parse::<usize>().map_err(|_|"Invalid CAD feature index.")?;
            let entity=fields[1].parse::<usize>().map_err(|_|"Invalid CAD entity ID.")?;
            let bit=match fields[2] {"0"=>false,"1"=>true,_=>return Err("Invalid CAD feature membership value.".into())};
            if feature>=count || entity==0 {return Err("CAD feature membership index is out of range.".into());}
            let values=table.entry(entity).or_insert_with(||vec![None;count]);
            if values[feature].replace(bit).is_some() {return Err("Duplicate CAD feature membership row.".into());}
        }
    }
    if !sentinel {return Err("Missing CAD feature membership table.".into());}
    let complete=table.into_iter().map(|(id,values)| values.into_iter().collect::<Option<Vec<_>>>()
        .map(|v|(id,v)).ok_or_else(||format!("CAD entity {id} has incomplete feature membership.")))
        .collect::<Result<BTreeMap<_,_>,_>>()?;
    for entity in entities {
        let id=entity.ok_or("A mesh cell has no elementary CAD entity ID.")?;
        if !complete.contains_key(&id) {return Err(format!("Mesh cell CAD entity {id} has no feature membership."));}
    }
    Ok(complete)
}

pub(super) fn domain_match(address: &str, bits: &[bool]) -> bool {
    address.len()==bits.len() && address.bytes().zip(bits).all(|(bit,inside)|match bit {
        b'0'=>!*inside, b'1'=>*inside, _=>false,
    })
}

fn interface_match(address: &str, left: &[bool], right: &[bool]) -> bool {
    address.len()==left.len() && left.len()==right.len() && address.bytes().zip(left.iter().zip(right))
        .all(|(bit,(a,b))|match bit {b'0'=>!*a&&!*b,b'1'=>*a&&*b,b'*'=>a!=b,_=>false})
}

/// Return per-selection interior facets and explicit unsupported-filter
/// diagnostics. A facet may occur in more than one named selection.
pub(super) fn selected_facets(dimension: usize, xyz: &[[f64;3]], cells: &[Vec<usize>], entities: &[Option<usize>],
    table: &BTreeMap<usize, Vec<bool>>, map: &Value) -> Result<(Value,Value),String> {
    if cells.len()!=entities.len() {return Err("CAD entity and mesh-cell counts differ.".into());}
    let ids=map.get("domainFeatureIds").and_then(Value::as_array).ok_or("Missing CAD feature IDs.")?
        .iter().map(|v|v.as_str().map(str::to_string).ok_or("Invalid CAD feature ID.".to_string()))
        .collect::<Result<Vec<_>,_>>()?;
    let boundary=map.get("boundarySelections").and_then(Value::as_array).ok_or("Missing boundary selections.")?;
    let by_id=boundary.iter().filter_map(|v|v.get("id").and_then(Value::as_str).map(|id|(id,v))).collect::<HashMap<_,_>>();
    if by_id.len()!=boundary.len(){return Err("Missing or duplicate boundary selection ID.".into());}
    let probes=map.get("boundaryIntegrationSelectionIds").and_then(Value::as_array).ok_or("Missing boundary integration probes.")?;
    let mut selections=Vec::new(); let mut seen=BTreeSet::new();
    for id in probes {
        let id=id.as_str().filter(|s|!s.is_empty()).ok_or("Invalid boundary integration probe ID.")?;
        if !seen.insert(id) {return Err("Duplicate boundary integration probe ID.".into());}
        let row=by_id.get(id).ok_or_else(||format!("Unknown boundary integration selection {id:?}."))?;
        let addresses=crate::mesh::selection_address::selection_addresses(row,&ids,&format!("selection {id}"))?;
        let plane = if let Some(filter) = row.get("plane") {
            let vector = |key: &str| -> Result<[f64;3],String> {
                serde_json::from_value(filter[key].clone())
                    .map_err(|_|format!("Invalid plane {key} for selection {id}."))
            };
            let origin = vector("pointM")?;
            let n = vector("normal")?;
            let length = n[0].hypot(n[1]).hypot(n[2]);
            if !length.is_finite() || length == 0.0 {return Err(format!("Invalid plane normal for {id}."));}
            let tol = map["toleranceM"].as_f64().filter(|t| t.is_finite() && *t >= 0.)
                .ok_or("Missing or invalid plane tolerance.")?;
            Some((origin, n.map(|x| x/length), tol))
        } else { None };
        selections.push((id,*row,addresses,plane));
    }
    if selections.is_empty() {return Ok((json!({}),json!({})));}
    let local: &[&[usize]]=match dimension {
        2=>&[&[0,1],&[1,2],&[2,0]],
        3=>&[&[0,1,2],&[0,1,3],&[0,2,3],&[1,2,3]],
        _=>return Err("Internal facets need a 2D or 3D mesh.".into()),
    };
    let mut adjacency=BTreeMap::<Vec<usize>,Vec<usize>>::new();
    for (i,cell) in cells.iter().enumerate() {
        if cell.len()!=dimension+1 {return Err("Unexpected mesh-cell width.".into());}
        for facet in local {
            let mut nodes=facet.iter().map(|&j|cell[j]).collect::<Vec<_>>(); nodes.sort_unstable();
            if nodes.windows(2).any(|v|v[0]==v[1]) {return Err("Degenerate internal facet.".into());}
            adjacency.entry(nodes).or_default().push(i);
        }
    }
    let mut found=BTreeMap::<String,Vec<Vec<usize>>>::new();
    let mut errors=BTreeMap::<String,String>::new();
    for (id,_,_,_) in &selections {found.insert((*id).to_string(),Vec::new());}
    for (nodes,owners) in adjacency {
        if owners.len()>2 {
            for (id,_,addresses,_) in &selections {
                let mut matches=false;
                for a in 0..owners.len() {for b in a+1..owners.len() {
                    let left=table.get(&entities[owners[a]].ok_or("Missing CAD owner.")?).ok_or("Unknown CAD owner.")?;
                    let right=table.get(&entities[owners[b]].ok_or("Missing CAD owner.")?).ok_or("Unknown CAD owner.")?;
                    matches|=addresses.iter().any(|address|interface_match(address,left,right));
                }}
                if matches {errors.insert((*id).to_string(),"The selected internal facet has more than two owners.".into());}
            }
            continue;
        }
        if owners.len()!=2 {continue;}
        let left=table.get(&entities[owners[0]].ok_or("Missing first CAD owner.")?).ok_or("Unknown first CAD owner.")?;
        let right=table.get(&entities[owners[1]].ok_or("Missing second CAD owner.")?).ok_or("Unknown second CAD owner.")?;
        for (id,row,addresses,plane) in &selections {
            if !addresses.iter().any(|address|interface_match(address,left,right)) {continue;}
            // A plane filters the CAD-owner match. All vertices of the linear
            // facet must lie on it. A centroid alone could accept a crossing.
            if let Some((origin,normal,tol)) = plane {
                let mut on_plane = true;
                for &node in &nodes {
                    let x = xyz.get(node).ok_or("Missing internal facet coordinate.")?;
                    let distance = (0..3).map(|j| (x[j]-origin[j])*normal[j]).sum::<f64>();
                    if !distance.is_finite() {return Err("Invalid plane distance.".into());}
                    on_plane &= distance.abs() <= *tol;
                }
                if !on_plane {continue;}
            }
            if row.get("zeroExpressionFilter").is_some() {
                errors.insert((*id).to_string(),"A filtered internal integration selection cannot yet be resolved reliably.".into());
            } else { found.get_mut(*id).unwrap().push(nodes.clone()); }
        }
    }
    Ok((json!(found),json!(errors)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn complete_table_and_curved_facet_use_cad_owners_not_centroids() {
        let stdout=b"Info : [ 90%] Intersection\rFULLMETA_FEATURE_TABLE 1 2\r\nFULLMETA_FEATURE_ENTITY 0 10000000 1\nFULLMETA_FEATURE_ENTITY 1 10000000 1\nFULLMETA_FEATURE_ENTITY 0 20000000 1\nFULLMETA_FEATURE_ENTITY 1 20000000 0\n";
        let entities=[Some(10000000),Some(20000000)];
        let table=feature_table(stdout,2,&entities).unwrap();
        let cells=vec![vec![0,1,2],vec![1,0,3]];
        let map=json!({"domainFeatureIds":["box","disk"],"boundaryIntegrationSelectionIds":["a","b"],
            "boundarySelections":[{"id":"a","addresses":["1*"]},{"id":"b","addresses":["1*"]}]});
        let (facets,errors)=selected_facets(2,&[],&cells,&entities,&table,&map).unwrap();
        assert_eq!(facets["a"],json!([[0,1]])); assert_eq!(facets["b"],json!([[0,1]]));assert_eq!(errors,json!({}));
        let mut duplicate=stdout.to_vec();duplicate.extend_from_slice(b"FULLMETA_FEATURE_ENTITY 0 10000000 1\n");
        assert!(feature_table(&duplicate,2,&entities).is_err());
        assert!(feature_table(b"FULLMETA_FEATURE_TABLE 1 2\nFULLMETA_FEATURE_ENTITY 0 1 1\n",2,&[Some(1)]).is_err());
    }
    #[test]
    fn tetrahedron_interfaces_and_filtered_selections_are_explicit() {
        let table=BTreeMap::from([(1,vec![true,true]),(2,vec![true,false])]);
        let entities=[Some(1),Some(2)];let cells=vec![vec![0,1,2,3],vec![0,1,2,4]];
        let map=json!({"domainFeatureIds":["box","cylinder"],"boundaryIntegrationSelectionIds":["surface"],
            "boundarySelections":[{"id":"surface","addresses":["1*"],"plane":{"pointM":[0,0,0],"normal":[1,0,0]}}]});
        let mut map=map;
        map["toleranceM"]=json!(1e-9);
        let mut xyz=[[0.,0.,0.],[0.,1.,0.],[0.,0.,1.],[1.,0.,0.],[-1.,0.,0.]];
        let select=|v:&[[f64;3]],m:&Value|selected_facets(3,v,&cells,&entities,&table,m).unwrap();
        assert_eq!(select(&xyz,&map),(json!({"surface":[[0,1,2]]}),json!({})));
        xyz[0][0]=0.1;xyz[1][0]=-0.1;
        assert_eq!(select(&xyz,&map),(json!({"surface":[]}),json!({})));
        map["boundarySelections"][0]["plane"]=json!({"pointM":[0,0,0],"normal":[0,0,0]});
        assert!(selected_facets(3,&xyz,&cells,&entities,&table,&map).is_err());
        map["boundarySelections"][0].as_object_mut().unwrap().remove("plane");
        map["boundarySelections"][0]["zeroExpressionFilter"]=json!("unsupported");
        let (facets,errors)=select(&xyz,&map);
        assert_eq!(facets["surface"],json!([]));assert!(errors["surface"].as_str().unwrap().contains("filtered"));
    }
}

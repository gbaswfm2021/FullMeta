//! Preparation of an unadvertised stationary 3D displacement field artifact.
//!
//! This module neither performs a solve nor registers a Study route. Reference
//! coordinates and displacements are SI metres. Only converged solver states
//! should be passed to it; Newton convergence is the caller's responsibility.
use crate::{C, field_output};
use serde_json::{Value, json};
use std::{fs, path::Path};

pub(crate) const FIELD_SCHEMA: &str = "fullmeta-stationary-displacement-field/1";

/// Physical diagnostics of the successfully completed continuation sequence.
pub(crate) struct Diagnostics<'a> {
    pub strain_energy_j: f64,
    pub max_free_residual_n: f64,
    pub max_constraint_error_m: f64,
    pub min_det_f: f64,
    pub continuation_factors: &'a [f64],
    /// Number of Newton updates at each factor (excluding the initial sample).
    pub newton_iterations: &'a [usize],
}

/// The document and serialized bytes are fully prepared before any file write.
pub(crate) struct PreparedField {
    pub document: Value,
    bytes: Vec<u8>,
}

impl PreparedField {
    /// Publish the already validated, serialized result at the caller's path.
    /// The caller is responsible for the surrounding run's publication policy.
    pub(crate) fn write(&self, path: &Path) -> Result<(), String> {
        fs::write(path, &self.bytes).map_err(|error| format!("Could not write stationary displacement field: {error}"))
    }
}

/// Construct a stationary field from `state[3 * node + axis]`.
/// `tetrahedra` use zero-based indices into `nodes`. The stored geometry is
/// the reference configuration, so a physical deformed view uses X + u.
pub(crate) fn prepare(
    nodes: &[[f64; 3]],
    tetrahedra: &[[usize; 4]],
    state: &[f64],
    study_id: &str,
    diagnostics: &Diagnostics<'_>,
) -> Result<PreparedField, String> {
    let count = nodes.len().checked_mul(3).ok_or("Displacement DOF count overflow.")?;
    if nodes.len() < 4 || tetrahedra.is_empty() || state.len() != count || study_id.trim().is_empty() {
        return Err("Stationary displacement output needs a study ID, tetrahedral mesh, and three values per node.".into());
    }
    if nodes.iter().flatten().chain(state.iter()).any(|v| !v.is_finite()) {
        return Err("Stationary reference coordinates and displacements must be finite.".into());
    }
    if nodes.iter().enumerate().any(|(node, x)| (0..3).any(|axis| !(x[axis] + state[3 * node + axis]).is_finite())) {
        return Err("Stationary deformed coordinates exceed the finite numeric range.".into());
    }
    for cell in tetrahedra {
        let mut sorted = *cell;
        sorted.sort_unstable();
        if sorted[3] >= nodes.len() || sorted.windows(2).any(|pair| pair[0] == pair[1]) {
            return Err("A stationary tetrahedron has an invalid or duplicate node index.".into());
        }
    }
    let d = diagnostics;
    if !d.strain_energy_j.is_finite() || d.strain_energy_j < 0.0
        || !d.max_free_residual_n.is_finite() || d.max_free_residual_n < 0.0
        || !d.max_constraint_error_m.is_finite() || d.max_constraint_error_m < 0.0
        || !d.min_det_f.is_finite() || d.min_det_f <= 0.0
        || d.continuation_factors.is_empty()
        || d.continuation_factors.len() != d.newton_iterations.len()
        || d.continuation_factors.iter().any(|v| !v.is_finite() || *v <= 0.0 || *v > 1.0)
        || d.continuation_factors.windows(2).any(|v| v[0] >= v[1])
        || d.continuation_factors.last().copied() != Some(1.0)
    {
        return Err("Stationary continuation diagnostics must describe finite, orientation-preserving completed steps ending at factor 1.".into());
    }
    let components: [Vec<C>; 3] = std::array::from_fn(|axis| {
        (0..nodes.len()).map(|node| C { re: state[3 * node + axis], im: 0.0 }).collect()
    });
    let document = json!({
        "schema": FIELD_SCHEMA,
        "dimension": 3,
        "studyId": study_id,
        "fieldConvention": "stationary",
        "fieldComponentCoordinateSystem": "model",
        "nodes": nodes,
        "tetrahedra": tetrahedra,
        "fields": {
            "ux": field_output::component_field(&components[0], "m", "solved"),
            "uy": field_output::component_field(&components[1], "m", "solved"),
            "uz": field_output::component_field(&components[2], "m", "solved")
        },
        "diagnostics": {
            "strainEnergyJ": d.strain_energy_j,
            "maxFreeResidualN": d.max_free_residual_n,
            "maxConstraintErrorM": d.max_constraint_error_m,
            "minimumDetF": d.min_det_f,
            "continuationFactors": d.continuation_factors,
            "newtonIterations": d.newton_iterations
        }
    });
    let bytes = serde_json::to_vec_pretty(&document)
        .map_err(|error| format!("Could not encode stationary displacement field: {error}"))?;
    Ok(PreparedField { document, bytes })
}

/// Project straight-reference P2 tetrahedra to eight linear viewer cells per
/// element. The P2 nodal displacements are retained exactly at their nodes;
/// interpolation between nodes is piecewise linear, not the solved P2 field.
pub(crate) fn prepare_p2(
    nodes:&[[f64;3]],tetrahedra:&[[usize;10]],state:&[f64],study_id:&str,
    diagnostics:&Diagnostics<'_>,
)->Result<PreparedField,String> {
    if tetrahedra.is_empty() {return Err("Quadratic output needs tetrahedra.".into());}
    let mut linear=Vec::with_capacity(tetrahedra.len().checked_mul(8).ok_or("Output cell count overflow.")?);
    let mut edges=std::collections::BTreeMap::new();let mut reverse=std::collections::BTreeMap::new();
    for cell in tetrahedra {
        let mut sorted=*cell;sorted.sort_unstable();
        if sorted[9]>=nodes.len() || sorted.windows(2).any(|p|p[0]==p[1]) {return Err("Invalid quadratic output cell.".into());}
        for (edge,(i,j)) in crate::simplex::TETRA_P2_EDGES.into_iter().enumerate() {
            let key=(cell[i].min(cell[j]),cell[i].max(cell[j]));let id=cell[4+edge];
            if edges.insert(key,id).is_some_and(|old|old!=id) || reverse.insert(id,key).is_some_and(|old|old!=key) {
                return Err("Quadratic output has inconsistent shared edges.".into());
            }
            let a=nodes[cell[i]];let b=nodes[cell[j]];let mid=nodes[id];
            let length=(0..3).map(|k|(a[k]-b[k]).powi(2)).sum::<f64>().sqrt();
            let error=(0..3).map(|k|(mid[k]-(a[k]/2.+b[k]/2.)).powi(2)).sum::<f64>().sqrt();
            if !length.is_finite() || !error.is_finite() || length==0. || error>1e-10*length {
                return Err("Quadratic output geometry must be straight-sided.".into());
            }
        }
        let subdivisions=[[0,4,5,6],[1,4,7,8],[2,5,7,9],[3,6,8,9],
            [4,5,6,9],[4,5,7,9],[4,6,8,9],[4,7,8,9]];
        for local in subdivisions {
            let mut tet=local.map(|i|cell[i]);
            let geometry=crate::simplex::geometry(tet.map(|i|nodes[i]))?;
            if geometry.det<0. {tet.swap(0,1);}
            linear.push(tet);
        }
    }
    let mut field=prepare(nodes,&linear,state,study_id,diagnostics)?;
    field.document["sourceElementOrder"]=json!(2);
    field.document["fieldInterpolation"]=json!("piecewise-linear visualization on subdivided quadratic elements");
    field.bytes=serde_json::to_vec_pretty(&field.document).map_err(|e|format!("Could not encode quadratic field: {e}"))?;
    Ok(field)
}

#[cfg(test)]
mod tests {
    use super::*;
    const NODES: [[f64; 3]; 4] = [[0.,0.,0.], [1.,0.,0.], [0.,1.,0.], [0.,0.,1.]];
    const CELLS: [[usize; 4]; 1] = [[0,1,2,3]];
    const STATE: [f64; 12] = [0.,0.,0., 0.1,0.,0., 0.,0.2,0., 0.,0.,0.3];
    fn diagnostics<'a>() -> Diagnostics<'a> {
        Diagnostics { strain_energy_j: 1.2, max_free_residual_n: 1e-9,
            max_constraint_error_m: 0., min_det_f: 1.1,
            continuation_factors: &[0.5,1.], newton_iterations: &[3,4] }
    }

    #[test]
    fn produces_the_viewer_fixture_without_frequency_or_invented_stress() {
        let out = prepare(&NODES, &CELLS, &STATE, "study", &diagnostics()).unwrap();
        let fixture: Value = serde_json::from_str(include_str!("../../tests/fixtures/stationary-displacement-field.json")).unwrap();
        assert_eq!(out.document, fixture);
        assert_eq!(serde_json::from_slice::<Value>(&out.bytes).unwrap(), out.document);
        assert!(out.document.get("frequencyHz").is_none());
        assert!(out.document["fields"].get("sigma_xx").is_none());
    }

    #[test]
    fn rejects_bad_mesh_state_and_unfinished_diagnostics() {
        assert!(prepare(&NODES, &CELLS, &STATE[..11], "study", &diagnostics()).is_err());
        assert!(prepare(&NODES, &[[0,1,2,2]], &STATE, "study", &diagnostics()).is_err());
        assert!(prepare(&NODES, &[[0,1,2,4]], &STATE, "study", &diagnostics()).is_err());
        assert!(prepare(&NODES, &CELLS, &STATE, " ", &diagnostics()).is_err());
        let mut state = STATE; state[3] = f64::NAN;
        assert!(prepare(&NODES, &CELLS, &state, "study", &diagnostics()).is_err());
        let mut d = diagnostics(); d.min_det_f = 0.;
        assert!(prepare(&NODES, &CELLS, &STATE, "study", &d).is_err());
        let mut d = diagnostics(); d.continuation_factors = &[0.5]; d.newton_iterations = &[3];
        assert!(prepare(&NODES, &CELLS, &STATE, "study", &d).is_err());
    }

    #[test]
    fn quadratic_output_subdivides_reference_volume_and_labels_interpolation() {
        let (nodes,cells)=crate::simplex::tetra_p2_topology(&NODES,&CELLS).unwrap();
        let state:Vec<f64>=nodes.iter().flat_map(|p|[p[0]*p[0],0.,0.]).collect();
        let field=prepare_p2(&nodes,&cells,&state,"quadratic",&diagnostics()).unwrap();
        assert_eq!(field.document["sourceElementOrder"],2);
        assert!(field.document["fieldInterpolation"].as_str().unwrap().contains("piecewise-linear"));
        let tets:Vec<[usize;4]>=serde_json::from_value(field.document["tetrahedra"].clone()).unwrap();
        assert_eq!(tets.len(),8);
        let volumes:Vec<_>=tets.iter().map(|t|crate::simplex::geometry(t.map(|i|nodes[i])).unwrap().det/6.).collect();
        assert!(volumes.iter().all(|v|*v>0.));
        assert!((volumes.iter().sum::<f64>()-1./6.).abs()<1e-14);
        for node in 0..nodes.len() {
            assert!((field.document["fields"]["ux"]["real"][node].as_f64().unwrap()-nodes[node][0].powi(2)).abs()<1e-14);
        }
        let mut warped=nodes;warped[cells[0][4]][2]+=0.1;
        assert!(prepare_p2(&warped,&cells,&state,"quadratic",&diagnostics()).is_err());
    }
}

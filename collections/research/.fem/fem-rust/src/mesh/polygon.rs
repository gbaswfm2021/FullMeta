//! Convex polygon geometry shared by 2D surfaces and z-extruded 3D prisms.
use crate::mesh::expression::{evaluate_quantity, Result, Scalar};
use serde_json::Value;
use std::collections::HashMap;

pub type Point = [f64; 2];

/// Resolve and validate an open ring of strictly convex vertices in either order.
pub fn resolve(value: &Value, symbols: &HashMap<String, Scalar>, path: &str) -> Result<Vec<Point>> {
    let rows=value.as_array().ok_or_else(||format!("{path} must be an array of 2D vertices."))?;
    if rows.len()<3 { return Err(format!("{path} must have at least three vertices.")); }
    let mut points=Vec::with_capacity(rows.len());
    for (i,row) in rows.iter().enumerate() {
        let pair=row.as_array().ok_or_else(||format!("{path}[{i}] must have two coordinates."))?;
        if pair.len()!=2 { return Err(format!("{path}[{i}] must have two coordinates.")); }
        let x=evaluate_quantity(&pair[0],symbols,&format!("{path}[{i}][0]"))?;
        let y=evaluate_quantity(&pair[1],symbols,&format!("{path}[{i}][1]"))?;
        if !x.is_finite() || !y.is_finite() {return Err(format!("{path}[{i}] must be finite."));}
        points.push([x,y]);
    }
    validate(&points,path)?;
    Ok(points)
}

/// Check all vertices lie strictly on the same side of every edge. This also
/// rejects crossings, repeated points, collinear edges and unordered stars.
pub fn validate(points: &[Point],path: &str) -> Result<()> {
    if points.len()<3 {return Err(format!("{path} must have at least three vertices."));}
    let b=bounds(points);
    let span=(b[2]-b[0]).max(b[3]-b[1]).max(1e-12);
    let eps=span*span*1e-14;
    let mut orientation=0.0_f64;
    for i in 0..points.len() {
        let a=points[i];let b=points[(i+1)%points.len()];
        if (b[0]-a[0]).hypot(b[1]-a[1])<=span*1e-14 {return Err(format!("{path} has a repeated or zero-length edge."));}
        for j in 0..points.len() {
            if j==i || j==(i+1)%points.len() {continue;}
            let c=points[j]; let cross=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
            if cross.abs()<=eps {return Err(format!("{path} must be strictly convex, with no collinear vertices."));}
            if orientation==0.0 {orientation=cross.signum();}
            if cross*orientation<=0.0 {return Err(format!("{path} must be a simple, strictly convex polygon."));}
        }
    }
    Ok(())
}

pub fn fmt(value:f64)->String {format!("{value:.15e}")}

/// Emit an OpenCASCADE plane surface without assuming any fixed Gmsh tags.
pub fn emit_surface(points:&[Point], z:f64, prefix:&str, geo:&mut Vec<String>) -> String {
    for (i,p) in points.iter().enumerate() {
        geo.push(format!("{prefix}p{i}=newp; Point({prefix}p{i})={{{},{},{},1.0}};",fmt(p[0]),fmt(p[1]),fmt(z)));
    }
    for i in 0..points.len() {
        geo.push(format!("{prefix}l{i}=newl; Line({prefix}l{i})={{{prefix}p{i},{prefix}p{}}};",(i+1)%points.len()));
    }
    let lines=(0..points.len()).map(|i|format!("{prefix}l{i}")).collect::<Vec<_>>().join(",");
    geo.push(format!("{prefix}loop=newll; Curve Loop({prefix}loop)={{{lines}}};"));
    let surface=format!("{prefix}surface");
    geo.push(format!("{surface}=news; Plane Surface({surface})={{{prefix}loop}};"));
    surface
}

pub fn bounds(points:&[Point])->[f64;4] {
    points.iter().fold([f64::INFINITY,f64::INFINITY,f64::NEG_INFINITY,f64::NEG_INFINITY],|mut b,p|{
        b[0]=b[0].min(p[0]);b[1]=b[1].min(p[1]);b[2]=b[2].max(p[0]);b[3]=b[3].max(p[1]);b
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn validates_convex_and_rejects_concave_and_crossed() {
        assert!(validate(&[[0.,0.],[2.,0.],[3.,1.],[1.,2.]],"ring").is_ok());
        assert!(validate(&[[1.,2.],[3.,1.],[2.,0.],[0.,0.]],"ring").is_ok());
        assert!(validate(&[[0.,0.],[2.,0.],[1.,0.5],[2.,2.],[0.,2.]],"ring").is_err());
        assert!(validate(&[[0.,0.],[2.,2.],[0.,2.],[2.,0.]],"ring").is_err());
    }
}

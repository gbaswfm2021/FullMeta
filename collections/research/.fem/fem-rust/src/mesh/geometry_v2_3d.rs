use super::CompiledGeometry;
use crate::mesh::expression::{Result, Scalar, evaluate_quantity, resolve_parameters};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

#[cfg(test)]
mod geometry_tests {
    use super::*;

    #[test]
    #[ignore = "requires FULLMETA_TEST_GMSH"]
    fn volume_membership_gmsh_preserves_contained_disjoint_and_touching_cases() {
        let mut geo = vec![r#"SetFactory("OpenCASCADE");
Box(1) = {0,0,0,1,1,1};
Box(2) = {4,4,4,1,1,1};
Box(3) = {1,0,0,1,1,1};
allVolumes[] = {1,2,3};
probe[] = Duplicata{ Volume{1}; };"#.to_string()];
        let tolerance = 1e-7;
        emit_fragment_measurements(&mut geo, tolerance);
        emit_boolean_membership_map(&mut geo, 0, "probe", tolerance);
        geo.push(r#"If (#domainFeatureMembership0[] != 3 || domainFeatureMembership0[0] != 1 || domainFeatureMembership0[1] != 0 || domainFeatureMembership0[2] != 0)
  Error("Wrong CAD membership");
EndIf
Mesh.CharacteristicLengthMin = 0.4;
Mesh.CharacteristicLengthMax = 0.6;"#.to_string());
        crate::mesh::test_gmsh_geometry(&geo.join("\n"), 3);
    }
    #[test]
    fn builds_extruded_polygon_with_correct_bounds() {
        crate::mesh::select_test_schema_once();
        let q=|x:&str| json!({"expression":x,"unit":"m"});
        let raw=json!({"id":"p","name":"Prism","type":"polygonPrism","vertices":[
            [q("0"),q("0")],[q("2"),q("0")],[q("1"),q("1")]],"z":q("-0.5"),"height":q("0.2")});
        let f=feature(&raw,&HashMap::new(),"feature",1).expect("prism compiles");
        assert_eq!(f.bounds,[0.,0.,-0.5,2.,1.,-0.3]);
        assert!(f.geo.contains("Extrude {0,0,"));
        assert_eq!(f.primitive["type"],"polygonPrism");
    }

    #[test]
    #[ignore = "requires FULLMETA_TEST_GMSH"]
    fn polygon_prism_gmsh_mesh() {
        crate::mesh::select_test_schema_once();
        let q=|x:&str| json!({"expression":x,"unit":"m"});
        let raw=json!({"id":"p","name":"Prism","type":"polygonPrism","vertices":[
            [q("0"),q("0")],[q("2"),q("0")],[q("1"),q("1")]],"z":q("0"),"height":q("0.3")});
        let f=feature(&raw,&HashMap::new(),"feature",1).expect("prism compiles");
        let geo=format!("SetFactory(\"OpenCASCADE\");\n{}\nMesh.CharacteristicLengthMin=0.2;\nMesh.CharacteristicLengthMax=0.4;\n",f.geo);
        crate::mesh::test_gmsh_geometry(&geo,3);
    }

    #[test]
    #[ignore = "requires FULLMETA_TEST_GMSH"]
    fn polygon_prism_connected_patches_gmsh_mesh() {
        crate::mesh::select_test_schema_once();
        let q=|x:f64| json!({"expression":x.to_string(),"unit":"m"});
        let prism=|id:&str,points:&[[f64;2]]| json!({"id":id,"name":id,"type":"polygonPrism", "vertices":points.iter().map(|v|json!([q(v[0]),q(v[1])])).collect::<Vec<_>>(),"z":q(0.),"height":q(0.3)});
        let raw=json!({"id":"assembly","name":"Assembly","type":"union","features":[
            prism("left",&[[-1.,0.],[-0.5,-0.866],[0.5,-0.866],[1.,0.],[0.5,0.866],[-0.5,0.866]]),
            prism("beam",&[[0.7,-0.1],[2.3,-0.1],[2.3,0.1],[0.7,0.1]]),
            prism("right",&[[2.,0.],[2.5,-0.866],[3.5,-0.866],[4.,0.],[3.5,0.866],[2.5,0.866]])
        ]});
        let mut lines=vec!["SetFactory(\"OpenCASCADE\");".to_string()];
        let f=compile_domain_feature(&raw,&HashMap::new(),"assembly",&mut 1,&mut 1,false,&mut vec![],&mut lines).expect("connected prisms compile");
        lines.push(format!("Physical Volume(1)={{{}}};",f.geo_id));
        lines.push("Mesh.CharacteristicLengthMin=0.2; Mesh.CharacteristicLengthMax=0.4;".to_string());
        crate::mesh::test_gmsh_geometry(&lines.join("\n"),3);
    }
}

type V3 = [f64; 3];

struct Feature {
    id: String,
    name: String,
    bounds: [f64; 6],
    geo_id: String,
    primitive: Value,
    geo: String,
}

struct LowerFeature {
    id: String,
    name: String,
    feature_type: String,
    gmsh_curves: Vec<String>,
    gmsh_surface: Option<String>,
}

fn text<'a>(value: &'a Value, path: &str) -> Result<&'a str> {
    value
        .as_str()
        .ok_or_else(|| format!("{path} must be a string."))
}

fn quote(value: &str) -> String {
    value
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\r', " ")
        .replace('\n', " ")
}
fn comment(value: &str) -> String {
    value
        .replace('\r', " ")
        .replace('\n', " ")
        .replace("*/", "*")
}
fn fmt(value: f64) -> String {
    format!("{value:.15e}")
}

fn quantity(value: &Value, symbols: &HashMap<String, Scalar>, path: &str) -> Result<f64> {
    evaluate_quantity(value, symbols, path)
}

fn vector3(value: &Value, symbols: &HashMap<String, Scalar>, path: &str) -> Result<V3> {
    let items = value
        .as_array()
        .ok_or_else(|| format!("{path} must be a three-item array."))?;
    if items.len() != 3 {
        return Err(format!("{path} must be a three-item array."));
    }
    Ok([
        quantity(&items[0], symbols, &format!("{path}[0]"))?,
        quantity(&items[1], symbols, &format!("{path}[1]"))?,
        quantity(&items[2], symbols, &format!("{path}[2]"))?,
    ])
}

fn cross(a: V3, b: V3) -> V3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn normalized(vector: V3, path: &str) -> Result<V3> {
    let norm = dot(vector, vector).sqrt();
    if !norm.is_finite() || norm <= 1e-14 {
        return Err(format!("{path} must be a finite, nonzero vector."));
    }
    Ok(vector.map(|value| value / norm))
}

fn lower_feature(
    value: &Value,
    symbols: &HashMap<String, Scalar>,
    path: &str,
    geo: &mut Vec<String>,
) -> Result<LowerFeature> {
    let id = text(
        value
            .get("id")
            .ok_or_else(|| format!("{path}.id is required."))?,
        &format!("{path}.id"),
    )?
    .to_string();
    let name = text(
        value
            .get("name")
            .ok_or_else(|| format!("{path}.name is required."))?,
        &format!("{path}.name"),
    )?
    .to_string();
    let feature_type = value
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let suffix = id.replace(|ch: char| !ch.is_ascii_alphanumeric(), "_");
    let mut geo_ids = Vec::new();
    match feature_type.as_str() {
        "lineSegment" => {
            let start = vector3(
                value
                    .get("start")
                    .ok_or_else(|| format!("{path}.start is required."))?,
                symbols,
                &format!("{path}.start"),
            )?;
            let end = vector3(
                value
                    .get("end")
                    .ok_or_else(|| format!("{path}.end is required."))?,
                symbols,
                &format!("{path}.end"),
            )?;
            if (0..3).all(|axis| (start[axis] - end[axis]).abs() <= 1e-14) {
                return Err(format!("{path}.start and .end must differ."));
            }
            let p0 = format!("{suffix}_startPoint");
            let p1 = format!("{suffix}_endPoint");
            let line = format!("{suffix}_curve");
            geo.push(format!(
                "{p0}=newp; Point({p0})={{{},{},{},1.0}};",
                fmt(start[0]),
                fmt(start[1]),
                fmt(start[2])
            ));
            geo.push(format!(
                "{p1}=newp; Point({p1})={{{},{},{},1.0}};",
                fmt(end[0]),
                fmt(end[1]),
                fmt(end[2])
            ));
            geo.push(format!(
                "{line}=newl; Line({line})={{{p0},{p1}}}; // {}",
                comment(&name)
            ));
            geo_ids.push(line);
            Ok(LowerFeature {
                id,
                name,
                feature_type,
                gmsh_curves: geo_ids,
                gmsh_surface: None,
            })
        }
        "circleCurve" | "diskSurface" => {
            let center = vector3(
                value
                    .get("center")
                    .ok_or_else(|| format!("{path}.center is required."))?,
                symbols,
                &format!("{path}.center"),
            )?;
            let normal = if let Some(normal_values) = value.get("normal").and_then(Value::as_array)
            {
                if normal_values.len() != 3 {
                    return Err(format!("{path}.normal must be a three-number vector."));
                }
                normalized(
                    std::array::from_fn(|index| normal_values[index].as_f64().unwrap_or(f64::NAN)),
                    &format!("{path}.normal"),
                )?
            } else {
                [0.0, 0.0, 1.0]
            };
            let radius = quantity(
                value
                    .get("radius")
                    .ok_or_else(|| format!("{path}.radius is required."))?,
                symbols,
                &format!("{path}.radius"),
            )?;
            if !radius.is_finite() || radius <= 0.0 {
                return Err(format!("{path}.radius must be positive and finite."));
            }
            let helper = if normal[0].abs() < 0.8 {
                [1.0, 0.0, 0.0]
            } else {
                [0.0, 1.0, 0.0]
            };
            let u = normalized(cross(normal, helper), &format!("{path}.normal"))?;
            let v = cross(normal, u);
            let center_tag = format!("{suffix}_centerPoint");
            geo.push(format!(
                "{center_tag}=newp; Point({center_tag})={{{},{},{},1.0}};",
                fmt(center[0]),
                fmt(center[1]),
                fmt(center[2])
            ));
            let mut points = Vec::new();
            for quarter in 0..4 {
                let angle = quarter as f64 * std::f64::consts::FRAC_PI_2;
                let point = std::array::from_fn::<_, 3, _>(|axis| {
                    center[axis] + radius * (u[axis] * angle.cos() + v[axis] * angle.sin())
                });
                let point_tag = format!("{suffix}_point_{quarter}");
                geo.push(format!(
                    "{point_tag}=newp; Point({point_tag})={{{},{},{},1.0}};",
                    fmt(point[0]),
                    fmt(point[1]),
                    fmt(point[2])
                ));
                points.push(point_tag);
            }
            for quarter in 0..4 {
                let curve = format!("{suffix}_curve_{quarter}");
                geo.push(format!(
                    "{curve}=newl; Circle({curve})={{{},{},{}}};",
                    points[quarter],
                    center_tag,
                    points[(quarter + 1) % 4]
                ));
                geo_ids.push(curve);
            }
            if value.get("type").and_then(Value::as_str) == Some("circleCurve") {
                geo.push(format!("// {}", comment(&name)));
                Ok(LowerFeature {
                    id,
                    name,
                    feature_type,
                    gmsh_curves: geo_ids,
                    gmsh_surface: None,
                })
            } else {
                let gmsh_curves = geo_ids.clone();
                let loop_tag = format!("{suffix}_loop");
                let surface_tag = format!("{suffix}_surface");
                geo.push(format!(
                    "{loop_tag}=newll; Curve Loop({loop_tag})={{{}}};",
                    geo_ids.join(",")
                ));
                geo.push(format!(
                    "{surface_tag}=news; Plane Surface({surface_tag})={{{loop_tag}}}; // {}",
                    comment(&name)
                ));
                geo_ids.clear();
                geo_ids.push(surface_tag);
                Ok(LowerFeature {
                    id,
                    name,
                    feature_type,
                    gmsh_curves,
                    gmsh_surface: geo_ids.into_iter().next(),
                })
            }
        }
        "planeRectangle" => {
            let origin = vector3(
                value
                    .get("origin")
                    .ok_or_else(|| format!("{path}.origin is required."))?,
                symbols,
                &format!("{path}.origin"),
            )?;
            let u = vector3(
                value
                    .get("uVector")
                    .ok_or_else(|| format!("{path}.uVector is required."))?,
                symbols,
                &format!("{path}.uVector"),
            )?;
            let v = vector3(
                value
                    .get("vVector")
                    .ok_or_else(|| format!("{path}.vVector is required."))?,
                symbols,
                &format!("{path}.vVector"),
            )?;
            if dot(cross(u, v), cross(u, v)).sqrt() <= 1e-14 {
                return Err(format!(
                    "{path}.uVector and .vVector must span a nonzero area."
                ));
            }
            let points = [
                origin,
                std::array::from_fn(|a| origin[a] + u[a]),
                std::array::from_fn(|a| origin[a] + u[a] + v[a]),
                std::array::from_fn(|a| origin[a] + v[a]),
            ];
            let point_tags = (0..4)
                .map(|index| format!("{suffix}_point_{index}"))
                .collect::<Vec<_>>();
            for (tag, point) in point_tags.iter().zip(points) {
                geo.push(format!(
                    "{tag}=newp; Point({tag})={{{},{},{},1.0}};",
                    fmt(point[0]),
                    fmt(point[1]),
                    fmt(point[2])
                ));
            }
            for index in 0..4 {
                let line = format!("{suffix}_curve_{index}");
                geo.push(format!(
                    "{line}=newl; Line({line})={{{},{}}};",
                    point_tags[index],
                    point_tags[(index + 1) % 4]
                ));
                geo_ids.push(line);
            }
            let gmsh_curves = geo_ids.clone();
            let loop_tag = format!("{suffix}_loop");
            let surface_tag = format!("{suffix}_surface");
            geo.push(format!(
                "{loop_tag}=newll; Curve Loop({loop_tag})={{{}}};",
                geo_ids.join(",")
            ));
            geo.push(format!(
                "{surface_tag}=news; Plane Surface({surface_tag})={{{loop_tag}}}; // {}",
                comment(&name)
            ));
            geo_ids.clear();
            geo_ids.push(surface_tag);
            Ok(LowerFeature {
                id,
                name,
                feature_type,
                gmsh_curves,
                gmsh_surface: geo_ids.into_iter().next(),
            })
        }
        other => Err(format!(
            "{path}.type {other:?} is not a supported lower-dimensional 3D primitive."
        )),
    }
}

fn feature(
    feature: &Value,
    symbols: &HashMap<String, Scalar>,
    path: &str,
    geo_id: usize,
) -> Result<Feature> {
    let id = text(
        feature
            .get("id")
            .ok_or_else(|| format!("{path}.id is required."))?,
        &format!("{path}.id"),
    )?
    .to_string();
    let name = text(
        feature
            .get("name")
            .ok_or_else(|| format!("{path}.name is required."))?,
        &format!("{path}.name"),
    )?
    .to_string();
    // Boolean operations can allocate extra entities before the next primitive.
    // The counter names a variable; Gmsh chooses the actual unused volume tag.
    let geo_id = format!("fullmetaVolume{geo_id}");
    match feature.get("type").and_then(Value::as_str).unwrap_or("") {
        "polygonPrism" => {
            let points=crate::mesh::polygon::resolve(
                feature.get("vertices").ok_or_else(||format!("{path}.vertices is required."))?,
                symbols,&format!("{path}.vertices"))?;
            let z=quantity(feature.get("z").ok_or_else(||format!("{path}.z is required."))?,symbols,&format!("{path}.z"))?;
            let height=quantity(feature.get("height").ok_or_else(||format!("{path}.height is required."))?,symbols,&format!("{path}.height"))?;
            if !z.is_finite() || !height.is_finite() || height<=0.0 {
                return Err(format!("{path}.z must be finite and height must be positive and finite."));
            }
            let prefix=format!("{geo_id}polygon");
            let mut statements=Vec::new();
            let surface=crate::mesh::polygon::emit_surface(&points,z,&prefix,&mut statements);
            statements.push(format!("{prefix}extruded[] = Extrude {{0,0,{}}} {{ Surface{{{surface}}}; }};",fmt(height)));
            statements.push(format!("{geo_id} = {prefix}extruded[1];"));
            let b=crate::mesh::polygon::bounds(&points);
            Ok(Feature{id,name,bounds:[b[0],b[1],z,b[2],b[3],z+height],geo_id,
                primitive:json!({"type":"polygonPrism","vertices":points,"z":z,"height":height}),
                geo:statements.join("\n")})
        }
        "box" => {
            let position = vector3(
                feature
                    .get("position")
                    .ok_or_else(|| format!("{path}.position is required."))?,
                symbols,
                &format!("{path}.position"),
            )?;
            let size = vector3(
                feature
                    .get("size")
                    .ok_or_else(|| format!("{path}.size is required."))?,
                symbols,
                &format!("{path}.size"),
            )?;
            if size.iter().any(|value| !value.is_finite() || *value <= 0.0) {
                return Err(format!("{path}.size must contain positive finite lengths."));
            }
            let min = if feature.get("positionMode").and_then(Value::as_str) == Some("center") {
                std::array::from_fn(|axis| position[axis] - size[axis] / 2.0)
            } else {
                position
            };
            let bounds = [
                min[0],
                min[1],
                min[2],
                min[0] + size[0],
                min[1] + size[1],
                min[2] + size[2],
            ];
            let geo = format!(
                "{geo_id} = newv; Box({geo_id}) = {{{},{},{},{},{},{}}};",
                fmt(min[0]),
                fmt(min[1]),
                fmt(min[2]),
                fmt(size[0]),
                fmt(size[1]),
                fmt(size[2])
            );
            Ok(Feature {
                id,
                name,
                bounds,
                geo_id,
                primitive: json!({"type":"box","min":min,"size":size}),
                geo,
            })
        }
        "cylinder" => {
            let base = vector3(
                feature
                    .get("base")
                    .ok_or_else(|| format!("{path}.base is required."))?,
                symbols,
                &format!("{path}.base"),
            )?;
            let axis_values = feature
                .get("axis")
                .and_then(Value::as_array)
                .ok_or_else(|| format!("{path}.axis must be a three-number vector."))?;
            if axis_values.len() != 3 {
                return Err(format!("{path}.axis must be a three-number vector."));
            }
            let axis: V3 =
                std::array::from_fn(|index| axis_values[index].as_f64().unwrap_or(f64::NAN));
            let norm = axis.iter().map(|value| value * value).sum::<f64>().sqrt();
            if !norm.is_finite() || norm <= 1e-14 {
                return Err(format!("{path}.axis must be finite and nonzero."));
            }
            let direction = axis.map(|value| value / norm);
            let radius = quantity(
                feature
                    .get("radius")
                    .ok_or_else(|| format!("{path}.radius is required."))?,
                symbols,
                &format!("{path}.radius"),
            )?;
            let height = quantity(
                feature
                    .get("height")
                    .ok_or_else(|| format!("{path}.height is required."))?,
                symbols,
                &format!("{path}.height"),
            )?;
            if !radius.is_finite() || radius <= 0.0 || !height.is_finite() || height <= 0.0 {
                return Err(format!(
                    "{path}.radius and height must be positive and finite."
                ));
            }
            let tip =
                std::array::from_fn::<_, 3, _>(|index| base[index] + direction[index] * height);
            let mut bounds = [0.0; 6];
            for axis in 0..3 {
                let radial = radius * (1.0 - direction[axis] * direction[axis]).max(0.0).sqrt();
                bounds[axis] = base[axis].min(tip[axis]) - radial;
                bounds[axis + 3] = base[axis].max(tip[axis]) + radial;
            }
            let displacement = direction.map(|value| value * height);
            let geo = format!(
                "{geo_id} = newv; Cylinder({geo_id}) = {{{},{},{},{},{},{},{}}};",
                fmt(base[0]),
                fmt(base[1]),
                fmt(base[2]),
                fmt(displacement[0]),
                fmt(displacement[1]),
                fmt(displacement[2]),
                fmt(radius)
            );
            Ok(Feature {
                id,
                name,
                bounds,
                geo_id,
                primitive: json!({"type":"cylinder","base":base,"axis":axis,"height":height,"radius":radius}),
                geo,
            })
        }
        kind => Err(format!(
            "{path}.type {kind:?} is not supported by the 3D geometry compiler."
        )),
    }
}

fn compile_domain_feature(
    value: &Value,
    symbols: &HashMap<String, Scalar>,
    path: &str,
    next_geo_id: &mut usize,
    next_boolean_id: &mut usize,
    capture_nested: bool,
    nested_probes: &mut Vec<(String, String)>,
    geo: &mut Vec<String>,
) -> Result<Feature> {
    let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
    if matches!(kind, "union" | "intersection") {
        let id = text(
            value
                .get("id")
                .ok_or_else(|| format!("{path}.id is required."))?,
            &format!("{path}.id"),
        )?
        .to_string();
        let name = text(
            value
                .get("name")
                .ok_or_else(|| format!("{path}.name is required."))?,
            &format!("{path}.name"),
        )?
        .to_string();
        let children = value
            .get("features")
            .and_then(Value::as_array)
            .ok_or_else(|| format!("{path}.features must be an array."))?;
        if children.len() < 2 {
            return Err(format!(
                "{path}.features must contain at least two same-dimension domain features."
            ));
        }
        let mut built = Vec::with_capacity(children.len());
        for (index, child) in children.iter().enumerate() {
            built.push(compile_domain_feature(
                child,
                symbols,
                &format!("{path}.features[{index}]"),
                next_geo_id,
                next_boolean_id,
                capture_nested,
                nested_probes,
                geo,
            )?);
        }
        // A parent Boolean operation consumes its children. Preserve copies
        // before that happens so nested addresses can use CAD overlap even
        // when a fragment's center of mass lies outside the fragment.
        if capture_nested {
            for child in &built {
                let probe = format!("domainNestedProbe{}", nested_probes.len());
                geo.push(format!("{probe}[] = Duplicata{{ Volume{{{}}}; }};", child.geo_id));
                nested_probes.push((child.id.clone(), probe));
            }
        }
        let result = format!("{}{}", kind, *next_boolean_id);
        *next_boolean_id += 1;
        if kind == "union" {
            let object = built[0].geo_id.clone();
            let tools = built
                .iter()
                .skip(1)
                .map(|child| child.geo_id.as_str())
                .collect::<Vec<_>>()
                .join(",");
            // Retain child interfaces in the union so that later membership
            // queries can distinguish the resulting volume partitions.
            geo.push(format!("{result}[] = BooleanFragments{{ Volume{{{object}}}; Delete; }}{{ Volume{{{tools}}}; Delete; }}; // {}",comment(&name)));
        } else {
            let current = format!("{result}Current");
            geo.push(format!("{current}[] = {{{}}};", built[0].geo_id));
            for (index, child) in built.iter().enumerate().skip(1) {
                let step = format!("{result}Step{index}");
                geo.push(format!("{step}[] = {{}};"));
                geo.push(format!("If (#{current}[] > 0)"));
                geo.push(format!("  {step}[] = BooleanIntersection{{ Volume{{{current}[]}}; Delete; }}{{ Volume{{{}}}; Delete; }};",child.geo_id));
                geo.push("Else".to_string());
                geo.push(format!("  Delete{{ Volume{{{}}}; }}", child.geo_id));
                geo.push("EndIf".to_string());
                geo.push(format!("{current}[] = {{{step}[]}};"));
            }
            geo.push(format!(
                "{result}[] = {{{current}[]}}; // {}",
                comment(&name)
            ));
            geo.push(format!(
                "If (#{result}[] == 0) Error(\"Intersection {} has an empty result.\"); EndIf",
                quote(&name)
            ));
        }
        let bounds = std::array::from_fn(|axis| {
            if kind == "union" {
                if axis < 3 {
                    built
                        .iter()
                        .map(|child| child.bounds[axis])
                        .fold(f64::INFINITY, f64::min)
                } else {
                    built
                        .iter()
                        .map(|child| child.bounds[axis])
                        .fold(f64::NEG_INFINITY, f64::max)
                }
            } else if axis < 3 {
                built
                    .iter()
                    .map(|child| child.bounds[axis])
                    .fold(f64::NEG_INFINITY, f64::max)
            } else {
                built
                    .iter()
                    .map(|child| child.bounds[axis])
                    .fold(f64::INFINITY, f64::min)
            }
        });
        let primitives = built
            .iter()
            .map(|child| {
                let mut primitive = child.primitive.clone();
                primitive["id"] = json!(child.id);
                primitive
            })
            .collect::<Vec<_>>();
        return Ok(Feature {
            id,
            name,
            bounds,
            geo_id: format!("{result}[]"),
            primitive: json!({"type":kind,"features":primitives}),
            geo: String::new(),
        });
    }
    let built = feature(value, symbols, path, *next_geo_id)?;
    *next_geo_id += 1;
    geo.push(format!("{} // {}", built.geo, comment(&built.name)));
    Ok(built)
}

fn emit_fragment_measurements(geo: &mut Vec<String>, tolerance: f64) {
    geo.push("allVolumeMasses[] = {};".to_string());
    geo.push("allVolumeBounds[] = {};".to_string());
    geo.push("For volumeIndex In {0:#allVolumes[]-1}".to_string());
    geo.push("  fragmentMass = Mass Volume{allVolumes[volumeIndex]};".to_string());
    geo.push(format!("  If (fragmentMass <= {}) Error(\"CAD fragment volume is too small to classify.\"); EndIf", fmt(tolerance.powi(3))));
    geo.push("  fragmentBounds[] = BoundingBox Volume{allVolumes[volumeIndex]};".to_string());
    geo.push("  allVolumeMasses[] += {fragmentMass};".to_string());
    geo.push("  allVolumeBounds[] += {fragmentBounds[]};".to_string());
    geo.push("EndFor".to_string());
}

fn emit_boolean_membership_map(
    geo: &mut Vec<String>,
    feature_index: usize,
    probe_variable: &str,
    tolerance: f64,
) {
    let membership = format!("domainFeatureMembership{feature_index}");
    let volume_index = format!("{membership}VolumeIndex");
    let target_copy = format!("{membership}TargetCopy");
    let feature_copy = format!("{membership}FeatureCopy");
    let intersections = format!("{membership}Intersections");
    let part_index = format!("{membership}PartIndex");
    let overlap_mass = format!("{membership}OverlapMass");
    let probe_bounds = format!("{membership}ProbeBounds");
    let bound_offset = format!("{membership}BoundOffset");
    let target_volume = format!("{membership}TargetVolume");
    let tolerance_volume = tolerance.powi(3);
    let margin = fmt(tolerance);
    // Only skip pairs separated in at least one axis. Touching boxes and
    // candidates inside the tolerance still use the exact CAD overlap test.
    let bounds_overlap = (0..3)
        .map(|axis| {
            let high = axis + 3;
            format!("allVolumeBounds[{bound_offset}+{axis}] <= {probe_bounds}[{high}]+{margin} && {probe_bounds}[{axis}] <= allVolumeBounds[{bound_offset}+{high}]+{margin}")
        })
        .collect::<Vec<_>>()
        .join(" && ");
    geo.push(format!("{membership}[] = {{}};"));
    geo.push(format!("{probe_bounds}[] = BoundingBox Volume{{{probe_variable}[]}};"));
    geo.push(format!("For {volume_index} In {{0:#allVolumes[]-1}}"));
    geo.push(format!("  {overlap_mass} = 0;"));
    geo.push(format!("  {bound_offset} = 6*{volume_index};"));
    geo.push(format!("  If ({bounds_overlap})"));
    geo.push(format!(
        "    {target_copy}[] = Duplicata{{ Volume{{allVolumes[{volume_index}]}}; }};"
    ));
    geo.push(format!(
        "    {feature_copy}[] = Duplicata{{ Volume{{{probe_variable}[]}}; }};"
    ));
    geo.push(format!("    {intersections}[] = BooleanIntersection{{ Volume{{{target_copy}[]}}; Delete; }}{{ Volume{{{feature_copy}[]}}; Delete; }};"));
    geo.push(format!("    For {part_index} In {{0:#{intersections}[]-1}}"));
    geo.push(format!(
        "      {overlap_mass} += Mass Volume{{{intersections}[{part_index}]}};"
    ));
    geo.push("    EndFor".to_string());
    geo.push(format!("    Delete{{ Volume{{{intersections}[]}}; }}"));
    geo.push("  EndIf".to_string());
    geo.push(format!("  {target_volume} = allVolumeMasses[{volume_index}];"));
    geo.push(format!("  If ({overlap_mass} > {} && {overlap_mass} < {target_volume} * (1-1e-8)) Error(\"Partial CAD feature membership is ambiguous.\"); EndIf", fmt(tolerance_volume)));
    geo.push(format!("  If ({overlap_mass} > {target_volume} * (1+1e-8) + {}) Error(\"CAD feature overlap exceeds its fragment.\"); EndIf",fmt(tolerance_volume)));
    geo.push(format!("  If ({overlap_mass} > {})", fmt(tolerance_volume)));
    geo.push(format!("    {membership}[] += {{1}};"));
    geo.push("  Else".to_string());
    geo.push(format!("    {membership}[] += {{0}};"));
    geo.push("  EndIf".to_string());
    geo.push("EndFor".to_string());
    geo.push(format!("Delete{{ Volume{{{probe_variable}[]}}; }}"));
}

fn emit_domain_selection(
    geo: &mut Vec<String>,
    variable: &str,
    selection_id: &str,
    selections: &HashMap<String, &Value>,
    feature_memberships: &HashMap<String, usize>,
    address_primitives: &[Value],
    _feature_by_id: &HashMap<String, usize>,
    tolerance: f64,
) -> Result<()> {
    let selection = selections
        .get(selection_id)
        .ok_or_else(|| format!("Selection {selection_id:?} does not exist."))?;
    if selection.get("entity").and_then(Value::as_str) != Some("domain") {
        return Err(format!("Selection {selection_id:?} must select a domain."));
    }
    let feature_ids = address_primitives
        .iter()
        .map(|primitive| primitive["id"].as_str().unwrap().to_string())
        .collect::<Vec<_>>();
    let addresses = crate::mesh::selection_address::selection_addresses(
        selection,
        &feature_ids,
        &format!("selection {selection_id}"),
    )?;
    let primitives = address_primitives.to_vec();
    let membership = address_primitives
        .iter()
        .map(|primitive| {
            primitive["id"].as_str().and_then(|id| feature_memberships.get(id))
                .map(|index| format!("domainFeatureMembership{index}"))
        })
        .collect::<Vec<_>>();
    crate::mesh::selection_address::emit_domain_address_union_with_membership(
        geo,
        variable,
        3,
        &addresses,
        &primitives,
        "VolumesList",
        tolerance,
        Some(&membership),
    )
}

pub fn compile(model: &Value, component_id: Option<&str>) -> Result<CompiledGeometry> {
    let parameters = model
        .pointer("/model/parameters")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    let symbols = resolve_parameters(parameters, model)?;
    if component_id.is_some_and(|id| id != "model") {
        return Err("The geometry compiler accepts the model root only.".into());
    }
    let component = model.pointer("/model").ok_or("model is required.")?;
    let c_id = "model".to_string();
    let c_name = model
        .pointer("/metadata/name")
        .and_then(Value::as_str)
        .unwrap_or("Model");
    let tolerance = quantity(
        component
            .pointer("/geometry/tolerance")
            .ok_or("model.geometry.tolerance is required.")?,
        &symbols,
        "model.geometry.tolerance",
    )?;
    if !tolerance.is_finite() || tolerance <= 0.0 {
        return Err("model.geometry.tolerance must be positive and finite.".into());
    }
    let feature_values = component
        .pointer("/geometry/features")
        .and_then(Value::as_array)
        .ok_or("model.geometry.features must be an array.")?;
    if feature_values.is_empty() {
        return Err("model.geometry.features must contain at least one feature.".into());
    }
    let root_ids = feature_values.iter().filter(|feature| {
        !matches!(feature.get("type").and_then(Value::as_str),
            Some("circleCurve" | "lineSegment" | "planeRectangle" | "diskSurface"))
    }).filter_map(|feature| feature.get("id").and_then(Value::as_str)).collect::<HashSet<_>>();
    let has_nested_address = component.get("selections").and_then(Value::as_array)
        .into_iter().flatten()
        .flat_map(|selection| selection.get("addresses").and_then(Value::as_array).into_iter().flatten())
        .filter_map(|row| row.get("membership").and_then(Value::as_object))
        .flat_map(|map| map.keys())
        .any(|id| !root_ids.contains(id.as_str()));
    let mut features = Vec::with_capacity(feature_values.len());
    let mut lower_features = Vec::<LowerFeature>::new();
    let mut feature_by_id = HashMap::<String, usize>::new();
    let mut next_geo_id = 1usize;
    let mut next_boolean_id = 1usize;
    let mut nested_probes = Vec::<(String, String)>::new();
    let mut geo = vec![
        format!("// Generated from FullMeta model {}.", comment(c_name)),
        "SetFactory(\"OpenCASCADE\");".to_string(),
    ];
    for (index, value) in feature_values.iter().enumerate() {
        let path = format!("model.geometry.features[{index}]");
        if matches!(
            value.get("type").and_then(Value::as_str),
            Some("circleCurve" | "lineSegment" | "planeRectangle" | "diskSurface")
        ) {
            let built = lower_feature(value, &symbols, &path, &mut geo)?;
            if lower_features.iter().any(|feature| feature.id == built.id)
                || feature_by_id.contains_key(&built.id)
            {
                return Err(format!(
                    "Geometry feature id {:?} is used more than once.",
                    built.id
                ));
            }
            lower_features.push(built);
            continue;
        }
        let built = compile_domain_feature(
            value,
            &symbols,
            &path,
            &mut next_geo_id,
            &mut next_boolean_id,
            has_nested_address,
            &mut nested_probes,
            &mut geo,
        )?;
        if lower_features.iter().any(|feature| feature.id == built.id) {
            return Err(format!(
                "Geometry feature id {:?} is used more than once.",
                built.id
            ));
        }
        feature_by_id.insert(built.id.clone(), features.len());
        features.push(built);
    }
    if features.is_empty() {
        return Err("At least one domain volume is required for a 3D mesh.".into());
    }
    let sole_boolean_root = features.len() == 1
        && matches!(
            features[0].primitive.get("type").and_then(Value::as_str),
            Some("union" | "intersection")
        );
    let boolean_membership_probes = features
        .iter()
        .enumerate()
        .filter_map(|(index, feature)| {
            // Fragmenting several primitives can produce a ring whose center
            // lies in its hole. Probe roots only when there is more than one.
            (features.len() > 1).then(|| {
                (
                    index,
                    format!("domainFeatureProbe{index}"),
                    feature.geo_id.clone(),
                )
            })
        })
        .collect::<Vec<_>>();
    for (_, probe, feature_geo_id) in &boolean_membership_probes {
        geo.push(format!(
            "{probe}[] = Duplicata{{ Volume{{{feature_geo_id}}}; }};"
        ));
    }
    if features.len() == 1 {
        if !sole_boolean_root {
            geo.push("Coherence;".to_string());
        }
        geo.push(format!("allVolumes[] = {{{}}};", features[0].geo_id));
    } else {
        geo.push("allVolumeInputs[] = {};".to_string());
        for feature in &features {
            geo.push(format!("allVolumeInputs[] += {{{}}};", feature.geo_id));
        }
        geo.push(
            "allVolumes[] = BooleanFragments{ Volume{allVolumeInputs[]}; Delete; }{};".to_string(),
        );
    }
    geo.push(format!("tol={};", fmt(tolerance)));
    if sole_boolean_root || !boolean_membership_probes.is_empty() || !nested_probes.is_empty() {
        emit_fragment_measurements(&mut geo, tolerance);
    }
    let mut feature_memberships = HashMap::<String, usize>::new();
    if sole_boolean_root {
        // allVolumes is exactly the output of this root. Intersecting each
        // fragment with a duplicate of the entire root only rediscovers that
        // membership at the cost of repeatedly copying the whole assembly.
        geo.push("domainFeatureMembership0[] = {};".to_string());
        geo.push("For fullmetaRootVolumeIndex In {0:#allVolumes[]-1}".to_string());
        geo.push("  domainFeatureMembership0[] += {1};".to_string());
        geo.push("EndFor".to_string());
        feature_memberships.insert(features[0].id.clone(), 0);
    }
    for (feature_index, probe, _) in &boolean_membership_probes {
        emit_boolean_membership_map(&mut geo, *feature_index, probe, tolerance);
        feature_memberships.insert(features[*feature_index].id.clone(), *feature_index);
    }
    for (offset, (id, probe)) in nested_probes.iter().enumerate() {
        let index = features.len() + offset;
        emit_boolean_membership_map(&mut geo, index, probe, tolerance);
        feature_memberships.insert(id.clone(), index);
    }
    let root_address_primitives = features
        .iter()
        .map(|feature| {
            let mut primitive = feature.primitive.clone();
            primitive["id"] = json!(feature.id);
            primitive
        })
        .collect::<Vec<_>>();
    let nested_primitives =
        crate::mesh::selection_address::nested_address_primitives(&root_address_primitives)?;
    let address_primitives = if has_nested_address {
        nested_primitives
    } else {
        root_address_primitives
    };
    let selection_values = component
        .get("selections")
        .and_then(Value::as_array)
        .ok_or("model.selections must be an array.")?;
    let selections: HashMap<String, &Value> = selection_values
        .iter()
        .filter_map(|selection| Some((selection.get("id")?.as_str()?.to_string(), selection)))
        .collect();
    let active_selection_ids = component
        .pointer("/physics/domainSelectionIds")
        .and_then(Value::as_array)
        .filter(|ids| {
            !ids.is_empty() && (features.len() > 1 || matches!(
                features[0].primitive.get("type").and_then(Value::as_str),
                Some("union" | "intersection")
            ))
        });
    if let Some(ids) = active_selection_ids {
        geo.push("activeVolumes[] = {};".to_string());
        for (index, selection_id) in ids.iter().enumerate() {
            let selection_id = text(selection_id, "model.physics.domainSelectionIds[]")?;
            let variable = format!("physicsVolumes_{index}");
            emit_domain_selection(
                &mut geo,
                &variable,
                selection_id,
                &selections,
                &feature_memberships,
                &address_primitives,
                &feature_by_id,
                tolerance,
            )?;
            geo.push(format!("activeVolumes[] += {{{variable}[]}};"));
        }
        geo.push("activeVolumes[] = Unique[activeVolumes[]];".to_string());
        geo.push(
            "If (#activeVolumes[] == 0) Error(\"Physics selects no 3D volumes.\"); EndIf"
                .to_string(),
        );
    }
    let materials = component
        .get("materials")
        .and_then(Value::as_array)
        .ok_or("model.materials must be an array.")?;
    geo.push("claimedVolumes[] = {};".to_string());
    let mut physical_groups = Vec::with_capacity(materials.len());
    let mut material_selections = HashSet::new();
    for (index, material) in materials.iter().enumerate() {
        let path = format!("model.materials[{index}]");
        let id = text(
            material
                .get("id")
                .ok_or_else(|| format!("{path}.id is required."))?,
            &format!("{path}.id"),
        )?
        .to_string();
        let name = text(
            material
                .get("name")
                .ok_or_else(|| format!("{path}.name is required."))?,
            &format!("{path}.name"),
        )?
        .to_string();
        let selection_id = text(
            material
                .get("selectionId")
                .ok_or_else(|| format!("{path}.selectionId is required."))?,
            &format!("{path}.selectionId"),
        )?
        .to_string();
        if !material_selections.insert(selection_id.clone()) {
            return Err(format!(
                "Multiple materials use domain selection {selection_id:?}."
            ));
        }
        let selection = selections
            .get(&selection_id)
            .ok_or_else(|| format!("{path} references missing selection {selection_id:?}."))?;
        if selection.get("entity").and_then(Value::as_str) != Some("domain") {
            return Err(format!(
                "{path}.selectionId must reference a domain selection."
            ));
        }
        let variable = format!("materialVolumes_{}", index + 1);
        emit_domain_selection(
            &mut geo,
            &variable,
            &selection_id,
            &selections,
            &feature_memberships,
            &address_primitives,
            &feature_by_id,
            tolerance,
        )?;
        geo.push(format!("{variable}[] -= {{claimedVolumes[]}};"));
        geo.push(format!("claimedVolumes[] += {{{variable}[]}};"));
        geo.push(format!("If (#{variable}[] > 0)"));
        geo.push(format!(
            "  Physical Volume(\"{}\", {}) = {{{variable}[]}};",
            quote(&name),
            index + 1
        ));
        geo.push("EndIf".to_string());
        physical_groups
            .push(json!({"id":id,"name":name,"physicalTag":index+1,"selectionId":selection_id}));
    }
    let unassigned_tag = materials.len() + 1;
    geo.push(if active_selection_ids.is_some() {
        "unassignedVolumes[] = {activeVolumes[]};".to_string()
    } else {
        // Preserve geometry authoring before Physics and the single-body path.
        "unassignedVolumes[] = {allVolumes[]};".to_string()
    });
    geo.push("unassignedVolumes[] -= {claimedVolumes[]};".to_string());
    geo.push("If (#unassignedVolumes[] > 0)".to_string());
    geo.push(format!("  Physical Volume(\"__FullMeta_unassigned_volume_check__\", {unassigned_tag}) = {{unassignedVolumes[]}};"));
    geo.push("EndIf".to_string());

    let mesh = component.get("mesh").ok_or("model.mesh is required.")?;
    if mesh.get("elementFamily").and_then(Value::as_str) != Some("tetrahedron") {
        return Err("The 3D geometry compiler requires tetrahedron mesh elements.".into());
    }
    let options = crate::mesh::mesh_options::parse(mesh, &symbols)?;
    let mesh_controls = crate::mesh::mesh_items::mesh_size_controls(mesh, &symbols)?;
    let domain_feature_ids = address_primitives
        .iter()
        .map(|primitive| primitive["id"].as_str().unwrap().to_string())
        .collect::<Vec<_>>();
    let min = std::array::from_fn::<_, 3, _>(|axis| {
        features
            .iter()
            .map(|item| item.bounds[axis])
            .fold(f64::INFINITY, f64::min)
    });
    let max = std::array::from_fn::<_, 3, _>(|axis| {
        features
            .iter()
            .map(|item| item.bounds[axis + 3])
            .fold(f64::NEG_INFINITY, f64::max)
    });
    let extents = std::array::from_fn(|axis| (min[axis], max[axis]));
    let (periodic_boundaries, periodic_pair_records) = crate::mesh::mesh_items::compile_periodic_pairs(
        mesh,
        &selections,
        3,
        &domain_feature_ids,
        extents,
        &symbols,
    )?;
    let mut mesh_entity_variables = HashMap::<String, (String, &'static str)>::new();
    let primitives = address_primitives.to_vec();
    let feature_membership = address_primitives
        .iter()
        .map(|primitive| {
            primitive["id"].as_str().and_then(|id| feature_memberships.get(id))
                .map(|index| format!("domainFeatureMembership{index}"))
        })
        .collect::<Vec<_>>();
    let mut boundary_selections = Vec::new();
    for (index, selection) in selection_values
        .iter()
        .filter(|selection| selection.get("entity").and_then(Value::as_str) == Some("boundary"))
        .enumerate()
    {
        let id = text(
            selection
                .get("id")
                .ok_or("Boundary selection id is required.")?,
            "boundary selection.id",
        )?
        .to_string();
        let name = text(
            selection
                .get("name")
                .ok_or("Boundary selection name is required.")?,
            "boundary selection.name",
        )?
        .to_string();
        if let Some(addresses) = selection.get("addresses").and_then(Value::as_array) {
            for (index, address) in addresses.iter().enumerate() {
                let Some(membership) = address.get("membership").and_then(Value::as_object) else {
                    continue;
                };
                if let Some(feature) = lower_features.iter().find(|feature| membership.contains_key(&feature.id)) {
                    return Err(format!(
                        "selection {id}.addresses[{index}].membership: construction feature {:?} cannot be used as a 3D volume boundary.",
                        feature.id
                    ));
                }
            }
        }
        let addresses = crate::mesh::selection_address::selection_addresses(
            selection,
            &domain_feature_ids,
            &format!("selection {id}"),
        )?;
        let variable = format!("boundary_{}", index + 1);
        let tag = index + 1;
        let (plane_filter, deferred_filter) = crate::mesh::selection_address::selection_filter(
            selection,
            &symbols,
            3,
            &format!("selection {id}"),
        )?;
        crate::mesh::selection_address::emit_address_selection_union_with_membership(
            &mut geo,
            &variable,
            3,
            "boundary",
            &addresses,
            &primitives,
            plane_filter,
            tolerance,
            Some(&feature_membership),
        )?;
        if deferred_filter.is_some() {
            geo.push(format!("// FullMeta deferred zero filter {variable}"));
        }
        geo.push(format!(
            "Physical Surface(\"{}\", {tag}) = {{{variable}[]}};",
            quote(&name)
        ));
        let mut row =
            json!({"id":id,"name":name,"addresses":addresses,"physicalTag":tag,"entity":"face"});
        if let Some(filter) = plane_filter {
            row["plane"] = json!({"pointM":filter.point,"normal":filter.normal});
        }
        if let Some(mut filter) = deferred_filter {
            filter["variable"] = json!(variable);
            row["zeroExpressionFilter"] = filter;
        }
        mesh_entity_variables.insert(id.clone(), (variable, "SurfacesList"));
        boundary_selections.push(row);
    }
    let mut edge_selections = Vec::new();
    for (index, selection) in selection_values
        .iter()
        .filter(|selection| selection.get("entity").and_then(Value::as_str) == Some("edge"))
        .enumerate()
    {
        let id = text(
            selection
                .get("id")
                .ok_or("Edge selection id is required.")?,
            "edge selection.id",
        )?
        .to_string();
        let name = text(
            selection
                .get("name")
                .ok_or("Edge selection name is required.")?,
            "edge selection.name",
        )?
        .to_string();
        let addresses = crate::mesh::selection_address::selection_addresses(
            selection,
            &domain_feature_ids,
            &format!("selection {id}"),
        )?;
        let variable = format!("edge_{}", index + 1);
        let tag = index + 1;
        let (plane_filter, deferred_filter) = crate::mesh::selection_address::selection_filter(
            selection,
            &symbols,
            3,
            &format!("selection {id}"),
        )?;
        crate::mesh::selection_address::emit_address_selection_union_with_membership(
            &mut geo,
            &variable,
            3,
            "edge",
            &addresses,
            &primitives,
            plane_filter,
            tolerance,
            Some(&feature_membership),
        )?;
        if deferred_filter.is_some() {
            geo.push(format!("// FullMeta deferred zero filter {variable}"));
        }
        geo.push(format!(
            "Physical Curve(\"{}\", {tag}) = {{{variable}[]}};",
            quote(&name)
        ));
        let mut row =
            json!({"id":id,"name":name,"addresses":addresses,"physicalTag":tag,"entity":"edge"});
        if let Some(filter) = plane_filter {
            row["plane"] = json!({"pointM":filter.point,"normal":filter.normal});
        }
        if let Some(mut filter) = deferred_filter {
            filter["variable"] = json!(variable);
            row["zeroExpressionFilter"] = filter;
        }
        mesh_entity_variables.insert(id.clone(), (variable, "CurvesList"));
        edge_selections.push(row);
    }
    let mut point_selections = Vec::new();
    for (index, selection) in selection_values
        .iter()
        .filter(|selection| selection.get("entity").and_then(Value::as_str) == Some("point"))
        .enumerate()
    {
        let id = text(
            selection
                .get("id")
                .ok_or("Point selection id is required.")?,
            "point selection.id",
        )?
        .to_string();
        let name = text(
            selection
                .get("name")
                .ok_or("Point selection name is required.")?,
            "point selection.name",
        )?
        .to_string();
        let addresses = crate::mesh::selection_address::selection_addresses(
            selection,
            &domain_feature_ids,
            &format!("selection {id}"),
        )?;
        let variable = format!("point_{}", index + 1);
        let tag = index + 1;
        let (plane_filter, deferred_filter) = crate::mesh::selection_address::selection_filter(
            selection,
            &symbols,
            3,
            &format!("selection {id}"),
        )?;
        crate::mesh::selection_address::emit_address_selection_union(
            &mut geo,
            &variable,
            3,
            "point",
            &addresses,
            &primitives,
            plane_filter,
            tolerance,
        )?;
        if deferred_filter.is_some() {
            geo.push(format!("// FullMeta deferred zero filter {variable}"));
        }
        geo.push(format!(
            "Physical Point(\"{}\", {tag}) = {{{variable}[]}};",
            quote(&name)
        ));
        let mut row = json!({"id":id,"name":name,"addresses":addresses,"physicalTag":tag});
        if let Some(filter) = plane_filter {
            row["plane"] = json!({"pointM":filter.point,"normal":filter.normal});
        }
        if let Some(mut filter) = deferred_filter {
            filter["variable"] = json!(variable);
            row["zeroExpressionFilter"] = filter;
        }
        point_selections.push(row);
    }
    for boundary in &periodic_boundaries {
        let (lower_variable, _) = mesh_entity_variables
            .get(&boundary.lower_selection_id)
            .ok_or_else(|| {
                format!(
                    "Periodic pair {} lower boundary was not compiled.",
                    boundary.name
                )
            })?;
        let (upper_variable, _) = mesh_entity_variables
            .get(&boundary.upper_selection_id)
            .ok_or_else(|| {
                format!(
                    "Periodic pair {} upper boundary was not compiled.",
                    boundary.name
                )
            })?;
        crate::mesh::mesh_items::emit_periodic(
            &mut geo,
            boundary,
            lower_variable,
            upper_variable,
            tolerance.max(2e-7),
        );
    }
    let mut size_fields = Vec::<(String, f64, &'static str)>::with_capacity(mesh_controls.len());
    for (index, control) in mesh_controls.iter().enumerate() {
        let path = format!("model.mesh.meshSizeControls[{index}]");
        let selection = selections.get(&control.selection_id).ok_or_else(|| {
            format!(
                "{path}.selectionId references missing selection {:?}.",
                control.selection_id
            )
        })?;
        match selection.get("entity").and_then(Value::as_str) {
            Some("domain") => {
                let variable = format!("meshSizeDomain_{}", index + 1);
                emit_domain_selection(
                    &mut geo,
                    &variable,
                    &control.selection_id,
                    &selections,
                    &feature_memberships,
                    &address_primitives,
                    &feature_by_id,
                    tolerance,
                )?;
                size_fields.push((variable, control.size, "VolumesList"));
            }
            Some("boundary") | Some("edge") => {
                let (variable, entity_list) = mesh_entity_variables.get(&control.selection_id).ok_or_else(|| format!("Mesh-size control {} references a boundary or edge selection that was not compiled.", control.name))?;
                size_fields.push((variable.clone(), control.size, *entity_list));
            }
            Some(entity) => {
                return Err(format!(
                    "{path}.selectionId must reference a domain, boundary, or edge selection; found {entity:?}."
                ));
            }
            None => {
                return Err(format!(
                    "Selection {:?} has no entity type.",
                    control.selection_id
                ));
            }
        }
    }
    crate::mesh::mesh_items::emit_background_entity_size_fields(&mut geo, 1, &size_fields);
    crate::mesh::mesh_options::emit(&mut geo, &options, !size_fields.is_empty(), 3);
    if active_selection_ids.is_some() {
        // Resolve construction interfaces before removing inactive fragments,
        // so the hollow solid retains its inner-wall boundary selections.
        geo.push("inactiveVolumes[] = {allVolumes[]};".to_string());
        geo.push("inactiveVolumes[] -= {activeVolumes[]};".to_string());
        geo.push("Delete { Volume{inactiveVolumes[]}; }".to_string());
    }
    let probe_ids = crate::mesh::mesh_items::domain_probe_selection_ids(component)?;
    for (index, id) in probe_ids.iter().enumerate() {
        let variable = format!("domainProbe{index}");
        emit_domain_selection(&mut geo, &variable, id, &selections, &feature_memberships, &address_primitives, &feature_by_id, tolerance)?;
        geo.push(format!("Printf(\"FULLMETA_DOMAIN_ENTITY {index} 0\");"));
        geo.push(format!("If (#{variable}[] > 0)"));
        geo.push(format!("For domainProbeIndex In {{0:#{variable}[]-1}}"));
        geo.push(format!("  Printf(\"FULLMETA_DOMAIN_ENTITY {index} %.0f\", {variable}[domainProbeIndex]);"));
        geo.push("EndFor".to_string());
        geo.push("EndIf".to_string());
    }
    let membership = address_primitives.iter().map(|primitive| primitive["id"].as_str()
        .and_then(|id| feature_memberships.get(id)).map(|index| format!("domainFeatureMembership{index}")))
        .collect::<Vec<_>>();
    crate::mesh::selection_address::emit_feature_entity_membership(&mut geo,"allVolumes",&membership)?;
    geo.push("Mesh 3;".to_string());
    let primitive_rows = address_primitives.clone();
    let domain_selections: Vec<&Value> = selection_values
        .iter()
        .filter(|selection| selection.get("entity").and_then(Value::as_str) == Some("domain"))
        .collect();
    let construction_features = lower_features
        .iter()
        .map(|feature| {
            let mut row = json!({
                "id":feature.id,
                "name":feature.name,
                "type":feature.feature_type,
                "gmshCurves":feature.gmsh_curves
            });
            if let Some(surface) = &feature.gmsh_surface {
                row["gmshSurface"] = json!(surface);
            }
            row
        })
        .collect::<Vec<_>>();
    let map_data = json!({
        "schema":"fullmeta-mesh-map/6",
        "modelId":model.pointer("/metadata/id").and_then(Value::as_str).unwrap_or("unknown"),
        "componentId":c_id,
        "dimension":3,
        "units":"m",
        "physicalGroups":physical_groups,
        "boundarySelections":boundary_selections,
        "edgeSelections":edge_selections,
        "pointSelections":point_selections,
        "geometryFeatures":features.iter().map(|item| json!({"id":item.id,"name":item.name,"gmshVolume":item.geo_id})).collect::<Vec<_>>(),
        "constructionFeatures":construction_features,
        "toleranceM":tolerance,
        "primitives":primitive_rows,
        "domainFeatureIds":domain_feature_ids,
        "domainSelections":domain_selections,
        "domainEntityProbeIds":probe_ids,
        "boundaryIntegrationSelectionIds":crate::mesh::mesh_items::boundary_probe_selection_ids(component)?,
        "internalFacetSelectionVersion":"cad-owner/1",
        "internalPlaneFilterVersion":1,
        "periodicPairs":periodic_pair_records
    });
    Ok(CompiledGeometry {
        component_id: c_id,
        geo: geo.join("\n") + "\n",
        map_data,
    })
}

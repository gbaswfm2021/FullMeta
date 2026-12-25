//! Scenario-neutral initial-state and exterior-boundary preparation.
//!
//! Values supplied here must already be evaluated in compatible units and
//! mapped to the selected mesh. This module does not select physical laws.
use crate::nonlinear_stationary::NormalConstraint;
use crate::nonlinear_volume::NonlinearTriangleMesh;
use std::collections::{BTreeMap, HashMap, HashSet};

pub(crate) struct InitialComponent {
    pub(crate) value: f64,
    pub(crate) residual_scale: f64,
    /// Strict bounds for physically admissible nonlinear trial states.
    pub(crate) lower: Option<f64>,
    pub(crate) upper: Option<f64>,
    pub(crate) positive_log: bool,
}

pub(crate) struct InitialField {
    pub(crate) field: String,
    pub(crate) components: Vec<InitialComponent>,
}

pub(crate) struct InitialState {
    pub(crate) values: Vec<f64>,
    pub(crate) scales: Vec<f64>,
    pub(crate) transforms: Vec<crate::nonlinear_step::VariableTransform>,
    bounds: Vec<(usize, Option<f64>, Option<f64>)>,
}

impl InitialState {
    pub(crate) fn admissible(&self, state: &[f64]) -> bool {
        state.len() == self.values.len()
            && state.iter().all(|v| v.is_finite())
            && self.bounds.iter().all(|&(dof, lower, upper)| {
                lower.is_none_or(|minimum| state[dof] > minimum)
                    && upper.is_none_or(|maximum| state[dof] < maximum)
            })
    }

    /// Start with the prescribed values already satisfied, and reject a
    /// boundary that violates a strict state bound before starting a solver.
    pub(crate) fn apply_prescribed(&mut self, prescribed: &[(usize, f64)]) -> Result<(), String> {
        let mut trial = self.values.clone();
        let mut seen = HashSet::new();
        for &(dof, value) in prescribed {
            if dof >= trial.len() || !value.is_finite() || !seen.insert(dof) {
                return Err("Nonlinear initial boundary value is invalid or repeated.".into());
            }
            trial[dof] = value;
        }
        if !self.admissible(&trial) {
            return Err("A prescribed boundary is outside the admissible state bounds.".into());
        }
        self.values = trial;
        Ok(())
    }

    /// Form a nodal initial guess from an already checked cell field. This is
    /// an area-weighted local average, not a conservative field transfer and
    /// not a solution of the target equations. Boundary constraints are then
    /// restored before the nonlinear solver sees the guess.
    pub(crate) fn apply_cell_field(
        &mut self,
        mesh: &NonlinearTriangleMesh,
        field: &str,
        rows: &[Vec<f64>],
        normals: &[NormalConstraint],
        prescribed: &[(usize, f64)],
    ) -> Result<(), String> {
        let components = mesh
            .field_layout()
            .into_iter()
            .find(|(name, _)| name == field)
            .map(|(_, count)| count)
            .ok_or_else(|| format!("Unknown nonlinear initial field {field:?}."))?;
        let cells = mesh.cells();
        if rows.len() != cells.len()
            || rows
                .iter()
                .any(|row| row.len() != components || row.iter().any(|value| !value.is_finite()))
        {
            return Err("Initial cell field has invalid rows or component count.".into());
        }
        let mut weights = vec![0.; mesh.nodes().len()];
        let mut sums = vec![vec![0.; components]; mesh.nodes().len()];
        for ((vertices, _), row) in cells.iter().zip(rows) {
            let (area, _) =
                crate::mesh2d::triangle_geometry(vertices.map(|node| mesh.nodes()[node]))?;
            for &node in vertices {
                weights[node] += area;
                for component in 0..components {
                    sums[node][component] += area * row[component];
                }
            }
        }
        let mut trial = self.values.clone();
        let mut target_dofs = HashSet::new();
        for node in 0..mesh.nodes().len() {
            if !weights[node].is_finite() || weights[node] <= 0. {
                return Err("Initial cell field does not cover every mesh node.".into());
            }
            for component in 0..components {
                let dof = mesh.field_dof(field, node, component)?;
                target_dofs.insert(dof);
                trial[dof] = sums[node][component] / weights[node];
            }
        }
        self.accept_seed(trial, Some(&target_dofs), normals, prescribed)
    }

    /// Use the previous converged solution on these same nodes, with the
    /// current model's essential and impermeability constraints restored.
    pub(crate) fn apply_nodal_continuation(
        &mut self,
        values: Vec<f64>,
        normals: &[NormalConstraint],
        prescribed: &[(usize, f64)],
    ) -> Result<(), String> {
        if !self.admissible(&values) {
            return Err("The nodal continuation field violates an admissible state bound.".into());
        }
        self.accept_seed(values, None, normals, prescribed)
    }

    fn accept_seed(
        &mut self,
        mut trial: Vec<f64>,
        target_dofs: Option<&HashSet<usize>>,
        normals: &[NormalConstraint],
        prescribed: &[(usize, f64)],
    ) -> Result<(), String> {
        for constraint in normals {
            let [a, b] = constraint.dofs;
            if let Some(target_dofs) = target_dofs {
                match (target_dofs.contains(&a), target_dofs.contains(&b)) {
                    (false, false) => continue,
                    (true, true) => {}
                    _ => {
                        return Err(
                            "An initial field partially overlaps a normal constraint.".into()
                        );
                    }
                }
            }
            let first = *constraint
                .normals
                .first()
                .ok_or("Initial normal constraint is empty.")?;
            let length = first[0].hypot(first[1]);
            if !length.is_finite() || length <= 0. {
                return Err("Initial normal constraint is invalid.".into());
            }
            let normal = [first[0] / length, first[1] / length];
            let corner = constraint.normals.iter().skip(1).any(|other| {
                let length = other[0].hypot(other[1]);
                length.is_finite()
                    && length > 0.
                    && (normal[0] * other[1] - normal[1] * other[0]).abs() / length > 1e-8
            });
            if corner {
                trial[a] = 0.;
                trial[b] = 0.;
            } else {
                let dot = normal[0] * trial[a] + normal[1] * trial[b];
                trial[a] -= dot * normal[0];
                trial[b] -= dot * normal[1];
            }
        }
        for &(dof, value) in prescribed {
            if dof >= trial.len() || !value.is_finite() {
                return Err("Initial prescribed value is invalid.".into());
            }
            trial[dof] = value;
        }
        if !self.admissible(&trial) {
            return Err("The initial field violates an admissible state bound.".into());
        }
        self.values = trial;
        Ok(())
    }
}

pub(crate) fn initial_state(
    mesh: &NonlinearTriangleMesh,
    fields: &[InitialField],
) -> Result<InitialState, String> {
    let layout = mesh.field_layout();
    if fields.len() != layout.len() {
        return Err("Every nonlinear field needs initial component data.".into());
    }
    let mut values = vec![0.; mesh.dof_count()];
    let mut scales = vec![0.; mesh.dof_count()];
    let mut transforms = vec![crate::nonlinear_step::VariableTransform::Identity; mesh.dof_count()];
    let mut bounds = Vec::new();
    let mut seen = HashSet::new();
    for field in fields {
        let (_, count) = layout
            .iter()
            .find(|(id, _)| id == &field.field)
            .ok_or_else(|| format!("Unknown nonlinear initial field {:?}.", field.field))?;
        if !seen.insert(&field.field) || field.components.len() != *count {
            return Err(
                "Nonlinear initial field is duplicated or has the wrong component count.".into(),
            );
        }
        for (component, config) in field.components.iter().enumerate() {
            if !config.value.is_finite()
                || !config.residual_scale.is_finite()
                || config.residual_scale <= 0.
                || config
                    .lower
                    .is_some_and(|v| !v.is_finite() || config.value <= v)
                || config
                    .upper
                    .is_some_and(|v| !v.is_finite() || config.value >= v)
                || matches!((config.lower,config.upper),(Some(lo),Some(hi)) if lo >= hi)
                || (config.positive_log && (config.lower.is_none() || config.upper.is_some()))
            {
                return Err("Nonlinear initial value, bounds or residual scale is invalid.".into());
            }
            for node in 0..mesh.nodes().len() {
                let dof = mesh.field_dof(&field.field, node, component)?;
                values[dof] = config.value;
                scales[dof] = config.residual_scale;
                if config.positive_log {
                    let lower = config.lower.unwrap();
                    transforms[dof] = crate::nonlinear_step::VariableTransform::PositiveLog {
                        lower,
                        reference: config.value - lower,
                    };
                }
                if config.lower.is_some() || config.upper.is_some() {
                    bounds.push((dof, config.lower, config.upper));
                }
            }
        }
    }
    Ok(InitialState {
        values,
        scales,
        transforms,
        bounds,
    })
}

pub(crate) struct ComponentBoundary<'a> {
    pub(crate) field: &'a str,
    pub(crate) component: usize,
    pub(crate) value: f64,
    pub(crate) edges: &'a [([usize; 2], usize)],
}

fn key(mut edge: [usize; 2]) -> [usize; 2] {
    edge.sort_unstable();
    edge
}

/// Expand selected exterior edges into deduplicated nodal conditions.
pub(crate) fn prescribed_values(
    mesh: &NonlinearTriangleMesh,
    conditions: &[ComponentBoundary<'_>],
) -> Result<Vec<(usize, f64)>, String> {
    let exterior = mesh
        .exterior_edges()?
        .into_iter()
        .map(|edge| key(edge.nodes))
        .collect::<HashSet<_>>();
    let mut values = BTreeMap::<usize, f64>::new();
    for condition in conditions {
        if condition.edges.is_empty() || !condition.value.is_finite() {
            return Err("A prescribed nonlinear boundary needs edges and a finite value.".into());
        }
        let mut seen = HashSet::new();
        for &(edge, _) in condition.edges {
            let edge = key(edge);
            if !exterior.contains(&edge) || !seen.insert(edge) {
                return Err("A prescribed nonlinear edge is not unique and exterior.".into());
            }
            for node in edge {
                let dof = mesh.field_dof(condition.field, node, condition.component)?;
                if let Some(previous) = values.insert(dof, condition.value) {
                    if (previous - condition.value).abs()
                        > 1e-12 * previous.abs().max(condition.value.abs()).max(1.)
                    {
                        return Err(
                            "Conflicting nonlinear prescribed values meet at a node.".into()
                        );
                    }
                }
            }
        }
    }
    Ok(values.into_iter().collect())
}

/// Set homogeneous normal conditions on every exterior edge except the
/// explicitly excluded edges. Adjacent wall normals are kept at corners.
pub(crate) fn remaining_normal_constraints(
    mesh: &NonlinearTriangleMesh,
    field: &str,
    excluded: &[([usize; 2], usize)],
    prescribed: &[(usize, f64)],
) -> Result<Vec<NormalConstraint>, String> {
    let exterior = mesh.exterior_edges()?;
    let keys = exterior
        .iter()
        .map(|edge| key(edge.nodes))
        .collect::<HashSet<_>>();
    let mut excluded_keys = HashSet::new();
    for &(edge, _) in excluded {
        let edge = key(edge);
        if !keys.contains(&edge) || !excluded_keys.insert(edge) {
            return Err("An excluded normal-boundary edge is not unique and exterior.".into());
        }
    }
    let mut by_node = BTreeMap::<usize, Vec<[f64; 2]>>::new();
    for edge in exterior {
        if excluded_keys.contains(&key(edge.nodes)) {
            continue;
        }
        for node in edge.nodes {
            by_node.entry(node).or_default().push(edge.normal);
        }
    }
    let prescribed = prescribed.iter().copied().collect::<HashMap<_, _>>();
    let mut result = Vec::new();
    for (node, normals) in by_node {
        let a = mesh.field_dof(field, node, 0)?;
        let b = mesh.field_dof(field, node, 1)?;
        match (prescribed.get(&a), prescribed.get(&b)) {
            (None, None) => result.push(NormalConstraint {
                dofs: [a, b],
                normals,
            }),
            (Some(&u), Some(&v)) => {
                if normals.iter().any(|normal| {
                    (normal[0] * u + normal[1] * v).abs() > 1e-10 * u.abs().max(v.abs()).max(1.)
                }) {
                    return Err(
                        "A prescribed vector conflicts with a meeting impermeable wall.".into(),
                    );
                }
            }
            _ => {
                return Err(
                    "A vector meeting an impermeable wall must be fully prescribed or free.".into(),
                );
            }
        }
    }
    Ok(result)
}

pub(crate) struct BoundBoundary {
    pub(crate) kind: String,
    pub(crate) row: serde_json::Value,
    pub(crate) edges: Vec<([usize; 2], usize)>,
}

pub(crate) struct ModelBoundaries {
    pub(crate) prescribed: Vec<(usize, f64)>,
    pub(crate) normals: Vec<NormalConstraint>,
    pub(crate) selected: Vec<BoundBoundary>,
}

pub(crate) fn uniform_material_symbol(
    name: &str,
    materials: &HashMap<usize, HashMap<String, f64>>,
) -> Result<f64, String> {
    let values = materials
        .values()
        .map(|row| {
            row.get(name)
                .copied()
                .ok_or_else(|| format!("Material symbol {name:?} is missing."))
        })
        .collect::<Result<Vec<_>, _>>()?;
    let first = *values
        .first()
        .ok_or("A material-derived input needs a material assignment.")?;
    if !first.is_finite()
        || values
            .iter()
            .any(|v| !v.is_finite() || (v - first).abs() > 1e-12 * v.abs().max(first.abs()).max(1.))
    {
        return Err(format!(
            "Material symbol {name:?} differs across domains; this input needs a uniform value."
        ));
    }
    Ok(first)
}

/// Read a model quantity with explicit dimensional compatibility, returning SI.
pub(crate) fn quantity(
    root: &serde_json::Value,
    pointer: &str,
    unit: &str,
    parameters: &HashMap<String, crate::model_expression::Scalar>,
) -> Result<f64, String> {
    if !pointer.starts_with('/') {
        return Err("A nonlinear quantity needs an absolute JSON pointer.".into());
    }
    let value = root
        .pointer(pointer)
        .ok_or_else(|| format!("Missing nonlinear quantity {pointer}."))?;
    let actual = value
        .get("unit")
        .and_then(serde_json::Value::as_str)
        .ok_or_else(|| format!("Nonlinear quantity {pointer} needs a unit."))?;
    if crate::model_expression::unit(actual)?.1 != crate::model_expression::unit(unit)?.1 {
        return Err(format!(
            "Nonlinear quantity {pointer} needs units compatible with {unit}."
        ));
    }
    let result =
        crate::model_expression::evaluate_quantity_with_symbols(value, parameters, pointer)?;
    if !result.is_finite() {
        return Err(format!("Nonlinear quantity {pointer} is not finite."));
    }
    Ok(result)
}

/// Bind scenario-declared component conditions to actual model selections and
/// exterior mesh edges. `normalField` optionally supplies slip conditions on
/// all exterior edges other than those whose types are in `excludeNormalTypes`.
/// Selection-only types can supply weak boundary terms and values without
/// replacing any residual row by an essential condition.
pub(crate) fn model_boundaries(
    mesh: &NonlinearTriangleMesh,
    model: &serde_json::Value,
    map: &serde_json::Value,
    facets: &[([usize; 2], usize)],
    declaration: &serde_json::Value,
    parameters: &HashMap<String, crate::model_expression::Scalar>,
    materials: &HashMap<usize, HashMap<String, f64>>,
) -> Result<ModelBoundaries, String> {
    use serde_json::Value;
    let specs = declaration
        .get("components")
        .and_then(Value::as_array)
        .filter(|rows| !rows.is_empty())
        .ok_or("Nonlinear boundary declaration needs components.")?;
    let mut allowed = specs
        .iter()
        .map(|spec| {
            spec.get("type")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .ok_or("A nonlinear boundary component needs a type.")
        })
        .collect::<Result<HashSet<_>, _>>()?;
    if let Some(types) = declaration.get("selectionOnlyTypes") {
        for kind in types
            .as_array()
            .ok_or("Nonlinear selectionOnlyTypes must be an array.")?
        {
            let kind = kind
                .as_str()
                .filter(|kind| !kind.is_empty())
                .ok_or("Invalid selection-only nonlinear boundary type.")?;
            if !allowed.insert(kind) {
                return Err("Selection-only boundary types must be distinct from prescribed boundary types and each other.".into());
            }
        }
    }
    let rows = model
        .pointer("/model/physics")
        .and_then(Value::as_object)
        .ok_or("Model physics is required for nonlinear boundaries.")?;
    let tags =
        crate::model_bindings::selection_tags_with_keys(map, "boundarySelections", false, None)?;
    let mut selected = Vec::<BoundBoundary>::new();
    let mut assigned_edges = HashSet::new();
    for (key_name, row) in rows {
        let Some(kind) = row.get("type").and_then(Value::as_str) else {
            continue;
        };
        if row.get("enabled").and_then(Value::as_bool) == Some(false) {
            continue;
        }
        if !allowed.contains(kind) {
            if row.get("id").and_then(Value::as_str) == Some(key_name.as_str())
                && row.get("selectionId").is_some()
            {
                return Err(format!("Unsupported nonlinear boundary type {kind:?}."));
            }
            continue;
        }
        if row.get("id").and_then(Value::as_str) != Some(key_name.as_str()) {
            return Err("A nonlinear boundary identity does not match its model key.".into());
        }
        if declaration
            .get("rejectFieldValues")
            .and_then(Value::as_bool)
            == Some(true)
            && row.get("fieldValues").is_some_and(|values| {
                !values.is_null() && !values.as_array().is_some_and(Vec::is_empty)
            })
        {
            return Err("This nonlinear boundary does not support fieldValues.".into());
        }
        let id = row
            .get("selectionId")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .ok_or("A nonlinear boundary needs a selectionId.")?;
        let tag = *tags
            .get(id)
            .ok_or_else(|| format!("Boundary selection {id:?} is absent from the mesh map."))?;
        let edges = facets
            .iter()
            .copied()
            .filter(|(_, value)| *value == tag)
            .collect::<Vec<_>>();
        if edges.is_empty() {
            return Err(format!("Boundary selection {id:?} contains no mesh edges."));
        }
        for (edge, _) in &edges {
            if !assigned_edges.insert(key(*edge)) {
                return Err("Nonlinear boundary selections overlap on a mesh edge.".into());
            }
        }
        selected.push(BoundBoundary {
            kind: kind.to_owned(),
            row: row.clone(),
            edges,
        });
    }
    for spec in specs {
        let kind = spec["type"].as_str().unwrap();
        if spec
            .get("required")
            .and_then(Value::as_bool)
            .unwrap_or(true)
            && !selected.iter().any(|entry| entry.kind == kind)
        {
            return Err(format!(
                "Required nonlinear boundary type {kind:?} is absent."
            ));
        }
    }
    struct OwnedCondition {
        field: String,
        component: usize,
        value: f64,
        edges: Vec<([usize; 2], usize)>,
    }
    let mut conditions = Vec::new();
    for entry in &selected {
        for spec in specs
            .iter()
            .filter(|spec| spec["type"].as_str() == Some(entry.kind.as_str()))
        {
            let field = spec
                .get("field")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .ok_or("Nonlinear boundary field is required.")?
                .to_owned();
            let component = spec
                .get("component")
                .and_then(Value::as_u64)
                .and_then(|v| usize::try_from(v).ok())
                .ok_or("Nonlinear boundary component is required.")?;
            let value = match (
                spec.get("constant"),
                spec.get("quantity"),
                spec.get("materialSymbol"),
            ) {
                (Some(value), None, None) => value
                    .as_f64()
                    .filter(|v| v.is_finite())
                    .ok_or("Nonlinear boundary constant must be finite.")?,
                (None, Some(config), None) => {
                    let pointer = config
                        .get("path")
                        .and_then(Value::as_str)
                        .ok_or("Nonlinear boundary quantity path is required.")?;
                    let unit = config
                        .get("unit")
                        .and_then(Value::as_str)
                        .ok_or("Nonlinear boundary quantity unit is required.")?;
                    quantity(&entry.row, pointer, unit, parameters)?
                }
                (None, None, Some(symbol)) => uniform_material_symbol(
                    symbol
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .ok_or("Nonlinear boundary material symbol is invalid.")?,
                    materials,
                )?,
                _ => {
                    return Err(
                        "Nonlinear boundary needs exactly one constant, quantity or material source.".into(),
                    );
                }
            };
            let value = transform_source_value(value, spec.get("sourceTransform"))?;
            conditions.push(OwnedCondition {
                field,
                component,
                value,
                edges: entry.edges.clone(),
            });
        }
    }
    let borrowed = conditions
        .iter()
        .map(|condition| ComponentBoundary {
            field: &condition.field,
            component: condition.component,
            value: condition.value,
            edges: &condition.edges,
        })
        .collect::<Vec<_>>();
    let prescribed = prescribed_values(mesh, &borrowed)?;
    let normals = if let Some(field) = declaration.get("normalField") {
        let field = field
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or("Nonlinear normalField must be a field name.")?;
        let types = declaration
            .get("excludeNormalTypes")
            .and_then(Value::as_array)
            .ok_or("Nonlinear normalField needs excludeNormalTypes.")?
            .iter()
            .map(|v| {
                v.as_str()
                    .filter(|s| !s.is_empty())
                    .ok_or("Invalid excluded nonlinear boundary type.")
            })
            .collect::<Result<HashSet<_>, _>>()?;
        if types.iter().any(|kind| !allowed.contains(kind)) {
            return Err("Excluded normal-boundary type is not declared.".into());
        }
        let excluded = selected
            .iter()
            .filter(|entry| types.contains(entry.kind.as_str()))
            .flat_map(|entry| entry.edges.iter().copied())
            .collect::<Vec<_>>();
        remaining_normal_constraints(mesh, field, &excluded, &prescribed)?
    } else {
        Vec::new()
    };
    Ok(ModelBoundaries {
        prescribed,
        normals,
        selected,
    })
}

/// Convert a unit-checked scalar to a declared numerical representation.
/// The logarithm is applied to the ratio to an explicitly stated reference
/// in the same units; it is never applied to a dimensional quantity directly.
fn transform_source_value(value: f64, transform: Option<&serde_json::Value>) -> Result<f64, String> {
    let Some(transform) = transform else { return Ok(value); };
    match transform.get("type").and_then(serde_json::Value::as_str) {
        Some("naturalLog") => {
            let reference = transform.get("reference").and_then(serde_json::Value::as_f64)
                .filter(|x| x.is_finite() && *x > 0.)
                .ok_or("Logarithmic source transform needs a positive finite reference.")?;
            if !value.is_finite() || value <= 0. {
                return Err("Logarithmic source transform needs a positive finite value.".into());
            }
            // Subtraction avoids overflowing a ratio of two finite values.
            let result = value.ln() - reference.ln();
            if result.is_finite() { Ok(result) } else { Err("Logarithmic source transform is non-finite.".into()) }
        }
        _ => Err("Unknown nonlinear scalar source transform.".into()),
    }
}

/// Resolve a real scalar source from a literal or a unit-checked model or
/// boundary quantity. Multiple matching boundary values must agree.
pub(crate) fn scalar_source(
    entry: &serde_json::Value,
    model: &serde_json::Value,
    boundaries: &ModelBoundaries,
    parameters: &HashMap<String, crate::model_expression::Scalar>,
    materials: &HashMap<usize, HashMap<String, f64>>,
) -> Result<f64, String> {
    use serde_json::Value;
    let count = [
        "constant",
        "modelQuantity",
        "boundaryQuantity",
        "materialSymbol",
    ]
    .iter()
    .filter(|name| entry.get(**name).is_some())
    .count();
    if count != 1 {
        return Err("Nonlinear scalar needs exactly one value source.".into());
    }
    if let Some(raw) = entry.get("constant") {
        return raw
            .as_f64()
            .filter(|v| v.is_finite())
            .ok_or("Nonlinear constant must be finite.".into());
    }
    if let Some(symbol) = entry.get("materialSymbol") {
        let name = symbol
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or("Material source symbol is invalid.")?;
        return uniform_material_symbol(name, materials);
    }
    let source = entry
        .get("modelQuantity")
        .or_else(|| entry.get("boundaryQuantity"))
        .unwrap();
    let path = source
        .get("path")
        .and_then(Value::as_str)
        .ok_or("Quantity path is required.")?;
    let unit = source
        .get("unit")
        .and_then(Value::as_str)
        .ok_or("Quantity unit is required.")?;
    if entry.get("modelQuantity").is_some() {
        return quantity(model, path, unit, parameters);
    }
    let kind = source
        .get("type")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or("Boundary type is required for a scalar source.")?;
    let values = boundaries
        .selected
        .iter()
        .filter(|boundary| boundary.kind == kind)
        .map(|boundary| quantity(&boundary.row, path, unit, parameters))
        .collect::<Result<Vec<_>, _>>()?;
    let first = *values
        .first()
        .ok_or_else(|| format!("No {kind:?} boundary provides a value."))?;
    if values
        .iter()
        .any(|v| (v - first).abs() > 1e-12 * v.abs().max(first.abs()).max(1.))
    {
        return Err(format!(
            "Boundary type {kind:?} has differing values; provide an explicit value."
        ));
    }
    Ok(first)
}

/// Resolve declaration-selected model or boundary quantities into a complete
/// initial state.
pub(crate) fn model_initial_state(
    mesh: &NonlinearTriangleMesh,
    model: &serde_json::Value,
    boundaries: &ModelBoundaries,
    declaration: &serde_json::Value,
    parameters: &HashMap<String, crate::model_expression::Scalar>,
    materials: &HashMap<usize, HashMap<String, f64>>,
) -> Result<InitialState, String> {
    use serde_json::Value;
    let rows = declaration
        .get("fields")
        .and_then(Value::as_array)
        .filter(|rows| !rows.is_empty())
        .ok_or("Nonlinear initial declaration needs fields.")?;
    let mut fields = Vec::with_capacity(rows.len());
    for row in rows {
        let field = row
            .get("field")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .ok_or("Nonlinear initial field name is required.")?
            .to_owned();
        let entries = row
            .get("components")
            .and_then(Value::as_array)
            .filter(|entries| !entries.is_empty())
            .ok_or("Nonlinear initial components are required.")?;
        let mut components = Vec::with_capacity(entries.len());
        for entry in entries {
            let value = transform_source_value(
                scalar_source(entry, model, boundaries, parameters, materials)?,
                entry.get("sourceTransform"),
            )?;
            let scale = entry
                .get("residualScale")
                .and_then(Value::as_f64)
                .filter(|v| v.is_finite() && *v > 0.)
                .ok_or("Nonlinear initial residualScale must be positive.")?;
            let bound = |name: &str| -> Result<Option<f64>, String> {
                entry
                    .get(name)
                    .map(|raw| {
                        raw.as_f64()
                            .filter(|v| v.is_finite())
                            .ok_or_else(|| format!("Nonlinear initial {name} must be finite."))
                    })
                    .transpose()
            };
            components.push(InitialComponent {
                value,
                residual_scale: scale,
                lower: bound("lower")?,
                upper: bound("upper")?,
                positive_log: match entry.get("transform").and_then(Value::as_str) {
                    None | Some("identity") => false,
                    Some("positiveLog") => true,
                    Some(other) => {
                        return Err(format!("Unknown nonlinear variable transform {other:?}."));
                    }
                },
            });
        }
        fields.push(InitialField { field, components });
    }
    let mut initial = initial_state(mesh, &fields)?;
    initial.apply_prescribed(&boundaries.prescribed)?;
    Ok(initial)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::nonlinear_volume::NonlinearVolumePlan;
    use serde_json::json;

    fn mesh() -> NonlinearTriangleMesh {
        let form = json!({"format":"fullmeta-nonlinear-volume/1","dimension":2,
            "fields":[{"id":"v","components":2},{"id":"p","components":1}],
            "bindings":[{"symbol":"u","field":"v","component":0,"operator":"value"}],
            "coefficients":{"z":0},"terms":[{"field":"p","test":"value","sources":["z"]}]});
        let plan = NonlinearVolumePlan::from_json(&form).unwrap();
        NonlinearTriangleMesh::prepare(
            &plan,
            &[
                [0., 0., 0.],
                [1., 0., 0.],
                [1., 1., 0.],
                [0., 1., 0.],
                [0.5, 0.5, 0.],
            ],
            &[
                ([0, 1, 4], 1),
                ([1, 2, 4], 1),
                ([2, 3, 4], 1),
                ([3, 0, 4], 1),
            ],
            &json!({}),
            "standard",
        )
        .unwrap()
    }

    #[test]
    fn logarithmic_source_transform_uses_explicit_reference_and_checks_domain() {
        let transform = json!({"type":"naturalLog","reference":2.});
        let value = transform_source_value(8., Some(&transform)).unwrap();
        assert!((value - 4_f64.ln()).abs() < 1e-14);
        assert_eq!(transform_source_value(-1., None).unwrap(), -1.);
        assert!(transform_source_value(0., Some(&transform)).is_err());
        assert!(transform_source_value(-1., Some(&transform)).is_err());
        assert!(transform_source_value(1., Some(&json!({"type":"naturalLog","reference":0.}))).is_err());
        assert!(transform_source_value(1., Some(&json!({"type":"unknown"}))).is_err());
        assert!(transform_source_value(1e300, Some(&json!({"type":"naturalLog","reference":1e-300}))).unwrap().is_finite());
    }

    #[test]
    fn initial_cell_projection_restores_boundaries_and_rejects_bad_rows() {
        let mesh = mesh();
        let component = |value| InitialComponent {
            value,
            residual_scale: 1.,
            lower: None,
            upper: None,
            positive_log: false,
        };
        let mut initial = initial_state(
            &mesh,
            &[
                InitialField {
                    field: "v".into(),
                    components: vec![component(0.), component(0.)],
                },
                InitialField {
                    field: "p".into(),
                    components: vec![component(100.)],
                },
            ],
        )
        .unwrap();
        let normals = [NormalConstraint {
            dofs: [
                mesh.field_dof("v", 1, 0).unwrap(),
                mesh.field_dof("v", 1, 1).unwrap(),
            ],
            normals: vec![[0., 1.]],
        }];
        let prescribed = [(mesh.field_dof("v", 0, 0).unwrap(), 9.)];
        let rows = vec![vec![1., 2.], vec![3., 4.], vec![5., 6.], vec![7., 8.]];
        initial
            .apply_cell_field(&mesh, "v", &rows, &normals, &prescribed)
            .unwrap();
        let values = mesh.nodal_values("v", &initial.values).unwrap();
        assert_eq!(values[0], vec![9., 5.]);
        assert_eq!(values[1], vec![2., 0.]);
        assert_eq!(values[4], vec![4., 5.]);
        assert_eq!(
            mesh.nodal_values("p", &initial.values).unwrap()[4],
            vec![100.]
        );
        let before = initial.values.clone();
        assert!(
            initial
                .apply_cell_field(&mesh, "v", &rows[..3], &normals, &prescribed)
                .is_err()
        );
        assert_eq!(initial.values, before);
    }

    #[test]
    fn prepares_all_fields_bounds_and_slip_without_overconstraining_inlet() {
        let mesh = mesh();
        let mut initial = initial_state(
            &mesh,
            &[
                InitialField {
                    field: "v".into(),
                    components: vec![
                        InitialComponent {
                            value: 1.,
                            residual_scale: 2.,
                            lower: None,
                            upper: None,
                            positive_log: false,
                        },
                        InitialComponent {
                            value: 0.,
                            residual_scale: 2.,
                            lower: None,
                            upper: None,
                            positive_log: false,
                        },
                    ],
                },
                InitialField {
                    field: "p".into(),
                    components: vec![InitialComponent {
                        value: 100.,
                        residual_scale: 1.,
                        lower: Some(0.),
                        upper: None,
                        positive_log: true,
                    }],
                },
            ],
        )
        .unwrap();
        assert_eq!(initial.values.len(), 15);
        assert!(initial.admissible(&initial.values));
        let mut bad = initial.values.clone();
        bad[14] = 0.;
        assert!(!initial.admissible(&bad));
        assert!(initial.apply_prescribed(&[(14, 0.)]).is_err());
        assert_eq!(initial.values[14], 100.);
        let inlet = [([0, 3], 1)];
        let outlet = [([1, 2], 2)];
        let conditions = [
            ComponentBoundary {
                field: "v",
                component: 0,
                value: 1.,
                edges: &inlet,
            },
            ComponentBoundary {
                field: "v",
                component: 1,
                value: 0.,
                edges: &inlet,
            },
            ComponentBoundary {
                field: "p",
                component: 0,
                value: 100.,
                edges: &outlet,
            },
        ];
        let prescribed = prescribed_values(&mesh, &conditions).unwrap();
        initial.apply_prescribed(&prescribed).unwrap();
        let normals =
            remaining_normal_constraints(&mesh, "v", &[inlet[0], outlet[0]], &prescribed).unwrap();
        assert_eq!(normals.len(), 2);
        assert!(
            normals
                .iter()
                .all(|entry| entry.normals.iter().all(|n| n[0].abs() < 1e-12))
        );
        let conflict = [
            ComponentBoundary {
                field: "v",
                component: 0,
                value: 1.,
                edges: &inlet,
            },
            ComponentBoundary {
                field: "v",
                component: 1,
                value: 1.,
                edges: &inlet,
            },
        ];
        let conflict = prescribed_values(&mesh, &conflict).unwrap();
        assert!(
            remaining_normal_constraints(&mesh, "v", &[inlet[0], outlet[0]], &conflict).is_err()
        );
    }

    #[test]
    fn binds_dimensioned_model_boundaries_and_rejects_wrong_units() {
        let mesh = mesh();
        let mut model = json!({"model":{"physics":{
            "inlet":{"id":"inlet","type":"inlet","selectionId":"upstream",
                     "speed":{"expression":"1","unit":"m/s"}},
            "outlet":{"id":"outlet","type":"outlet","selectionId":"downstream",
                      "pressure":{"expression":"100","unit":"Pa"}}
        }}});
        let map = json!({"boundarySelections":[{"id":"upstream","physicalTag":1},
                                               {"id":"downstream","physicalTag":2}]});
        let declaration = json!({"components":[
            {"type":"inlet","field":"v","component":0,"quantity":{"path":"/speed","unit":"m/s"}},
            {"type":"inlet","field":"v","component":1,"constant":0},
            {"type":"outlet","field":"p","component":0,"quantity":{"path":"/pressure","unit":"Pa"}}],
            "normalField":"v","excludeNormalTypes":["inlet","outlet"]});
        let facets = [([0, 3], 1), ([1, 2], 2)];
        let bound = model_boundaries(
            &mesh,
            &model,
            &map,
            &facets,
            &declaration,
            &HashMap::new(),
            &HashMap::new(),
        )
        .unwrap();
        assert_eq!(bound.prescribed.len(), 6);
        assert_eq!(bound.normals.len(), 2);
        assert_eq!(bound.selected.len(), 2);
        let mut traction_declaration = declaration.clone();
        traction_declaration["components"]
            .as_array_mut()
            .unwrap()
            .pop();
        traction_declaration["selectionOnlyTypes"] = json!(["outlet"]);
        let traction = model_boundaries(
            &mesh,
            &model,
            &map,
            &facets,
            &traction_declaration,
            &HashMap::new(),
            &HashMap::new(),
        )
        .unwrap();
        assert_eq!(traction.prescribed.len(), 4);
        assert!([1, 2].iter().all(|node| {
            let pressure = mesh.field_dof("p", *node, 0).unwrap();
            traction.prescribed.iter().all(|(dof, _)| *dof != pressure)
        }));
        let selected_outlet = traction
            .selected
            .iter()
            .find(|entry| entry.kind == "outlet")
            .unwrap();
        assert_eq!(selected_outlet.edges, vec![facets[1]]);
        assert_eq!(traction.normals.len(), bound.normals.len());
        assert!(
            traction
                .normals
                .iter()
                .flat_map(|row| &row.normals)
                .all(|n| n[0].abs() < 1e-12)
        );
        traction_declaration["selectionOnlyTypes"] = json!(["outlet", "inlet"]);
        assert!(
            model_boundaries(
                &mesh,
                &model,
                &map,
                &facets,
                &traction_declaration,
                &HashMap::new(),
                &HashMap::new(),
            )
            .err()
            .unwrap()
            .contains("distinct")
        );
        let mut unsupported = model.clone();
        unsupported["model"]["physics"]["inlet"]["fieldValues"] = json!({"unexpected":1});
        let mut strict_declaration = declaration.clone();
        strict_declaration["rejectFieldValues"] = json!(true);
        assert!(
            model_boundaries(
                &mesh,
                &unsupported,
                &map,
                &facets,
                &strict_declaration,
                &HashMap::new(),
                &HashMap::new()
            )
            .err()
            .unwrap()
            .contains("fieldValues")
        );
        let initial = json!({"fields":[
            {"field":"v","components":[
                {"boundaryQuantity":{"type":"inlet","path":"/speed","unit":"m/s"},"residualScale":2.},
                {"constant":0.,"residualScale":2.}]},
            {"field":"p","components":[
                {"boundaryQuantity":{"type":"outlet","path":"/pressure","unit":"Pa"},"residualScale":1.,"lower":0.}]}
        ]});
        let mut log_declaration = declaration.clone();
        log_declaration["components"][2]["sourceTransform"] = json!({"type":"naturalLog","reference":10.});
        let log_bound = model_boundaries(&mesh, &model, &map, &facets, &log_declaration,
            &HashMap::new(), &HashMap::new()).unwrap();
        let pressure_dof = mesh.field_dof("p", 1, 0).unwrap();
        let prescribed = log_bound.prescribed.iter().find(|(dof, _)| *dof == pressure_dof).unwrap().1;
        assert!((prescribed - 10_f64.ln()).abs() < 1e-12);
        let mut log_initial = initial.clone();
        log_initial["fields"][1]["components"][0].as_object_mut().unwrap().remove("lower");
        log_initial["fields"][1]["components"][0]["sourceTransform"] = json!({"type":"naturalLog","reference":10.});
        let log_state = model_initial_state(&mesh, &model, &log_bound, &log_initial,
            &HashMap::new(), &HashMap::new()).unwrap();
        assert!((log_state.values[mesh.field_dof("p", 4, 0).unwrap()] - 10_f64.ln()).abs() < 1e-12);
        assert!((log_state.values[pressure_dof] - 10_f64.ln()).abs() < 1e-12);
        let state = model_initial_state(
            &mesh,
            &model,
            &bound,
            &initial,
            &HashMap::new(),
            &HashMap::new(),
        )
        .unwrap();
        assert_eq!(state.values[0], 1.);
        assert_eq!(state.values[14], 100.);
        assert!(state.admissible(&state.values));
        model["model"]["physics"]["inlet"]["speed"]["unit"] = json!("Pa");
        assert!(
            model_boundaries(
                &mesh,
                &model,
                &map,
                &facets,
                &declaration,
                &HashMap::new(),
                &HashMap::new()
            )
            .err()
            .unwrap()
            .contains("compatible")
        );
    }
}

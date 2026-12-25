//! Generic nodal P1 simplex adapter for internal mixed forms.
//! Field coefficients are supplied by the caller at each physical quadrature
//! point and time; this module does not know scenario or material identities.
use crate::quadrature::IntegrationMeasure;
use crate::solver_common::{C, c_add, c_mul};
use crate::transient_plan::{
    SampleLocation, SampledCoefficient, StateLayout, TransientAssemblyWorkspace, TransientPlan,
    TransientSource,
};
use crate::transient_step::{SparseMatrix, TransientOperators};
use crate::weak_form::{BasisSample, NodalP1Samples};
use std::collections::HashMap;

pub(crate) struct NodalCell {
    pub(crate) nodes: Vec<usize>,
    pub(crate) tag: usize,
}
pub(crate) struct NodalMesh<'a> {
    pub(crate) dimension: usize,
    pub(crate) nodes: &'a [[f64; 3]],
    pub(crate) cells: &'a [NodalCell],
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum SimplexFieldSpace {
    NodalP1,
    QuadraturePoint,
}

type SimplexQuadrature = Vec<(Vec<f64>, f64)>;

/// Geometry and quadrature shared by the nodal and quadrature-local fields.
pub(crate) struct SimplexDiscretization {
    fields: Vec<SimplexFieldSpace>,
    points: SimplexQuadrature,
    integration_measure: Option<IntegrationMeasure>,
}

impl SimplexDiscretization {
    pub(crate) fn nodal(plan: &TransientPlan, quadrature: &str) -> Result<Self, String> {
        Self::new(plan, quadrature, vec![SimplexFieldSpace::NodalP1; plan.fields.len()])
    }

    pub(crate) fn new(
        plan: &TransientPlan,
        quadrature: &str,
        fields: Vec<SimplexFieldSpace>,
    ) -> Result<Self, String> {
        if fields.len() != plan.fields.len() {
            return Err("The simplex field spaces must match the declared state fields.".into());
        }
        let local = fields.contains(&SimplexFieldSpace::QuadraturePoint);
        let points: SimplexQuadrature = match plan.dimension {
            2 => crate::quadrature::triangle(quadrature)?
                .into_iter()
                .map(|v| (v[..3].to_vec(), v[3]))
                .collect(),
            3 => if local {
                crate::quadrature::tetrahedron_positive(quadrature)?
            } else {
                crate::quadrature::tetrahedron(quadrature)?
            }
                .into_iter()
                .map(|v| (v[..4].to_vec(), v[4]))
                .collect(),
            _ => return Err("Simplex field spaces require two or three dimensions.".into()),
        };
        if local && points.iter().any(|(_, weight)| *weight <= 0. || !weight.is_finite())
        {
            return Err("Quadrature-local fields need a quadrature rule with positive weights.".into());
        }
        Ok(Self {
            fields,
            points,
            integration_measure: None,
        })
    }

    pub(crate) fn state_layout(
        &self,
        plan: &TransientPlan,
        mesh: &NodalMesh<'_>,
    ) -> Result<StateLayout, String> {
        if plan.dimension != mesh.dimension || self.fields.len() != plan.fields.len()
            || self.points.iter().any(|(point, _)| point.len() != mesh.dimension + 1)
        {
            return Err("The simplex discretization does not match the state plan or mesh.".into());
        }
        let counts = self.fields.iter().zip(&plan.fields).map(|(&space, field)| {
            let locations = match space {
                SimplexFieldSpace::NodalP1 => Some(mesh.nodes.len()),
                SimplexFieldSpace::QuadraturePoint => mesh.cells.len().checked_mul(self.points.len()),
            };
            locations.and_then(|count| count.checked_mul(field.components))
                .ok_or("Simplex field DOF count overflow.".to_string())
        }).collect::<Result<Vec<_>, _>>()?;
        StateLayout::new(plan, &counts)
    }

    pub(crate) fn constraint_map(
        &self,
        plan: &TransientPlan,
        layout: &StateLayout,
        representative: &[usize],
        weights: &[C],
        count: usize,
    ) -> Result<(Vec<usize>, Vec<C>, usize), String> {
        simplex_constraint_map(plan, layout, &self.fields, representative, weights, count)
    }

    pub(crate) fn samples_per_cell(&self) -> usize {
        self.points.len()
    }

    pub(crate) fn mode_components(
        &self,
        plan: &TransientPlan,
        layout: &StateLayout,
        mesh: &NodalMesh<'_>,
        state: &[C],
        field: usize,
    ) -> Result<Vec<Vec<C>>, String> {
        let space = self.fields.get(field).ok_or("Simplex mode field is missing.")?;
        if *space == SimplexFieldSpace::NodalP1 {
            return nodal_field_components(plan, layout, mesh, state, field);
        }
        let components = plan.fields[field].components;
        let local = layout.field_state(field, state)?;
        let samples_per_cell = self.points.len() * components;
        if mesh.cells.len().checked_mul(samples_per_cell) != Some(local.len()) {
            return Err("Quadrature-local mode values must match the mesh samples.".into());
        }
        // Lump the L² projection onto nodal P1 for field visualization.
        let mut sums = vec![vec![C::default(); mesh.nodes.len()]; components];
        let mut measures = vec![0.; mesh.nodes.len()];
        for (cell, samples) in mesh.cells.iter().zip(local.chunks_exact(samples_per_cell)) {
            let (measure, _) = simplex_geometry(mesh, cell)?;
            for ((barycentric, weight), values) in self.points.iter().zip(samples.chunks_exact(components)) {
                for (&node, &shape) in cell.nodes.iter().zip(barycentric) {
                    let nodal_weight = measure * weight * shape;
                    measures[node] += nodal_weight;
                    for (sum, value) in sums.iter_mut().zip(values) {
                        sum[node].re += value.re * nodal_weight;
                        sum[node].im += value.im * nodal_weight;
                    }
                }
            }
        }
        for (node, measure) in measures.into_iter().enumerate() {
            if !measure.is_finite() || measure <= 0. {
                return Err("A quadrature-local mode node has no positive incident measure.".into());
            }
            for sum in &mut sums {
                sum[node].re /= measure;
                sum[node].im /= measure;
            }
        }
        Ok(sums)
    }

    fn local_dofs(
        &self,
        plan: &TransientPlan,
        cell: &NodalCell,
        cell_index: usize,
        point_index: usize,
    ) -> Vec<Vec<usize>> {
        let quadrature_dof = cell_index * self.points.len() + point_index;
        self.fields.iter().zip(&plan.fields).map(|(&space, field)| {
            let components = field.components;
            match space {
                SimplexFieldSpace::NodalP1 => cell.nodes.iter()
                    .flat_map(|&node| (0..components).map(move |c| node * components + c))
                    .collect(),
                SimplexFieldSpace::QuadraturePoint =>
                    (quadrature_dof * components..(quadrature_dof + 1) * components).collect(),
            }
        }).collect()
    }

    fn basis_samples(
        &self,
        plan: &TransientPlan,
        barycentric: &[f64],
        gradients: &[Vec<f64>],
    ) -> Result<Vec<Option<NodalP1Samples>>, String> {
        self.fields.iter().zip(&plan.fields).map(|(&space, field)| {
            match space {
                SimplexFieldSpace::NodalP1 =>
                    NodalP1Samples::new(plan.dimension, field.components, barycentric, gradients).map(Some),
                SimplexFieldSpace::QuadraturePoint => Ok(None),
            }
        }).collect()
    }
}

fn quadrature_point_basis(components: usize) -> Vec<BasisSample<'static>> {
    const CARTESIAN: [[f64; 3]; 3] = [[1., 0., 0.], [0., 1., 0.], [0., 0., 1.]];
    CARTESIAN[..components].iter().map(|axis| BasisSample {
        value: &axis[..components],
        gradient: &[],
        curl: &[],
    }).collect()
}

/// Lift one mesh-node constraint map to the declared mixed nodal state.
/// This only constructs an algebraic map; selecting and matching periodic
/// mesh entities remains the responsibility of the common model adapter.
pub(crate) fn nodal_constraint_map(
    plan: &TransientPlan,
    layout: &StateLayout,
    representative: &[usize],
    weights: &[C],
    count: usize,
) -> Result<(Vec<usize>, Vec<C>, usize), String> {
    simplex_constraint_map(
        plan, layout, &vec![SimplexFieldSpace::NodalP1; plan.fields.len()],
        representative, weights, count,
    )
}

fn simplex_constraint_map(
    plan: &TransientPlan,
    layout: &StateLayout,
    spaces: &[SimplexFieldSpace],
    representative: &[usize],
    weights: &[C],
    count: usize,
) -> Result<(Vec<usize>, Vec<C>, usize), String> {
    if spaces.len() != plan.fields.len() {
        return Err("The simplex constraint spaces must match the state fields.".into());
    }
    let node_map = crate::constraints::DofBlock {
        representative,
        weights,
        count,
    };
    let mut fields = Vec::with_capacity(plan.fields.len());
    for (index, (field, &space)) in plan.fields.iter().zip(spaces).enumerate() {
        if space == SimplexFieldSpace::QuadraturePoint {
            let count = layout.field_count(index).ok_or("Quadrature field constraint size is missing.")?;
            fields.push(((0..count).collect(), vec![C {re: 1., im: 0.}; count], count));
            continue;
        }
        let expected = representative
            .len()
            .checked_mul(field.components)
            .ok_or("Nodal constraint layout overflow.")?;
        if layout.field_count(index) != Some(expected) {
            return Err(format!(
                "Constraint map differs from nodal field {:?}.",
                field.id
            ));
        }
        fields.push(crate::constraints::interleaved_field_map(
            &node_map,
            field.components,
        )?);
    }
    let blocks = fields
        .iter()
        .map(
            |(representative, weights, count)| crate::constraints::DofBlock {
                representative,
                weights,
                count: *count,
            },
        )
        .collect::<Vec<_>>();
    crate::constraints::join_field_maps(&blocks)
}

/// Recover components of a nodal state in mesh-node order. Output labels and
/// physical units are supplied by the scenario's result declaration.
pub(crate) fn nodal_field_components(
    plan: &TransientPlan,
    layout: &StateLayout,
    mesh: &NodalMesh<'_>,
    state: &[C],
    field: usize,
) -> Result<Vec<Vec<C>>, String> {
    let definition = plan
        .fields
        .get(field)
        .ok_or("Transient result field index is out of range.")?;
    let values = layout.field_state(field, state)?;
    if values.len()
        != mesh
            .nodes
            .len()
            .checked_mul(definition.components)
            .ok_or("Transient field result size overflow.")?
    {
        return Err(format!(
            "Nodal result layout differs from field {:?}.",
            definition.id
        ));
    }
    let mut components = vec![Vec::with_capacity(mesh.nodes.len()); definition.components];
    for node in values.chunks_exact(definition.components) {
        for (component, value) in components.iter_mut().zip(node) {
            component.push(*value);
        }
    }
    Ok(components)
}

/// Interpolate a declared nodal field at an integration point. The entity
/// may be a cell, face or edge; its barycentric weights and node ordering are
/// supplied by the integration engine.
pub(crate) fn nodal_field_at_weights(
    plan:&TransientPlan, layout:&StateLayout, mesh:&NodalMesh<'_>, state:&[C],
    field:usize, nodes:&[usize], weights:&[f64],
) -> Result<Vec<C>,String> {
    let definition=plan.fields.get(field).ok_or("Transient result field index is out of range.")?;
    let values=layout.field_state(field,state)?;
    if layout.field_count(field)!=mesh.nodes.len().checked_mul(definition.components) {
        return Err(format!("Nodal result layout differs from field {:?}.",definition.id));
    }
    if nodes.is_empty() || nodes.len()!=weights.len() || nodes.len()>mesh.dimension+1
        || nodes.iter().any(|&node|node>=mesh.nodes.len())
        || weights.iter().any(|&weight|!weight.is_finite()||!(-1e-9..=1.+1e-9).contains(&weight))
        || (weights.iter().sum::<f64>()-1.).abs()>1e-9 {
        return Err("Transient interpolation entity or barycentric weights are invalid.".into());
    }
    let mut output=vec![C::default();definition.components];
    for (&node,&weight) in nodes.iter().zip(weights) {
        for component in 0..definition.components {
            let value=values[node*definition.components+component];
            if !value.re.is_finite()||!value.im.is_finite() {return Err("Transient result state contains a non-finite coefficient.".into());}
            output[component].re+=weight*value.re;output[component].im+=weight*value.im;
        }
    }
    Ok(output)
}

/// Assemble all declared bilinear terms, keeping global operators sparse.
/// Every field in this adapter uses the same mesh's nodal P1 basis. Boundary
/// integration and constraints are added by separate generic paths.
pub(crate) fn assemble_nodal_p1(
    plan: &TransientPlan,
    layout: &StateLayout,
    mesh: &NodalMesh<'_>,
    time: f64,
    quadrature: &str,
    workspace: &mut TransientAssemblyWorkspace,
    coefficient: impl FnMut(SampleLocation) -> Result<HashMap<String, SampledCoefficient>, String>,
    sources: &[TransientSource<'_>],
    source_value: impl FnMut(&str, SampleLocation) -> Result<Vec<C>, String>,
) -> Result<TransientOperators, String> {
    let discretization = SimplexDiscretization::nodal(plan, quadrature)?;
    assemble_simplex_p1(
        plan, layout, mesh, time, &discretization, workspace, coefficient, sources, source_value,
    )
}

pub(crate) struct HarmonicNodalSystem {
    pub(crate) layout: StateLayout,
    pub(crate) operator: SparseMatrix,
    pub(crate) load: Vec<C>,
}

/// Assemble a complex mixed P1 volume system in the exp(+i*omega*t) convention.
/// The sampled coefficients are time-independent at the given omega. Both
/// declared first-order derivative laws therefore give the same i*omega block.
/// Frequency-dependent weak terms (such as GLS) may also use omega directly
/// in their algebraic coefficients. Facets and constraints are separate.
pub(crate) fn assemble_harmonic_nodal_p1(
    plan: &TransientPlan,
    mesh: &NodalMesh<'_>,
    omega: f64,
    quadrature: &str,
    integration_measure: IntegrationMeasure,
    workspace: &mut TransientAssemblyWorkspace,
    coefficient: impl FnMut(SampleLocation) -> Result<HashMap<String, SampledCoefficient>, String>,
    sources: &[TransientSource<'_>],
    source_value: impl FnMut(&str, SampleLocation) -> Result<Vec<C>, String>,
) -> Result<HarmonicNodalSystem, String> {
    if !omega.is_finite() || omega <= 0. {
        return Err("Mixed harmonic assembly needs a finite positive angular frequency.".into());
    }
    let mut discretization = SimplexDiscretization::nodal(plan, quadrature)?;
    discretization.integration_measure = Some(integration_measure);
    let layout = discretization.state_layout(plan, mesh)?;
    let snapshot = assemble_simplex_p1(
        plan, &layout, mesh, 0., &discretization, workspace, coefficient, sources, source_value,
    )?;

    let mut operator = snapshot.operator;
    let rate = C { re: 0., im: omega };
    for (_, derivative) in snapshot.derivatives {
        for (operator_row, derivative_row) in operator.iter_mut().zip(derivative) {
            for (column, value) in derivative_row {
                let entry = operator_row.entry(column).or_default();
                *entry = c_add(*entry, c_mul(rate, value));
            }
        }
    }
    if operator.iter().flat_map(|row| row.values()).chain(&snapshot.load).any(|value|
        !value.re.is_finite() || !value.im.is_finite())
    {
        return Err("Mixed harmonic assembly produced a non-finite matrix or load entry.".into());
    }
    Ok(HarmonicNodalSystem { layout, operator, load: snapshot.load })
}

fn simplex_geometry(mesh: &NodalMesh<'_>, cell: &NodalCell) -> Result<(f64, Vec<Vec<f64>>), String> {
    if cell.nodes.iter().any(|&node| node >= mesh.nodes.len()) {
        return Err("Transient simplex cell has invalid node connectivity.".into());
    }
    match cell.nodes.as_slice() {
        &[a, b, c] if mesh.dimension == 2 => {
            let (area, gradient) = crate::mesh2d::triangle_geometry([
                mesh.nodes[a], mesh.nodes[b], mesh.nodes[c],
            ])?;
            Ok((area, gradient.iter().map(|v| v.to_vec()).collect()))
        }
        &[a, b, c, d] if mesh.dimension == 3 => {
            let (volume, gradient) = crate::simplex::tetra_p1(
                [mesh.nodes[a], mesh.nodes[b], mesh.nodes[c], mesh.nodes[d]],
                crate::simplex::DeterminantTolerance::Absolute(0.0),
            )?;
            Ok((volume, gradient.iter().map(|v| v.to_vec()).collect()))
        }
        _ => Err("Transient simplex cell has the wrong dimension.".into()),
    }
}

/// Assemble nodal P1 and independent quadrature-point values through the same
/// sparse term assembly. A local value is coupled only at its own sample.
pub(crate) fn assemble_simplex_p1(
    plan: &TransientPlan,
    layout: &StateLayout,
    mesh: &NodalMesh<'_>,
    time: f64,
    discretization: &SimplexDiscretization,
    workspace: &mut TransientAssemblyWorkspace,
    mut coefficient: impl FnMut(SampleLocation) -> Result<HashMap<String, SampledCoefficient>, String>,
    sources: &[TransientSource<'_>],
    mut source_value: impl FnMut(&str, SampleLocation) -> Result<Vec<C>, String>,
) -> Result<TransientOperators, String> {
    let dim = mesh.dimension;
    if plan.dimension != dim
        || !(2..=3).contains(&dim)
        || !time.is_finite()
        || mesh.nodes.is_empty()
        || mesh.cells.is_empty()
        || mesh.nodes.iter().flatten().any(|v| !v.is_finite())
    {
        return Err("Transient nodal mesh dimension, geometry or time is invalid.".into());
    }
    if dim == 2 && mesh.nodes.iter().any(|point| point[2] != mesh.nodes[0][2]) {
        return Err("Transient 2D nodal mesh must lie in one constant-z plane.".into());
    }
    if let Some(integration_measure) = discretization.integration_measure {
        integration_measure.validate(dim, mesh.nodes)?;
    }
    let expected_layout = discretization.state_layout(plan, mesh)?;
    for (field, definition) in plan.fields.iter().enumerate() {
        if layout.field_count(field) != expected_layout.field_count(field) {
            return Err(format!(
                "Simplex layout differs from field {:?}.",
                definition.id
            ));
        }
    }
    let sample_supports = if discretization.fields.contains(&SimplexFieldSpace::QuadraturePoint) {
        discretization.points.len()
    } else {
        1
    };
    let mut elements = Vec::with_capacity(mesh.cells.len());
    for (cell_index, cell) in mesh.cells.iter().enumerate() {
        if cell.nodes.len() != dim + 1 || cell.nodes.iter().any(|&node| node >= mesh.nodes.len()) {
            return Err("Transient simplex cell has invalid node connectivity.".into());
        }
        for point_index in 0..sample_supports {
            let locals = discretization.local_dofs(plan, cell, cell_index, point_index);
            let mut element = Vec::new();
            for (field, local) in locals.iter().enumerate() {
                element.extend(layout.global_dofs(field, local)?);
            }
            elements.push(element);
        }
    }
    workspace.prepare(plan, layout, &elements)?;
    let mut load = if sources.is_empty() {
        None
    } else {
        Some(TransientOperators {
            derivatives: vec![],
            operator: vec![],
            load: vec![C::default(); layout.dimension],
            essential: vec![],
            essential_rates: vec![],
        })
    };
    for (cell_index, cell) in mesh.cells.iter().enumerate() {
        let (measure, gradients) = simplex_geometry(mesh, cell)?;
        for (point_index, (bary, normalized_weight)) in discretization.points.iter().enumerate() {
            let mut point = [0.; 3];
            for (i, &node) in cell.nodes.iter().enumerate() {
                for axis in 0..3 {
                    point[axis] += bary[i] * mesh.nodes[node][axis];
                }
            }
            let bases = discretization.basis_samples(plan, bary, &gradients)?;
            let basis_views: Vec<_> = bases.iter().zip(&plan.fields).map(|(basis, field)| {
                basis.as_ref().map_or_else(|| quadrature_point_basis(field.components), NodalP1Samples::samples)
            }).collect();
            let locals = discretization.local_dofs(plan, cell, cell_index, point_index);
            let location = SampleLocation {
                cell: cell_index,
                material_tag: cell.tag,
                point,
                time,
            };
            let factor = discretization.integration_measure.map_or(1., |measure| measure.factor(point));
            let weight = measure * normalized_weight * factor;
            if !weight.is_finite() {
                return Err("Simplex volume integration weight is non-finite.".into());
            }
            let coefficients = coefficient(location)?;
            plan.assemble_quadrature(
                layout,
                workspace,
                &basis_views,
                &locals,
                weight,
                &coefficients,
            )?;
            if let Some(accumulator) = load.as_mut() {
                plan.assemble_sources(
                    layout,
                    &basis_views,
                    &locals,
                    location,
                    weight,
                    sources,
                    &mut source_value,
                    accumulator,
                )?;
            }
        }
    }
    let mut result = workspace.rows()?;
    if let Some(accumulator) = load {
        result.load = accumulator.load;
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::weak_form::VolumeLoadPlan;
    use serde_json::json;

    #[test]
    fn harmonic_mixed_p1_recovers_coupled_complex_affine_fields_on_an_axis_triangle() {
        let plan = TransientPlan::from_json(&json!({
            "format": "fullmeta-transient-form/1", "dimension": 2,
            "fields": [{"id": "a", "components": 1}, {"id": "b", "components": 1}],
            "terms": [
                {"testField": "a", "trialField": "a", "test": "value", "trial": "value",
                    "coefficient": "one", "timeDerivative": "state"},
                {"testField": "b", "trialField": "b", "test": "value", "trial": "value",
                    "coefficient": "one", "timeDerivative": "conservedProduct"},
                {"testField": "a", "trialField": "b", "test": "value", "trial": "gradient",
                    "coefficient": "radialGradient", "timeDerivative": "none"},
                {"testField": "a", "trialField": "b", "test": "value", "trial": "value",
                    "coefficient": "inverseRadius", "timeDerivative": "none"},
                {"testField": "b", "trialField": "a", "test": "value", "trial": "gradient",
                    "coefficient": "axialGradient", "timeDerivative": "none"},
                {"testField": "b", "trialField": "a", "test": "value", "trial": "value",
                    "coefficient": "two", "timeDerivative": "none"},
            ],
        })).unwrap();
        let load_form = VolumeLoadPlan::from_json(&json!({"dimension": 2, "fieldComponents": 1, "test": "value"})).unwrap();
        let sources = [
            TransientSource { id: "a", field: 0, form: &load_form },
            TransientSource { id: "b", field: 1, form: &load_form },
        ];
        let nodes = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.]];
        let cells = [NodalCell { nodes: vec![0, 1, 2], tag: 1 }];
        let mesh = NodalMesh { dimension: 2, nodes: &nodes, cells: &cells };
        let measure = IntegrationMeasure::from_policy(&json!({"integrationMeasure": {"radiusCoordinate": "y"}})).unwrap();
        let omega = 11.;
        let a = |x, r| C { re: 1. + 2. * x, im: 3. + r };
        let b = |r| C { re: r, im: 2. * r };
        let run = |mesh: &NodalMesh<'_>, omega| assemble_harmonic_nodal_p1(
            &plan, mesh, omega, "standard", measure,
            &mut TransientAssemblyWorkspace::default(),
            |location| {
                let r = location.point[1];
                assert!(r > 0., "The inverse radius is sampled inside the triangle.");
                let scalar = |re| SampledCoefficient::Scalar(C { re, im: 0. });
                let gradient = |values| SampledCoefficient::Tensor { rows: 1, columns: 2, values };
                Ok(HashMap::from([
                    ("one".into(), scalar(1.)),
                    ("two".into(), scalar(2.)),
                    ("inverseRadius".into(), scalar(1. / r)),
                    ("radialGradient".into(), gradient(vec![C::default(), C { re: 1., im: 2. }])),
                    ("axialGradient".into(), gradient(vec![C { re: 3., im: -1. }, C::default()])),
                ]))
            },
            &sources,
            |id, location| {
                let [x, r, _] = location.point;
                let a = a(x, r);
                let b = b(r);
                // The manufactured load evaluates the strong equations analytically.
                let value = match id {
                    "a" => C { re: -omega * a.im - 2., im: omega * a.re + 6. },
                    "b" => C { re: -omega * b.im + 6. + 2. * a.re, im: omega * b.re - 2. + 2. * a.im },
                    _ => unreachable!(),
                };
                Ok(vec![value])
            },
        );
        let system = run(&mesh, omega).unwrap();
        assert_eq!(system.layout.dimension, 6);
        let first_dofs = system.layout.global_dofs(0, &[0, 1, 2]).unwrap();
        let first_load = first_dofs.iter().map(|&i| system.load[i]).fold(C::default(), c_add);
        let tau = std::f64::consts::TAU;
        // Unit reference triangle moments: ∫r = 1/6, ∫xr = 1/24, ∫r² = 1/12.
        assert!((first_load.re - tau * (-omega * 7. / 12. - 1. / 3.)).abs() < 1e-12);
        assert!((first_load.im - tau * (omega / 4. + 1.)).abs() < 1e-12);

        let exact = nodes.iter().map(|[x, r, _]| a(*x, *r))
            .chain(nodes.iter().map(|[_, r, _]| b(*r))).collect::<Vec<_>>();
        let re = system.load.iter().map(|value| value.re).collect::<Vec<_>>();
        let im = system.load.iter().map(|value| value.im).collect::<Vec<_>>();
        let (actual_re, actual_im, _) = crate::solver_common::solve_linear_system(
            &system.operator, &re, &im, 1e-12, "faer", "default", 1, &mut crate::SolverCache::default(),
        ).unwrap();
        for ((actual_re, actual_im), expected) in actual_re.into_iter().zip(actual_im).zip(exact) {
            assert!((actual_re - expected.re).abs() < 1e-11);
            assert!((actual_im - expected.im).abs() < 1e-11);
        }
        assert!(run(&mesh, 0.).err().unwrap().contains("positive angular frequency"));
        let negative_nodes = [[0., 0., 0.], [1., 0., 0.], [0., -1., 0.]];
        let invalid = NodalMesh { dimension: 2, nodes: &negative_nodes, cells: &cells };
        assert!(run(&invalid, omega).err().unwrap().contains("nonnegative radius"));
    }

    #[test]
    fn quadrature_local_auxiliary_reduces_to_the_unprojected_nodal_gradient() {
        let plan = TransientPlan::from_json(&json!({
            "format": "fullmeta-transient-form/1", "dimension": 2,
            "fields": [{"id": "u", "components": 1}, {"id": "w", "components": 2}],
            "terms": [
                {"testField": "u", "trialField": "u", "test": "value", "trial": "value",
                    "coefficient": "one", "timeDerivative": "state"},
                {"testField": "w", "trialField": "w", "test": "value", "trial": "value",
                    "coefficient": "capacity", "timeDerivative": "state"},
                {"testField": "w", "trialField": "w", "test": "value", "trial": "value",
                    "coefficient": "damping", "timeDerivative": "none"},
                {"testField": "w", "trialField": "u", "test": "value", "trial": "gradient",
                    "coefficient": "one", "timeDerivative": "none"},
                {"testField": "u", "trialField": "w", "test": "gradient", "trial": "value",
                    "coefficient": "negative", "timeDerivative": "none"},
            ],
        })).unwrap();
        let nodes = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [1., 1., 0.]];
        let cells = [
            NodalCell {nodes: vec![0, 1, 2], tag: 1},
            NodalCell {nodes: vec![1, 3, 2], tag: 2},
        ];
        let mesh = NodalMesh {dimension: 2, nodes: &nodes, cells: &cells};
        let spaces = vec![SimplexFieldSpace::NodalP1, SimplexFieldSpace::QuadraturePoint];
        let discretization = SimplexDiscretization::new(&plan, "standard", spaces).unwrap();
        let layout = discretization.state_layout(&plan, &mesh).unwrap();
        let points = crate::quadrature::triangle("standard").unwrap();
        let primary = nodes.len();
        assert_eq!(layout.dimension, primary + 2 * cells.len() * points.len());
        let one = C {re: 1., im: 0.};
        let phase = C {re: 0., im: 1.};
        let (representatives, weights, reduced) =
            discretization.constraint_map(&plan, &layout, &[0, 0, 1, 1], &[one, phase, one, phase], 2).unwrap();
        assert_eq!(reduced, layout.dimension - 2);
        assert_eq!(&representatives[..primary], &[0, 0, 1, 1]);
        assert_eq!(&weights[..primary], &[one, phase, one, phase]);
        assert_eq!(representatives[primary..], (2..reduced).collect::<Vec<_>>());
        assert!(weights[primary..].iter().all(|weight| *weight == one));
        let cap = |x: f64| 1. + x * x;
        let damp = |y: f64| 2. + y * y;
        let coefficients = |location: SampleLocation| {
            Ok(HashMap::from([
                ("one".into(), SampledCoefficient::Scalar(C {re: 1., im: 0.})),
                ("negative".into(), SampledCoefficient::Scalar(C {re: -1., im: 0.})),
                ("capacity".into(), SampledCoefficient::Scalar(C {re: cap(location.point[0]), im: 0.})),
                ("damping".into(), SampledCoefficient::Scalar(C {re: damp(location.point[1]), im: 0.})),
            ]))
        };
        let operators = assemble_simplex_p1(
            &plan, &layout, &mesh, 0., &discretization, &mut TransientAssemblyWorkspace::default(),
            coefficients, &[], |_, _| unreachable!(),
        ).unwrap();
        let entry = |matrix: &crate::transient_step::SparseMatrix, row: usize, column: usize| {
            matrix[row].get(&column).copied().unwrap_or_default().re
        };
        let rate = 1.7;
        let mass_diag = |index| operators.derivatives.iter()
            .map(|(_, mass)| entry(mass, index, index)).sum::<f64>();
        for row in primary..layout.dimension {
            for column in primary..layout.dimension {
                if row != column {
                    assert_eq!(entry(&operators.operator, row, column), 0.);
                    assert!(operators.derivatives.iter().all(|(_, mass)| entry(mass, row, column) == 0.));
                }
            }
        }
        let gradients: [[[f64; 2]; 3]; 2] = [
            [[-1., -1.], [1., 0.], [0., 1.]],
            [[0., -1.], [1., 1.], [-1., 0.]],
        ];
        let mut expected = [[0.; 4]; 4];
        for (cell, cell_gradients) in cells.iter().zip(gradients) {
            for q in &points {
                let x = (0..3).map(|node| q[node] * nodes[cell.nodes[node]][0]).sum::<f64>();
                let y = (0..3).map(|node| q[node] * nodes[cell.nodes[node]][1]).sum::<f64>();
                let coefficient = 0.5 * q[3] / (damp(y) + rate * cap(x));
                for (i, gi) in cell_gradients.iter().enumerate() {
                    for (j, gj) in cell_gradients.iter().enumerate() {
                        expected[cell.nodes[i]][cell.nodes[j]] += coefficient * (gi[0] * gj[0] + gi[1] * gj[1]);
                    }
                }
            }
        }
        for (i, row) in expected.iter().enumerate() {
            for (j, &direct) in row.iter().enumerate() {
                let eliminated = (primary..layout.dimension).map(|local| {
                    let spatial = entry(&operators.operator, local, local);
                    let test = entry(&operators.operator, i, local);
                    let trial = entry(&operators.operator, local, j);
                    -test * trial / (spatial + rate * mass_diag(local))
                }).sum::<f64>();
                assert!((eliminated - direct).abs() < 1e-14, "entry [{i}, {j}]");
            }
        }
        let mut state = vec![C::default(); layout.dimension];
        for (cell, values) in state[primary..].chunks_exact_mut(2 * points.len()).enumerate() {
            let first = 1. + 2. * cell as f64;
            for value in values.chunks_exact_mut(2) {
                value[0] = C { re: first, im: first + 1. };
                value[1] = C { re: 2. * first, im: 0. };
            }
        }
        let projected = discretization.mode_components(&plan, &layout, &mesh, &state, 1).unwrap();
        for (node, expected) in [1., 2., 2., 3.].into_iter().enumerate() {
            assert!((projected[0][node].re - expected).abs() < 1e-14);
            assert!((projected[0][node].im - expected - 1.).abs() < 1e-14);
            assert!((projected[1][node].re - 2. * expected).abs() < 1e-14);
        }
    }

    #[test]
    fn result_interpolation_uses_entity_weights_and_declared_components() {
        let plan=TransientPlan::from_json(&json!({"format":"fullmeta-transient-form/1","dimension":2,
            "fields":[{"id":"scalar","components":1},{"id":"vector","components":2}],
            "terms":[{"testField":"scalar","trialField":"scalar","test":"value","trial":"value","coefficient":"one","timeDerivative":"state"},
                     {"testField":"vector","trialField":"vector","test":"value","trial":"value","coefficient":"one","timeDerivative":"state"}]})).unwrap();
        let nodes=[[0.,0.,0.],[1.,0.,0.],[0.,1.,0.]];
        let cells=[NodalCell{nodes:vec![0,1,2],tag:1}];
        let mesh=NodalMesh{dimension:2,nodes:&nodes,cells:&cells};
        let layout=StateLayout::new(&plan,&[3,6]).unwrap();
        let state=[1.,2.,4.,10.,20.,30.,40.,50.,60.].map(|re|C{re,im:2.*re});
        let value=nodal_field_at_weights(&plan,&layout,&mesh,&state,1,&[1,2],&[0.25,0.75]).unwrap();
        assert_eq!(value[0].re,45.);assert_eq!(value[1].re,55.);assert_eq!(value[0].im,90.);
        let scalar=nodal_field_at_weights(&plan,&layout,&mesh,&state,0,&[0,1,2],&[0.2,0.3,0.5]).unwrap();
        assert!((scalar[0].re-2.8).abs()<1e-12);
        assert!(nodal_field_at_weights(&plan,&layout,&mesh,&state,0,&[0,1],&[0.2,0.2]).is_err());
        assert!(nodal_field_at_weights(&plan,&layout,&mesh,&state,0,&[0,3],&[0.5,0.5]).is_err());
    }
    #[test]
    fn mixed_nodal_constraint_map_uses_declared_components() {
        let package: serde_json::Value =
            serde_json::from_str(include_str!("scenarios/acoustic2d.json")).unwrap();
        let plan = TransientPlan::from_json(&package["transientForms"]["pressure"]).unwrap();
        let layout = StateLayout::new(&plan, &[3, 6]).unwrap();
        let unit = C { re: 1., im: 0. };
        let (map, weights, count) =
            nodal_constraint_map(&plan, &layout, &[0, 1, 0], &[unit; 3], 2).unwrap();
        assert_eq!(map, vec![0, 1, 0, 2, 3, 4, 5, 2, 3]);
        assert_eq!(weights.len(), layout.dimension);
        assert_eq!(count, 6);
    }
    #[test]
    fn scalar_triangle_samples_spatial_and_temporal_coefficients_in_sparse_pattern() {
        let plan=TransientPlan::from_json(&json!({"format":"fullmeta-transient-form/1","dimension":2,
            "fields":[{"id":"u","components":1}],"terms":[{"testField":"u","trialField":"u",
                "test":"value","trial":"value","coefficient":"c","timeDerivative":"conservedProduct"}]})).unwrap();
        let layout = StateLayout::new(&plan, &[3]).unwrap();
        let nodes = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.]];
        let cells = [NodalCell {
            nodes: vec![0, 1, 2],
            tag: 7,
        }];
        let mesh = NodalMesh {
            dimension: 2,
            nodes: &nodes,
            cells: &cells,
        };
        let mut workspace = TransientAssemblyWorkspace::default();
        let mut sample = |location: SampleLocation| {
            let SampleLocation {
                cell,
                material_tag: tag,
                point,
                time,
            } = location;
            assert_eq!((cell, tag), (0, 7));
            Ok(HashMap::from([(
                "c".into(),
                SampledCoefficient::Scalar(C {
                    re: 1. + point[0] + time,
                    im: 0.,
                }),
            )]))
        };
        let a = assemble_nodal_p1(
            &plan,
            &layout,
            &mesh,
            0.,
            "standard",
            &mut workspace,
            &mut sample,
            &[],
            |_, _| unreachable!(),
        )
        .unwrap();
        let b = assemble_nodal_p1(
            &plan,
            &layout,
            &mesh,
            1.,
            "standard",
            &mut workspace,
            &mut sample,
            &[],
            |_, _| unreachable!(),
        )
        .unwrap();
        let total = |operator: &TransientOperators| {
            operator.derivatives[0]
                .1
                .iter()
                .flat_map(|r| r.values())
                .map(|v| v.re)
                .sum::<f64>()
        };
        assert!((total(&a) - 2. / 3.).abs() < 1e-12);
        assert!((total(&b) - 7. / 6.).abs() < 1e-12);
        let form =
            VolumeLoadPlan::from_json(&json!({"dimension":2,"fieldComponents":1,"test":"value"}))
                .unwrap();
        let sources = [TransientSource {
            id: "source",
            field: 0,
            form: &form,
        }];
        let loaded = assemble_nodal_p1(
            &plan,
            &layout,
            &mesh,
            1.,
            "standard",
            &mut workspace,
            &mut sample,
            &sources,
            |name, location: SampleLocation| {
                let SampleLocation {
                    material_tag: tag,
                    point,
                    time,
                    ..
                } = location;
                assert_eq!((name, tag), ("source", 7));
                Ok(vec![C {
                    re: 1. + point[0] + time,
                    im: 0.,
                }])
            },
        )
        .unwrap();
        assert!((loaded.load.iter().map(|v| v.re).sum::<f64>() - 7. / 6.).abs() < 1e-12);
    }

    #[test]
    fn tetrahedron_p1_assembles_volume_without_dense_global_storage() {
        let plan =
            TransientPlan::from_json(&json!({"format":"fullmeta-transient-form/1","dimension":3,
            "fields":[{"id":"u","components":1}],"terms":[{"testField":"u","trialField":"u",
                "test":"value","trial":"value","coefficient":"c","timeDerivative":"state"}]}))
            .unwrap();
        let layout = StateLayout::new(&plan, &[4]).unwrap();
        let nodes = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [0., 0., 1.]];
        let cells = [NodalCell {
            nodes: vec![0, 1, 2, 3],
            tag: 1,
        }];
        let mesh = NodalMesh {
            dimension: 3,
            nodes: &nodes,
            cells: &cells,
        };
        let mut workspace = TransientAssemblyWorkspace::default();
        let result = assemble_nodal_p1(
            &plan,
            &layout,
            &mesh,
            0.,
            "standard",
            &mut workspace,
            |_| {
                Ok(HashMap::from([(
                    "c".into(),
                    SampledCoefficient::Scalar(C { re: 1., im: 0. }),
                )]))
            },
            &[],
            |_, _| unreachable!(),
        )
        .unwrap();
        let total = result.derivatives[0]
            .1
            .iter()
            .flat_map(|row| row.values())
            .map(|v| v.re)
            .sum::<f64>();
        assert!((total - 1. / 6.).abs() < 1e-12);
    }

    #[test]
    fn vector_triangle_tensor_form_matches_existing_generic_kernel() {
        use crate::weak_form::{Coefficient, FormPlan};
        let plan=TransientPlan::from_json(&json!({"format":"fullmeta-transient-form/1","dimension":2,
            "fields":[{"id":"u","components":2}],"terms":[{"testField":"u","trialField":"u",
                "test":"symmetricGradient","trial":"symmetricGradient","coefficient":"C","timeDerivative":"none"}]})).unwrap();
        let layout = StateLayout::new(&plan, &[6]).unwrap();
        let nodes = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.]];
        let cells = [NodalCell {
            nodes: vec![0, 1, 2],
            tag: 1,
        }];
        let mesh = NodalMesh {
            dimension: 2,
            nodes: &nodes,
            cells: &cells,
        };
        let mut tensor = vec![C::default(); 16];
        for i in 0..4 {
            tensor[4 * i + i] = C { re: 1., im: 0. };
        }
        let mut workspace = TransientAssemblyWorkspace::default();
        let assembled = assemble_nodal_p1(
            &plan,
            &layout,
            &mesh,
            0.,
            "standard",
            &mut workspace,
            |_| {
                Ok(HashMap::from([(
                    "C".into(),
                    SampledCoefficient::Tensor {
                        rows: 4,
                        columns: 4,
                        values: tensor.clone(),
                    },
                )]))
            },
            &[],
            |_, _| unreachable!(),
        )
        .unwrap();
        let reference = FormPlan::from_json(&json!({"dimension":2,"fieldComponents":2,
            "terms":[{"test":"symmetricGradient","trial":"symmetricGradient","coefficient":"C"}]}))
        .unwrap();
        let coefficients = HashMap::from([(
            "C".to_string(),
            Coefficient::Matrix {
                rows: 4,
                columns: 4,
                values: &tensor,
            },
        )]);
        let mut rows = vec![std::collections::BTreeMap::new(); 6];
        for q in crate::quadrature::triangle("standard").unwrap() {
            crate::vector_form::add_declared_p1_quadrature(
                &reference,
                &mut rows,
                [0, 1, 2],
                [[-1., -1.], [1., 0.], [0., 1.]],
                [q[0], q[1], q[2]],
                0.5 * q[3],
                &coefficients,
            )
            .unwrap();
        }
        for i in 0..6 {
            for j in 0..6 {
                assert!((assembled.operator[i][&j].re - rows[i][&j].re).abs() < 1e-12);
            }
        }
    }

    #[test]
    fn enabled_em2d_form_matches_uniform_conductive_decay() {
        use crate::transient_plan::TransientCoefficients;
        use crate::transient_step::{LinearOptions, integrate_backward_euler};
        let package: serde_json::Value =
            serde_json::from_str(include_str!("scenarios/em2d.json")).unwrap();
        let declaration = &package["transientForms"]["Ez"];
        let plan = TransientPlan::from_json(declaration).unwrap();
        let coefficients =
            TransientCoefficients::from_json(&plan, &declaration["coefficients"]).unwrap();
        let layout = StateLayout::new(&plan, &[3, 6]).unwrap();
        let nodes = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.]];
        let cells = [NodalCell {
            nodes: vec![0, 1, 2],
            tag: 1,
        }];
        let mesh = NodalMesh {
            dimension: 2,
            nodes: &nodes,
            cells: &cells,
        };
        let mut workspace = TransientAssemblyWorkspace::default();
        let inputs = HashMap::from([
            (
                "eps_r".into(),
                C {
                    re: 1. / 8.8541878128e-12,
                    im: 0.,
                },
            ),
            (
                "mu_r".into(),
                C {
                    re: 1. / 1.25663706212e-6,
                    im: 0.,
                },
            ),
            ("sigma".into(), C { re: 1., im: 0. }),
        ]);
        let mut initial = vec![C { re: 0., im: 0. }; 9];
        for value in &mut initial[..3] {
            value.re = 1.;
        }
        let options = LinearOptions {
            tolerance: 1e-10,
            backend: "faer",
            ordering: "amd",
            threads: 1,
        };
        let result = integrate_backward_euler(
            0.,
            1.,
            0.25,
            10,
            &initial,
            &[1.],
            &options,
            &mut crate::solver_common::SolverCache::default(),
            |time| {
                assemble_nodal_p1(
                    &plan,
                    &layout,
                    &mesh,
                    time,
                    "standard",
                    &mut workspace,
                    |_| coefficients.evaluate(&inputs),
                    &[],
                    |_, _| unreachable!(),
                )
            },
            |_, _, _| Ok(()),
        )
        .unwrap();
        let expected = 1.0_f64 / 1.25_f64.powi(4);
        for value in &result[..3] {
            assert!((value.re - expected).abs() < 1e-9);
        }
        for value in &result[3..] {
            assert!(value.re.abs() < 1e-9);
        }
    }

    #[test]
    fn acoustic_forms_drive_uniform_pressure_with_time_varying_material() {
        use crate::transient_plan::TransientCoefficients;
        use crate::transient_step::{LinearOptions, integrate_backward_euler};
        let files = [
            include_str!("scenarios/acoustic2d.json"),
            include_str!("scenarios/acoustic3d.json"),
        ];
        for (index, text) in files.iter().enumerate() {
            let dim = index + 2;
            let package: serde_json::Value = serde_json::from_str(text).unwrap();
            let declaration = &package["transientForms"]["pressure"];
            let source_declaration = declaration.get("domainSources").and_then(serde_json::Value::as_array)
                .and_then(|routes| routes.iter().find(|route| route["featureType"] == "domainSource"))
                .unwrap_or(&declaration["domainSource"]);
            let plan = TransientPlan::from_json(declaration).unwrap();
            let coefficients =
                TransientCoefficients::from_json(&plan, &declaration["coefficients"]).unwrap();
            let nodes = if dim == 2 {
                vec![[0., 0., 0.], [1., 0., 0.], [0., 1., 0.]]
            } else {
                vec![[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [0., 0., 1.]]
            };
            let cells = [NodalCell {
                nodes: (0..nodes.len()).collect(),
                tag: 1,
            }];
            let mesh = NodalMesh {
                dimension: dim,
                nodes: &nodes,
                cells: &cells,
            };
            let layout = StateLayout::new(&plan, &[nodes.len(), nodes.len() * dim]).unwrap();
            let source_plan = crate::domain_source::DomainSourcePlan::from_json(
                source_declaration,
                dim,
                1,
            )
            .unwrap();
            let row = json!({"id":"source","values":[{"expression":"1","unit":"Hz"}]});
            let sources_bound = source_plan
                .bind(&[crate::model_bindings::BoundSelection {
                    tag: 1,
                    selection_id: "domain",
                    row: &row,
                }])
                .unwrap();
            let sources = [TransientSource {
                id: "injection",
                field: 0,
                form: &source_plan.form,
            }];
            let options = LinearOptions {
                tolerance: 1e-10,
                backend: "faer",
                ordering: "amd",
                threads: 1,
            };
            let mut workspace = TransientAssemblyWorkspace::default();
            let result = integrate_backward_euler(
                0.,
                1.,
                0.25,
                10,
                &vec![C::default(); layout.dimension],
                &[1.],
                &options,
                &mut crate::solver_common::SolverCache::default(),
                |time| {
                    assemble_nodal_p1(
                        &plan,
                        &layout,
                        &mesh,
                        time,
                        "standard",
                        &mut workspace,
                        |location| {
                            coefficients.evaluate(&HashMap::from([
                                (
                                    "rho".into(),
                                    C {
                                        re: 1. + location.time,
                                        im: 0.,
                                    },
                                ),
                                ("c".into(), C { re: 1., im: 0. }),
                            ]))
                        },
                        &sources,
                        |_, location| {
                            crate::domain_source::sample_load_at_time(
                                &source_plan,
                                &sources_bound,
                                location.material_tag,
                                location.point,
                                &HashMap::new(),
                                location.time,
                                &HashMap::new(),
                            )
                        },
                    )
                },
                |_, _, _| Ok(()),
            )
            .unwrap();
            for value in &result[..nodes.len()] {
                assert!((value.re - 2.).abs() < 1e-9);
            }
            for value in &result[nodes.len()..] {
                assert!(value.re.abs() < 1e-9);
            }
        }
    }

    #[test]
    fn elastic_forms_drive_uniform_acceleration_with_variable_density() {
        use crate::transient_plan::TransientCoefficients;
        use crate::transient_step::{LinearOptions, integrate_backward_euler};
        let cases = [
            (include_str!("scenarios/elastic2d.json"), "planeStress", 2),
            (include_str!("scenarios/elastic2d.json"), "planeStrain", 2),
            (include_str!("scenarios/elastic3d.json"), "displacement", 3),
        ];
        for (text, formulation, dim) in cases {
            let package: serde_json::Value = serde_json::from_str(text).unwrap();
            let declaration = &package["transientForms"][formulation];
            let source_declaration = declaration.get("domainSources").and_then(serde_json::Value::as_array)
                .and_then(|routes| routes.iter().find(|route| route["featureType"] == "domainSource"))
                .unwrap_or(&declaration["domainSource"]);
            let plan = TransientPlan::from_json(declaration).unwrap();
            let coefficients =
                TransientCoefficients::from_json(&plan, &declaration["coefficients"]).unwrap();
            let nodes = if dim == 2 {
                vec![[0., 0., 0.], [1., 0., 0.], [0., 1., 0.]]
            } else {
                vec![[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [0., 0., 1.]]
            };
            let cells = [NodalCell {
                nodes: (0..nodes.len()).collect(),
                tag: 1,
            }];
            let mesh = NodalMesh {
                dimension: dim,
                nodes: &nodes,
                cells: &cells,
            };
            let field_dofs = nodes.len() * dim;
            let layout = StateLayout::new(&plan, &[field_dofs, field_dofs]).unwrap();
            let source_plan = crate::domain_source::DomainSourcePlan::from_json(
                source_declaration,
                dim,
                dim,
            )
            .unwrap();
            let values: Vec<_> = (0..dim)
                .map(|i| json!({"expression":if i==0 {"1"} else {"0"},"unit":"N/m^3"}))
                .collect();
            let row = json!({"id":"body-force","values":values});
            let bound = source_plan
                .bind(&[crate::model_bindings::BoundSelection {
                    tag: 1,
                    selection_id: "domain",
                    row: &row,
                }])
                .unwrap();
            let sources = [TransientSource {
                id: "force",
                field: 1,
                form: &source_plan.form,
            }];
            let options = LinearOptions {
                tolerance: 1e-10,
                backend: "faer",
                ordering: "amd",
                threads: 1,
            };
            let mut workspace = TransientAssemblyWorkspace::default();
            let result = integrate_backward_euler(
                0.,
                1.,
                0.25,
                10,
                &vec![C::default(); layout.dimension],
                &[1.],
                &options,
                &mut crate::solver_common::SolverCache::default(),
                |time| {
                    assemble_nodal_p1(
                        &plan,
                        &layout,
                        &mesh,
                        time,
                        "standard",
                        &mut workspace,
                        |location| {
                            coefficients.evaluate(&HashMap::from([
                                (
                                    "rho".into(),
                                    C {
                                        re: 1. + location.time,
                                        im: 0.,
                                    },
                                ),
                                ("young".into(), C { re: 1., im: 0. }),
                                ("nu".into(), C { re: 0.25, im: 0. }),
                            ]))
                        },
                        &sources,
                        |_, location| {
                            crate::domain_source::sample_load_at_time(
                                &source_plan,
                                &bound,
                                location.material_tag,
                                location.point,
                                &HashMap::new(),
                                location.time,
                                &HashMap::new(),
                            )
                        },
                    )
                },
                |_, _, _| Ok(()),
            )
            .unwrap();
            let expected_u = 0.25 * (0.2 + 1. / 3. + 3. / 7. + 0.5);
            for node in 0..nodes.len() {
                for component in 0..dim {
                    let expected = if component == 0 { expected_u } else { 0. };
                    assert!((result[node * dim + component].re - expected).abs() < 1e-9);
                    let expected_v = if component == 0 { 0.5 } else { 0. };
                    assert!(
                        (result[field_dofs + node * dim + component].re - expected_v).abs() < 1e-9
                    );
                }
            }
        }
    }
}

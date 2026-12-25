# FEM task guide

## Experimental iterative solver

See [linear system observations and checked corrections](linear-observation.md)
for the opt-in solver interface and paired zero-start GMRES benchmark.

For a stationary 2D thermal Study, choose **Solver options → backend → gmres**
to run single-threaded restarted GMRES with a zero starting field. Rivrs remains
the default. GMRES uses a restart length of 40, a 2,000 iteration cap, no
preconditioner and the Study's residual criterion. It reports failure if the
recomputed residual fails the tolerance. For difficult systems, select a
direct solver. The separate **Compute → Surrogate** benchmark supplies learned
initial fields on its own fixed mesh.

This is the public documentation entry for people and agents creating FEM task model JSONs. It is the Help guide for a model interpreted by [fem.schema.json](../fem.schema.json). The public format and guides work independently of the method's builder specification.

The registered FEM package declares eight standard Physics profiles, their Model 2
fields, Settings, validation and native operation routes. A separate experimental
finite-strain solid profile is also available for the current research example.
This guide describes
the current public model format and implemented interfaces. A declared feature
is not by itself evidence that every formulation, backend or numerical case has
passed acceptance; see the live [acceptance monitor](../implementation/acceptance-monitor.html)
for candidate-specific progress and remaining checks.

The package is registered in the launcher, and the Method Editor can create
and open profile starters. Current acceptance work exercises the registered
UI and native routes across all eight profiles. The Study strip reports
progress, counts, frequencies and stages; checked field, plot and table results
are resolved through the declared result routes. Some required matrix,
formulation, numerical, compatibility and recovery checks remain open, so the
monitor—not a feature declaration or an isolated successful run—is the status
source for acceptance.

## Physics profiles and runtime

The method currently registers these profiles:

| Profile ID | Physics | Formulations | Study type |
| --- | --- | --- | --- |
| `acoustic-2d` | [2D pressure acoustics](../fem-rust/docs/notes_acoustic2d.md) | `pressure` | Harmonic, Eigenfrequency, Propagation Mode, Transient |
| `acoustic-3d` | [3D pressure acoustics](../fem-rust/docs/notes_acoustic3d.md) | `pressure` | Harmonic, Eigenfrequency, Transient |
| `em-2d` | [2D electromagnetics](../fem-rust/docs/notes_em2d.md) | `Ez`, `Hz`, `Full` | Harmonic, Eigenfrequency, Propagation Mode, Transient |
| `em-3d` | [3D electromagnetics](../fem-rust/docs/notes_em3d.md) | `electric` | Harmonic, Eigenfrequency, Transient |
| `elastic-2d` | [2D elasticity](../fem-rust/docs/notes_elastic2d.md) | `planeStress`, `planeStrain` | Harmonic, Eigenfrequency, Propagation Mode, Transient |
| `elastic-3d` | [3D elasticity](../fem-rust/docs/notes_elastic3d.md) | `displacement` | Harmonic, Eigenfrequency, Transient |
| `thermal-2d` | [2D heat conduction](../fem-rust/docs/notes_thermal2d.md) | `T` | Stationary, Eigenfrequency, Transient |
| `thermal-3d` | [3D heat conduction](../fem-rust/docs/therm3d.md) | `T` | Stationary, Eigenfrequency, Transient |

### Experimental finite-strain solid

The `finite-strain-3d` profile is a research extension for stationary 3D
hyperelastic solids with optional rigid-sphere penalty contact. It is not part
of the standard eight-profile acceptance matrix. The current implementation
uses a St Venant–Kirchhoff material law and tetrahedral continuum solids; it
does not implement the manuscript's Belytschko–Tsay shell formulation.
Rigid-sphere contact supports the legacy P1 three-point and P2 seven-point
face rules, plus an explicit shared triangle subdivision policy. See the
[contact face quadrature guide](../fem-rust/docs/contact_face_quadrature.md)
for its equations, saved input versioning, limits and output provenance.

The displacement field supports first-order tetrahedra and opt-in, straight-sided
quadratic tetrahedra. For quadratic displacement, set Study **Element order**
to `2` while keeping Gmsh mesh **Element order** at `1`: the solver creates
shared edge-midpoint displacement nodes on the linear geometry. The result
viewer subdivides each quadratic tetrahedron into eight linear cells, so its
between-node deformed surface is an approximation; node displacements and the
undeformed reference geometry are preserved. See the [quadratic tetrahedral
basis guide](../fem-rust/docs/quadratic-tetra-basis.md) and [finite-strain
kernel guide](../fem-rust/docs/finite-strain-tetra-kernel.md) for equations,
numerical safeguards and remaining limits.

Propagation Mode is available for Acoustic 2D pressure, both full-polarization
EM2D formulations, and the three-component plane-strain-parent Elastic 2D
formulation. It fixes a real operating frequency and solves the complex
longitudinal wavenumber `kz` directly. The Study supports a complex search shift,
mode count, Krylov dimension, and residual tolerance; result fields are
cross-sectional amplitudes with `exp(-i*kz*z)` dependence. The shared
scenario-neutral implementation and its current element, material, and boundary
limits are documented in the [propagation-mode implementation plan](../fem-rust/docs/implement_2d_propagation_mode_study.md).

## Study and formulation guides

For polygon and extruded polygon domain definitions, including validation and
selection equations, see [convex polygon geometry](convex-polygon-geometry.md).

Use these shared guides for the study equations, solver contracts and planned
formulation extensions. The eight profile manuals above describe how each
scenario specializes those shared capabilities.

| Topic | Guide |
| --- | --- |
| Scenario-neutral assembler and JSON contracts | [Assembler implementation plan](../fem-rust/docs/implement_scenario_neutral_assembler.md) |
| Finite-strain rigid-sphere contact face quadrature | [Shared contact face quadrature](../fem-rust/docs/contact_face_quadrature.md) |
| Universal Transient Study equations and material/source contracts | [Transient Study contract](../fem-rust/docs/transient_study_contract.md) · [implementation plan](../fem-rust/docs/implement_universal_transient_study.md) |
| Universal Eigenfrequency Study and temporal-rate pencil | [Eigenfrequency implementation plan](../fem-rust/docs/implement_universal_eigenfrequency_study.md) |
| Fixed-frequency, direct-`kz` Propagation Mode | [Propagation Mode implementation plan](../fem-rust/docs/implement_2d_propagation_mode_study.md) · [longitudinal-wavenumber plan](../fem-rust/docs/implement_2d_longitudinal_wavenumber.md) |
| Coupled EM2D full-polarization formulation | [EM2D full-polarization plan](../fem-rust/docs/implement_em2d_full_polarization.md) |
| Shared Domain Source and Additional Domain Source semantics | [Domain Source implementation plan](../fem-rust/docs/implement_domain_sources.md) |

Thermal 3D uses first-order tetrahedra, material-wise constant isotropic or
symmetric anisotropic conductivity, prescribed temperature or heat flux, optional Domain Sources,
and zero-phase matched periodic conditions for stationary Studies. Spatially
varying conductivity is not supported by the stationary adapter. The
scenario-neutral sparse Transient Study is enabled for all eight scenarios;
its equations and declarations are documented in the
[transient contract](../fem-rust/docs/transient_study_contract.md). The thermal
transient form requires a positive volumetric heat capacity and permits
prescribed material expressions in space and time.

The scenario registry selects `em-3d` as the default for new tasks; an
existing model keeps its stored profile ID. A declared option is not by itself
proof of acceptance for every backend or case.

The editor, mesher and dispatcher compose the scenario contracts with
`fem.schema.json` when they load. Geometry checking, meshing and numerical
solvers use the same `fullmeta-fem` executable; Gmsh remains a separate bundled
third-party tool. Reload the editor and restart native processes after changing
the registry or a scenario contract. See the [FEM Rust guide](../fem-rust/README.md)
and [mesher guide](../fem-rust/src/mesh/GUIDE.md) for the native interfaces.

## Editing and validation

Select **Geometry features** to edit the geometry tolerance and its unit. Expand
the section to reach the individual features; right-click the heading to add a
feature.

The current validation declarations compare selection membership addresses with
omitted entries treated as Outside, preserving the stored rows. They also
check definition-symbol uniqueness and material quantity expressions. Constant
acoustic loss factors must evaluate to zero; wave material expressions using
coordinates or sampled frequency are checked in their declared scope and await
runtime samples for numeric evaluation. These checks do not establish complete
FEM or numerical acceptance.

Study Settings derive formulation and element-order choices from the active
profile and linked Physics. Solver options use the schema's backend-dependent
catalog and shared resolver. Viewing defaults preserves absent optional groups;
editing a solver option makes that group's resolved values explicit. Mesh and
Edges controls retain per-document preferences and are disabled, with a reason,
until checked mesh or field data is available.

Reference fields show named choices while storing IDs. Material assignments
offer their current domain and eligible unassigned domains. Periodic conditions
offer the mesh-enabled pairs; enable that list in Mesh Settings. Saved
unavailable targets remain visible for repair. Material Settings show the
profile's Material properties group, including optional display defaults;
opening it leaves omitted properties absent.

Right-click **PHYSICS** and choose **Add Domain Source** to prescribe a load
within a selected domain. Each source has its own selection and expressions;
multiple sources add where their selections overlap. With no enabled Domain
Source, the domain load is zero. The scenario and formulation determine the
component labels, units, and physical meaning; see the scenario manuals below.
Spatial expressions are sampled at the Study's volume quadrature points.

**Save As** creates a same-folder copy with a fresh Model ID while retaining
the display name and other data. It checks the folder's existing names and IDs;
ordinary Save and the automatic Save before a Study retain the current identity.
Named array rows expose guarded **Delete item**, and geometry rows also expose
**Duplicate item**. A blocked deletion identifies the reference to repair.
Removing a top-level geometry feature clears its declared membership keys while
retaining the address rows. Rename and Delete change the draft before Save.

Sweep controls declare their Start, End and Count roles explicitly. Switching
mixed-unit explicit values to a range preserves endpoint roles and units through
Apply, Save and reopen. Disabled Physics conditions remain selectable with an
inactive appearance; their normal menu offers Enable item. Both paths have
passing focused tests and live editing checks.

Settings use declared type headings and field order: identity and name precede
references and quantities; solver controls follow backend, ordering, threads
and quadrature. This ordering affects presentation only and preserves stored
values, omitted optional groups and supported extensions.

Definition tables now expose the declared units, and Parameters shows resolved
values using the method's expression policy. Symbol edits retarget declared
expressions and Study-backed references while retaining file-backed literal
headers. Expression bindings distinguish parameter, global and pointwise
scopes. Coordinate filters preserve the contextual x/y/z names, and a rename
that would capture a parameter reference with one of those names is rejected.
A declared global `t` keeps its ordinary declaration binding, including inside
integration arguments.

For stationary 2D and 3D thermal Studies, **Definitions** includes global and
pointwise variables. For example, create an integration operator `intDomain`
on a domain selection and define `meanT = intDomain(T)/intDomain(1)` in K.
The completed Study saves each global value in its summary CSV and field
output; a plot is not required. A domain used for integration may differ from
the material selection. Operator names and IDs must not duplicate built-in
function names.

Stationary thermal Studies can also integrate over supported internal material
interfaces, including a selected circle in 2D or an enclosed cylindrical
surface in 3D. The mesher determines the selected interface from the adjacent
CAD domains. An internal-facet integrand must have the same value on both
sides: continuous temperature expressions are suitable, while an expression
whose material or derivative value differs across the interface is rejected.
Side-specific interface traces are not yet exposed. Coordinate-filtered
internal selections that cannot be resolved from the CAD domains produce an
explicit diagnostic. Frequency-domain interface integration is not covered
by this stationary thermal capability.

Check that a global variable's declared unit matches its expression. Current
preflight does not reliably detect all unit mismatches in global expressions.

All configured globals are evaluated by a stationary Study, which does not
provide an implicit transient time or harmonic frequency. Per-Study selection
of global variables is not yet available. The selected-domain binding is shared
by stationary and transient execution; the stationary path has been exercised
end to end in 2D and 3D. Harmonic paths retain their existing material-aligned
domain binding.

In a global-variable plot, each dataset's **Data source** selector can follow
a compatible harmonic or transient Study's latest completed, compatible run,
or use a relative file path. Multiple datasets can be used for comparisons,
including experimental or published CSV data. Use **Add comparison dataset**,
apply the item, then choose the new dataset's Study or file. File-backed sources
remain fixed to the specified path. Apply a new file source before editing its
CSV source units. All datasets share the selected series columns, so a CSV must
contain matching column headers and compatible units. Switching sources may
require selecting columns or variables appropriate to that source; check units
and the plotted data before saving. A field result can optionally bind its **Study** in Settings; without
that setting, existing automatic/session selection behavior is retained.

For a file-backed plot, **CSV source units** edits a JSON map from literal
column headers to source units. The X and series units control display
conversion independently. Invalid map text remains in the draft until repaired.
Optional **Axis bounds** can be enabled and cleared; X bounds start in the
dataset unit. Study Settings also expose optional output configuration, and a
Periodic condition can enable an explicit Floquet phase vector.

For a configured global-variable plot, **Save figure** exports its checked
Plot view to the selected `.svg`, `.png` or `.pdf` filename and reports the
saved path and byte count. Table view uses the same selected samples and units.
After editing a plot's settings, select **Apply item** to refresh its Plot and
Table using the existing Study results; a new Study run is not needed.
Frequencies are stored in Hz. Display labels and frequency axes choose an
engineering unit by magnitude unless an axis unit was explicitly selected.
Earlier GHz-based result files remain readable.

The Windows mesher supports membership references to nested child features and
nonlinear coordinate zero expressions. For a nonlinear filter, the expression
describes the whole intended contour and is evaluated at a point on each
address-selected CAD entity. The mesher's focused checks cover adjacent and
overlapping child regions, nested intersections, and curved coordinate
filters. Complete schema and method acceptance remains open.

The [deformed result view](deformed-result-view.md) explains how a checked
nodal displacement is applied to the displayed mesh, including the scale
factor and the meaning of complex-valued harmonic fields.

## Creating a task model JSON

1. Read the authoritative [FEM Model 2 format](fullmeta-model-2.md). It defines fields, types, quantities, profiles, references, defaults, expression scopes and stored meanings.
2. Select the deployed method definition and its method ID. Add the public FullMeta routing envelope described in that format reference, including `x-fullmeta-schema` relative to your JSON file. Deployment names are separate from the Model 2 payload.
3. Place the document under a suitable task folder. Nested branches and multiple method models in one folder are supported; keep full workspace-relative paths when opening a document.
4. Preserve IDs, references, units, optional-member absence and array order. Keep UI annotations, transient drafts and view/operation state out of model values unless the published format declares them.
5. Use the interpreting method's available validation and operations. A structurally valid document does not by itself establish supported numerical behavior, a valid mesh or a successful solve. Follow the reported paths and diagnostics when repairing input.

Agents authoring task JSON should use this public format and the deployed interpreting schema. Private build documents and historical task examples are not required.

## Public references

- Scenario manuals: [2D electromagnetics](../fem-rust/docs/notes_em2d.md), [3D electromagnetics](../fem-rust/docs/notes_em3d.md), [2D acoustics](../fem-rust/docs/notes_acoustic2d.md), [3D acoustics](../fem-rust/docs/notes_acoustic3d.md), [2D thermal conduction](../fem-rust/docs/notes_thermal2d.md), and [3D thermal conduction](../fem-rust/docs/notes_thermal3d.md). These connect each model's equations, field spaces, material and Physics settings to the implemented solver.
- [FEM Model 2](fullmeta-model-2.md): author and interpret task model JSON.
- [Native mesh artifact](fullmeta-mesh-1.md): interpret the mesh data produced by the native mesher.
- [FEM Rust and scenario interfaces](fem-rust-and-scenario-interfaces.md): understand native commands, scenario contracts and runner integration.
- [Workspace files and layouts](../../../platform/workspace/docs/workspace-files-and-layout.md): open documents, browse task branches, use menus and resize panes.
- [Workspace guide](../../../platform/workspace/docs/README.md): find methods and individual model files.

The method guide must be updated when the method is delivered to describe its actual supported profiles, editing, validation, Study, cancellation, recovery and result workflows. Until then, format availability and the installed schema's capabilities remain distinct.

## Help and editing

Help resolves `docs/README.md` beside the active interpreting schema. A FEM model therefore opens this guide. When editing the FEM schema itself, the active interpreter is Method Editor, so Help opens the [schema-authoring guide](../../../platform/method/docs/README.md).

File Open and import dialogs use the checked in-application workspace picker. View offers Stacked and Columns; Stacked starts with equal Graphics and Settings heights, and the dividers remain resizable. Human controls and available WebMCP commands use the same normal method actions and document state.

## Adjoint sensitivity

For stationary 2D or 3D heat conduction, define a real global variable such as
`Jmean = areaInt(T)/areaInt(1)` with a domain integration operator named
`areaInt`. Use parameters in the isotropic conductivity or volume heat source.
In the stationary study, open **Adjoint sensitivity**, choose the global
objective, and enter independent parameter symbols separated by commas
(e.g. `cond, heat`). Run the study. The summary CSV in the run's output folder
contains `d_Jmean_d_cond`, `d_Jmean_d_heat` and `adjoint_residual`. Each
derivative is the change in the objective per SI unit of its parameter.
Omit the sensitivity group for a forward solve alone.

Use linear triangles or tetrahedra, fixed geometry and mesh, fixed boundary
data and a prescribed temperature on each connected component. Use SI units
and differentiable real expressions. Select 1 to 64 independent parameters.
Periodic reduction, mean constraints, anisotropy and moving boundaries are
outside this implementation. The adjoint differentiates the discretized model
on its current mesh. Run `python3 tests/adjoint_sensitivity.py` on Linux to
compare both dimensions against central differences.

## Map reference mesh

Set reference parameter values in their declared units, for example `wid=1, height=2`. FEM builds the reference mesh and evaluates X, Y and Z as lengths at its vertices. The expressions can use reference coordinates x, y, z, current parameter values and reference values such as ref_wid. Use `x*wid/ref_wid` to scale width about x=0. Keep the other coordinates unchanged for a width-only change. Tags follow the same cells. Check that the map moves the correct interfaces and keeps boundaries separate. The solver reads mapped-0.mesh for the first case. The Gmsh file represents the reference mesh.

Eigenfrequency and propagation-mode runs also save output/modes.csv with zero-based case and mode indices. The oscillation frequency is the absolute imaginary part of the temporal eigenvalue divided by two pi. Decay rate is the negative real part. Propagation modes report real and imaginary wavenumbers in radians per metre.

## Folder-scoped FEM scenarios

Use a local `.applications/fem/fem.schema.json` with a distinct schema
ID and `"x-fullmeta-extends": "fem"`. Follow the runtime package example
in `platform/js/schema/README.md`. The extension may supply an additional
`fem-rust/src/scenarios/registry.json` beside its own scenario contracts.
Only the base registry is mandatory. The browser and native engine read
registries from the base toward the selected folder. A nearer contract
with the same ID replaces that entire scenario. Each registry resolves
its files locally. Keep FEM schema layers self-contained. A new solver
algorithm still needs native implementation.

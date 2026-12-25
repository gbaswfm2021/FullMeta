# FEM requirements

## Target and scope

Build a finite-element method that interprets the public [FEM Model 2 format](../docs/fullmeta-model-2.md), lets users author and preserve its supported values, and executes the declared mesh, Study and result workflows through identified native dependencies. The format is fixed independently of this method implementation.

The requirements include the schema, catalog/package integration, method-owned JavaScript and JSX where needed, validation programs, native registrations, result adapters, user guide and method acceptance. The [architecture](ARCHITECTURE.md) assigns ownership. The [platform profile](PLATFORM.md) selects shared FullMeta interfaces.

## Required capabilities

The [function inventory](contracts/function-inventory.md) assigns stable `UI-*` IDs, including the project-lifecycle subcases. Expand every function across its documented variants, states and interactions; the inventory is an index rather than a substitute for the detailed contracts.

| Capability | Governing requirements |
| --- | --- |
| Author, save and reopen the interpreting schema | `UI-01`; [authoring workflow](contracts/designer-authoring.md) |
| Create, open, save and delete routed tasks | `UI-02`, `UI-02b`, `UI-02c`; [task lifecycle](contracts/create-project-interface-contract.md) |
| Navigate, edit and manage model items | `UI-03`–`UI-06`; [UI](UI.md), [Settings](contracts/settings-control-contract.md), [widgets](contracts/shared-widget-contract.md), [tree actions](contracts/tree-context-menu-contract.md) |
| Validate declarations, values and stage inputs | `UI-07`; all required [`VAL-*` predicates](VALIDATION.md) and named runtime programs |
| Preview geometry and build/restore/clear mesh | `UI-08`, `UI-09`; [runtime](RUNTIME.md), [mesh appearance](contracts/mesh-appearance.md) |
| Prepare, run, Stop and recover a Study | `UI-10`; [runtime](RUNTIME.md), [native integration](contracts/runtime-integration-boundary.md), [solver capability](contracts/solver-capability-contract.md) |
| Resolve, display and export results | `UI-11`; [runtime and results](RUNTIME.md), [graphics acceptance](contracts/graphics-and-results-schema-acceptance.md) |
| Control graphics and preserve view preferences | `UI-12`; [UI](UI.md), [JavaScript/UI contract](contracts/application-ui-javascript-contract.md), all required `GX-*` checks |
| Scope operations and resolve declared dependencies | `UI-13`, `UI-14`; [native integration](contracts/runtime-integration-boundary.md) |

## Supported numerical profiles

Implement the profile/formulation, preparation, backend, element-order and output matrix in the [solver capability contract](contracts/solver-capability-contract.md).

| Profile | Physics formulation | Base Study | Additional Studies | Special study constraints |
| --- | --- | --- | --- | --- |
| `acoustic-2d` | Pressure | Harmonic | Transient, Eigenfrequency, Propagation Mode | Harmonic accepts zero or prescribed `kz`; Propagation Mode solves directly for `kz`. |
| `acoustic-3d` | Pressure | Harmonic | Transient, Eigenfrequency | Tetrahedral 3D formulation; no Propagation Mode declaration. |
| `em-2d` | `Ez`, `Hz`, or `Full` | Harmonic | Transient, Eigenfrequency, Propagation Mode | `Ez`/`Hz` scalar reductions require `kz = 0`; prescribed finite `kz` and Propagation Mode require `Full`. |
| `em-3d` | Electric field | Harmonic | Transient, Eigenfrequency | Nédélec Study orders 1 and 2; 3D tetrahedral mesh order remains 1. |
| `elastic-2d` | Plane stress or plane strain displacement | Harmonic | Transient, Eigenfrequency, Propagation Mode | Finite `kz` and Propagation Mode are declared for plane strain only. |
| `elastic-3d` | Displacement | Harmonic | Transient, Eigenfrequency | Three-component displacement on tetrahedral meshes. |
| `thermal-2d` | Temperature | Stationary | Transient, Eigenfrequency | Positive heat capacity is required by transient and decay-mode studies, not stationary conduction. |
| `thermal-3d` | Temperature | Stationary | Transient, Eigenfrequency | Positive heat capacity is required by transient and decay-mode studies, not stationary conduction. |

The base Study routes are scenario-declared: wave profiles use harmonic preparation
(EM3D uses its configured harmonic request), while thermal profiles use stationary
preparation. Every profile also declares the shared transient and temporal
eigenfrequency routes. Thermal Eigenfrequency represents decay modes; it does not
solve for a harmonic frequency. Propagation Mode is capability-gated and is
declared only for the three 2D cases above. Treat the active scenario JSON as the
source of exact settings, fields, boundary laws, outputs, and supported
formulations for each route.

For both thermal profiles, the target material contract also supports a real,
symmetric, positive-definite conductivity tensor in model coordinates. The 2D
profile exposes xx, xy and yy components; the 3D profile additionally exposes
xz, yz and zz. Existing scalar `thermalConductivity` remains valid: an omitted
diagonal uses that scalar and an omitted off-diagonal is zero. The declared
tensor must be used consistently in stationary, transient and thermal
eigenfrequency operators and, where heat flux is reported, in its recovery.
Validate each entered component and reject tensors that are not positive
definite at the material evaluation points. Existing scalar-only task files
must reopen without migration or changed physical meaning.

A structurally permitted option is not automatically an implemented numerical capability. Preserve the exact experimental-option rules, formulation matching and rejection behavior specified by the format, validation and solver contracts. An unsupported valid input needs an explicit unsupported-capability result; it must not be silently reinterpreted.

Each registered profile supports repeatable Domain Source Physics features for its declared formulations. Domain selections and quantity expressions are task values; the scenario declares their physical interpretation. Enabled overlapping sources add, and an absent source has zero contribution. [Domain Source format](../docs/fullmeta-model-2.md#materials-and-physics)

The experimental `finite-strain-3d` profile also preserves its legacy
rigid-sphere contact inputs while offering a versioned, factorized triangle
face-integration policy shared by P1 and P2 contact. Keep contact quadrature
separate from constitutive volume quadrature, use one fixed policy throughout a
solve, include the complete contact declaration in Study freshness, and record
the resolved rule and subdivision count in output. [Contact contract and
equations](../docs/fullmeta-model-2.md#stationary-finite-strain-sphere-contact)

## Invariants

- Preserve the public data meanings, IDs, quantities, references, optional-member absence, array order and supported unknown extension data described in [DATA_MODEL.md](DATA_MODEL.md).
- Preserve version `/1` contact object absence and its order-dependent P1/P2 defaults. Reject invalid explicit contact integration instead of clamping or silently falling back.
- Keep schema declarations separate from task values and transient view/draft/operation state. Defaults shown for display do not become stored values until the specified edit.
- Human controls and WebMCP invoke the same normal method transactions, including raw draft, availability, revision, Preview/Apply/Save/Validate and source-conflict guards.
- Use the selected schema, model snapshot, document identity and declared runtime context consistently for an operation. Validate required generated artifacts before publishing success.
- Preserve earlier compatible completed results through later failed, cancelled or interrupted runs where the runtime contract requires it.
- Reuse the shared platform interfaces. New FEM widgets and domain orchestration are method-owned; the supplied shared platform and native dependencies retain their identified interfaces.
- Deliver an accurate method guide and verify the shared Help lookup as part of [acceptance](ACCEPTANCE.md).

## Coverage and completion

Retain every required `UI-*`, `VAL-*`, `GX-*`, task, operation and numerical case. Use the [coverage method](contracts/function-contract-coverage-method.md) and [traceability contract](contracts/function-to-schema-and-code-traceability.md) to connect requirements, declarations, code, normal commands and evidence.

Focused cases isolate rules; composite cases cover specified interactions. Method-owned schema and code failures must be repaired. Fixed-dependency blockers remain open with evidence. Full completion follows [ACCEPTANCE.md](ACCEPTANCE.md), not a schema count or shared-platform smoke.

### Optional discrete adjoint for stationary studies

A scenario declares its residual derivative adapter under
`studyFingerprint.studyProperties.sensitivity`. A study may select one real
global objective and a comma-separated list of independent parameter symbols.
The result must include total derivatives and the adjoint residual in the
study CSV. For K u = f solve Kᵀ λ = J_u once per state-dependent objective
and compute J_p + λᵀ(f_p − K_p u), including explicit objective dependence.
Use the constrained forward operator and consistent quadrature. The first
adapter covers fixed-mesh isotropic P1 diffusion in two and three dimensions.
Unsupported requests must fail explicitly. With sensitivity absent the
forward solve requires no adjoint and produces no gradient columns.

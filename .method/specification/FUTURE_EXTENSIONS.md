# Future extensions and implementation gaps

This is a forward-looking work list, not a claim that these capabilities are
implemented. The editor specification describes current authoring behavior;
shared-widget contracts may set stronger intended behavior. Source-level
observations and unverified host outcomes are distinguished below. Before
implementing an item, reproduce it against the candidate and retain a neutral
regression case. For each change, update the relevant contract, user guide and
two-level acceptance results. This list does not replace the writing audit or
claim complete discovery of all gaps.

## Method Editor authoring

| Item | Current observation and future work | Contract / case |
| --- | --- | --- |
| Conditional path presence | Mixed required and optional segments collapse to one Require When setting when a conditional definition is updated. Support a lossless representation or explicitly block/explain the lossy update. Source verified; task impact needs replay. | DT-07a, DT-A19 in [declaration tools](contracts/declaration-tools.md) |
| Root condition presence | Root condition generation does not add required for the When path. Consider a separate explicit presence option while preserving current saved behavior. | DT-06a, DT-A17 in [declaration tools](contracts/declaration-tools.md) |
| Nested tree ownership | The reported authorization path for a nested tree annotation differs from its actual edited path. Fix or reconcile the path and verify both allowed and protected edits through the controller; outcome is not yet established. | IT-A26 in [integration tools](contracts/integration-tools.md) |
| Tree icon metadata | Removing the last icon can remove the full behavior envelope when its payload is empty, including non-payload metadata. Preserve unrelated metadata or report the loss before applying. | IT-06a, IT-A24 in [integration tools](contracts/integration-tools.md) |
| Editing multiple schemas together | External definitions can be inspected read-only. Editing several files in one operation would require explicit ownership and conflict handling across all of them. | [Data model](DATA_MODEL.md) |

## Shared widget and host robustness

| Item | Current observation and future work | Contract / case |
| --- | --- | --- |
| Primitive-array input | The comma-separated control refuses existing arrays it cannot represent safely, including mixed values and strings with commas, empty strings or surrounding whitespace. A neutral loader replay verifies preservation through Save/reopen. A future lossless editor can make those arrays directly editable. | FW-01a, VC-01/04 in [field bindings](contracts/field-widget-bindings.md) and [cases](contracts/field-widget-configuration.md) |
| Vector descriptor identity | Provider-sourced quantity vector descriptors are currently matched by position. If a provider reorders descriptors, labels can move to different saved components even though the vector data is preserved. Define and implement stable identity or an explicit safe response to descriptor changes before relying on reorderable provider descriptors. | WA-03, QV-03–04 in [cases](contracts/field-widget-configuration.md) |
| Choice table labels and type conversion | Stringified label keys can collide for distinct JSON values; changing type may replace entered content. Diagnose collisions and make lossy conversion reviewable and cancellable. | CW-02a, CW-A8–A10 in [component widgets](contracts/component-widgets.md) |
| Repeatable choice rows | Primitive rows, typed identities and some choice assignments differ between renderer and reducer. Provide consistent selection, identity and mirror behavior. | FW-07a, RC-01–05 in [field bindings](contracts/field-widget-bindings.md) and [cases](contracts/field-widget-configuration.md) |
| Keyed matrix controls | The reducer and presentation do not independently enforce all active choices, uniqueness and limits. Ensure the host and widget jointly reject invalid changes and explain unavailable actions. | FW-05a, KM-01–04 in [field bindings](contracts/field-widget-bindings.md) and [cases](contracts/field-widget-configuration.md) |
| Scan conversion and mode keys | Explicit-to-linear conversion can discard intermediate data; parts of the control assume the discriminator key is type. Warn and allow cancellation before loss, and honor declared discriminator keys. | FW-08a/08b, SC-01–03 and ST-01–03 in [field bindings](contracts/field-widget-bindings.md) and [cases](contracts/field-widget-configuration.md) |
| Slice adjustments | A later change can commit automatically resolved filters. Disclose additional changes and allow cancellation; verify the actual host behavior. | FW-06a, TS-01–04 in [field bindings](contracts/field-widget-bindings.md) and [cases](contracts/field-widget-configuration.md) |
| References and providers | Missing references, duplicate options/descriptors and provider failure need explicit recoverable states and saved-value preservation. Component and host responsibilities require replay. | FW-03a/04a, RF-01–04 in [field bindings](contracts/field-widget-bindings.md) and [cases](contracts/field-widget-configuration.md) |
| Tree command boundary | The public wrapper passes a callbacks object that the tree component does not itself consume. Verify host wiring and provide reliable select/toggle commands. | FW-10, TR-01–04 in [field bindings](contracts/field-widget-bindings.md) and [cases](contracts/field-widget-configuration.md) |
| Plot freshness | Plot1d now clears stale pixels and exposes its empty state. Remaining work is to prove equivalent empty/error recovery and freshness across 2D/3D plots and result hosts. | GW-12/14, GW-A8–A9 in [graphics widgets](contracts/graphics-widgets.md) |
| Plot/table action ownership | The component calls supplied callbacks and emits commands; a host wiring both can duplicate an effect. Establish one operation per activation and handle malformed rows. | CW-07a, CW-A13–A14 in [component widgets](contracts/component-widgets.md) |
| Selection highlight freshness | A missing target must not leave an old highlight looking current. Verify coordinated host redraw and clearing. | GW-13, GW-A10–A11 in [graphics widgets](contracts/graphics-widgets.md) |

## Related documentation

The model-runtime README and current source disagree about whether validate_model
is supported. Reconcile that documentation with the actual built runtime and
its tests. Do not infer deployed-runtime support from source alone. The separate
[evidence record](../evidence/implementation-comparison.md) contains the
observations and limitations behind the entries above.

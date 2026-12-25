# User interface

The schema workspace presents document menus, a status strip, a tree, Graphics
Console and Settings. The root view exposes schema metadata, readiness, authoring
tools and document resources. Selecting a declaration shows its settings and
source target; opening a schema must not itself modify it. Exact root controls,
state and cases are in [workspace](contracts/workspace.md).

The schema interpreter declares the tree, context actions and tool placements.
[Function inventory](contracts/function-inventory.md) maps its current tools to
their contracts. [Declaration tools](contracts/declaration-tools.md) and
[integration tools](contracts/integration-tools.md) define their controls,
candidate behavior and focused cases. [Authoring](contracts/authoring.md)
defines the shared transaction and error rules.

Method definitions can also select shared field, tree, component and graphics
widgets that the editor does not use on itself. Their configuration, provider
boundary and task interaction are defined by the [field bindings](contracts/field-widget-bindings.md),
[component](contracts/component-widgets.md), [graphics](contracts/graphics-widgets.md)
and [widget acceptance](contracts/widget-acceptance.md) contracts. Accessible
names, keyboard interaction, unavailable states and stale targets are required
where applicable.

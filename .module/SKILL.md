---
name: module
description: Develop FullMeta Modules, shared editor controls and reusable widgets. Use for module exports, widget declarations, shared UI implementation and component boundaries.
---

# Develop a FullMeta Module

Read the checkout's `README.md` for component resolution. Locate the owning declaration and inspect its public exports and existing consumers through Knowledge Graph. For a widget, follow its entry in `x-fullmeta-widgets` to the implementation in the paired resource folder.

Use relative imports within the component and the declared interface between components. Check existing shared controls before adding one. Keep Method-specific choices in the owning Method. For generated JavaScript, locate the authoring source and use the build instructions in `.development/README.md`.

Verify the public interface with representative consumers and check the graph for unintended new dependencies.

For shared UI changes use Check factorization on x-fullmeta-widgets. Compare the public interface and representative consumers first. Keep implementation helpers private. Declare separately reusable controls and rerun the same report and behavior tests.

For cross-component React UI, use `@fullmeta/module/ui.js`. Use `createViewWidget` when a field accepts flat props. See [the provider contract](docs/frontend-provider-contract.md) for the two supported shapes.

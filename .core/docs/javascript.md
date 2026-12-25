# JavaScript ownership

Core provides document operations, schema reading and selection, component resolution, numeric data and runtime contracts. Call these modules directly. Use relative imports inside a component. For another component declare x-fullmeta-uses and import @fullmeta/name or @fullmeta/name/module.js. The active document selects the nearest declaration. A local module must be approved and can inherit through x-fullmeta-extends. The kernel serves installed resources from the matching sibling directory. Use the disposable source view for Node builds and tests.

Editor supplies presentation callbacks to schema selection. It owns document providers, package assembly, mounting and debugging. Component tools supply graphics checks and schema template creation. No editor is needed to read a document or run a transaction.

# Schema selection

The reader loads JSON and its ordinary references within the workspace. Selection requests ancestor composition only for a document declaring x-fullmeta-extends. The binding supplies the resolved schema chain. Each layer retains its own resource origin. Loading never writes a merged document.

Core callers can use selection.js directly. Editor callers use the presentation adapter at @fullmeta/module/annotations/schema-selection.js, which supplies field behavior and runtime annotation functions. Those functions run on the in-memory view.

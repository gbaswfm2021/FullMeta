# Platform interfaces

Method Editor depends on the shared document host, workspace/file services,
model runtime, widget catalog and frontend provider interfaces. The candidate's
actual interpreter, referenced schemas, compiled frontend, catalog and runtime
identities must be recorded for acceptance. The [method platform contract](../../docs/application-platform-contract.md),
[frontend provider contract](../../docs/frontend-provider-contract.md) and
[widget interface index](contracts/widget-reference-index.md) describe these
boundaries.

The current editor uses the `fullmeta-ui-behavior/1` annotation envelope and
registered widget profiles. The [annotation guide](../docs/ui-annotation-language.md)
describes field and schema-authoring contexts. Validation authoring supports the
current `fullmeta-declarative-rules/1` source and existing executable rules;
[validation](VALIDATION.md) defines compatibility and the distinction between
authoring and runtime execution.

Fixture services may be used for deterministic focused cases but must be
identified as fixtures. A simulated provider, catalog registration or browser
tool does not by itself prove a live file operation, native action or external
WebMCP discovery. Record the actual mode and failure owner for each case.

## User documentation distribution

The Method Editor user guide under docs/ must be usable without the
Method Editor specification/ directory. It must not refer or link to that
directory; explain user-facing behavior and material current limitations in the
guide itself. The build specification may refer to the user guide. Level 1
acceptance checks the documentation tree for direct specification references
and verifies its local links in the intended deployment. Level 2 checks that
contextual Help opens the appropriate user guide while authoring a schema or
opening an interpreted task. Neither check implies that acceptance tests
themselves have run.

# Runtime and validation boundaries

The shared host resolves an opened document and its interpreter, manages the
current document draft and calls registered editor and widget interfaces. A
schema authoring declaration selects a supported interface; it does not install
a method provider or perform a method operation by itself.

The model runtime performs structural validation and can execute a selected
FullMeta rule program with the supplied model, schema, referenced documents and
context. The method's action or native operation chooses the relevant
validation boundary. A failing check reports its diagnostic and blocks an
operation only where that caller requires valid input. See [validation](VALIDATION.md)
and [executable programs](contracts/executable-validation.md).

WebMCP exposes discoverable tools in a supported browser. Those tools share the
current editor controller and its state and guards; registration, invocation
cancellation and a method's explicit Stop operation have separate
lifecycles. The [WebMCP contract](contracts/webmcp.md) defines both levels of
acceptance. Native method execution and numerical results are outside the
Method Editor's own runtime contract and remain the method's responsibility.

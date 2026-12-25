# Workspace method contract

This shared contract defines how a method integrates with FullMeta's universal loader, workspace, files, layout and menus. Read it with the [method platform contract](../../.core/docs/application-platform-contract.md). A method declares its own data, actions and defaults; it reuses the shared workspace behavior.

## Universal routing and schema ownership

The root [index.html](../../index.html) bootstraps [.metadata.task](../../.metadata.task), a document interpreted by [workspace.method](../../workspace.method). Its `x-fullmeta-ui-editor.widget` selects the registered `workspaceEditor`. The [universal loader](../../loader.html) uses this same interpreting-schema/catalog route for the workspace, Method Editor and task models.

Modules and Methods infer an interpreter from their extension. A Task declares its interpreter in `x-fullmeta-schema`. Search its own directory first, then each ancestor for the nearest matching component. For `x-fullmeta-extends`, start one level above the declaring schema. Respect the pinned identity and version on both relationships. A missing or incompatible interpreter leaves the document read-only.

The interpreter selects its editor through `x-fullmeta-ui-editor.widget`. Within the model editor, `x-fullmeta-ui.declarationAuthoring` enables schema authoring. A standalone data schema can describe a form without a method identity. Runtime modules still require a registered package.

The [Method Editor](../../method.method) owns its sibling guide and [single empty-schema template](../../.method/templates/empty.schema.json), shared by browser/Rust creation paths. UI-independent runtime contracts live under `.core/contracts/`; cross-widget contracts live under `.module/annotations/`. Optional schema-root string `author` metadata uses ordinary declared Settings fields; it does not need a specialized author widget or imply runtime capabilities.

## Document capabilities

The host reads one document and follows its relative `x-fullmeta-schema` once. The interpreting schema chooses a registered widget. The widget supplies the implementation and the interpreter configures it. Opening that same interpreter as a document follows its own schema reference. Workspace needs no document format marker. Versioned responses for file listings, summaries and picker state still describe their individual protocols.

Required fields and defaults initialize new entries. A schema allowing no additional properties must declare a string field for `x-fullmeta-schema`.

| Interpreter field under `x-fullmeta-ui.document` | Behavior |
| --- | --- |
| `newTab` | The file explorer opens listed documents in a separate tab when enabled. |
| `subtitle`, `detailedStatus` | Set the editor subtitle and show separate save and validation states. |
| `allowNew`, `newTitle`, `confirmLabel`, `idLabel`, `initialFile`, `noun` | Configure the existing New command and dialog. The provider must support creation. |
| `parentNavigation` | Offer navigation to the parent of a selected item. |
| `projectionTree`, `createDerived` | Enable declaration projections and creation from the current declaration when supported by a trusted authoring interpreter. |

### Creating documents

In a blank editor, File → New opens the interpreting schema picker. Choose the schema itself, for example `projects/example/Logbook/entry.schema.json`. The picker passes its URL to the same resolver used by the loader. Only text imports use the workspace preview endpoint.

The [document providers](../../.module/application/document-providers.js) reuse the interpreter's existing declarations. Plain data uses JSON Schema defaults and required fields. Declaration authoring uses the shared empty schema template. Interpreters declaring a runtime use registered services and compatibility checks. A schema cannot select an arbitrary JavaScript module or a write endpoint through UI options.

New from an open document reuses its provider. The destination folder determines the relative interpreter reference. Normal document loading takes over after creation, including when a different widget such as Workspace must be mounted. Creating a Workspace configuration does not enable editing it in the explorer.

### Where behavior belongs

| Decision inventoried in the shared code | Owner after unification |
| --- | --- |
| Choosing a widget and checking executable resources | Editor host, registered widget catalog and schema access checks |
| Startup, CSS, teardown on failure and normal disposal | Shared editor surface, with widget-specific cleanup callbacks |
| File opening, home destination and folder selection | Shared URL services and `editor-host.json` with the explorer responsible for selection |
| New document, native creation, creating from a declaration | One dialog using bounded options and provider methods. Registered adapters declare their creation transport and native binding requirements. |
| Save indicator, validation indicator, parent action, root selection and tree projections | Document policy and provider capabilities |
| Generated ownership, declaration dialogs, guided tree edits, field checks, session restoration and automation | Declaration tools supplied by a trusted interpreter. These checks also apply outside button handlers. |
| Parsing, validation rules, layout, graphics and native execution | Existing schema declarations and registered implementations |

The options are presentation and command settings. They cannot register modules, endpoints, unrestricted paths or native operations. The shared model editor still contains specialized controls for guided declaration authoring. Introducing a new algorithm or widget requires a registered implementation. No new implementation is needed for another document using existing controls.

The kernel identifies a direct JSON read by its URL path. Query values never turn the HTML loader into a data file. Plain simultaneous readers of one JSON resource share a ticket until the last reader leaves. Queued writers keep their place. Native operations and saves retain their access checks.

## Workspace selection and presentation

FullMeta opens the root .metadata.task. Each Workspace document displays its containing folder. Optional initialExpanded and initialSelection paths are relative to that folder. File > Open can browse the whole allowed workspace. The homeDocument in platform/editor-host.json identifies the task storage location used by native programs.

In the shared Model Editor, a registered Model 2 method's tree root shows
the display name from its method catalog registration. The canonical
document path remains on the status row, and the root's collapse state remains
keyed to the task identity. Schema documents keep their own declared title.
Methods do not need per-schema root-label declarations for this shared
presentation.

| Pane | Shared behavior |
| --- | --- |
| Explorer | Expand immediate directories, select complete paths, refresh and page bounded listings. Equal basenames in different branches are distinct files. |
| Graphics Console | Components shows the nearest definitions from the selected folder and its ancestors. Select a title to open a definition. Create Task appears for Methods that support it. |
| Settings | Folder contents lists the selected folder’s own documents. The filename opens the first interpreter. Each badge opens the corresponding interpreter. Use Explorer for navigation. |

Directory/row selection, expansion, refresh, pagination, Open and layouts use normal shared semantic actions. WebMCP inspection exposes current Explorer/layout state. Stale, unavailable, unlisted or foreign-owner paths must not open another file. Workspace configuration/details remain read only; creation/deletion use their existing validated forms.

Open eligibility requires a bounded summary reporting valid JSON and a syntactically valid local `x-fullmeta-schema`. JSON without such a reference remains inspectable with read-only details/preview and no Open action. A method ID is neither required nor sufficient; the workspace document itself has none. Eligibility does not prove the schema exists or is valid: loader/editor resolution remains authoritative.

Folder-card discovery is incremental, at most 32 directory requests and 100 added JSON documents per batch. **Discover more** explicitly continues its queue. Keep complete nested paths and discard stale discoveries/previews when selection changes. This recursive discovery is separate from immediate-child Explorer pagination and must not eagerly traverse the workspace. Display summaries do not interpret or validate a model.

A registered task selection enables File > Delete task through its existing confirmation and handler. Method deletion belongs to its Methods card. Opening/browsing/selecting a folder is never deletion; deletion requires its separate normal confirmation/submission.

Explorer icons come from checked `x-fullmeta-ui-editor.options.explorerIcons` SVG strings with optional `folder`, `folderOpen`, `file`, `json` and `schema` roles. Expanded folders and schema/JSON files use their respective roles, with generic fallback. Encode decorative 16px image resources; never insert SVG/HTML markup into the document.

The checked boolean `x-fullmeta-ui-editor.options.markdownPreview` defaults to false and is enabled by the workspace schema. When enabled, selecting `.md` renders the shared safe Markdown reader in Graphics while Settings retains details. Limit display to 65,536 characters with an explicit truncation notice, use bounded UTF-8 reads, and never insert raw HTML or execute the document. Fenced `math` blocks use the shared MathJax typesetter in both this preview and the browser documentation viewer; if MathJax cannot load, show the equation source as readable text. Folder/JSON selection restores the original mounted Methods view. This contract adds no Markdown editor/save or wiki behavior.

## In-application file selection

Open, New's schema selection/destination Browse and supported authoring imports use the workspace picker. Ordinary selection requires no native OS file dialog or hidden native file input. The picker offers breadcrumbs, raw relative folder text, Up/Go, local filter, paged entries, explicit selection, Cancel and the owning accept action.

| Flow | Explicit acceptance does |
| --- | --- |
| Open JSON | Pass the complete folder/filename through normal Open, unsaved-draft choice and interpreting-schema/application routing. |
| New schema selection | Resolve the selected schema/package and reopen the normal New form; selection alone creates nothing. |
| New destination | Update the parent's raw existing-folder destination. Ordinary Create still validates/writes; declared automatic task destinations remain authoritative. |
| Annotation/widget import | Feed accepted TSV/TXT text to the existing staged parser/candidate transaction. |
| Combined schema batch | Feed supported JSON/TSV/TXT to the structure/constraint parser with ordinary atomic staging, Preview and Apply. |

Browsing/selecting alone does not open, create, save or import. Nested pickers belong to the active authoring/New dialog. Cancel preserves the parent and its raw draft. Owner close/replacement or disposal prevents late reads from importing into another target and releases listeners/view/import registrations.

Human controls and semantic commands use the same file controller. Current public interfaces include `document.openPicker`, `document.newDialog`, `document.saveAsDialog`, `document.fileDialog.state/update/browse/submit`, and `workspace.picker.state/import/navigate/more/update/select/accept/cancel`. Discover their installed argument schemas. Arguments are semantic paths/raw values, not file-input events, callbacks or executable instructions. Save As retains a read-only source folder; destination Browse is for New's declared destination.

`files.picker.availableImports` exposes registered `{key,label,ownerKey,extensions,available}` actions for the current authoring dialog. `workspace.picker.import` accepts only its current key and optional folder, reveals its disclosure and uses the same checked human action. Reject disabled, explicitly hidden, disconnected and foreign-owner controls. Opening reads only a directory listing; acceptance/read/import is separate. JSON cannot override callbacks.

## Bounded workspace services

Workspace discovery/text services are checked local-origin GETs. Paths use forward-slash workspace-relative strings; `.` is FullMeta. Reject traversal, absolute/hidden paths, symlinks/junctions, dependency/build folders and outside-root files. Metadata/read operations cannot create, overwrite, execute or relocate files.

| API | Contract |
| --- | --- |
| `GET /api/workspace/files?folder=.&extensions=.json,.tsv,.txt&offset=0&limit=500` | `fullmeta-workspace-files/1`: root/folder/nullable parent, directory name/path rows, file name/path/bytes rows, offset/limit/total/nullable nextOffset. Directories precede files. Default page 200, maximum 500; scan at most 20,000 entries. `extensions=*` widens metadata types only. |
| `GET /api/workspace/file?path=<relative-file>` | `fullmeta-workspace-file/1`: canonical path, UTF-8 text, bytes and SHA-256 contentHash. JSON/TSV/TXT/Markdown reads are limited to 2 MiB. Metadata visibility does not permit arbitrary binary reads. |
| `GET /api/workspace/document-info?path=<relative-json>` | `fullmeta-workspace-document-info/1`: path, bytes/hash, validJson, nullable title/application/modelFormat/schemaReference display facts. Parse at most 2 MiB; invalid JSON yields a display diagnostic without interpretation, validation or effects. |

Use normal document/action services for model Open/Save/Create. The bounded text-import limit does not redefine the method's model format. Preserve the folder when resolving a reference; never infer a schema from a filename. The picker uses the editor's fixture-aware request boundary, and fixture responses do not establish live filesystem/native acceptance.

## Layout and status

View offers `stacked` (**Stacked**: Tree left, Graphics above Settings right) and `columns` (**Columns**: Tree | Settings | Graphics). Stacked starts with equal Graphics/Settings heights, 50:50 excluding the separator. Both dividers remain draggable and keyboard-resizable; orientation, arrow behavior and accessible values follow the current arrangement. Viewport constraints can clamp usable pane sizes.

Switching layout keeps the same mounted editors, document/raw drafts, selection, graphics and operation lifetime. It does not Apply, Save or restart work. The active label has a right-hand 16px tick from the shared inline SVG resource, not a Unicode marker or model field.

A method's existing `x-fullmeta-ui-modelEditor` declaration may include:

```json
"layout": {"defaultLayout": "columns"}
```

This is an optional fragment, not a replacement for other required annotation members. Only `stacked`/`columns` are valid; omission defaults to stacked. A current-session choice overrides the method's default. Layout, divider sizes and overrides are presentation state, never task data. Replay may retain an explicitly resized split and uses the same controller without changing schema defaults.

The canonical file ID is on the status row beneath the menus, alongside applicable Saved/Validation indicators. Preserve the complete relative path; schema-only badges remain conditional.

## Documentation and menus

Workspace and model/schema editors expose File, Edit, View and Help. File retains the current editor's normal New/Open/Save/Save As availability; Exit returns to the workspace through its unsaved-draft guard. One menu opens at a time. Labels align left, shortcuts right; opening another menu, selecting an action, outside pointer input or Escape closes it. Escape returns focus to its summary. Menu actions are flat text rows rather than rounded-button controls.

Edit targets the active plain-text input/textarea, preserving selection/caret while the menu opens. Copy/Cut/Paste/Select All use ordinary raw-input handlers and read-only/disabled/hidden/modal/max-length/stale-target checks. An asynchronous clipboard response cannot edit a different control; empty edits do not dirty a document. This is not a document Undo/Redo history.

Human actions use the browser clipboard through their normal gesture. Semantic `edit.copy` returns selected text; `edit.paste` requires explicit text and cannot read the OS clipboard. `edit.cut`, `edit.selectAll` and `edit.inspect` retain the same target checks. Command JSON cannot inject clipboard privileges or DOM selectors.

Help resolves `new URL('docs/README.md', interpretingSchemaUrl)` inside FullMeta and reads through the bounded service. Always use the interpreter, including when the open JSON is itself a schema. A task model uses its method's guide; editing that schema uses the Method Editor interpreter's guide; the workspace uses its root guide. Missing/outside context or unavailable local documentation yields an explicit error with no silent root-guide substitution.

Safe React rendering supports headings, lists, links and code without raw HTML. Documentation links navigate only after explicit user action. About reports actual package version, frontend mode/revision and React version independently of method capabilities. Escape/Close dismisses Help; late responses or changed schema context must not display an old guide. `help.open` chooses docs/about; `help.close` uses the same controller. `fullmeta-standard-menus/1` checkpoints restore presentation only, never clipboard edits.

## Save and presentation restoration

Save As is a copy in the current source folder with its existing identity/allocation, value/source-byte preservation, collision and expected-content-hash rules. It does not relocate a document or rewrite relative schema/resource references. Raw filename validation and normal overwrite/conflict behavior remain authoritative. Ordinary Save and native automatic Save keep their transaction semantics.

`fullmeta-file-presentation/1` and `fullmeta-workspace-picker/1` retain pending New/Save As raw fields, applicable choices/owner, folder/selection, complete checked bounded listings, local filter/path text and focus/caret. Restore reopens presentation only: no selected-file read, acceptance, import, creation, Save or operation restart. A retained listing can reopen with zero directory requests; explicit later navigation uses the normal service.

Validate checkpoint path/types/rows and import-owner declarations before closing/changing state. Restore the authoring parent through its controller before rebinding its import action. JSON cannot supply functions, DOM references or stale callbacks. Invalid raw filename/folder text remains repairable; actual Go/Create/Save still validates.

## Method integration acceptance

Verify schema-selected loader/editor routing, declared layout default and override, real pointer/keyboard resizing, same mounted controls/drafts and normal file/menu/Help actions. Check human and semantic paths against the same candidate. Include same basenames in nested folders, several method models in one folder, schema-less JSON and schema-selected documents without a method ID. Do not open an arbitrary first file or infer eligibility from a method ID.

Cover bounded discovery/More, late responses and owner replacement, selection beyond a listing page, nested picker Cancel, pending raw New/Save As and import checkpoints restored without effects, malformed/stale state, source/collision failures and same-folder Save As/reopen. Deletion selection/open must not delete; test the separate confirmation without deleting existing user tasks.

Check exact menus, focus/caret/clipboard guards, safe local guide links and errors, actual About facts, Help from a real task model and from its schema, and method guide freshness. Where Markdown preview is enabled, verify escaped raw HTML, read-only/truncation bounds and restored Methods presentation. Keep native/domain method acceptance separate from workspace success.

Reference checks include layout, picker/restoration, Edit/Help, semantic file commands and workspace HTTP services. Methods inherit these platform contracts rather than replacing shared workspace code to register themselves.

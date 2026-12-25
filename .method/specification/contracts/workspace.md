# Method Editor workspace contract

This contract specifies the schema-document workspace. The active document is a
JSON Schema interpreted by the Method Editor interpreter. The workspace must
use the same shared document host for a method definition and for the
interpreter editing itself. Schema-document actions operate on that schema's
draft, not on a task interpreted by the schema.

## Workspace and status

**WS-01.** Show File, Edit, View and Help menus; a document status strip; a
schema tree; Graphics Console; and Settings. The tree and right workspace are
resizable, as are Graphics and Settings. Expose accessible names for dividers.
The title and overview action identify the active schema document.

**WS-02.** Show the canonical opened file path and separate persistence and
validation status. A clean opened document shows `Saved` and, before validation,
`Validate not run`. Applying an edit makes the document unsaved; a validation
result belongs to the state it checked and becomes out of date after a later
edit. Validate and Save are separate actions. A pending raw or structured draft
must not be silently treated as applied or saved.

**WS-03.** The root tree offers Validate for the current schema document and an
overview action. A tree row selects the declaration represented by that row;
expand/collapse changes presentation only. Tree context commands act on their
resolved schema target and are governed by [editor behavior](BEHAVIOR.md).

**WS-04.** The overview shows schema structure counters T, D, U and V with the
displayed definitions: T counts tree descriptor nodes; D counts distinct logical
field paths and each path's declaring branch; U counts distinct logical field/behavior-leaf pairs; a separate physical count
records stored `x-fullmeta-ui*` keys. V counts top-level root validation rules.
The detailed rules are in [IT-10a](integration-tools.md). Identify the
document being counted and provide access to the branch audit. The counts are
descriptive and do not establish completeness.

## Root Settings

**WS-05.** Root Settings exposes supported document metadata through the
interpreter's declared titles and fields, including Schema identifier (`$id`),
JSON Schema dialect (`$schema`), Author (`author`), Description (`description`),
Title (`title`), FullMeta interpreting schema (`x-fullmeta-schema`) and UI
annotation catalog (`x-fullmeta-ui-annotationCatalog`) when applicable. Editing
a field changes its bound schema value through the shared draft. Opening the
document or displaying a default must not create an absent optional member.

**WS-06.** Show the task readiness summary and the **Create task from
this schema** action. Resolve readiness from the current schema and available
method integration. Disable an unavailable action and display its reason;
do not create a task on an invalid or incomplete request. The method
factory owns method-specific starter data and remains an integration
dependency.

**WS-07.** Present document-level resources in root Settings, bound to their
declared paths in the [function inventory](function-inventory.md). Open an
existing declaration; where supported, offer Create for an absent declaration.
The Schema source control targets the schema document root. Resource edits must
preserve unrelated schema content and follow the same draft and Save boundaries.

**WS-08.** Present registered authoring tools in their declared groups. A tool
may be composed into a parent authoring surface; it must remain reachable through
the supported workflow. When no validation program exists, offer the supported
creation action and explain that assertions, selectors, variable bindings and
conditions can then be authored. Exact per-tool controls and transactions must
be specified before their acceptance case can pass.

## Shared workspace controls

**WS-09.** File actions use the active document service. New and Open route to
the ordinary document flows; Save is unavailable while clean or without a
writable active document; Save As targets a new document copy according to the
active host. An unsaved-change decision must resolve before replacing or
leaving a dirty document. A canceled decision keeps the current document and
draft. Disabled actions expose their reason and do not dispatch a command.

**WS-10.** The Edit menu operates on the currently focused eligible text input
or textarea. Cut, Copy, Paste and Select All preserve the text selection and
caret rules of that control. Readonly, disabled, detached or stale controls
cannot be edited. Clipboard reads and writes occur only through the explicit
human gesture path; a semantic command must receive explicit paste text and
must not claim OS clipboard access. Copy does not mutate document state. Cut
and Paste dispatch the normal input event so the field's owner validates and
updates its draft. No document undo/redo behavior is implied by the menu.

**WS-11.** View exposes the `stacked` and `columns` layouts as mutually
exclusive radio menu items. Stacked places the tree beside Graphics over
Settings; Columns places the tree, Settings and Graphics side by side. Selecting
a layout changes presentation only and must retain mounted editor state.
Separators expose an accessible name, current orientation and bounded value;
pointer resizing and arrow-key resizing adjust the same split. The tree
separator remains vertical in both layouts. The Settings/Graphics separator is
horizontal in Stacked mode, with a horizontal handle, row-resize cursor and
Up/Down keyboard movement; it is vertical in Columns mode, with a vertical
handle, column-resize cursor and Left/Right keyboard movement. Its visible
handle, cursor, ARIA orientation, pointer axis and keyboard axis must change
together with the layout. A layout change must not route a pending edit to
another document or selection.

**WS-12.** Help's Documentation action resolves `docs/README.md` beside the
active interpreting schema, including for a schema-document session. It opens
the in-application Help dialog, displays the resolved source path and offers a
separate link to the local documentation viewer. A missing guide reports its
precise path and must not fall back silently to another method's guide.
About reports the actual package version, frontend build mode, frontend
revision and React version available to the running editor. Internal Help
content is rendered as text and safe Markdown, not arbitrary HTML.

**WS-13.** File, Edit, View and Help form one ordinary menu bar. At most one is
open at a time. Selecting another menu, choosing an action, clicking outside,
opening a modal or pressing Escape closes the open menu. Escape returns focus to
its summary button. Menu items have accessible names, keyboard access and the
appropriate disabled or checked state. Mount/dispose and document switches do
not leave global listeners or callbacks attached to a replaced editor.

## Workspace acceptance

Use a disposable self-interpreting schema copy and a separate neutral method
schema. For WS-01–WS-13 record the starting document, selected row, visible
controls and state. Check selection and expansion without data changes; edit a
single metadata field; observe unsaved and validation freshness; Save and reopen
and compare the complete document. Exercise an absent optional resource and a
disabled project-creation action, including its reason. Confirm the counters
identify the active document and change when their underlying declarations do.
An unobserved case is pending; an inventory of the current UI is not acceptance.

| Case | Required evidence |
| --- | --- |
| WS-A1 Menus | Exercise each menu by keyboard and pointer, including switching menus, outside pointer, Escape and modal opening. Verify focus returns to the menu summary on Escape and at most one menu stays open. Check disabled File actions and their host reasons. |
| WS-A2 Text editing | In a disposable schema's text field, select a range and exercise Copy, Cut, Paste and Select All. Check exact field draft, caret, readonly behavior, empty selection, explicit paste text and stale-focus rejection. Confirm clipboard use occurs only on the corresponding human action. |
| WS-A3 Layout | Select each layout and resize both separators by pointer and keyboard. Check the visible handle orientation, cursor, pointer axis, keyboard axis, ARIA orientation and bounds, retained schema selection and draft, and no schema JSON change from the layout action. |
| WS-A4 Help | Open Method Editor Documentation and verify its schema-local guide path and rendered title in the in-application dialog. Test a missing guide and verify no different method guide is substituted. Open About and compare version, mode, revision and React version with the loaded build manifest. |

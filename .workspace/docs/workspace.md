# Workspace and menus

Workspace opens the folder containing the selected .metadata.task. Use Explorer to navigate. Components lists Methods and Modules from this folder and its ancestors. Folder contents shows documents in the selected folder.

- **File:** Open a document with the workspace picker. Available New, Save and Save As actions depend on the active editor. Choose **New component** or **Components → New**, then select Method or Module. Both create `name.module`, `name.method` or `name.task` and a sibling `.name/` folder. A Method defines Tasks. A Module holds reusable code or controls.
- **Edit:** Copy, Cut, Paste and Select All work with the active text control.
- **View:** Switch between the available panel layouts and resize panels using their separators or arrow keys.
- **Help:** Documentation opens this platform guide in the workspace. A method document opens the guide beside its interpreting schema; schema editing opens the Method Editor guide. About shows the current package and frontend version information.

In Explorer, use the context menu to delete a task or a file inside it. The confirmation identifies the target. Task deletion removes the selected folder and its contents; `projects/` itself is protected, as are folders with active operations.

The workspace picker confines file choices to FullMeta. A JSON document needs an `x-fullmeta-schema` reference to open in its interpreting editor; other JSON files can still be inspected. Selecting a Markdown file displays a read-only preview.

See [platform architecture](../../architecture.md) for shared components and [method development](../../.development/docs/application-development.md) for creating a method.

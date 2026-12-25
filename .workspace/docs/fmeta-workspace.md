# FullMeta documents and folder metadata

Modules, Methods and Tasks contain JSON. x-fullmeta-schema selects an interpreter by stem from the current directory or an ancestor. The nearest matching file wins. The reference can pin the schema ID and compatibility version. x-fullmeta-extends starts above the declaring folder. A missing or incompatible binding opens in read-only mode. Restore the compatible schema and reopen the file.

Open any `.metadata.task` in Workspace to browse its containing folder. Folder contents lists the selected folder's documents. Explorer handles navigation. Components shows the nearest definition of each name, grouped by scope. Select the title to read the definition. Use Create Task where available.

## Installed definitions

Pair `name.module`, `name.method` or `name.task` with `.name/` in the same folder. Store examples in `.name/examples/`. The document supplies the title, description, interpreter, dependencies and optional exports. See [Method development](../../.development/docs/application-development.md). The kernel supplies virtual URLs for browser code. The older Store client still uses `applications/inventory.json`.

## Metadata management

Use Python 3.11 or later with the standard sqlite3 module. Run these commands from the FullMeta root. The kernel uses python3 on Linux or python on Windows. Set FULLMETA_PYTHON to an executable path to override it. FULLMETA_DISABLE_INDEX disables the background refresh. The Workspace card reader can scan a document without SQLite.

    python3 -I .metadata/metadata.py sync
    python3 -I .metadata/metadata.py check
    python3 -I .metadata/metadata.py search PlotStudio
    python3 -I .metadata/metadata.py uses plotstudio.method
    python3 -I .metadata/metadata.py used-by collections/research/fem.method
    python3 -I .metadata/metadata.py symbol resolve

Initialize an existing research folder with the init command and a path such as collections/MyResearch. It refuses to overwrite an existing .metadata.task. Keep authored metadata under version control. Rebuild repopulates the derived tables from disk and cannot recreate lost user descriptions.

    python3 -I .metadata/metadata.py rebuild

For a corrupt database, stop the kernel, keep a copy of the .fullmeta directory including any WAL files and move it aside. Run rebuild and check before restarting. Never remove the research metadata files to rebuild the database.

Refresh runs at startup, after batches of writes, and periodically. The cache is eventually consistent. Disk files are authoritative. Directory links, schema declarations and run manifest references are distinct from inferred paths. File, symbol and import extraction is a best-effort search aid. File candidates can include defaults, future outputs and examples. Source symbol search is not a compiler call graph. The check command reports database integrity and key document and result issues separately.

Workspace hides dot-prefixed entries by default. Choose View → Show hidden files to reveal them in the task tree and folder cards. Right-click a folder and choose Properties to edit its title, description and tags, even while .metadata.task is hidden. Saving creates the file if needed. The index includes .metadata.task regardless of this display setting.

Workspace and Method Editor use .workspace/ and .method/ beside their root declarations. Explorer hides dot-prefixed entries by default. Use View → Show hidden files to inspect them. SQLite includes the resource trees of declared methods, including examples, while retaining the usual cache exclusions. A resource directory can serve more than one schema. Its visibility has no effect on interpreter or extension resolution.

## Imported input datasets

A task folder can declare an input-dataset.json with format "fullmeta-input-dataset/1" and a files array. Each entry has a path relative to the manifest directory and a lowercase sha256 digest. Include the receipt and every required input file. SQLite records dataset-member links. For listed run.json receipts the historical source model stays in the receipt and is outside the dependency graph. Other runs still require their source models. Run metadata.py sync followed by metadata.py check to verify membership and checksums. Removing the manifest and syncing restores normal provenance tracking.

## Spark storage

The root Workspace opens `.metadata.task`. Shared research Methods are in `collections/research/`. Any subtree can define its own Methods.

Use ~/FullMeta/.scratch/ for temporary working files. Clean up after each job and exclude .scratch/ from archives. Store full backups only in ~/FullMeta-backups/ and keep at most two verified snapshots with their checksums. Reserve backups for stable releases.

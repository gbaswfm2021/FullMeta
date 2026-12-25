# Knowledge Graph

## Explore a dependency

In Workspace, select a folder. Enable **View → Show hidden files** if needed. In Folder contents, click **knowledge-graph** beside `.metadata.task`. The containing folder sets the initial focus.

- **Folder focus** shows the physical layout. **Declaration focus** groups declared entries by the component that provides them.
- For a UI audit choose `x-fullmeta-widgets`. Select a component to expand its entries or an arrow to see the relationships behind it. Use **Promote** to explore the lower diagram and **Back** to return.
- **Shared code** reveals files reached from multiple entries. Check the imports before proposing a change. A shared helper may already be in the right place.
- **Boundary links** highlights direct imports outside declared interfaces as pink dashed arrows. Select an arrow for the exact file pairs. The evidence comes from Check factorization and works with Shared code on or off. Ordinary links remain visible.
- **Check dependencies** reports declaration and cycle findings. **Query** shows the underlying indexed evidence, including folder metadata hidden in diagrams.

## Export

Use **Export SVG** above a diagram to download that diagram as a vector image. **File → Export HTML (.zip)** packages the main diagram and any visible detail diagram. Extract the ZIP and open `index.html` to pan, zoom, inspect labels or export SVG offline. The viewer contains the current diagram data, including visible file names and paths. Live queries, reports and further dependency lookups require the server.

## Query from the checkout

Run the following commands from the FullMeta root on the machine that owns the index. The Python entry point uses the same read-only query interface as the UI. The arguments after the script are the metadata document, focus, SQL, relationship, mode and optional row offset.

Find direct consumers of a file. Substitute the exact indexed path.

```sh
python3 -B .metadata/graph.py .metadata.task . "SELECT source, relation FROM links WHERE target = '.module/tree/react-tree.js' AND status = 'ready' AND relation = 'import' ORDER BY source" "" query
```

Find resolved callers and their line numbers. Check the callee file when several functions have the same name.

```sh
python3 -B .metadata/graph.py .metadata.task . "SELECT f.file, f.qualified, c.line, g.file AS callee_file FROM calls c JOIN functions f ON f.id = c.caller JOIN functions g ON g.id = c.callee WHERE g.name = 'mountReactComponent' ORDER BY f.file, c.line, f.id" "" query
```

Check which components depend on a provider and whether the index reports cycles.

```sh
python3 -B .metadata/graph.py .metadata.task . "SELECT DISTINCT source_component, state, circular FROM component_links WHERE target_component = 'graphics.module' AND source_component <> '' ORDER BY source_component, state, circular" "" query
```

The same SQL works in **Query**. Available tables are `nodes`, `links`, `functions`, `calls`, `components` and `component_links`. Queries can span the index. To restrict a query to the open folder and descendants, use a predicate such as `substr(source, 1, length(:prefix)) = :prefix` on `links`. The metadata document supplies `:scope` and `:prefix`.

Read `columns`, `rows`, `total`, `offset` and `size` in the JSON reply. If more rows remain, append the next offset (`offset + size`) after `query`. Check for `error` before treating a result as empty.

## Verify before changing code

An import, a declared reference and a resolved call describe different relationships. Dashed ID matches only show matching names. Generated files may repeat source imports. Confirm the source of truth and inspect dynamic dispatch when a call is missing.

The graph reads an index snapshot. For changes made outside Workspace, check that indexing has caught up. When a refresh is appropriate, `python3 -B .metadata/metadata.py sync` updates the index on disk. Repeat the same query and run the relevant tests. See the [function index guide](../.metadata/function-index.md) for parser setup and lookup details.

## Check factorization

Select a folder and optionally a Declaration focus. Click **Check factorization**. Filter by finding type or search for a symbol or path. Select a row to see the evidence on the left. Click a file to inspect its links, then **Back** to resume the review. Without a declaration filter, the check includes indexed source files under the folder and its visible declaration entries. The file and function detail views default to the document folder.

- **Repeated** compares normalized syntax blocks of at least 120 bytes and 40 tokens. Local names and literal values can differ. Line numbers correspond to the listed files in order.
- **Pattern** finds pairs of files sharing two or more distinct operations, each called with at least two matching first literal arguments. The paired numbers are line numbers. Common framework usage can produce matches.
- **Via entry** identifies resolved calls through a named import of a declared entry. The underlying call stays in Query. A separate direct import of the helper still counts independently. This is static evidence, not a runtime trace.
- **Shared** lists helpers reached from multiple entries. **Reuse** shows named imports through a declared interface. High usage alone is no reason to extract code.
- **Exports** identifies a shared symbol that its provider also imports from a helper. **Boundary** flags cross-component imports outside recognized declaration entries and exports. Verify the intended interface in source.
- **Overlap** requires at least three common dependencies and 75% overlap by intersection over union. **Cycle** flags a return path. **Usage** means no incoming link was identified in this projection. Dynamic use may still exist.

The checker uses indexed Rust, Python and JavaScript. For JSX with an emitted JS sibling, line numbers point to the JS. Edit the JSX and rebuild. Declaration entries follow the same module path convention as Declaration focus. A declaration with no implementation paths can have no findings. Results are evidence for review, never automatic deletion instructions or a quality score.

For agents, use the same report or query the same evidence from the checkout. Each SQL row represents a related file. A finding without related files has a null target.

```sh
python3 -IB .metadata/graph.py .metadata.task . '' declaration:x-fullmeta-widgets factorization
python3 -IB .metadata/graph.py .metadata.task . 'SELECT category,source,target,reason FROM factorization ORDER BY category,source,target' declaration:x-fullmeta-widgets query
```

Use an empty relationship for all declarations. The focus argument can be a folder relative to the installation. Use the same scope and declaration before and after an edit. Review changes to individual file relationships. Run the regression checks with `python3 -IB .development/testing/test_factorization.py`.

## Code size

Choose **Code size** to see the current indexed file count, physical lines, nonblank lines and bytes. Expand a component to see its files. Select a file to inspect its links and use Back to return. Counts include comments. Each indexed source contributes once, under its nearest paired component or Outside components. A generated JS file with a FullMeta generation header and a matching JSX sibling counts as the JSX source only.

Folder focus includes indexed programming source, HTML and CSS under that folder, including tests and bundled code. JSON, FullMeta documents, binary assets and data files are excluded. Files beyond the indexer's read limit or missing line counts are listed separately. Declaration focus starts from the projected entries and shared implementations and follows indexed imports and includes to private helpers inside their owners. It stops at separate declarations. Files and functions detail views use the metadata document's folder.

Query offers **Code size by component**. Agents can retrieve the same current measurements with the following commands.

```sh
python3 -IB .metadata/graph.py .metadata.task . '' '' size
python3 -IB .metadata/graph.py .metadata.task . 'SELECT component, COUNT(*), SUM(lines), SUM(nonblank), SUM(bytes) FROM code_size GROUP BY component' declaration:x-fullmeta-widgets query
```

Code size stores no history. Agents making comparisons should use the same folder, declaration and counting rules for both measurements and compare them outside Knowledge Graph.

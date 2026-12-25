# Function index

The kernel refreshes the SQLite index through metadata.py. Install the Python wheels on a new host with the same interpreter as the kernel, from the FullMeta root.

    python3 -m pip install --target .metadata/.runtime/parsers -r .metadata/requirements.txt
    python3 -IB .metadata/metadata.py sync

Find callers and callees by simple function name or by exact ID. Use the ID to distinguish namesakes. Output rows contain caller ID, qualified caller, call line, callee ID and qualified callee. The default page holds 500 rows for callers, callees, uses and used-by, or 200 rows for search and symbol. Use --count to get the exact total. Use --limit and the zero-based --offset to fetch subsequent pages.

    python3 -IB .metadata/metadata.py callers mountReactComponent --count
    python3 -IB .metadata/metadata.py callers mountReactComponent --limit 100 --offset 100

Knowledge Graph pages file links and function neighbors in batches of 100, incoming first, then outgoing. The graph API returns incomingTotal, outgoingTotal and page (offset, size, total, more). Pass offset plus size as the next offset while more is true. Search results and definitions use pages of 60. Each request reads a consistent index snapshot. Restart paging if the index changes during a comparison.

    python3 -IB .metadata/metadata.py callers mountRegisteredEditor
    python3 -IB .metadata/metadata.py callees .metadata/metadata.py:module

The functions table uses file:line:column IDs with one-based positions and byte columns. A file:module entry represents top-level initialization. Positions can change after edits. Calls stores one row per recognized site. A null callee indicates an unresolved, shadowed or ambiguous expression. The graph follows resolved sites only. Use indexed_sources.warning to check partial parses.

Analysis is static. It uses lexical names, common import and re-export forms and direct receiver syntax. It cannot establish runtime reachability or reliably follow dynamic dispatch, callbacks, macros or process boundaries. Anonymous bodies can be skipped. Verify a proposed move in source and tests. The file index's 4 MiB source limit applies.

Opening a .metadata.task document in Knowledge Graph focuses its containing folder. The frame shows immediate children, with each name.module`, `name.method` or `name.task and its matching .name/ folder represented by one box. Boxes outside the frame are direct neighbors. Brightness reflects the number of distinct file pairs. A circular arrow describes a cycle between the displayed groups and does not by itself imply a cycle between individual files. Search the metadata scope by path or function name, or filter by type. Select a source file to see definitions and connected files. Select a box or arrow in the upper diagram to inspect the evidence on the left and preview the next level below. Select Promote to make the preview the main diagram. Back restores the previous context. Drag the divider or use its arrow keys to resize the panes. File links filters the incoming and outgoing dependencies by relationship. Folder and component links can expand to indexed file pairs and then to resolved calls. Use the Components search filter to find a component by name. Check dependencies in Architecture lists problems in the lower pane for the open metadata scope. Select a finding to highlight visible paths and see file evidence. 

The preview keeps the selected box's visible neighbors and link directions. For folders and source files it shows only immediate children connected to those neighbors. Show internal dependencies adds the other children and links between them. A neighbor can have no resolved endpoint at finer detail, for example an HTML reference to a JavaScript module with no static function call. Select an arrow to see evidence for that pair. Promote keeps the current scope, and Full view opens the independent diagram.

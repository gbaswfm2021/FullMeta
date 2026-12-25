# Data sources

CSV creates a table and first panel automatically. Source accepts CSV, JSON and NPZ files. Paths resolve relative to the task folder. Use Browse files to select a file under tasks.

Choose FullMeta task to list completed runs that have a run.json manifest and supported artifacts in a method runs directory. Select task, method, study, run and result. A dated run pins its ID. Latest completed run resolves again on every render. Use pinned results for submitted figures and keep those files. Refresh to rescan completed runs.

## Inspect source data

Click a saved source in the tree to display a read-only table. The viewer reads the file on demand and displays up to 100 rows per page. Use Next, Previous or Go to row to navigate. Copy page copies the displayed values with column headings. Show figure returns to the plot.

CSV uses the original cell text. For JSON, click an array or object to inspect it and use the path buttons to return. For NPZ, select a numeric vector or matrix from the Array menu. Only the selected array is decompressed. Opening a source downloads the file, even when only one page is visible. The source settings below the table control the reference. They do not edit the data.

Source tables require the server. Export HTML leaves the source files out of the viewer. The shared task still contains source references, plotted values and data summaries.

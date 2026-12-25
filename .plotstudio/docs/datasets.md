# Datasets
Table exposes the columns of a CSV. Use Add complex quantity to combine real and imaginary columns. Use the Quantities table to define calculated columns in order. Expressions can reference global symbols and earlier columns. Enter one name and one expression per row. You can also paste rows with tab or vertical bar separators and click Use Quantities rows.

Mesh takes node coordinates, zero-based triangular elements, optional domain tags and nodal values. Transform coordinates with expressions such as x*1000-offset. Add derived quantities such as T-ambient-gradient*x. Set Preview quantity to inspect a field. Select a domain on each plot. Leaving Domain empty includes all triangles.

Matrix reshapes one array in row order. A crop of 46:82,: keeps rows 46 through 81. The preview outlines this region.

Derived filters rows with a condition such as design > 6. An expression instead returns a calculated array.

## Selections

Use + Selection with an existing dataset. A mesh selection names a nodal quantity, optional domain tags and unit. Table selections accept a Boolean condition, then optional one-based row numbers. Use a frequency interval, parameter test or list of resonance rows. Matrix selections accept a two-dimensional slice. Area weighting is for meshes. Select a named selection as the dataset of a plot and an evaluation to keep their values synchronized. A text layer with Content set to that evaluation formats the result and unit.

## Table operations

Choose **+ Derived**, choose a table as Source, then select an operation in **Operation builder**. Select accepts comma-separated columns. Filter accepts a Boolean condition. Sort uses ascending key order. Complex combines real and imaginary columns. Normalize divides by the maximum absolute value. Transform evaluates a formula. Aggregate groups one quantity by a key and returns group and value columns. Reshape sets the matrix dimensions. Interpolate uses a strictly increasing key. Join keeps matching keys and requires unique keys in the right table.

The builder displays the operation as you edit it. Grouping and joins use descriptive notation. Apply and refresh to inspect the result. Chain table-producing operations by selecting their output as the next source.

## Inspect a dataset

Click an existing dataset or selection in the tree to open a read-only table of its calculated values. Choose Show figure to return. Apply changes to settings and select the dataset again to refresh the table. For repeated datasets use the case selector. Meshes have separate Nodes and Elements tables. Constants contains scalar results such as the peak of a field.

The table loads on demand. PlotStudio evaluates the chosen dataset and its dependencies on the server and loads the result into the browser. Previous, Next and Go to row navigate the result without recalculating it. The table stays in memory. Table inspection requires the server. The offline viewer uses the saved artwork and plotting samples for layout edits.

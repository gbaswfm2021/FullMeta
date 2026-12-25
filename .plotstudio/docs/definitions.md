# Shared definitions

Add a definition in Datasets. Add one row for each derived quantity and select the same definition on multiple tables or meshes. The symbol raw refers to each source separately. For example use column(raw['rows'],'widthNm') for a JSON table, or T-ambient-gradient*x for a mesh with nodal values T. Shared quantities precede local ones. Keep names unique. The quantity editor accepts pasted rows with tab or vertical bar separators.

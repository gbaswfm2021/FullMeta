# Acoustic 1D solver and maintenance

FullMeta RCWA 3.0.3

The application implements one-dimensional periodic, two-dimensional lossless pressure acoustics. The [user guide](../docs/README.md) specifies coordinates, model fields, reference planes, examples and output units.

- **AR1** Use the acoustic-rcwa/1 document and the FullMeta application catalog. The schema and generic editor own all saved settings. Test nested schema references, launcher defaults, all examples, editing, validation, Save and reopen.
- **AR2** Use direct inverse-density Fourier convolution for both gradient terms in Sliced, analytic strip coefficients and cosine-spaced midpoint cylinder slices. Use the independent Circular solution and Q4 FEM references for copper-array regression. The normalized longitudinal flux of evanescent orders is zero. Check homogeneous oblique phase, the uniform slab solution, composition of half slabs, mirror symmetry, nonzero diffraction and power balance. These checks do not establish convergence for high-contrast inclusions.
- **AR3** Reject invalid scalar values in the schema and inconsistent geometry or truncation before computation. Report exact cutoff, singular systems and power errors over 1e-5. The worker is private to the active package. Replace it when inputs change and terminate it on disposal. No native operation, external program or saved result directory is required.
- **AR4** Show geometry and spectrum or order bars, frequency selection, order details, cancellation and CSV export. Edit ui/results.jsx and regenerate the public module and map. Keep numerical code under js/.

From the RCWA method folder run `node --import ./tests/resolve.mjs --test acoustic/1d/numerics.test.mjs`.

- **AR5** Polygon layers use layer-local material declarations and ordered contours. Integrate all disjoint intervals with complex Fourier coefficients and full signed orders. Verify offsets, holes, overlapping materials, invalid input and persistence. Compare the results with the [polygon FEM reference](../validation/polygon-fem.csv).

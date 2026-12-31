# Acoustic 2D solver and maintenance

FullMeta RCWA 3.0.3

- `js/geometry.js` parses materials and contours for each layer. `js/fourier.js` partitions the cell at vertices and edge intersections, decomposes the visible regions into trapezoids and integrates them analytically for the double Fourier coefficients. Convolution requires coefficients through ±2M and ±2N.
- `js/solver.js` uses exp(−i(kx x + ky y)). Transverse wavenumbers equal the incident components plus reciprocal lattice vectors. D and C are convolution matrices for ρ₀/ρ and (ρ₀/ρ)(c₀/c)². X and Y are diagonal matrices of transverse wavenumbers divided by k₀. The first-order system in k₀z has state [p, ρ₀c₀v_z] and off-diagonal blocks −i D⁻¹ and −i(C − XDX − YDY).
- `js/slab.js` evaluates a matrix series for a thin slab and doubles its scattering matrix. The solver propagates the load back from the exit, then uses forward substitution. If the requested z plane lies inside a layer, the solver splits propagation there and retains total pressure at the plane. `pressure(sample,x,y)` reconstructs complex pressure from all harmonics. Recalculate after changing `study.plane`.
- The shared acoustic worker executes frequency sweeps. The editor cancels stale work and updates plots and tables. After changing `ui/results.jsx`, regenerate the corresponding JavaScript and source map with the FullMeta frontend tools.
- From the RCWA method folder run `node --import ./tests/resolve.mjs --test acoustic/2d/numerics.test.mjs`.

[User guide](../docs/README.md) · [FEM validation data](../validation/fem.csv)

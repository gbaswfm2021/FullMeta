# Solver selection and convergence

FullMeta RCWA 3.0.3

## Using Auto

In **Vector Waves 2D > Vector Maxwell > Solver > Factorization**, select **Auto** to apply the suggestion shown in the results panel. The default remains Full. A manual selection keeps precedence. The worker resolves one method for the complete study and records its concrete rule in the result and input export. The dedicated native profiles are unchanged.

| Input | Suggested factorization |
|---|---|
| Only uniform films | Full |
| Dielectric patterns | Li |
| Eligible Au or Ag brick | Mapped Fourier |
| Other metallic patterns, including Cu, metal circles and oblique studies | NVF |

The heuristic identifies custom metallic regions by k > n. Automatic mapping requires matching centred rectangular footprints, an Au or Ag solid in an incident, exit or default background, both orders at least 2, fixed normal incidence at zero azimuth and specular objectives. Both ports must stay below the first diffraction threshold across all frequencies and active frequency multipliers. Fill sweeps that touch an endpoint or could break interlayer alignment use NVF. The panel warns if the requested grid, including the last convergence step, exceeds the method budget. No order or tolerance is reduced. Standard validation still applies, including dispersion ranges.

Use joint convergence and an independent reference near resonances. The heuristic cannot establish which method is most accurate. See [Numerical scope](#numerical-scope) for the FEM comparisons and limits.

## Mapped Fourier

Choose **Vector Waves 2D > Vector Maxwell > Solver > Factorization > Mapped Fourier**. This is the shared JavaScript worker. The dedicated native optical profiles, Rust engine, default choices and existing projects are unchanged. The [713 nm example](../examples/mapped-au-713/rcwa.json) uses the validated 60 x 100 nm Au cell with 30 nm silica. Copy the JSON to a project folder as rcwa-document.task and open that copy in Research. The saved order is 18. For a quick preview reduce Mx and My. High orders can take several minutes per point on a CPU. Stop cancels the worker.

Use normal incidence, zero azimuth, subwavelength periods in both ports, one centred rectangular footprint shared by all patterned layers and any number of uniform films within the standard layer budget. The solver returns the specular Jones reflection and transmission matrices. Other mapped grid modes are not physical diffraction orders. Use Full, Li or NVF for nonzero diffraction orders, circles, oblique incidence or independently sized footprints.

| Path | Harmonic budget | Largest equal orders |
|---|---:|---:|
| Mapped Fourier, normal | 2401 | 24,24 |
| Full / Li / NVF, normal | 1225 | 17,17 |
| Full / Li / NVF, oblique | 289 | 8,8 |
| Fluid 2D | 121 | 5,5 |

The budget counts (2Mx+1)(2My+1). Mapped orders are integers between 2 and 48, subject to this product. For convergence use target (0,0), choose Standard and increase both orders together. The budget applies to the last sampled pair. Use at least three increments. An isolated pass at a given order is a cross-check only.

## Joint convergence

In a shared Scalar and Vector Waves 1D or Vector Waves 2D task, select Study > Study settings > Convergence. Choose Convergence criterion. Power only preserves the legacy two-step behavior and remains the default for compatibility. For joint checks, allow at least three increments from the starting M. In 2D both axes advance by the same increment. The limit refers to Mx.

| Criterion | Absolute power fraction | Wrapped phase (deg) | Absolute complex coefficient change |
|---|---:|---:|---:|
| Preview | 0.01 | 5 | 0.05 |
| Standard | 0.005 | 1 | 0.01 |
| Research | 0.001 | 0.2 | 0.002 |
| Custom | User setting | User setting | User setting |

Power follows the chosen total or order metric. Phase and field always use the chosen diffraction order on the same side. The Both option sums power over output polarizations and checks the co-polar complex coefficient. To inspect a cross term select its output explicitly. Repeat for each incident polarization. Closed channels and amplitudes below the floor (default 1e-6) prevent joint success. No phase is assigned to a dark channel.

Each increment compares the current solution with the previous one at every sampled frequency. Each maximum must meet its limit for three consecutive increments. The chart shows change divided by tolerance on a clipped logarithmic scale, with gaps for undefined values. CSV contains the maxima, limits, order, channel, flags and overall decision. A pass measures local stability only. Check higher orders independently near resonances.

## Numerical scope

For the [713 nm gold cell](../examples/mapped-au-713/rcwa.json), Standard convergence from M = 15 reached M = 18 with s polarization and R of 0.356356. In the reference comparison with a refined finite-element mesh, 18 co-polar reflection cases at M = 18 met the limits of 0.005 in power, 1 degree in wrapped phase and 0.01 in complex amplitude. Four of those cases were also checked at M = 24. These results apply to the sampled geometries and wavelengths.

The 800 nm gold example with NVF did not reach Standard convergence by M = 12 for either input polarization. The 810 nm dielectric example with Full passed at that order only for p polarization. Check the chosen geometry and polarization before using a result quantitatively.

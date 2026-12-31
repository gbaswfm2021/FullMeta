# Vector operator plugins

FullMeta RCWA 3.0.3

## Installation

Copy [psv.json](../scalar/scenarios/psv.json) and [psv.operator.mjs](../scalar/scenarios/psv.operator.mjs) together under scalar/scenarios and reload. Choose Elasticity / 1D / Elastic P-SV. Under Materials select the incident and analyzed modes. Angles refer to the incident mode in the host. The order table, phase, complex field and order objectives refer to the analyzed outgoing mode. Total R and T sum over all outgoing modes and orders. CSV includes every outgoing amplitude and flux fraction. Switch incident mode to obtain the other scattering column.

## Extension contract

Follow the [installation and trust rules](SCALAR_PLUGINS.md). Use vector-operator/1, direct assembly and 2 to 8 distinct channel names. The inputMode and outputMode string enums must match channels in order. Supply a planar overlay only when the operator supports a two-axis lattice. Keep the same stem for the JSON, the operator module and its exported id. New compatible plugins need no changes to shared code.

The [common adapter](../scalar/vector-plugin.mjs) uses exp(+i omega t) and a first-order system with even and odd fields under z reflection. For d = channels times spatial harmonics, each matrix is a row-major interleaved complex Float64Array of length 2 d squared. The limit is d <= 256. Planar lattices also have the shared limit of 121 harmonics. Channel-major order places all harmonics of the first channel first.

- medium(material, frequencyHz) returns positive phase speeds in channel order as speeds and any constitutive data.
- port(context) receives medium and returns F, G and flux. Forward columns are [F,G] and backward columns are [F,-G] in the same amplitude basis. F must be invertible. Flux is a nonnegative weight per column, zero for closed orders. Port modes must be flux orthogonal.
- assemble(context) receives layer, ridge medium r and groove medium g. Return symmetric U,V for d(even,odd)/dz = -i k (U odd,V even). Both port and layer contexts supply incident, speed, k, frequencyHz, grid and materialMatrix. Here k is the incident wave number and grid.X and grid.Y are normalized by k.
- The initial contract assumes lossless stacks with mirror parity along z. Systems with general diagonal propagation blocks, dissipative channels or different port symmetries require further adapters.

## Plane strain benchmark

The example uses isotropic solids with positive density and bulk and shear moduli. Geometry is invariant in y. Plane strain excludes SH displacement. Fully two-periodic elastic scattering generally requires all three polarizations. The normalized even state is [ux,tzz] and the odd state is [txz,uz]. Divide stresses by -i k times reference density times incident speed squared. With x = kx/k, forward P and SV displacement bases are (x,qP) and (qSV,-x). Longitudinal roots have nonpositive imaginary part. These amplitudes use a common wave-number normalization and are not unit displacement vectors. Modal flux weights are relative density times Re(q).

Run from the method directory with Node 24.

```sh
node --import ./tests/resolve.mjs --test tests/elastic-psv.test.mjs
```

The tests cover discovery with and without the pair, cloning and worker loading, CSV, homogeneous propagation, normal slab transmission, oblique continuity, patterned conversion, joint convergence and optimization. A synthetic two-channel identity operator checks planar routing only.


The patterned P-SV example has no independent FEM validation. Test truncation sensitivity separately.

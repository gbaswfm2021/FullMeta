# Evaluations

Choose a dataset, quantity, operation and optional mesh domain. Reference the evaluation symbol in a text label's Z input with {} in the label and a format such as .3f. The unit is descriptive. Include it in the label as needed.

Samples weights each unique selected node or table row equally. Area integrates a piecewise-linear field over selected triangular elements in the transformed coordinates. For RMS the mean square on one triangle is (sum of the three squared magnitudes + squared magnitude of their sum)/12. The square root comes after area averaging. Integral requires a mesh and area weighting.

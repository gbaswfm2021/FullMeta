# Optimizer

Use one saved FEM model to minimize or maximize a scalar score over bounded, continuous parameters. The Optimizer task records the design problem independently of the FEM source.

## From a model to a design

1. **FEM and objective**. Enter a workspace path under projects/ or a path starting with ./ relative to this Optimizer file. Load FEM inputs, select an unswept study and choose an output or enter an expression. Select the direction and output unit. Use Check study before launching a large search.
2. **Design variables**. Pick a FEM parameter and a destination row, then use **Use parameter**. Check the unit and edit the suggested bounds. For a nonliteral source expression the proposed range is a placeholder. Logarithmic bounds must be positive.
3. **Constraints**. Each row compares a real expression with a limit. A violation of magnitude v incurs weight times v squared. The largest violation across samples is used per row. Scores add penalties for minimization and subtract them for maximization. Choose weights in objective units per squared violation unit. A penalized optimum can be infeasible.
4. **Evaluation cases**. Optionally vary another parameter across distinct values. Optimizer aggregates the penalized scores by mean, sum or worst case. A design is feasible only when every case satisfies every limit. Check individual cases when a mean could hide an unfavorable result.
5. **Optimization study**. Choose Bayesian, Adam, AdamW or L-BFGS, a seed and a design budget. **Check study** checks inputs and estimates FEM calls. Native physics, mesh and solver checks run during execution. **Run FEM automatically** opens an embedded FEM editor and creates separate candidate models. Keep this tab open. **Start optimization** is the manual Bayesian workflow. Supply final scalar scores yourself in that mode.
6. **Termination**. A feasible design can meet an objective target. Patience counts designs since the best feasible observation. Zero disables patience. The design budget also counts rejected line search trials.
7. **Results**. Plot the score, raw objective, design variables, constraint violations or gradient norm. Choose a linear scale for nonpositive data. The horizontal axis counts designs, excluding derivative probes. Resume the saved run to inspect the table and open the best feasible FEM design for each case. When no design is feasible the penalized candidate is for inspection only.

## Expressions and samples

Use exported globals from stationary, transient or frequency-domain studies. Modal studies expose frequency_Hz and decay_per_s for eigenfrequencies or wavenumber for propagation modes. Transient time t is in seconds. Use frequency_Hz for frequency-domain samples. Use par_ followed by a design or case parameter name for its value in declared units. Other inputs use solver CSV units, normally SI. Expressions such as abs(z)^2 and abs(frequency_Hz-500) use the FullMeta complex expression evaluator. Set the objective unit to convert the final scalar from SI. Constraint limits use the expression's numerical units. Verify dimensional consistency yourself.

Select a real component, imaginary component or magnitude before reducing samples. Require real rejects a nonzero imaginary part. Index uses one-based solver order. At a crossing the same index can refer to a different physical mode. A target based on a particular mode shape requires independent tracking. Use Last for a final-time value. Constraints still check all samples.

## Method and cost

- **Bayesian** uses seeded points followed by Gaussian-process expected improvement. Each design requires one ordinary FEM solve per case, including remeshing when needed. Tie selections to moving dimensions. The optional failure setting skips recognized numerical design failures. Cancellation, validation and evidence errors still stop the run.
- **AdamW** shares Adam’s gradient, bounds, validation and restart controls. Before subtracting the adaptive step it multiplies the normalized coordinate by 1 minus learning rate times weight decay. The default decay is 0.01. Zero reproduces Adam. Shrinkage favors the lower bound even for logarithmic scales and maximization. It leaves the plotted objective unchanged.
- **Adam** updates moments in normalized coordinates. **L-BFGS** uses projected directions and Armijo backtracking. Both use the first seeded point. A two-design run checks the update path and cannot establish convergence.
- **Adjoint** requires a direct real differentiable unconstrained global in a stationary isotropic thermal P1 study, fixed geometry and boundary data, and supported conductivity or volume-source parameters. Each case normally uses one forward and one adjoint solve. The active worst case supplies the gradient, averaging exact ties.
- **Numerical** uses one nominal solve plus up to two probes per design variable per case. The step is a fraction of the linear or logarithmic span. Differences become one-sided near bounds. Gradients are reported per physical parameter unit. Optional first-gradient verification adds a separate half-step stencil and stops on excessive relative disagreement.
- For shape derivatives enable **Map reference mesh** in the FEM study. For a rectangle starting at zero with width wid, use wid=1 as the reference, x*wid/ref_wid for X, unchanged Y and Z, and x-wid for the moving edge selection. Check that the map moves every intended interface. Cell orientation and connectivity checks cannot establish physical equivalence. Use Bayesian for geometry without a valid map.

## Study lists

Enter distinct Optimizer task paths separated by commas in **Study list**. **Run study list** runs them sequentially through the same embedded editor. It writes a separate list report and individual run records. **Refresh listed runs** reads the latest run references for this browser. These can come from separate launches. Review settings before comparing runs. Keep the browser tab open until the list finishes.

The FEM design studies example includes small budgets for UI checks. It covers a moving rectangle, transient heating, acoustic cavity, elastic plate, propagation modes, a split ring, a three-frequency absorber and a two-condition thermal cloak. The cloak links to projects/OptimizerCheck/BeanFEM/fem_model.json on Spark. On another installation relink its three tasks to your equivalent FEM model.

## Saved runs and recovery

Each run has an `optimizer-run-*.json` record in the optimizer task. Each
completed evaluation has a separate `optimizer-evaluation-*.json` evidence
file, and a `bo-*-e*.json` model copy in the source FEM model's folder. The
evidence records the proposal, copied model, operation identity, request,
receipt, CSV and observed artifact hashes. The source model is checked for
changes and is not overwritten.

Before accepting an automatic observation, the optimizer also copies the seven
receipt-identified mesh/cache artifacts into separately named, binary-safe JSON
documents in the optimizer task. Each is checked against the receipt and
read back after saving. This preserves the artifacts if a later FEM run replaces
the shared mesh cache. Each source artifact is currently limited to 4 MiB; an
unsupported receipt, larger artifact, changed cache or failed archive stops the
automatic run visibly instead of accepting an observation without its mesh.
An unexpected interruption while saving may leave a partial archive. Its
deterministic path prefix is reported in the error; retain and inspect those
files before starting a replacement run.

If an automatic run is interrupted, **Resume last run** opens its recorded
state for inspection. **Continue automatic FEM** checks the source, optimizer
settings, saved candidates, evidence and archived meshes before proceeding
with the same pending proposal. Continuation is permitted only when no
candidate, evaluation evidence or mesh archive exists for that proposal and
the recorded operation is consistent with the previous completed evaluation.
If a stopped run was last saved between evaluations, the same checks can
recover that clean boundary even when its saved status still says running.
Each optimizer-owned document is read back after writing, with its identity
and contents checked before its saved hash is used for the next update. This
also handles a one-step floating-point representation change in older Kernel
versions. The verified saved optimizer snapshot supplies subsequent proposals.
Writes using the same Kernel and document identity are queued and retain the
expected-hash check; direct filesystem writes or a separate Kernel are outside
that queue.
An ambiguous or partially created evaluation must be inspected and reconciled
before another run is started. Keep the FEM editor open until a running
operation has settled; closing a view is not a Stop.


Numerical continuation also replays the saved difference stencils against the archived results. Interrupted probes, missing evidence or ambiguous operations require inspection. A new run gets its own files.

**Run unfinished studies** starts fresh runs for missing, changed or incomplete entries. It reuses the latest completed automatic score only when the task settings and FEM source hash match. This is a summary of previous runs, not a fresh validation of their evidence. Use it only after earlier jobs have stopped. It preserves previous run files.

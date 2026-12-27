import React from "@fullmeta/module/shared/react/react-runtime.js";
import { mountReactComponent } from "@fullmeta/module/shared/react/mount.js";
import { incidentVectors } from "./geometry-preview.js";
import { orderLabel } from "../js/result-explorer.js";
import { mapCellText } from "../js/phase-map.js";
import { unitLibraryData, unitLibraryFile } from "../js/unit-library.js";
import { FieldMapResults, FieldMapStudy, LayerAbsorption } from "./field-panels.js";
function Section({ name, headings, children }) {
  const id = `rcwa-${name}-panel`;
  return /* @__PURE__ */ React.createElement("section", { id, className: "settings-panel", "data-model-editor-panel": "", hidden: true }, /* @__PURE__ */ React.createElement("h3", { "data-model-editor-panel-heading": "" }, headings[id]), children);
}
function componentText(value) {
  return Math.abs(value) < 5e-12 ? "0" : String(Number(value.toPrecision(6)));
}
function Illumination({ setup, definitionError }) {
  const vectors = definitionError ? null : incidentVectors(setup);
  const rows = vectors ? [
    { label: "k/k\u2080", mode: setup.polarization === "TE+TM" ? "TE and TM" : setup.polarization, vector: vectors.k },
    ...vectors.cases.flatMap((mode) => [
      { label: "\xCA", mode: mode.name, vector: mode.electric },
      { label: "\u0124", mode: mode.name, vector: mode.magnetic }
    ])
  ] : [];
  return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", null, "A plane wave enters the first layer from the incident medium (Materials).", setup.vector ? " The lattice repeats along x and y, and the stack extends along +z." : " The grating repeats along x, is invariant along y, and the stack extends along +z."), /* @__PURE__ */ React.createElement("p", null, "TE (s) has ", /* @__PURE__ */ React.createElement("b", null, "E"), " perpendicular to the plane of incidence.", /* @__PURE__ */ React.createElement("br", null), "TM (p) has ", /* @__PURE__ */ React.createElement("b", null, "H"), " perpendicular to the plane of incidence."), setup.vector && /* @__PURE__ */ React.createElement("p", null, "Azimuth \u03C6 rotates the plane of incidence from +x toward +y. At normal incidence it sets the transverse TE and TM axes."), /* @__PURE__ */ React.createElement("p", null, vectors ? `n\u1D62\u2099 = ${componentText(setup.incidentIndex)} \xB7 \u03B8 = ${componentText(vectors.angle)}\xB0${setup.vector ? ` \xB7 \u03C6 = ${componentText(vectors.azimuth)}\xB0` : ""}` : definitionError || "Enter a valid incident index and angle to view the vectors."), vectors && /* @__PURE__ */ React.createElement("table", { "aria-label": "Incident vector components" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Vector"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Solve"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "x"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "y"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "z"))), /* @__PURE__ */ React.createElement("tbody", null, rows.map(({ label, mode, vector }) => /* @__PURE__ */ React.createElement("tr", { key: `${label}/${mode}` }, /* @__PURE__ */ React.createElement("th", { scope: "row" }, label), /* @__PURE__ */ React.createElement("td", null, mode), vector.map((value, i) => /* @__PURE__ */ React.createElement("td", { key: i }, componentText(value))))))), /* @__PURE__ */ React.createElement("p", null, "k\u2080 = 2\u03C0/\u03BB\u2080. \xCA and \u0124 give unit field directions. The physical amplitudes satisfy |E|/|H| = \u03B7\u1D62\u2099."), /* @__PURE__ */ React.createElement("p", null, "Only ", setup.vector ? "order (m, n) = (0, 0)" : "order m = 0", " is incident. Power efficiencies are normalized to each incident polarization."));
}
function AngleSweep({ view, status, onChange }) {
  const { draft, defaultWavelength, disabled, issue } = view;
  return /* @__PURE__ */ React.createElement("details", null, /* @__PURE__ */ React.createElement("summary", null, "Incidence angle sweep"), /* @__PURE__ */ React.createElement("p", null, "Scan signed inclination \u03B8 at a fixed wavelength. The azimuth and polarization come from Illumination."), /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("label", null, "Start angle (\xB0) ", /* @__PURE__ */ React.createElement(
    "input",
    {
      inputMode: "decimal",
      value: draft.start,
      disabled,
      onChange: (event) => onChange({ start: event.currentTarget.value })
    }
  )), " ", /* @__PURE__ */ React.createElement("label", null, "End angle (\xB0) ", /* @__PURE__ */ React.createElement(
    "input",
    {
      inputMode: "decimal",
      value: draft.stop,
      disabled,
      onChange: (event) => onChange({ stop: event.currentTarget.value })
    }
  ))), /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("label", null, "Angle points ", /* @__PURE__ */ React.createElement(
    "input",
    {
      inputMode: "numeric",
      value: draft.points,
      disabled,
      onChange: (event) => onChange({ points: event.currentTarget.value })
    }
  )), " ", /* @__PURE__ */ React.createElement("label", null, "Fixed wavelength (\xB5m) ", /* @__PURE__ */ React.createElement(
    "input",
    {
      inputMode: "decimal",
      value: draft.wavelength,
      disabled,
      placeholder: defaultWavelength === null ? void 0 : String(defaultWavelength),
      onChange: (event) => onChange({ wavelength: event.currentTarget.value })
    }
  ))), issue && /* @__PURE__ */ React.createElement("p", { role: "status" }, issue), /* @__PURE__ */ React.createElement(
    "button",
    {
      className: "button",
      type: "button",
      "data-rcwa-run-angle-sweep": "",
      disabled: disabled || Boolean(issue)
    },
    "Run Incidence Angle Sweep"
  ), /* @__PURE__ */ React.createElement("p", { role: "status" }, status));
}
function FilmStack({ films }) {
  return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", null, "Layer order from the incident side toward the finite substrate."), /* @__PURE__ */ React.createElement("table", { "aria-label": "Fourteen coating layers" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Layer"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Material"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Thickness"))), /* @__PURE__ */ React.createElement("tbody", null, films.map(({ id, material, thickness }) => /* @__PURE__ */ React.createElement("tr", { key: id }, /* @__PURE__ */ React.createElement("th", { scope: "row" }, id), /* @__PURE__ */ React.createElement("td", null, material), /* @__PURE__ */ React.createElement("td", null, Number(thickness.toPrecision(6)), " \xB5m"))))));
}
function Study({ view, convergence, fieldMap, disabled, summary, status, onChange, onConvergenceChange, onFieldMapChange }) {
  return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", { "data-sweep": "" }, summary), /* @__PURE__ */ React.createElement("button", { className: "button primary", type: "button", "data-rcwa-run-study": "", disabled }, "Run Study"), /* @__PURE__ */ React.createElement("p", { role: "status" }, status), view && /* @__PURE__ */ React.createElement(ParameterSweep, { view, onChange }), convergence && /* @__PURE__ */ React.createElement(ConvergenceCheck, { view: convergence, onChange: onConvergenceChange }), fieldMap && /* @__PURE__ */ React.createElement(FieldMapStudy, { view: fieldMap, onChange: onFieldMapChange }));
}
function ConvergenceCheck({ view, onChange }) {
  const { fields, vector, disabled, issue } = view;
  return /* @__PURE__ */ React.createElement("details", null, /* @__PURE__ */ React.createElement("summary", null, "Fourier convergence"), /* @__PURE__ */ React.createElement("p", null, "Compare the target order at a fixed wavelength while increasing the Fourier truncation."), /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("label", null, "Convergence wavelength (\xB5m) ", /* @__PURE__ */ React.createElement(
    "input",
    {
      inputMode: "decimal",
      value: fields.wavelengthUm,
      disabled,
      onChange: (event) => onChange({ wavelengthUm: event.currentTarget.value })
    }
  ))), /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("label", null, "Target order m ", /* @__PURE__ */ React.createElement(
    "input",
    {
      inputMode: "numeric",
      value: fields.m,
      disabled,
      onChange: (event) => onChange({ m: event.currentTarget.value })
    }
  )), " ", vector && /* @__PURE__ */ React.createElement("label", null, "Target order n ", /* @__PURE__ */ React.createElement(
    "input",
    {
      inputMode: "numeric",
      value: fields.n,
      disabled,
      onChange: (event) => onChange({ n: event.currentTarget.value })
    }
  ))), /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("label", null, vector ? "Truncations (M\u2093, M\u1D67 per line)" : "Truncations (M per line)", " ", /* @__PURE__ */ React.createElement(
    "textarea",
    {
      rows: 3,
      value: fields.truncations,
      disabled,
      onChange: (event) => onChange({ truncations: event.currentTarget.value })
    }
  ))), /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("label", null, /* @__PURE__ */ React.createElement(
    "input",
    {
      type: "checkbox",
      checked: fields.autoStop,
      disabled,
      onChange: (event) => onChange({ autoStop: event.currentTarget.checked })
    }
  ), " Stop when converged")), /* @__PURE__ */ React.createElement("p", null, "The last three cases must agree within tolerance for target and total R and T, across all incident polarizations. Enter up to 16 rows."), /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("label", null, "Tolerance (percentage points) ", /* @__PURE__ */ React.createElement(
    "input",
    {
      inputMode: "decimal",
      value: fields.tolerance,
      disabled,
      onChange: (event) => onChange({ tolerance: event.currentTarget.value })
    }
  ))), issue && /* @__PURE__ */ React.createElement("p", { role: "status" }, issue), /* @__PURE__ */ React.createElement(
    "button",
    {
      type: "button",
      className: "button",
      "data-rcwa-run-convergence": "",
      disabled: disabled || Boolean(issue)
    },
    "Run Convergence Check"
  ));
}
function ConvergenceResults({ comparison, onChange }) {
  return /* @__PURE__ */ React.createElement(React.Fragment, null, comparison.assessment && /* @__PURE__ */ React.createElement("p", { role: "status" }, /* @__PURE__ */ React.createElement("strong", null, comparison.assessment)), /* @__PURE__ */ React.createElement("p", null, "Order ", comparison.order, " at ", comparison.wavelengthUm, " \xB5m \xB7 ", comparison.state), /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("label", null, "Outgoing side ", /* @__PURE__ */ React.createElement(
    "select",
    {
      value: comparison.side,
      onChange: (event) => onChange({ convergenceSide: event.currentTarget.value })
    },
    /* @__PURE__ */ React.createElement("option", { value: "transmission" }, "Transmission"),
    /* @__PURE__ */ React.createElement("option", { value: "reflection" }, "Reflection")
  )), " ", /* @__PURE__ */ React.createElement("label", null, "Incident polarization ", /* @__PURE__ */ React.createElement(
    "select",
    {
      value: comparison.polarization,
      onChange: (event) => onChange({ convergencePolarization: event.currentTarget.value })
    },
    comparison.polarizations.map((key) => /* @__PURE__ */ React.createElement("option", { key, value: key }, key.toUpperCase()))
  ))), /* @__PURE__ */ React.createElement("table", { "aria-label": "Convergence of target diffraction efficiency" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { scope: "col" }, comparison.vector ? "M\u2093, M\u1D67" : "M"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Harmonics"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, comparison.sideLabel, " (%)"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Change (percentage points)"))), /* @__PURE__ */ React.createElement("tbody", null, comparison.rows.map((row) => /* @__PURE__ */ React.createElement("tr", { key: row.harmonics }, /* @__PURE__ */ React.createElement("th", { scope: "row" }, row.truncation), /* @__PURE__ */ React.createElement("td", null, row.harmonics), /* @__PURE__ */ React.createElement("td", null, row.efficiency), /* @__PURE__ */ React.createElement("td", null, row.delta))))), /* @__PURE__ */ React.createElement("p", null, comparison.conclusion, " Tolerance is ", comparison.tolerance, " percentage points."), comparison.maxReached && /* @__PURE__ */ React.createElement("p", null, "The highest case uses the solver's maximum number of harmonics."));
}
function PolarizationSymmetry({ check }) {
  if (!check) return null;
  if (!check.eligible) return /* @__PURE__ */ React.createElement("details", null, /* @__PURE__ */ React.createElement("summary", null, "V/H polarization symmetry check"), /* @__PURE__ */ React.createElement("p", null, "Not evaluated: ", check.reason), /* @__PURE__ */ React.createElement("p", null, "For a 90\xB0 rotation check, use a square lattice, normal incidence with azimuth 0\xB0, both TE and TM, and matching x/y dimension sweep values."));
  return /* @__PURE__ */ React.createElement("details", { open: !check.passed || void 0 }, /* @__PURE__ */ React.createElement("summary", null, "V/H polarization symmetry check: ", check.passed ? "PASS" : "FAIL"), /* @__PURE__ */ React.createElement("p", null, check.comparison), /* @__PURE__ */ React.createElement("p", null, "Maximum |\u0394T|: ", check.maxTransmissionDifferencePercent.toPrecision(4), " percentage points (tolerance ", check.transmissionTolerancePercent.toPrecision(3), "); maximum wrapped |\u0394\u03C6|: ", check.maxPhaseDifferenceDeg.toPrecision(4), "\xB0 (tolerance ", check.phaseToleranceDeg, "\xB0); maximum relative complex-field mismatch: ", check.maxFieldMismatchPercent.toPrecision(4), "% (tolerance ", check.fieldTolerancePercent.toPrecision(3), "%)."), /* @__PURE__ */ React.createElement("p", null, "The check pairs each TE result at (x size, y size) with TM at the exchanged dimensions and swapped diffraction order. It compares the x/y complex electric-field components after exchanging x and y, at the solver's exit reference plane."));
}
function complexCoefficient(value) {
  if (!value) return "\u2014";
  const real = Number(value.real.toPrecision(6));
  const imaginary = Number(Math.abs(value.imaginary).toPrecision(6));
  const sign = value.imaginary < 0 ? "\u2212" : "+";
  return `${real} ${sign} ${imaginary}i  (\u03C6 ${value.phase?.toFixed(2) ?? "\u2014"}\xB0)`;
}
function JonesMatrix({ data }) {
  return /* @__PURE__ */ React.createElement("details", { open: true }, /* @__PURE__ */ React.createElement("summary", null, "Jones matrix"), data ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", null, "Selected transmitted order (", data.order.join(", "), ") \xB7 ", data.state, " \xB7 ", data.reference), /* @__PURE__ */ React.createElement("p", null, "Rows are outgoing (s, p); columns are incident (TE, TM): J", /* @__PURE__ */ React.createElement("sub", null, "sp\u2190TE/TM"), " = [[t", /* @__PURE__ */ React.createElement("sub", null, "s,TE"), ", t", /* @__PURE__ */ React.createElement("sub", null, "s,TM"), "], [t", /* @__PURE__ */ React.createElement("sub", null, "p,TE"), ", t", /* @__PURE__ */ React.createElement("sub", null, "p,TM"), "]]."), /* @__PURE__ */ React.createElement("table", { "aria-label": "Complex Jones matrix for selected transmitted diffraction order" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Outgoing basis"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Incident TE"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Incident TM"))), /* @__PURE__ */ React.createElement("tbody", null, data.rows.map((row) => /* @__PURE__ */ React.createElement("tr", { key: row.output }, /* @__PURE__ */ React.createElement("th", { scope: "row" }, row.output), /* @__PURE__ */ React.createElement("td", null, complexCoefficient(row.te)), /* @__PURE__ */ React.createElement("td", null, complexCoefficient(row.tm)))))), /* @__PURE__ */ React.createElement("p", null, "Each coefficient is normalized to unit incident electric-field amplitude. The outgoing s/p basis is set by that order's wavevector; phase is absolute at the stated exit plane.")) : /* @__PURE__ */ React.createElement("p", null, "Run the study with both TE and TM incident polarizations and save the diffraction fields to form the Jones matrix."));
}
function HighTransmissionCount({ data }) {
  if (!data) return /* @__PURE__ */ React.createElement("details", { open: true }, /* @__PURE__ */ React.createElement("summary", null, "Parameter cells with T \u2265 90%"), /* @__PURE__ */ React.createElement("p", null, "Run a two-parameter sweep first. This summary counts each solved parameter pair once."));
  const cellCount = (value) => value === null ? "\u2014" : `${value} / ${data.total}`;
  return /* @__PURE__ */ React.createElement("details", { open: true }, /* @__PURE__ */ React.createElement("summary", null, "Parameter cells with T \u2265 ", data.thresholdPercent, "%"), /* @__PURE__ */ React.createElement("p", null, data.total, " cells in the two-parameter grid. The table separates selected-order efficiency from total transmission summed over all outgoing orders."), /* @__PURE__ */ React.createElement("table", { "aria-label": "Counts of parameter-grid cells with transmission of at least 90 percent" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Transmission metric"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "TE cells"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "TM cells"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Both"))), /* @__PURE__ */ React.createElement("tbody", null, data.metrics.map((row) => /* @__PURE__ */ React.createElement("tr", { key: row.label }, /* @__PURE__ */ React.createElement("th", { scope: "row" }, row.label), /* @__PURE__ */ React.createElement("td", null, cellCount(row.te)), /* @__PURE__ */ React.createElement("td", null, cellCount(row.tm)), /* @__PURE__ */ React.createElement("td", null, cellCount(row.both)))))));
}
function ParameterSweep({ view, onChange }) {
  const { draft, parameters, unit, secondUnit, defaultWavelength, disabled, help } = view;
  return /* @__PURE__ */ React.createElement("details", null, /* @__PURE__ */ React.createElement("summary", null, "Parameter sweep"), /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("label", null, "Sweep type ", /* @__PURE__ */ React.createElement(
    "select",
    {
      value: draft.twoParameters ? "two" : "one",
      disabled,
      onChange: (event) => onChange({ twoParameters: event.currentTarget.value === "two" })
    },
    /* @__PURE__ */ React.createElement("option", { value: "one" }, "Single parameter"),
    /* @__PURE__ */ React.createElement("option", { value: "two", disabled: parameters.length < 2 }, "Two parameters")
  ))), /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("label", null, draft.twoParameters ? "Horizontal parameter" : "Parameter", " ", /* @__PURE__ */ React.createElement(
    "select",
    {
      "data-parameter": "",
      value: draft.symbol,
      disabled,
      onChange: (event) => onChange({ symbol: event.currentTarget.value, start: "", stop: "" })
    },
    /* @__PURE__ */ React.createElement("option", { value: "" }, "Choose parameter\u2026"),
    parameters.filter(({ symbol }) => !draft.twoParameters || symbol !== draft.secondSymbol).map(({ symbol }) => /* @__PURE__ */ React.createElement("option", { key: symbol, value: symbol }, symbol))
  )), unit && ` Range unit: ${unit}`), /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("label", null, "Start ", /* @__PURE__ */ React.createElement(
    "input",
    {
      "data-start": "",
      inputMode: "decimal",
      value: draft.start,
      disabled,
      onChange: (event) => onChange({ start: event.currentTarget.value })
    }
  )), " ", /* @__PURE__ */ React.createElement("label", null, "End ", /* @__PURE__ */ React.createElement(
    "input",
    {
      "data-stop": "",
      inputMode: "decimal",
      value: draft.stop,
      disabled,
      onChange: (event) => onChange({ stop: event.currentTarget.value })
    }
  ))), /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("label", null, "Parameter points ", /* @__PURE__ */ React.createElement(
    "input",
    {
      "data-points": "",
      inputMode: "numeric",
      value: draft.points,
      disabled,
      onChange: (event) => onChange({ points: event.currentTarget.value })
    }
  ))), draft.twoParameters && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("label", null, "Vertical parameter ", /* @__PURE__ */ React.createElement(
    "select",
    {
      value: draft.secondSymbol,
      disabled,
      onChange: (event) => onChange({ secondSymbol: event.currentTarget.value, secondStart: "", secondStop: "" })
    },
    /* @__PURE__ */ React.createElement("option", { value: "" }, "Choose parameter\u2026"),
    parameters.filter(({ symbol }) => symbol !== draft.symbol).map(({ symbol }) => /* @__PURE__ */ React.createElement("option", { key: symbol, value: symbol }, symbol))
  )), secondUnit && ` Range unit: ${secondUnit}`), /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("label", null, "Vertical start ", /* @__PURE__ */ React.createElement(
    "input",
    {
      inputMode: "decimal",
      value: draft.secondStart,
      disabled,
      onChange: (event) => onChange({ secondStart: event.currentTarget.value })
    }
  )), " ", /* @__PURE__ */ React.createElement("label", null, "Vertical end ", /* @__PURE__ */ React.createElement(
    "input",
    {
      inputMode: "decimal",
      value: draft.secondStop,
      disabled,
      onChange: (event) => onChange({ secondStop: event.currentTarget.value })
    }
  ))), /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("label", null, "Vertical points ", /* @__PURE__ */ React.createElement(
    "input",
    {
      inputMode: "numeric",
      value: draft.secondPoints,
      disabled,
      onChange: (event) => onChange({ secondPoints: event.currentTarget.value })
    }
  )))), !draft.twoParameters && /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("label", null, /* @__PURE__ */ React.createElement(
    "input",
    {
      "data-wavelength-sweep": "",
      type: "checkbox",
      checked: draft.useWavelengthRange,
      disabled,
      onChange: (event) => onChange({ useWavelengthRange: event.currentTarget.checked })
    }
  ), " Use wavelength range from Study")), (draft.twoParameters || !draft.useWavelengthRange) && /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("label", null, "Fixed wavelength (\xB5m) ", /* @__PURE__ */ React.createElement(
    "input",
    {
      "data-wavelength": "",
      inputMode: "decimal",
      value: draft.wavelength,
      placeholder: defaultWavelength === null ? void 0 : String(defaultWavelength),
      disabled,
      onChange: (event) => onChange({ wavelength: event.currentTarget.value })
    }
  ))), /* @__PURE__ */ React.createElement("p", { "data-sweep-help": "" }, help), /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", "data-rcwa-run-parameter-sweep": "", disabled }, "Run Parameter Sweep"));
}
function UnitLibraryExport({ source, runId }) {
  const [open, setOpen] = React.useState(false);
  const [polarization, setPolarization] = React.useState("te");
  const [feedback, setFeedback] = React.useState(null);
  const { spectrum, result, referenceAt } = source ?? {};
  const data = React.useMemo(
    () => open && result ? unitLibraryData(spectrum, result, referenceAt) : null,
    [open, spectrum, result, referenceAt]
  );
  const validMode = (mode) => data?.rows.filter((row) => row[mode].phase !== null && row[mode].power > 0 && row[mode].power <= 1 + 1e-8).length >= 2;
  const selected = validMode(polarization) ? polarization : validMode("te") ? "te" : "tm";
  const jaxIssue = data?.jaxIssue || (!validMode(selected) ? "JAX JSON needs at least two cells with finite phase and positive co-polar transmission." : "");
  function download(format, document) {
    try {
      const { blob, count } = unitLibraryFile(data, format, selected);
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      link.download = `rcwa-unit-library-${runId}${format === "json" ? `-${selected}` : ""}.${format}`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(href), 1e3);
      setFeedback({ runId, message: `Exported ${count} ${format === "json" ? "unit cells" : "samples"}.` });
    } catch (error) {
      setFeedback({ runId, message: error.message });
    }
  }
  return /* @__PURE__ */ React.createElement("details", { onToggle: (event) => setOpen(event.currentTarget.open) }, /* @__PURE__ */ React.createElement("summary", null, "Unit cell library export"), data ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", null, data.rows.length, " samples \xB7 zero-order transmission and exit phase \xB7 all-order T, R and 1\u2212R\u2212T"), /* @__PURE__ */ React.createElement("p", null, ["csv", "npz"].map((format) => /* @__PURE__ */ React.createElement(React.Fragment, { key: format }, /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", onClick: (event) => download(format, event.currentTarget.ownerDocument) }, "Export ", format.toUpperCase()), " "))), /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("label", null, "JAX library polarization ", /* @__PURE__ */ React.createElement(
    "select",
    {
      value: selected,
      disabled: Boolean(jaxIssue),
      onChange: (event) => setPolarization(event.currentTarget.value)
    },
    /* @__PURE__ */ React.createElement("option", { value: "te", disabled: !validMode("te") }, "TE"),
    /* @__PURE__ */ React.createElement("option", { value: "tm", disabled: !validMode("tm") }, "TM")
  )), " ", /* @__PURE__ */ React.createElement(
    "button",
    {
      type: "button",
      className: "button",
      disabled: Boolean(jaxIssue),
      onClick: (event) => download("json", event.currentTarget.ownerDocument)
    },
    "Export JAX JSON"
  )), /* @__PURE__ */ React.createElement("p", null, jaxIssue || "JAX JSON uses co-polar field amplitude and phase for one polarization. Up to 256 valid cells are evenly sampled in scan order."), feedback?.runId === runId && /* @__PURE__ */ React.createElement("p", { role: "status" }, feedback?.message)) : /* @__PURE__ */ React.createElement("p", null, "Select a completed RCWA study with diffraction data."));
}
const orderColumns = {
  transmission: { key: "transmitted", label: "T (%)" },
  reflection: { key: "reflected", label: "R (%)" },
  phase: { key: "transmitted", label: "T (%)" }
};
function VectorPhaseDetails({ data, order }) {
  const numeric = (value) => value === void 0 ? "\u2014" : String(Number(value.toPrecision(7)));
  return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", null, "Order ", orderLabel(order), " \xB7 ", data.state, " \xB7 ", /* @__PURE__ */ React.createElement("strong", null, data.reference)), /* @__PURE__ */ React.createElement("table", { "aria-label": "Selected order complex electric-field amplitudes" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Outgoing component"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Real"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Imaginary"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Magnitude"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Absolute phase (deg)"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Relative phase (deg)"))), /* @__PURE__ */ React.createElement("tbody", null, ["s", "p"].map((key) => {
    const component = data[key];
    return /* @__PURE__ */ React.createElement("tr", { key }, /* @__PURE__ */ React.createElement("th", { scope: "row" }, key), /* @__PURE__ */ React.createElement("td", null, numeric(component?.real)), /* @__PURE__ */ React.createElement("td", null, numeric(component?.imaginary)), /* @__PURE__ */ React.createElement("td", null, numeric(component?.magnitude)), /* @__PURE__ */ React.createElement("td", null, component?.phase?.toFixed(2) ?? "\u2014"), /* @__PURE__ */ React.createElement("td", null, data.relativePhase?.[key]?.toFixed(2) ?? "\u2014"));
  }))), /* @__PURE__ */ React.createElement("p", null, "Electric-field coefficients are relative to a unit incident field at the entrance plane. Reflection is referenced to the entrance and transmission to the exit of the finite stack. The time convention is e", /* @__PURE__ */ React.createElement("sup", null, "+i\u03C9t"), ", with forward propagation e", /* @__PURE__ */ React.createElement("sup", null, "\u2212ik", /* @__PURE__ */ React.createElement("sub", null, "z"), "z"), "."), /* @__PURE__ */ React.createElement("p", null, "s is perpendicular to the outgoing incidence plane. The tangential direction of p follows the transverse wavevector on either side. At normal exit, the incident azimuth fixes the basis. Phase is shown for magnitudes above 10", /* @__PURE__ */ React.createElement("sup", null, "\u221212"), " and wrapped to \xB1180\xB0."), data.state === "Evanescent" && /* @__PURE__ */ React.createElement("p", null, "These are evanescent field coefficients at the reference plane. The p basis is continued to complex longitudinal wavevector. Normal power is zero."), data.state === "Grazing cutoff" && /* @__PURE__ */ React.createElement("p", null, "At grazing cutoff the p field cannot be recovered from its tangential component. Normal power is zero."));
}
function GridControls({ view, onChange }) {
  const { grid, selection: state, parameterMap: map } = view;
  const phase = state.quantity === "phase" || state.quantity === "vectorPhase";
  const counts = state.quantity === "highTransmissionCount";
  return /* @__PURE__ */ React.createElement(React.Fragment, null, grid?.canSwitchView && /* @__PURE__ */ React.createElement("label", null, phase ? "Phase view" : "Power view", " ", /* @__PURE__ */ React.createElement(
    "select",
    {
      "data-grid-view": "",
      value: state.map ? "map" : "slice",
      onChange: (event) => onChange({ gridView: event.currentTarget.value })
    },
    /* @__PURE__ */ React.createElement("option", { value: "map" }, phase ? "2D phase map" : "2D power map"),
    /* @__PURE__ */ React.createElement("option", { value: "slice" }, "Line cut")
  )), view.canChangeScope && /* @__PURE__ */ React.createElement("label", null, counts ? "Map power" : "Power", " ", /* @__PURE__ */ React.createElement(
    "select",
    {
      "data-power-scope": "",
      value: state.scope,
      onChange: (event) => onChange({ scope: event.currentTarget.value })
    },
    /* @__PURE__ */ React.createElement("option", { value: "order" }, "Selected order"),
    /* @__PURE__ */ React.createElement("option", { value: "total" }, "All orders")
  )), map && state.quantity === "vectorPhase" && /* @__PURE__ */ React.createElement("label", null, "Field component ", /* @__PURE__ */ React.createElement(
    "select",
    {
      value: state.component,
      onChange: (event) => onChange({ component: event.currentTarget.value })
    },
    /* @__PURE__ */ React.createElement("option", { value: "s" }, "s"),
    /* @__PURE__ */ React.createElement("option", { value: "p" }, "p")
  )), grid?.canMark && /* @__PURE__ */ React.createElement("label", null, "Mark T \u2265 90% ", /* @__PURE__ */ React.createElement(
    "select",
    {
      "data-mark-transmission": "",
      value: state.markers,
      onChange: (event) => onChange({ markers: event.currentTarget.value })
    },
    /* @__PURE__ */ React.createElement("option", { value: "off" }, "Off"),
    /* @__PURE__ */ React.createElement("option", { value: "current" }, state.polarization.toUpperCase()),
    view.polarizations.length === 2 && /* @__PURE__ */ React.createElement("option", { value: "both" }, "Both TE and TM")
  )));
}
function MapDetails({ view }) {
  const { parameterMap: map, selection: state } = view;
  if (!map) return null;
  return /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("output", { "data-map-value": "" }, /* @__PURE__ */ React.createElement("strong", null, mapCellText(map))), map.marked && /* @__PURE__ */ React.createElement(React.Fragment, null, " \xB7 Dots mark ", map.marked.filter(Boolean).length, " of ", map.marked.length, " cells with ", state.scope === "total" ? "all-order" : "selected-order", " T \u2265 90%", state.markers === "both" ? " for both TE and TM." : ` for ${state.polarization.toUpperCase()}.`), state.quantity === "highTransmissionCount" && state.markers === "both" && /* @__PURE__ */ React.createElement(React.Fragment, null, " Color shows the lower of the two transmissions."), map.scale !== "power" && /* @__PURE__ */ React.createElement(React.Fragment, null, " Gray indicates undefined phase. ", map.scale === "unwrapped" ? "Unwrapped along x, then y." : "Wrapped to \xB1\u03C0."));
}
function Results({ view, comparison, fieldMap, summary, href, runs = [], runId, librarySource, onChange, onSelectRun }) {
  const state = view?.selection;
  const quantity = state?.quantity;
  const column = orderColumns[quantity];
  return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("style", null, `
      #settings-view:has(#rcwa-results-panel:not([hidden])) #settings-table:has(tbody:empty) { display: none }
      #rcwa-results-panel .rcwa-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin: 10px 0 }
      #rcwa-results-panel .rcwa-controls label { display: inline-flex; gap: 6px; align-items: center; flex-wrap: wrap; color: var(--muted) }
      #rcwa-results-panel .rcwa-controls select { max-width: 100%; padding: 4px 6px; border: 1px solid var(--line, #334457); border-radius: 4px; color: #edf4fb; background: #152331; font: inherit }
      #rcwa-results-panel output { color: #7fdfce }
      #rcwa-results-panel details { margin: 10px 0 }
    `), /* @__PURE__ */ React.createElement("div", { className: "rcwa-controls" }, runs.length > 1 && /* @__PURE__ */ React.createElement("label", null, "Study ", /* @__PURE__ */ React.createElement(
    "select",
    {
      "data-result-run": "",
      value: runId ?? "",
      onChange: (event) => onSelectRun?.(event.currentTarget.value)
    },
    runs.map((run) => /* @__PURE__ */ React.createElement("option", { key: run.runId, value: run.runId }, run.label))
  )), /* @__PURE__ */ React.createElement("span", { role: "status", "data-spectrum-summary": "" }, summary)), comparison && /* @__PURE__ */ React.createElement(ConvergenceResults, { comparison, onChange }), fieldMap && /* @__PURE__ */ React.createElement(FieldMapResults, { view: fieldMap, onChange }), view?.available && state && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "rcwa-controls" }, (view.grid?.canSwitchView || view.canChangeScope) && /* @__PURE__ */ React.createElement(GridControls, { view, onChange }), !["balance", "absorption"].includes(quantity) && (state.scope !== "total" || quantity === "highTransmissionCount") && /* @__PURE__ */ React.createElement("label", null, "Order ", /* @__PURE__ */ React.createElement(
    "select",
    {
      "data-order": "",
      value: state.order,
      onChange: (event) => onChange?.({ order: view.vector ? event.currentTarget.value : Number(event.currentTarget.value) })
    },
    view.orders.map((order) => /* @__PURE__ */ React.createElement("option", { key: order, value: order }, orderLabel(order)))
  )), !!view.rows.length && quantity !== "jonesMatrix" && quantity !== "highTransmissionCount" && /* @__PURE__ */ React.createElement("label", null, quantity === "vectorPhase" ? "Incident polarization" : "Polarization", " ", /* @__PURE__ */ React.createElement(
    "select",
    {
      "data-polarization": "",
      value: state.polarization,
      onChange: (event) => onChange?.({ polarization: event.currentTarget.value })
    },
    view.polarizations.map(({ key, label }) => /* @__PURE__ */ React.createElement("option", { key, value: key }, label))
  )), quantity === "vectorPhase" && /* @__PURE__ */ React.createElement("label", null, "Outgoing side ", /* @__PURE__ */ React.createElement(
    "select",
    {
      value: state.phaseSide,
      onChange: (event) => onChange?.({ phaseSide: event.currentTarget.value })
    },
    /* @__PURE__ */ React.createElement("option", { value: "transmitted" }, "Transmission"),
    /* @__PURE__ */ React.createElement("option", { value: "reflected" }, "Reflection")
  )), ["phase", "vectorPhase"].includes(quantity) && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("label", null, "Phase reference ", /* @__PURE__ */ React.createElement("select", { value: state.phaseMode, onChange: (event) => onChange?.({ phaseMode: event.currentTarget.value }) }, /* @__PURE__ */ React.createElement("option", { value: "absolute" }, "Absolute phase"), /* @__PURE__ */ React.createElement("option", { value: "relative" }, "Relative to no-column reference"))), " ", view.grid && state.map && /* @__PURE__ */ React.createElement("label", null, "2D unwrap ", /* @__PURE__ */ React.createElement("select", { value: state.phaseUnwrap, onChange: (event) => onChange?.({ phaseUnwrap: event.currentTarget.value }) }, /* @__PURE__ */ React.createElement("option", { value: "wrapped" }, "Wrapped"), /* @__PURE__ */ React.createElement("option", { value: "2d" }, "Unwrapped (x then y)"))))), /* @__PURE__ */ React.createElement("div", { className: "rcwa-controls" }, view.fixedPoints && /* @__PURE__ */ React.createElement(React.Fragment, null, quantity !== "highTransmissionCount" && /* @__PURE__ */ React.createElement("label", null, state.map ? "Line cut along" : "Horizontal axis", " ", /* @__PURE__ */ React.createElement("select", { "data-horizontal": "", value: state.horizontal, onChange: (event) => onChange?.({ horizontal: event.currentTarget.value, sliceIndex: state.pointIndex, pointIndex: state.sliceIndex }) }, view.grid ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("option", { value: "parameter" }, view.grid.x), /* @__PURE__ */ React.createElement("option", { value: "secondParameter" }, view.grid.y)) : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("option", { value: "wavelength" }, "Wavelength"), /* @__PURE__ */ React.createElement("option", { value: "parameter" }, "Parameter")))), /* @__PURE__ */ React.createElement("label", null, !state.map && "Fixed ", view.fixedLabel, " ", /* @__PURE__ */ React.createElement(
    "select",
    {
      "data-slice-index": "",
      value: state.sliceIndex,
      onChange: (event) => onChange?.({ sliceIndex: Number(event.currentTarget.value) })
    },
    view.fixedPoints.map((value, i) => /* @__PURE__ */ React.createElement("option", { key: i, value: i }, value))
  ))), !!view.rows.length && (quantity !== "highTransmissionCount" || state.map) && /* @__PURE__ */ React.createElement("label", null, view.pointLabel, " ", /* @__PURE__ */ React.createElement(
    "select",
    {
      "data-wavelength": "",
      value: state.pointIndex,
      onChange: (event) => onChange?.({ pointIndex: Number(event.currentTarget.value) })
    },
    view.points.map((value, i) => /* @__PURE__ */ React.createElement("option", { key: i, value: i }, value))
  ))), /* @__PURE__ */ React.createElement(MapDetails, { view }), ["phase", "vectorPhase"].includes(quantity) && state.phaseMode === "relative" && /* @__PURE__ */ React.createElement("p", null, "Relative phase is the phase difference from a stack with every patterned layer replaced by its background at the same thickness. Both field amplitudes must exceed 10", /* @__PURE__ */ React.createElement("sup", null, "\u221212"), "."), view.note && /* @__PURE__ */ React.createElement("p", { "data-plot-note": "" }, view.note)), view?.rows.length > 0 && state && /* @__PURE__ */ React.createElement(React.Fragment, null, quantity === "angle" && view.directions.length > 0 && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("strong", null, "Diffraction angles for order ", orderLabel(state.order))), /* @__PURE__ */ React.createElement("table", { "aria-label": "Selected order direction and outgoing power" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Side"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "State"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "k/k\u2080"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Diffraction angle \u03B8 (\xB0)"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Azimuth (\xB0)"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "s (%)"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "p (%)"))), /* @__PURE__ */ React.createElement("tbody", null, view.directions.map((direction) => /* @__PURE__ */ React.createElement("tr", { key: direction.side }, /* @__PURE__ */ React.createElement("th", { scope: "row" }, direction.side), /* @__PURE__ */ React.createElement("td", null, direction.propagation), /* @__PURE__ */ React.createElement("td", null, direction.k), /* @__PURE__ */ React.createElement("td", null, direction.polarAngle), /* @__PURE__ */ React.createElement("td", null, direction.azimuth), /* @__PURE__ */ React.createElement("td", null, direction.s), /* @__PURE__ */ React.createElement("td", null, direction.p))))), /* @__PURE__ */ React.createElement("p", null, "\u03B8 is measured from the outward normal on each side. Azimuth is measured from +x toward +y.", view.vector ? " k\u2093 = k\u2093,in \u2212 2\u03C0m/P\u2093 and k\u1D67 = k\u1D67,in \u2212 2\u03C0n/P\u1D67." : " k\u2093 = k\u2093,in \u2212 2\u03C0m/P\u2093.")), quantity === "vectorPhase" && view.vectorPhase && /* @__PURE__ */ React.createElement(VectorPhaseDetails, { data: view.vectorPhase, order: state.order }), column && /* @__PURE__ */ React.createElement("details", { open: view.points.length === 1 || void 0 }, /* @__PURE__ */ React.createElement("summary", null, "Diffraction orders at selected point"), /* @__PURE__ */ React.createElement("table", { "aria-label": "Per-order diffraction results" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { scope: "col" }, view.vector ? "(m, n)" : "m"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, column.label), quantity === "phase" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Absolute phase (deg)"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "Relative phase (deg)")), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "State"))), /* @__PURE__ */ React.createElement("tbody", null, view.rows.map((row) => /* @__PURE__ */ React.createElement("tr", { key: row.order }, /* @__PURE__ */ React.createElement("th", { scope: "row" }, orderLabel(row.order)), /* @__PURE__ */ React.createElement("td", null, row[column.key]), quantity === "phase" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("td", null, row.phase), /* @__PURE__ */ React.createElement("td", null, row.relativePhase)), /* @__PURE__ */ React.createElement("td", null, quantity === "reflection" ? row.reflectedState : row.transmittedState)))))), quantity === "balance" && /* @__PURE__ */ React.createElement("p", null, view.balance), quantity === "absorption" && /* @__PURE__ */ React.createElement(LayerAbsorption, { rows: view.absorption.rows, total: view.absorption.total })), quantity === "jonesMatrix" && view?.vector && /* @__PURE__ */ React.createElement(JonesMatrix, { data: view.jonesMatrix }), quantity === "highTransmissionCount" && /* @__PURE__ */ React.createElement(HighTransmissionCount, { data: view?.highTransmissionCount }), view?.symmetryCheck && /* @__PURE__ */ React.createElement(PolarizationSymmetry, { check: view.symmetryCheck }), view && /* @__PURE__ */ React.createElement(UnitLibraryExport, { source: librarySource, runId }), href && /* @__PURE__ */ React.createElement("a", { href, target: "_blank", rel: "noopener" }, "Open full diffraction data (JSON)"));
}
function EditorPanels({ headings, view, handlers }) {
  return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(Section, { name: "illumination", headings }, view.angle && /* @__PURE__ */ React.createElement(AngleSweep, { view: view.angle, status: view.studyStatus, onChange: handlers.onAngleChange }), /* @__PURE__ */ React.createElement(Illumination, { setup: view.illumination ?? {}, definitionError: view.definitionError })), /* @__PURE__ */ React.createElement(Section, { name: "film", headings }, /* @__PURE__ */ React.createElement(FilmStack, { films: view.films ?? [] })), /* @__PURE__ */ React.createElement(Section, { name: "custom-geometry", headings }, /* @__PURE__ */ React.createElement("p", null, "Right-click Layers in the task tree to add layers. Drag layers to change their order from the incident side.")), Object.entries(view.studies ?? {}).map(([name, study]) => /* @__PURE__ */ React.createElement(Section, { key: name, name, headings }, /* @__PURE__ */ React.createElement(
    Study,
    {
      view: study,
      convergence: view.convergence,
      fieldMap: view.fieldMapStudy,
      disabled: view.studyDisabled,
      summary: view.studySummary,
      status: view.studyStatus,
      onChange: (changes) => handlers.onSweepChange(name, changes),
      onConvergenceChange: handlers.onConvergenceChange,
      onFieldMapChange: handlers.onFieldMapChange
    }
  ))), /* @__PURE__ */ React.createElement(Section, { name: "results", headings }, /* @__PURE__ */ React.createElement(
    Results,
    {
      view: view.results,
      comparison: view.comparison,
      fieldMap: view.fieldMap,
      summary: view.summary,
      href: view.href,
      runs: view.runs,
      runId: view.runId,
      librarySource: view.librarySource,
      onChange: handlers.onResultChange,
      onSelectRun: handlers.onSelectRun
    }
  )));
}
function mountRcwaPanels(settingsView, headings, handlers) {
  const host = settingsView.ownerDocument.createElement("div");
  settingsView.append(host);
  try {
    const root = mountReactComponent(host, EditorPanels, { headings, handlers, view: {} });
    return {
      /** @param {PanelView} view */
      update(view) {
        root.update({ headings, handlers, view });
      },
      dispose() {
        root.dispose();
        host.remove();
      }
    };
  } catch (error) {
    host.remove();
    throw error;
  }
}
export {
  mountRcwaPanels
};

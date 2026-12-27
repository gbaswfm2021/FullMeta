import React from '@fullmeta/module/shared/react/react-runtime.js';
import {mountReactComponent} from '@fullmeta/module/shared/react/mount.js';
import {incidentVectors} from './geometry-preview.js';
import {orderLabel} from '../js/result-explorer.js';
import {mapCellText} from '../js/phase-map.js';
import {unitLibraryData, unitLibraryFile} from '../js/unit-library.js';
import {FieldMapResults, FieldMapStudy, LayerAbsorption} from './field-panels.js';

/** @typedef {ReturnType<import('../js/parameter-sweep.js').sweepView>} SweepView */
/** @typedef {ReturnType<import('../js/parameter-sweep.js').angleSweepView>} AngleSweepView */
/** @typedef {{spectrum:object, result:object, referenceAt?:(index:number)=>any}} LibrarySource */
/** @typedef {ReturnType<import('../js/result-explorer.js').resultExplorerView>} ResultView */
/** @typedef {ReturnType<import('../js/convergence.js').convergenceView>} ConvergenceView */
/** @typedef {ReturnType<import('../js/convergence.js').convergenceResult>} Comparison */
/** @typedef {{illumination?: {incidenceAngleDeg:number, azimuthAngleDeg?:number, incidentIndex:number, polarization:string, vector?:boolean}, films?: ReturnType<import('./geometry-preview.js').filmStack>, definitionError?: string, studies?: Record<string, SweepView>, studyDisabled?: boolean, studySummary?: string, studyStatus?: string, angle?: AngleSweepView, convergence?: ConvergenceView, fieldMapStudy?: ReturnType<import('../js/field-map.js').fieldMapView>, fieldMap?: ReturnType<import('../js/field-map.js').fieldMapResult>, comparison?: Comparison, results?: ResultView, librarySource?: LibrarySource, summary?: string, href?: string, runs?: {runId:string,label:string}[], runId?: string}} PanelView */
/** @typedef {{onSweepChange:(section:string, changes:Record<string,string|boolean>)=>void, onConvergenceChange:(changes:Record<string,string|boolean>)=>void, onFieldMapChange:(changes:Record<string,string>)=>void, onAngleChange:(changes:Record<string,string>)=>void, onResultChange:(changes:Record<string,string|number|undefined>)=>void, onSelectRun:(runId:string)=>void}} PanelHandlers */

function Section({ name, headings, children }) {
  const id = `rcwa-${name}-panel`;
  return <section id={id} className="settings-panel" data-model-editor-panel="" hidden>
    <h3 data-model-editor-panel-heading="">{headings[id]}</h3>
    {children}
  </section>;
}

function componentText(value) {
  return Math.abs(value) < 5e-12 ? '0' : String(Number(value.toPrecision(6)));
}

function Illumination({ setup, definitionError }) {
  const vectors = definitionError ? null : incidentVectors(setup);
  const rows = vectors ? [
    { label: 'k/k₀', mode: setup.polarization === 'TE+TM' ? 'TE and TM' : setup.polarization, vector: vectors.k },
    ...vectors.cases.flatMap(mode => [
      { label: 'Ê', mode: mode.name, vector: mode.electric },
      { label: 'Ĥ', mode: mode.name, vector: mode.magnetic },
    ]),
  ] : [];
  return <>
    <p>A plane wave enters the first layer from the incident medium (Materials).
      {setup.vector ? ' The lattice repeats along x and y, and the stack extends along +z.'
        : ' The grating repeats along x, is invariant along y, and the stack extends along +z.'}</p>
    <p>TE (s) has <b>E</b> perpendicular to the plane of incidence.<br />
      TM (p) has <b>H</b> perpendicular to the plane of incidence.</p>
    {setup.vector && <p>Azimuth φ rotates the plane of incidence from +x toward +y. At normal incidence it sets the transverse TE and TM axes.</p>}
    <p>{vectors ? `nᵢₙ = ${componentText(setup.incidentIndex)} · θ = ${componentText(vectors.angle)}°${setup.vector ? ` · φ = ${componentText(vectors.azimuth)}°` : ''}`
      : definitionError || 'Enter a valid incident index and angle to view the vectors.'}</p>
    {vectors && <table aria-label="Incident vector components"><thead><tr>
      <th scope="col">Vector</th><th scope="col">Solve</th><th scope="col">x</th><th scope="col">y</th><th scope="col">z</th>
    </tr></thead><tbody>{rows.map(({ label, mode, vector }) => <tr key={`${label}/${mode}`}>
      <th scope="row">{label}</th><td>{mode}</td>
      {vector.map((value, i) => <td key={i}>{componentText(value)}</td>)}
    </tr>)}</tbody></table>}
    <p>k₀ = 2π/λ₀. Ê and Ĥ give unit field directions. The physical amplitudes satisfy |E|/|H| = ηᵢₙ.</p>
    <p>Only {setup.vector ? 'order (m, n) = (0, 0)' : 'order m = 0'} is incident. Power efficiencies are normalized to each incident polarization.</p>
  </>;
}

/** @param {{view:AngleSweepView, status?:string, onChange:PanelHandlers['onAngleChange']}} props */
function AngleSweep({ view, status, onChange }) {
  const { draft, defaultWavelength, disabled, issue } = view;
  return <details>
    <summary>Incidence angle sweep</summary>
    <p>Scan signed inclination θ at a fixed wavelength. The azimuth and polarization come from Illumination.</p>
    <p><label>Start angle (°) <input inputMode="decimal" value={draft.start} disabled={disabled}
      onChange={event => onChange({ start: event.currentTarget.value })} /></label>{' '}
    <label>End angle (°) <input inputMode="decimal" value={draft.stop} disabled={disabled}
      onChange={event => onChange({ stop: event.currentTarget.value })} /></label></p>
    <p><label>Angle points <input inputMode="numeric" value={draft.points} disabled={disabled}
      onChange={event => onChange({ points: event.currentTarget.value })} /></label>{' '}
    <label>Fixed wavelength (µm) <input inputMode="decimal" value={draft.wavelength} disabled={disabled}
      placeholder={defaultWavelength === null ? undefined : String(defaultWavelength)}
      onChange={event => onChange({ wavelength: event.currentTarget.value })} /></label></p>
    {issue && <p role="status">{issue}</p>}
    <button className="button" type="button" data-rcwa-run-angle-sweep=""
      disabled={disabled || Boolean(issue)}>Run Incidence Angle Sweep</button>
    <p role="status">{status}</p>
  </details>;
}

function FilmStack({ films }) {
  return <>
    <p>Layer order from the incident side toward the finite substrate.</p>
    <table aria-label="Fourteen coating layers"><thead><tr>
      <th scope="col">Layer</th><th scope="col">Material</th><th scope="col">Thickness</th>
    </tr></thead><tbody>{films.map(({ id, material, thickness }) => <tr key={id}>
      <th scope="row">{id}</th><td>{material}</td><td>{Number(thickness.toPrecision(6))} µm</td>
    </tr>)}</tbody></table>
  </>;
}

function Study({ view, convergence, fieldMap, disabled, summary, status, onChange, onConvergenceChange, onFieldMapChange }) {
  return <>
    <p data-sweep="">{summary}</p>
    <button className="button primary" type="button" data-rcwa-run-study="" disabled={disabled}>Run Study</button>
    <p role="status">{status}</p>
    {view && <ParameterSweep view={view} onChange={onChange} />}
    {convergence && <ConvergenceCheck view={convergence} onChange={onConvergenceChange} />}
    {fieldMap && <FieldMapStudy view={fieldMap} onChange={onFieldMapChange} />}
  </>;
}

/** @param {{view:ConvergenceView, onChange:PanelHandlers['onConvergenceChange']}} props */
function ConvergenceCheck({ view, onChange }) {
  const { fields, vector, disabled, issue } = view;
  return <details>
    <summary>Fourier convergence</summary>
    <p>Compare the target order at a fixed wavelength while increasing the Fourier truncation.</p>
    <p><label>Convergence wavelength (µm) <input inputMode="decimal" value={fields.wavelengthUm} disabled={disabled}
      onChange={event => onChange({ wavelengthUm: event.currentTarget.value })} /></label></p>
    <p><label>Target order m <input inputMode="numeric" value={fields.m} disabled={disabled}
      onChange={event => onChange({ m: event.currentTarget.value })} /></label>{' '}
      {vector && <label>Target order n <input inputMode="numeric" value={fields.n} disabled={disabled}
        onChange={event => onChange({ n: event.currentTarget.value })} /></label>}</p>
    <p><label>{vector ? 'Truncations (Mₓ, Mᵧ per line)' : 'Truncations (M per line)'}{' '}
      <textarea rows={3} value={fields.truncations} disabled={disabled}
        onChange={event => onChange({ truncations: event.currentTarget.value })} /></label></p>
    <p><label><input type="checkbox" checked={fields.autoStop} disabled={disabled}
      onChange={event => onChange({ autoStop: event.currentTarget.checked })} /> Stop when converged</label></p>
    <p>The last three cases must agree within tolerance for target and total R and T, across all incident polarizations. Enter up to 16 rows.</p>
    <p><label>Tolerance (percentage points) <input inputMode="decimal" value={fields.tolerance} disabled={disabled}
      onChange={event => onChange({ tolerance: event.currentTarget.value })} /></label></p>
    {issue && <p role="status">{issue}</p>}
    <button type="button" className="button" data-rcwa-run-convergence=""
      disabled={disabled || Boolean(issue)}>Run Convergence Check</button>
  </details>;
}

/** @param {{comparison:NonNullable<Comparison>, onChange:PanelHandlers['onResultChange']}} props */
function ConvergenceResults({ comparison, onChange }) {
  return <>
    {comparison.assessment && <p role="status"><strong>{comparison.assessment}</strong></p>}
    <p>Order {comparison.order} at {comparison.wavelengthUm} µm · {comparison.state}</p>
    <p><label>Outgoing side <select value={comparison.side}
      onChange={event => onChange({ convergenceSide: event.currentTarget.value })}>
      <option value="transmission">Transmission</option><option value="reflection">Reflection</option>
    </select></label>{' '}
      <label>Incident polarization <select value={comparison.polarization}
        onChange={event => onChange({ convergencePolarization: event.currentTarget.value })}>
        {comparison.polarizations.map(key => <option key={key} value={key}>{key.toUpperCase()}</option>)}
      </select></label></p>
    <table aria-label="Convergence of target diffraction efficiency">
      <thead><tr>
        <th scope="col">{comparison.vector ? 'Mₓ, Mᵧ' : 'M'}</th>
        <th scope="col">Harmonics</th><th scope="col">{comparison.sideLabel} (%)</th>
        <th scope="col">Change (percentage points)</th>
      </tr></thead>
      <tbody>{comparison.rows.map(row => <tr key={row.harmonics}>
        <th scope="row">{row.truncation}</th><td>{row.harmonics}</td><td>{row.efficiency}</td><td>{row.delta}</td>
      </tr>)}</tbody>
    </table>
    <p>{comparison.conclusion} Tolerance is {comparison.tolerance} percentage points.</p>
    {comparison.maxReached && <p>The highest case uses the solver's maximum number of harmonics.</p>}
  </>;
}

function PolarizationSymmetry({ check }) {
  if (!check) return null;
  if (!check.eligible) return <details>
    <summary>V/H polarization symmetry check</summary>
    <p>Not evaluated: {check.reason}</p>
    <p>For a 90° rotation check, use a square lattice, normal incidence with azimuth 0°, both TE and TM, and matching x/y dimension sweep values.</p>
  </details>;
  return <details open={!check.passed || undefined}>
    <summary>V/H polarization symmetry check: {check.passed ? 'PASS' : 'FAIL'}</summary>
    <p>{check.comparison}</p>
    <p>Maximum |ΔT|: {check.maxTransmissionDifferencePercent.toPrecision(4)} percentage points
      (tolerance {check.transmissionTolerancePercent.toPrecision(3)}); maximum wrapped |Δφ|: {check.maxPhaseDifferenceDeg.toPrecision(4)}°
      (tolerance {check.phaseToleranceDeg}°); maximum relative complex-field mismatch: {check.maxFieldMismatchPercent.toPrecision(4)}%
      (tolerance {check.fieldTolerancePercent.toPrecision(3)}%).</p>
    <p>The check pairs each TE result at (x size, y size) with TM at the exchanged dimensions and swapped diffraction order. It compares the x/y complex electric-field components after exchanging x and y, at the solver's exit reference plane.</p>
  </details>;
}

function complexCoefficient(value) {
  if (!value) return '—';
  const real = Number(value.real.toPrecision(6));
  const imaginary = Number(Math.abs(value.imaginary).toPrecision(6));
  const sign = value.imaginary < 0 ? '−' : '+';
  return `${real} ${sign} ${imaginary}i  (φ ${value.phase?.toFixed(2) ?? '—'}°)`;
}

function JonesMatrix({ data }) {
  return <details open>
    <summary>Jones matrix</summary>
    {data ? <>
      <p>Selected transmitted order ({data.order.join(', ')}) · {data.state} · {data.reference}</p>
      <p>Rows are outgoing (s, p); columns are incident (TE, TM): J<sub>sp←TE/TM</sub> =
        [[t<sub>s,TE</sub>, t<sub>s,TM</sub>], [t<sub>p,TE</sub>, t<sub>p,TM</sub>]].</p>
      <table aria-label="Complex Jones matrix for selected transmitted diffraction order">
        <thead><tr><th scope="col">Outgoing basis</th><th scope="col">Incident TE</th><th scope="col">Incident TM</th></tr></thead>
        <tbody>{data.rows.map(row => <tr key={row.output}>
          <th scope="row">{row.output}</th><td>{complexCoefficient(row.te)}</td><td>{complexCoefficient(row.tm)}</td>
        </tr>)}</tbody>
      </table>
      <p>Each coefficient is normalized to unit incident electric-field amplitude. The outgoing s/p basis is set by that order's wavevector; phase is absolute at the stated exit plane.</p>
    </> : <p>Run the study with both TE and TM incident polarizations and save the diffraction fields to form the Jones matrix.</p>}
  </details>;
}

function HighTransmissionCount({ data }) {
  if (!data) return <details open>
    <summary>Parameter cells with T ≥ 90%</summary>
    <p>Run a two-parameter sweep first. This summary counts each solved parameter pair once.</p>
  </details>;
  const cellCount = value => value === null ? '—' : `${value} / ${data.total}`;
  return <details open>
    <summary>Parameter cells with T ≥ {data.thresholdPercent}%</summary>
    <p>{data.total} cells in the two-parameter grid. The table separates selected-order efficiency from total transmission summed over all outgoing orders.</p>
    <table aria-label="Counts of parameter-grid cells with transmission of at least 90 percent">
      <thead><tr><th scope="col">Transmission metric</th><th scope="col">TE cells</th><th scope="col">TM cells</th><th scope="col">Both</th></tr></thead>
      <tbody>{data.metrics.map(row => <tr key={row.label}>
        <th scope="row">{row.label}</th><td>{cellCount(row.te)}</td><td>{cellCount(row.tm)}</td><td>{cellCount(row.both)}</td>
      </tr>)}</tbody>
    </table>
  </details>;
}
/** @param {{view:SweepView, onChange:(changes:Record<string,string|boolean>)=>void}} props */
function ParameterSweep({ view, onChange }) {
  const { draft, parameters, unit, secondUnit, defaultWavelength, disabled, help } = view;
  return <details>
    <summary>Parameter sweep</summary>
    <p><label>Sweep type <select value={draft.twoParameters ? 'two' : 'one'} disabled={disabled}
      onChange={event => onChange({ twoParameters: event.currentTarget.value === 'two' })}>
      <option value="one">Single parameter</option>
      <option value="two" disabled={parameters.length < 2}>Two parameters</option>
    </select></label></p>
    <p><label>{draft.twoParameters ? 'Horizontal parameter' : 'Parameter'} <select data-parameter="" value={draft.symbol} disabled={disabled}
      onChange={event => onChange({ symbol: event.currentTarget.value, start: '', stop: '' })}>
      <option value="">Choose parameter…</option>
      {parameters.filter(({ symbol }) => !draft.twoParameters || symbol !== draft.secondSymbol)
        .map(({ symbol }) => <option key={symbol} value={symbol}>{symbol}</option>)}
    </select></label>{unit && ` Range unit: ${unit}`}</p>
    <p>
      <label>Start <input data-start="" inputMode="decimal" value={draft.start} disabled={disabled}
        onChange={event => onChange({ start: event.currentTarget.value })} /></label>{' '}
      <label>End <input data-stop="" inputMode="decimal" value={draft.stop} disabled={disabled}
        onChange={event => onChange({ stop: event.currentTarget.value })} /></label>
    </p>
    <p><label>Parameter points <input data-points="" inputMode="numeric" value={draft.points} disabled={disabled}
      onChange={event => onChange({ points: event.currentTarget.value })} /></label></p>
    {draft.twoParameters && <>
      <p><label>Vertical parameter <select value={draft.secondSymbol} disabled={disabled}
        onChange={event => onChange({ secondSymbol: event.currentTarget.value, secondStart: '', secondStop: '' })}>
        <option value="">Choose parameter…</option>
        {parameters.filter(({ symbol }) => symbol !== draft.symbol)
          .map(({ symbol }) => <option key={symbol} value={symbol}>{symbol}</option>)}
      </select></label>{secondUnit && ` Range unit: ${secondUnit}`}</p>
      <p>
        <label>Vertical start <input inputMode="decimal" value={draft.secondStart} disabled={disabled}
          onChange={event => onChange({ secondStart: event.currentTarget.value })} /></label>{' '}
        <label>Vertical end <input inputMode="decimal" value={draft.secondStop} disabled={disabled}
          onChange={event => onChange({ secondStop: event.currentTarget.value })} /></label>
      </p>
      <p><label>Vertical points <input inputMode="numeric" value={draft.secondPoints} disabled={disabled}
        onChange={event => onChange({ secondPoints: event.currentTarget.value })} /></label></p>
    </>}
    {!draft.twoParameters && <p><label><input data-wavelength-sweep="" type="checkbox" checked={draft.useWavelengthRange} disabled={disabled}
      onChange={event => onChange({ useWavelengthRange: event.currentTarget.checked })} /> Use wavelength range from Study</label></p>}
    {(draft.twoParameters || !draft.useWavelengthRange) && <p><label>Fixed wavelength (µm) <input data-wavelength="" inputMode="decimal"
      value={draft.wavelength} placeholder={defaultWavelength === null ? undefined : String(defaultWavelength)} disabled={disabled}
      onChange={event => onChange({ wavelength: event.currentTarget.value })} /></label></p>}
    <p data-sweep-help="">{help}</p>
    <button type="button" className="button" data-rcwa-run-parameter-sweep="" disabled={disabled}>Run Parameter Sweep</button>
  </details>;
}

/** @param {{source?:LibrarySource, runId?:string}} props */
function UnitLibraryExport({ source, runId }) {
  const [open, setOpen] = React.useState(false);
  const [polarization, setPolarization] = React.useState('te');
  const [feedback, setFeedback] = React.useState(null);
  const { spectrum, result, referenceAt } = source ?? {};
  const data = React.useMemo(() => open && result ? unitLibraryData(spectrum, result, referenceAt) : null,
    [open, spectrum, result, referenceAt]);
  const validMode = mode => data?.rows.filter(row => row[mode].phase !== null
    && row[mode].power > 0 && row[mode].power <= 1 + 1e-8).length >= 2;
  const selected = validMode(polarization) ? polarization : validMode('te') ? 'te' : 'tm';
  const jaxIssue = data?.jaxIssue || (!validMode(selected)
    ? 'JAX JSON needs at least two cells with finite phase and positive co-polar transmission.' : '');

  function download(format, document) {
    try {
      const { blob, count } = unitLibraryFile(data, format, selected);
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      link.download = `rcwa-unit-library-${runId}${format === 'json' ? `-${selected}` : ''}.${format}`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
      setFeedback({ runId, message: `Exported ${count} ${format === 'json' ? 'unit cells' : 'samples'}.` });
    } catch (error) {
      setFeedback({ runId, message: error.message });
    }
  }

  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Unit cell library export</summary>
    {data ? <>
      <p>{data.rows.length} samples · zero-order transmission and exit phase · all-order T, R and 1−R−T</p>
      <p>{['csv', 'npz'].map(format => <React.Fragment key={format}>
        <button type="button" className="button" onClick={event => download(format, event.currentTarget.ownerDocument)}>
          Export {format.toUpperCase()}
        </button>{' '}
      </React.Fragment>)}</p>
      <p><label>JAX library polarization <select value={selected} disabled={Boolean(jaxIssue)}
        onChange={event => setPolarization(event.currentTarget.value)}>
        <option value="te" disabled={!validMode('te')}>TE</option>
        <option value="tm" disabled={!validMode('tm')}>TM</option>
      </select></label>{' '}
      <button type="button" className="button" disabled={Boolean(jaxIssue)}
        onClick={event => download('json', event.currentTarget.ownerDocument)}>Export JAX JSON</button></p>
      <p>{jaxIssue || 'JAX JSON uses co-polar field amplitude and phase for one polarization. Up to 256 valid cells are evenly sampled in scan order.'}</p>
      {feedback?.runId === runId && <p role="status">{feedback?.message}</p>}
    </> : <p>Select a completed RCWA study with diffraction data.</p>}
  </details>;
}

const orderColumns = {
  transmission: { key: 'transmitted', label: 'T (%)' },
  reflection: { key: 'reflected', label: 'R (%)' },
  phase: { key: 'transmitted', label: 'T (%)' },
};

/** @param {{data:NonNullable<ResultView['vectorPhase']>, order:string|number}} props */
function VectorPhaseDetails({ data, order }) {
  const numeric = value => value === undefined ? '—' : String(Number(value.toPrecision(7)));
  return <>
    <p>Order {orderLabel(order)} · {data.state} · <strong>{data.reference}</strong></p>
    <table aria-label="Selected order complex electric-field amplitudes">
      <thead><tr>
        <th scope="col">Outgoing component</th><th scope="col">Real</th><th scope="col">Imaginary</th>
        <th scope="col">Magnitude</th><th scope="col">Absolute phase (deg)</th><th scope="col">Relative phase (deg)</th>
      </tr></thead>
      <tbody>{['s', 'p'].map(key => {
        const component = data[key];
        return <tr key={key}>
          <th scope="row">{key}</th><td>{numeric(component?.real)}</td><td>{numeric(component?.imaginary)}</td>
          <td>{numeric(component?.magnitude)}</td><td>{component?.phase?.toFixed(2) ?? '—'}</td><td>{data.relativePhase?.[key]?.toFixed(2) ?? '—'}</td>
        </tr>;
      })}</tbody>
    </table>
    <p>Electric-field coefficients are relative to a unit incident field at the entrance plane.
      Reflection is referenced to the entrance and transmission to the exit of the finite stack.
      The time convention is e<sup>+iωt</sup>, with forward propagation e<sup>−ik<sub>z</sub>z</sup>.</p>
    <p>s is perpendicular to the outgoing incidence plane. The tangential direction of p follows the transverse
      wavevector on either side. At normal exit, the incident azimuth fixes the basis.
      Phase is shown for magnitudes above 10<sup>−12</sup> and wrapped to ±180°.</p>
    {data.state === 'Evanescent' && <p>These are evanescent field coefficients at the reference plane.
      The p basis is continued to complex longitudinal wavevector. Normal power is zero.</p>}
    {data.state === 'Grazing cutoff' && <p>At grazing cutoff the p field cannot be recovered from its tangential
      component. Normal power is zero.</p>}
  </>;
}

/** @param {{view:ResultView, onChange:PanelHandlers['onResultChange']}} props */
function GridControls({ view, onChange }) {
  const { grid, selection: state, parameterMap: map } = view;
  const phase = state.quantity === 'phase' || state.quantity === 'vectorPhase';
  const counts = state.quantity === 'highTransmissionCount';
  return <>
    {grid?.canSwitchView && <label>{phase ? 'Phase view' : 'Power view'} <select data-grid-view="" value={state.map ? 'map' : 'slice'}
      onChange={event => onChange({ gridView: event.currentTarget.value })}>
      <option value="map">{phase ? '2D phase map' : '2D power map'}</option><option value="slice">Line cut</option>
    </select></label>}
    {view.canChangeScope && <label>{counts ? 'Map power' : 'Power'} <select data-power-scope="" value={state.scope}
      onChange={event => onChange({ scope: event.currentTarget.value })}>
      <option value="order">Selected order</option><option value="total">All orders</option>
    </select></label>}
    {map && state.quantity === 'vectorPhase' && <label>Field component <select value={state.component}
      onChange={event => onChange({ component: event.currentTarget.value })}>
      <option value="s">s</option><option value="p">p</option>
    </select></label>}
    {grid?.canMark && <label>Mark T ≥ 90% <select data-mark-transmission="" value={state.markers}
      onChange={event => onChange({ markers: event.currentTarget.value })}>
      <option value="off">Off</option><option value="current">{state.polarization.toUpperCase()}</option>
      {view.polarizations.length === 2 && <option value="both">Both TE and TM</option>}
    </select></label>}
  </>;
}

/** @param {{view:ResultView}} props */
function MapDetails({ view }) {
  const { parameterMap: map, selection: state } = view;
  if (!map) return null;
  return <p>
    <output data-map-value=""><strong>{mapCellText(map)}</strong></output>
    {map.marked && <> · Dots mark {map.marked.filter(Boolean).length} of {map.marked.length} cells with {state.scope === 'total' ? 'all-order' : 'selected-order'} T ≥ 90%
      {state.markers === 'both' ? ' for both TE and TM.' : ` for ${state.polarization.toUpperCase()}.`}</>}
    {state.quantity === 'highTransmissionCount' && state.markers === 'both' && <> Color shows the lower of the two transmissions.</>}
    {map.scale !== 'power' && <> Gray indicates undefined phase. {map.scale === 'unwrapped' ? 'Unwrapped along x, then y.' : 'Wrapped to ±π.'}</>}
  </p>;
}

/** @param {{view?:ResultView, comparison?:Comparison, fieldMap?:PanelView['fieldMap'], summary?:string, href?:string, runs?:PanelView['runs'], runId?:string, librarySource?:LibrarySource, onChange:PanelHandlers['onResultChange'], onSelectRun:PanelHandlers['onSelectRun']}} props */
function Results({ view, comparison, fieldMap, summary, href, runs = [], runId, librarySource, onChange, onSelectRun }) {
  const state = view?.selection;
  const quantity = state?.quantity;
  const column = orderColumns[quantity];
  return <>
    <style>{`
      #settings-view:has(#rcwa-results-panel:not([hidden])) #settings-table:has(tbody:empty) { display: none }
      #rcwa-results-panel .rcwa-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin: 10px 0 }
      #rcwa-results-panel .rcwa-controls label { display: inline-flex; gap: 6px; align-items: center; flex-wrap: wrap; color: var(--muted) }
      #rcwa-results-panel .rcwa-controls select { max-width: 100%; padding: 4px 6px; border: 1px solid var(--line, #334457); border-radius: 4px; color: #edf4fb; background: #152331; font: inherit }
      #rcwa-results-panel output { color: #7fdfce }
      #rcwa-results-panel details { margin: 10px 0 }
    `}</style>
    <div className="rcwa-controls">
      {runs.length > 1 && <label>Study <select data-result-run="" value={runId ?? ''}
        onChange={event => onSelectRun?.(event.currentTarget.value)}>
        {runs.map(run => <option key={run.runId} value={run.runId}>{run.label}</option>)}
      </select></label>}
      <span role="status" data-spectrum-summary="">{summary}</span>
    </div>
    {comparison && <ConvergenceResults comparison={comparison} onChange={onChange} />}
    {fieldMap && <FieldMapResults view={fieldMap} onChange={onChange} />}
    {view?.available && state && <>
      <div className="rcwa-controls">
        {(view.grid?.canSwitchView || view.canChangeScope) && <GridControls view={view} onChange={onChange} />}
        {!['balance', 'absorption'].includes(quantity) && (state.scope !== 'total' || quantity === 'highTransmissionCount') && <label>Order <select data-order="" value={state.order}
          onChange={event => onChange?.({ order: view.vector ? event.currentTarget.value : Number(event.currentTarget.value) })}>
          {view.orders.map(order => <option key={order} value={order}>{orderLabel(order)}</option>)}
        </select></label>}
        {!!view.rows.length && quantity !== 'jonesMatrix' && quantity !== 'highTransmissionCount' && <label>{quantity === 'vectorPhase' ? 'Incident polarization' : 'Polarization'} <select data-polarization="" value={state.polarization}
          onChange={event => onChange?.({ polarization: event.currentTarget.value })}>
          {view.polarizations.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
        </select></label>}
        {quantity === 'vectorPhase' && <label>Outgoing side <select value={state.phaseSide}
          onChange={event => onChange?.({ phaseSide: event.currentTarget.value })}>
          <option value="transmitted">Transmission</option><option value="reflected">Reflection</option>
        </select></label>}
        {['phase', 'vectorPhase'].includes(quantity) && <>
          <label>Phase reference <select value={state.phaseMode} onChange={event =>
            onChange?.({ phaseMode: event.currentTarget.value })}>
            <option value="absolute">Absolute phase</option>
            <option value="relative">Relative to no-column reference</option>
          </select></label>{' '}
          {view.grid && state.map && <label>2D unwrap <select value={state.phaseUnwrap} onChange={event =>
            onChange?.({ phaseUnwrap: event.currentTarget.value })}>
            <option value="wrapped">Wrapped</option><option value="2d">Unwrapped (x then y)</option>
          </select></label>}
        </>}
      </div>
      <div className="rcwa-controls">
        {view.fixedPoints && <>
          {quantity !== 'highTransmissionCount' && <label>{state.map ? 'Line cut along' : 'Horizontal axis'} <select data-horizontal="" value={state.horizontal} onChange={event =>
            onChange?.({ horizontal: event.currentTarget.value, sliceIndex: state.pointIndex, pointIndex: state.sliceIndex })}>
            {view.grid ? <>
              <option value="parameter">{view.grid.x}</option><option value="secondParameter">{view.grid.y}</option>
            </> : <><option value="wavelength">Wavelength</option><option value="parameter">Parameter</option></>}
          </select></label>}
          <label>{!state.map && 'Fixed '}{view.fixedLabel} <select data-slice-index="" value={state.sliceIndex}
            onChange={event => onChange?.({ sliceIndex: Number(event.currentTarget.value) })}>
            {view.fixedPoints.map((value, i) => <option key={i} value={i}>{value}</option>)}
          </select></label>
        </>}
        {!!view.rows.length && (quantity !== 'highTransmissionCount' || state.map) && <label>{view.pointLabel} <select data-wavelength="" value={state.pointIndex}
          onChange={event => onChange?.({ pointIndex: Number(event.currentTarget.value) })}>
          {view.points.map((value, i) => <option key={i} value={i}>{value}</option>)}
        </select></label>}
      </div>
      <MapDetails view={view} />
      {['phase', 'vectorPhase'].includes(quantity) && state.phaseMode === 'relative' && <p>
        Relative phase is the phase difference from a stack with every patterned layer replaced by its background at the same thickness.
        Both field amplitudes must exceed 10<sup>−12</sup>.
      </p>}
      {view.note && <p data-plot-note="">{view.note}</p>}
    </>}
    {view?.rows.length > 0 && state && <>
      {quantity === 'angle' && view.directions.length > 0 && <>
        <p><strong>Diffraction angles for order {orderLabel(state.order)}</strong></p>
        <table aria-label="Selected order direction and outgoing power"><thead><tr>
          <th scope="col">Side</th><th scope="col">State</th><th scope="col">k/k₀</th>
          <th scope="col">Diffraction angle θ (°)</th><th scope="col">Azimuth (°)</th><th scope="col">s (%)</th><th scope="col">p (%)</th>
        </tr></thead><tbody>{view.directions.map(direction => <tr key={direction.side}>
          <th scope="row">{direction.side}</th><td>{direction.propagation}</td><td>{direction.k}</td>
          <td>{direction.polarAngle}</td><td>{direction.azimuth}</td><td>{direction.s}</td><td>{direction.p}</td>
        </tr>)}</tbody></table>
        <p>θ is measured from the outward normal on each side. Azimuth is measured from +x toward +y.
          {view.vector ? ' kₓ = kₓ,in − 2πm/Pₓ and kᵧ = kᵧ,in − 2πn/Pᵧ.'
            : ' kₓ = kₓ,in − 2πm/Pₓ.'}</p>
      </>}
      {quantity === 'vectorPhase' && view.vectorPhase && <VectorPhaseDetails data={view.vectorPhase} order={state.order} />}
      {column && <details open={view.points.length === 1 || undefined}>
        <summary>Diffraction orders at selected point</summary>
        <table aria-label="Per-order diffraction results"><thead><tr>
          <th scope="col">{view.vector ? '(m, n)' : 'm'}</th><th scope="col">{column.label}</th>
          {quantity === 'phase' && <><th scope="col">Absolute phase (deg)</th><th scope="col">Relative phase (deg)</th></>}
          <th scope="col">State</th>
        </tr></thead><tbody>{view.rows.map(row => <tr key={row.order}>
          <th scope="row">{orderLabel(row.order)}</th><td>{row[column.key]}</td>
          {quantity === 'phase' && <><td>{row.phase}</td><td>{row.relativePhase}</td></>}
          <td>{quantity === 'reflection' ? row.reflectedState : row.transmittedState}</td>
        </tr>)}</tbody></table>
      </details>}
      {quantity === 'balance' && <p>{view.balance}</p>}
      {quantity === 'absorption' && <LayerAbsorption rows={view.absorption.rows} total={view.absorption.total} />}
    </>}
    {quantity === 'jonesMatrix' && view?.vector && <JonesMatrix data={view.jonesMatrix} />}
    {quantity === 'highTransmissionCount' && <HighTransmissionCount data={view?.highTransmissionCount} />}
    {view?.symmetryCheck && <PolarizationSymmetry check={view.symmetryCheck} />}
    {view && <UnitLibraryExport source={librarySource} runId={runId} />}
    {href && <a href={href} target="_blank" rel="noopener">Open full diffraction data (JSON)</a>}
  </>;
}

/** @param {{headings: Record<string,string>, view:PanelView, handlers:PanelHandlers}} props */
function EditorPanels({ headings, view, handlers }) {
  return <>
    <Section name="illumination" headings={headings}>
      {view.angle && <AngleSweep view={view.angle} status={view.studyStatus} onChange={handlers.onAngleChange} />}
      <Illumination setup={view.illumination ?? {}} definitionError={view.definitionError} />
    </Section>
    <Section name="film" headings={headings}><FilmStack films={view.films ?? []} /></Section>
    <Section name="custom-geometry" headings={headings}>
      <p>Right-click Layers in the task tree to add layers. Drag layers to change their order from the incident side.</p>
    </Section>
    {Object.entries(view.studies ?? {}).map(([name, study]) => <Section key={name} name={name} headings={headings}>
      <Study view={study} convergence={view.convergence} fieldMap={view.fieldMapStudy} disabled={view.studyDisabled}
        summary={view.studySummary} status={view.studyStatus} onChange={changes => handlers.onSweepChange(name, changes)}
        onConvergenceChange={handlers.onConvergenceChange} onFieldMapChange={handlers.onFieldMapChange} />
    </Section>)}
    <Section name="results" headings={headings}>
      <Results view={view.results} comparison={view.comparison} fieldMap={view.fieldMap} summary={view.summary} href={view.href} runs={view.runs} runId={view.runId}
        librarySource={view.librarySource} onChange={handlers.onResultChange} onSelectRun={handlers.onSelectRun} />
    </Section>
  </>;
}

/** @param {Element} settingsView @param {Record<string,string>} headings @param {PanelHandlers} handlers */
export function mountRcwaPanels(settingsView, headings, handlers) {
  const host = settingsView.ownerDocument.createElement('div');
  settingsView.append(host);
  try {
    const root = mountReactComponent(host, EditorPanels, { headings, handlers, view: {} });
    return {
      /** @param {PanelView} view */
      update(view) { root.update({ headings, handlers, view }); },
      dispose() { root.dispose(); host.remove(); },
    };
  } catch (error) {
    host.remove();
    throw error;
  }
}

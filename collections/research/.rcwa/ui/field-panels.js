// Study and Results panels for field maps and absorption per layer. Plain React.createElement (no JSX build step).
import React from '@fullmeta/module/shared/react/react-runtime.js';

const h = React.createElement;

function input(label, value, disabled, onChange, inputMode = 'decimal') {
  return h('label', null, `${label} `, h('input', {
    inputMode, value, disabled, onChange: event => onChange(event.currentTarget.value),
  }));
}

/** @param {{view:ReturnType<import('../js/field-map.js').fieldMapView>, onChange:(changes:Record<string,string>)=>void}} props */
export function FieldMapStudy({ view, onChange }) {
  const { fields, vector, disabled, issue } = view;
  const set = key => value => onChange({ [key]: value });
  return h('details', null,
    h('summary', null, 'Field map'),
    h('p', null, 'Record E over one period in an x–z plane at one wavelength, from the incident medium through every layer into the exit medium. z = 0 is the top of the stack and z increases into it.'),
    h('p', null, input('Wavelength (µm)', fields.wavelengthUm, disabled, set('wavelengthUm'))),
    h('p', null, input('z start (µm)', fields.zStartUm, disabled, set('zStartUm')), ' ',
      input('z end (µm)', fields.zEndUm, disabled, set('zEndUm'))),
    h('p', null, input('x points', fields.xPoints, disabled, set('xPoints'), 'numeric'), ' ',
      input('z points', fields.zPoints, disabled, set('zPoints'), 'numeric')),
    vector && h('p', null, input('Plane at y (µm)', fields.yUm, disabled, set('yUm'))),
    issue && h('p', { role: 'status' }, issue),
    h('button', { type: 'button', className: 'button', 'data-rcwa-run-field-map': '', disabled: disabled || Boolean(issue) },
      'Run Field Map'));
}

function absorptionTable(rows, caption) {
  return h('table', { 'aria-label': caption },
    h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Layer'), h('th', { scope: 'col' }, 'Absorbed (%)'))),
    h('tbody', null, rows.map((row, i) => h('tr', { key: i },
      h('th', { scope: 'row' }, row.layer), h('td', null, row.percent)))));
}

/** @param {{view:NonNullable<ReturnType<import('../js/field-map.js').fieldMapResult>>, onChange:(changes:Record<string,string>)=>void}} props */
export function FieldMapResults({ view, onChange }) {
  return h(React.Fragment, null,
    h('p', null, view.summary),
    h('p', null,
      h('label', null, 'Polarization ', h('select', {
        value: view.polarization, onChange: event => onChange({ fieldPolarization: event.currentTarget.value }),
      }, view.polarizations.map(key => h('option', { key, value: key }, key.toUpperCase())))), ' ',
      h('label', null, 'Quantity ', h('select', {
        value: view.quantity, onChange: event => onChange({ fieldQuantity: event.currentTarget.value }),
      }, view.quantities.map(({ key, label }) => h('option', { key, value: key }, label))))),
    h('p', null, 'E is normalized to the incident field (|E₀| = 1) and uses exp(+iωt): Re E is the field at t = 0. Dashed lines mark the layer boundaries. In TM and in 2D cells, Ez jumps at boundaries where the permittivity changes.'),
    view.rows.length > 0 && absorptionTable(view.rows, 'Absorption per layer at the field-map wavelength'));
}

/** @param {{rows:{layer:string, percent:string}[], total:string}} props */
export function LayerAbsorption({ rows, total }) {
  if (!rows.length) return h('p', null, 'Run Study to calculate the absorption in each layer.');
  return h(React.Fragment, null,
    absorptionTable(rows, 'Absorption per layer at the selected point'),
    h('p', null, `Total ${total}% (1 − R − T). Each layer's value is the power entering its top minus the power leaving its bottom.`));
}

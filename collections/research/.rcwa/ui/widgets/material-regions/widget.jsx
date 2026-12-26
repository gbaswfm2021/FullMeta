import React from '@fullmeta/module/shared/react/react-runtime.js';
import {mountReactComponent} from '@fullmeta/module/shared/react/mount.js';
import {assignedMaterials, materialRegions} from '../../../js/material-regions.js';

/** @param {import('../../../../../platform/ui/runtime/types').WidgetProps} props */
export function Widget(props) {
  const { label = 'Regions', value, path = [], schema, present, onCommand, context = {} } = {
    ...props, ...props.view,
  };
  const model = context.relatedFieldsValue?.model;
  const materialId = context.rootValue?.id;
  const owners = assignedMaterials(model);
  const choices = materialRegions(model);
  const liveIds = new Set(choices.map(region => region.id));
  const current = Array.isArray(value) ? value : [];
  const readOnly = props.disabled || schema?.readOnly === true || present === false;
  const selected = new Set(current);
  for (const id of selected) {
    if (!liveIds.has(id)) choices.push({ id, label: `Removed region (${id})` });
  }

  return <tr><td>{label}</td><td>
    <p>Au, Ag and Cu use Johnson–Christy data (0.1879–1.937 µm). For <strong>table</strong>, enter rows as
      {' '}<code>0.4,1.5,0.1; 0.8,1.4,0.2</code> (µm, n, k). Only <strong>constant</strong> uses the separate n and k fields.</p>
    <p>For metal patterns, choose <strong>li</strong> in Study → Fourier factorization and check convergence.</p>
    <div className="settings-empty">Choose the regions for this material. Clear any previous assignment when moving a region to another material.</div>
    <div role="group" aria-label={label}>
      {choices.map(({ id, label: regionLabel }) => {
        const others = (owners.get(id) || []).filter(material => material.id !== materialId).map(material => material.name);
        return <div key={id}><label>
          <input type="checkbox" checked={selected.has(id)} disabled={readOnly}
            onChange={event => onCommand?.({
              type: 'field.change', path,
              value: event.currentTarget.checked ? [...selected, id] : current.filter(region => region !== id),
              valueType: 'array',
            }, event)} />
          {' '}{regionLabel}{others.length ? ` (${others.join(', ')})` : ''}
        </label></div>;
      })}
    </div>
  </td></tr>;
}

/** @param {Element} container @param {import('../../../../../platform/ui/runtime/types').WidgetProps} props */
export const mountWidget = (container, props) => mountReactComponent(container, Widget, props);

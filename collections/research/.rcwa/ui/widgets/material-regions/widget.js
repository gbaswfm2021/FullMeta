import React from "@fullmeta/module/shared/react/react-runtime.js";
import { mountReactComponent } from "@fullmeta/module/shared/react/mount.js";
import { assignedMaterials, materialRegions } from "../../../js/material-regions.js";
function Widget(props) {
  const { label = "Regions", value, path = [], schema, present, onCommand, context = {} } = {
    ...props,
    ...props.view
  };
  const model = context.relatedFieldsValue?.model;
  const materialId = context.rootValue?.id;
  const owners = assignedMaterials(model);
  const choices = materialRegions(model);
  const liveIds = new Set(choices.map((region) => region.id));
  const current = Array.isArray(value) ? value : [];
  const readOnly = props.disabled || schema?.readOnly === true || present === false;
  const selected = new Set(current);
  for (const id of selected) {
    if (!liveIds.has(id)) choices.push({ id, label: `Removed region (${id})` });
  }
  return /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("td", null, label), /* @__PURE__ */ React.createElement("td", null, /* @__PURE__ */ React.createElement("p", null, "Au, Ag and Cu use Johnson\u2013Christy data (0.1879\u20131.937 \xB5m). For ", /* @__PURE__ */ React.createElement("strong", null, "table"), ", enter rows as", " ", /* @__PURE__ */ React.createElement("code", null, "0.4,1.5,0.1; 0.8,1.4,0.2"), " (\xB5m, n, k). Only ", /* @__PURE__ */ React.createElement("strong", null, "constant"), " uses the separate n and k fields."), /* @__PURE__ */ React.createElement("p", null, "For metal patterns, choose ", /* @__PURE__ */ React.createElement("strong", null, "li"), " in Study \u2192 Fourier factorization and check convergence."), /* @__PURE__ */ React.createElement("div", { className: "settings-empty" }, "Choose the regions for this material. Clear any previous assignment when moving a region to another material."), /* @__PURE__ */ React.createElement("div", { role: "group", "aria-label": label }, choices.map(({ id, label: regionLabel }) => {
    const others = (owners.get(id) || []).filter((material) => material.id !== materialId).map((material) => material.name);
    return /* @__PURE__ */ React.createElement("div", { key: id }, /* @__PURE__ */ React.createElement("label", null, /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "checkbox",
        checked: selected.has(id),
        disabled: readOnly,
        onChange: (event) => onCommand?.({
          type: "field.change",
          path,
          value: event.currentTarget.checked ? [...selected, id] : current.filter((region) => region !== id),
          valueType: "array"
        }, event)
      }
    ), " ", regionLabel, others.length ? ` (${others.join(", ")})` : ""));
  }))));
}
const mountWidget = (container, props) => mountReactComponent(container, Widget, props);
export {
  Widget,
  mountWidget
};

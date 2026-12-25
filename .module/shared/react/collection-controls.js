// Generated from collection-controls.jsx by scripts/build-frontend.mjs.
import React from "./react-runtime.js";
import { collectionPolicy, rowReorderingAllowed } from "../row-collection/row-order.js";
function RowMoveControls({ index, length, label = "row", attributes = {}, onMove }) {
  if (!Number.isInteger(index) || !Number.isInteger(length) || index < 0 || index >= length) return null;
  const data = Object.fromEntries(Object.entries(attributes).filter(([key]) => /^data-[a-z][a-z0-9-]*$/.test(key) && key !== "data-row-move"));
  return /* @__PURE__ */ React.createElement("span", { className: "row-move-controls", role: "group", "aria-label": `Order ${label}`, tabIndex: -1 }, ["up", "down"].map((direction) => /* @__PURE__ */ React.createElement("button", { key: direction, className: "button row-move", type: "button", "data-row-move": direction, ...data, title: `Move ${label} ${direction}`, "aria-label": `Move ${label} ${direction}`, disabled: direction === "up" ? index === 0 : index === length - 1, onClick: (event) => onMove?.(direction, event) }, direction === "up" ? "\u2191" : "\u2193")));
}
function collectionCommand(onCommand, widget, path, action, args, event) {
  if (!onCommand) return;
  event?.stopPropagation();
  const kind = event?.currentTarget?.dataset?.schemaWidgetChange ? "change" : "action";
  return onCommand({ type: "widget.action", widget, path, action, args: { kind, ...kind === "change" ? { change: action } : {}, ...args } }, event);
}
function collectionFieldChange(onCommand, path, value, valueType, event) {
  if (!onCommand) return;
  event?.stopPropagation();
  return onCommand({ type: "field.change", path, value, rawValue: event?.target?.value ?? value, valueType }, event);
}
function CollectionRowMove({ index, length, label, path, act, attributes = {}, args = {}, schema, ui }) {
  if (!rowReorderingAllowed(schema, ui)) return null;
  return /* @__PURE__ */ React.createElement(
    RowMoveControls,
    {
      index,
      length,
      label,
      attributes: {
        "data-schema-widget-action": "move",
        "data-schema-widget-path": JSON.stringify(path),
        "data-schema-widget-row": index,
        "data-schema-widget-row-identity-token": args.rowIdentityToken,
        ...attributes
      },
      onMove: (direction, event) => act("move", { row: index, direction, ...args }, event)
    }
  );
}
function CollectionButton({ action, path, act, args = {}, ...props }) {
  return /* @__PURE__ */ React.createElement(
    "button",
    {
      className: "button",
      type: "button",
      "data-schema-widget-action": action,
      "data-schema-widget-path": JSON.stringify(path),
      "data-schema-widget-row": args.row,
      "data-schema-widget-row-identity-token": args.rowIdentityToken,
      ...props,
      onClick: (event) => act(action, args, event)
    }
  );
}
function CollectionError({ label, error }) {
  return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("tr", { className: "settings-group" }, /* @__PURE__ */ React.createElement("th", { colSpan: 2 }, label)), /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("td", { colSpan: 2 }, /* @__PURE__ */ React.createElement("div", { role: "alert" }, "Could not load choices: ", error))));
}
function ChoiceRowActions({ context, hiddenRemove = false, reason, disabled, ...move }) {
  const { ui, index, path, act } = move;
  const label = ui.removeLabel || "Remove";
  return /* @__PURE__ */ React.createElement("span", { className: "row-actions" }, /* @__PURE__ */ React.createElement(CollectionRowMove, { ...move }), !hiddenRemove && /* @__PURE__ */ React.createElement(
    CollectionButton,
    {
      action: "remove",
      path,
      act,
      args: { row: index },
      "aria-label": context.formatChoiceLabel?.(ui.removeAriaLabelTemplate, { index: index + 1 }) || label + " " + (index + 1),
      "aria-description": reason,
      title: reason,
      disabled
    },
    label
  ));
}
function collectionControls(schema, ui, entries, available) {
  const policy = collectionPolicy(schema, ui, entries.length);
  const { locked, minimum, maximum, canAdd, canRemove } = policy;
  const readOnly = "This table is read-only.";
  const addReason = locked ? readOnly : !canAdd ? ui.maximumRowsMessage || "At most " + maximum + (maximum === 1 ? " row is" : " rows are") + " allowed." : !available ? ui.noAvailableChoicesMessage || ui.noUniqueChoiceMessage || "No unused choices are available." : void 0;
  const removeReason = locked ? readOnly : !canRemove ? ui.minimumRowsMessage || "At least " + minimum + (minimum === 1 ? " row" : " rows") + " must remain." : void 0;
  return { ...policy, addReason, removeReason };
}
function CollectionAdd({ controls, path, act, action = "add", children }) {
  const reason = controls.addReason;
  return /* @__PURE__ */ React.createElement(
    CollectionButton,
    {
      action,
      path,
      act,
      disabled: !!reason,
      "aria-description": reason,
      title: reason
    },
    children
  );
}
function CollectionGroup({ label, children }) {
  return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("tr", { className: "settings-group" }, /* @__PURE__ */ React.createElement("th", { colSpan: 2 }, label)), children);
}
function CollectionMessage({ children }) {
  return /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("td", { colSpan: 2, className: "settings-empty" }, children));
}
export {
  ChoiceRowActions,
  CollectionAdd,
  CollectionButton,
  CollectionError,
  CollectionGroup,
  CollectionMessage,
  CollectionRowMove,
  RowMoveControls,
  collectionCommand,
  collectionControls,
  collectionFieldChange
};

//# sourceMappingURL=collection-controls.js.map

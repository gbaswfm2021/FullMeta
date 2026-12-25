// Generated from widget.jsx by scripts/build-frontend.mjs.
import React, { createViewWidget, renderWidgetMarkup } from "../../ui.js";
import { ChoiceRowActions, CollectionError, collectionControls, CollectionAdd, CollectionGroup, CollectionMessage, collectionCommand } from "../../shared/react/collection-controls.js";
import { choiceIdentityToken, sameChoiceIdentity, choiceAvailability, readChoices, choiceKeys, objectChoiceRows } from "../../shared/repeatable-choice/choice-identity.js";
import { repeatableChoiceTableDesignLabel, renderRepeatableChoiceTableDesignEditor } from "./design-editor.js";
import { validateRepeatableChoiceTableAnnotation } from "./fullmeta-ui-repeatableChoiceTable-1.schema.js";
function RepeatableChoiceTable({ label, value, path = [], schema = {}, context = {}, ui = {}, onCommand }) {
  const entries = Array.isArray(value) ? value : [];
  const { records, error } = readChoices(context, ui.choiceSource, { path, schema, value });
  if (error) return /* @__PURE__ */ React.createElement(CollectionError, { label, error });
  const { valueProperty: property, uniqueBy } = choiceKeys(ui);
  const objectRows = objectChoiceRows(schema, context, entries);
  const selectedValue = (entry) => objectRows ? entry?.[uniqueBy] : entry;
  const act = (action, args, event) => collectionCommand(onCommand, "repeatableChoiceTable", path, action, args, event);
  const choices = choiceAvailability(entries, selectedValue, (record) => record?.[property]);
  const hasChoice = records.some(choices.unused);
  const controls = collectionControls(schema, ui, entries, hasChoice);
  const { locked } = controls;
  return /* @__PURE__ */ React.createElement(CollectionGroup, { label }, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("td", { colSpan: 2 }, /* @__PURE__ */ React.createElement("div", { className: "schema-choice-widget", "aria-label": ui.ariaLabel || label, "data-schema-widget-path": JSON.stringify(path), tabIndex: -1 }, /* @__PURE__ */ React.createElement("table", { className: "schema-choice-table" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", null, ui.labels?.choiceColumn || "Choice"), /* @__PURE__ */ React.createElement("th", null, ui.labels?.actionsColumn || "Actions"))), /* @__PURE__ */ React.createElement("tbody", null, entries.map((entry, index) => {
    const available = records.filter(choices.forRow(entry));
    const rowLabel = context.formatChoiceLabel?.(ui.rowLabelTemplate, { index: index + 1 }) || `${label} ${index + 1}`;
    const saved = selectedValue(entry), missing = !records.some((record) => sameChoiceIdentity(record?.[property], saved));
    const selectedToken = choiceIdentityToken(saved);
    return /* @__PURE__ */ React.createElement("tr", { key: entry?.id || index }, /* @__PURE__ */ React.createElement("td", null, /* @__PURE__ */ React.createElement("select", { "data-schema-widget-change": "choice", "data-schema-widget-path": JSON.stringify(path), "data-schema-widget-row": index, "aria-label": rowLabel, "aria-description": missing ? "The saved choice is unavailable; select an available replacement." : void 0, value: selectedToken, disabled: locked, onChange: (event) => act("choice", { row: index, value: records.find((record) => choiceIdentityToken(record?.[property]) === event.target.value)?.[property], identityToken: event.target.value }, event) }, missing ? /* @__PURE__ */ React.createElement("option", { value: selectedToken, disabled: true }, `Unavailable (${String(saved ?? "")})`) : null, available.map((record, choice) => /* @__PURE__ */ React.createElement("option", { key: choice, value: choiceIdentityToken(record?.[property]), title: context.formatChoiceLabel?.(ui.choiceDescriptionTemplate, record) || "" }, context.formatChoiceLabel?.(ui.choiceLabelTemplate, record) || String(record?.[property] ?? ""))))), /* @__PURE__ */ React.createElement("td", null, /* @__PURE__ */ React.createElement(ChoiceRowActions, { schema, ui, context, index, length: entries.length, label: rowLabel, path, act, reason: controls.removeReason, disabled: !controls.canRemove })));
  }), !entries.length || !records.length ? /* @__PURE__ */ React.createElement(CollectionMessage, null, !records.length ? ui.noChoicesMessage || ui.emptyMessage || "No choices are available." : ui.emptyMessage || "No rows have been added.") : null)), /* @__PURE__ */ React.createElement(CollectionAdd, { controls, path, act }, ui.addLabel || "Add"), ui.helpText ? /* @__PURE__ */ React.createElement("div", { className: "settings-empty" }, ui.helpText) : null))));
}
const Widget = createViewWidget(RepeatableChoiceTable);
const renderRepeatableChoiceTable = (props) => renderWidgetMarkup(/* @__PURE__ */ React.createElement(RepeatableChoiceTable, { ...props }));
const mountWidget = Widget.mount;
export {
  RepeatableChoiceTable,
  Widget,
  mountWidget,
  renderRepeatableChoiceTable,
  renderRepeatableChoiceTableDesignEditor,
  repeatableChoiceTableDesignLabel,
  validateRepeatableChoiceTableAnnotation
};

//# sourceMappingURL=widget.js.map

// Generated from widget.jsx by scripts/build-frontend.mjs.
import React, { createViewWidget, renderWidgetMarkup } from "../../ui.js";
import { CollectionRowMove, CollectionButton, collectionControls, CollectionAdd, CollectionGroup, collectionCommand } from "../../shared/react/collection-controls.js";
import { choiceIdentityToken, sameChoiceIdentity, choiceAvailability } from "../../shared/repeatable-choice/choice-identity.js";
import { ScanRowCells, scanChoiceProviderResult, scanChoiceValue, scanChoiceLabel, scanRowConfiguration } from "../scan/widget.js";
import { applyScanTableChange, applyScanTableAction } from "./actions.js";
import { scanTableDesignLabel, renderScanTableDesignEditor } from "./design-editor.js";
import { validateScanTableAnnotation } from "./fullmeta-ui-scanTable-1.schema.js";
const fieldLabel = (schema, fallback) => schema?.title || fallback;
function ScanTable({ label, value, path = [], schema = {}, context = {}, ui = {}, onCommand }) {
  const entries = Array.isArray(value) ? value : [], configuration = scanRowConfiguration(context, schema, entries, 0, ui), rowUi = configuration.ui;
  const rowViews = entries.map((entry, index) => {
    const row = scanRowConfiguration(context, schema, entries, index, ui), choiceState2 = scanChoiceProviderResult(context, row.ui), record = choiceState2.records.find((candidate) => sameChoiceIdentity(scanChoiceValue(candidate, row.ui), entry?.[row.ui.rowChoiceProperty]));
    return { entry, index, row, choiceState: choiceState2, record };
  });
  const choiceState = rowViews[0]?.choiceState || scanChoiceProviderResult(context, rowUi), records = choiceState.records, choice = context.resolveSchema(context.schemaProperty(configuration.schema, entries[0], rowUi.rowChoiceProperty)) || {}, values = context.resolveSchema(context.schemaAtPath([...path, 0, rowUi.rowValuesProperty], { resolveVariant: false })) || {};
  const available = records.some(choiceAvailability(entries, (row) => row?.[rowUi.rowChoiceProperty], (record) => scanChoiceValue(record, rowUi)).unused);
  const act = (action, args, event) => collectionCommand(onCommand, "scanTable", path, action, args, event);
  const providerErrors = [...new Set([choiceState.error, ...rowViews.map((item) => item.choiceState.error)].filter(Boolean))];
  const controls = collectionControls(schema, ui, entries, available);
  const { locked } = controls;
  return /* @__PURE__ */ React.createElement(CollectionGroup, { label }, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("td", { colSpan: 2 }, /* @__PURE__ */ React.createElement("div", { className: "settings-empty scan-explicit-note" }, schema.description || ""), providerErrors.map((error) => /* @__PURE__ */ React.createElement("div", { className: "settings-error", role: "alert", key: error }, error)), /* @__PURE__ */ React.createElement("div", { className: "scan-table-wrap" }, /* @__PURE__ */ React.createElement("table", { className: "scan-table" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", null, fieldLabel(choice, "Choice")), /* @__PURE__ */ React.createElement("th", null, fieldLabel(values, "Values")), /* @__PURE__ */ React.createElement("th", null))), /* @__PURE__ */ React.createElement("tbody", null, rowViews.map(({ entry, index, row, choiceState: rowChoiceState, record }) => {
    const rowLabel = record ? scanChoiceLabel(context, record, row.ui) : String(entry?.[row.ui.rowChoiceProperty] ?? "Choice"), labels = row.ui.labels || {};
    const rowIdentityToken = choiceIdentityToken(entry?.[row.ui.rowChoiceProperty]);
    return /* @__PURE__ */ React.createElement("tr", { key: entry?.id || index }, /* @__PURE__ */ React.createElement(ScanRowCells, { value: entry, choiceRecords: rowChoiceState.records, path: [...path, index], index, rows: entries, schema: locked ? { ...row.schema, readOnly: true } : row.schema, context, ui: row.ui, onCommand }), /* @__PURE__ */ React.createElement("td", null, /* @__PURE__ */ React.createElement("div", { className: "row-actions" }, /* @__PURE__ */ React.createElement(CollectionRowMove, { schema, ui, index, length: entries.length, label: rowLabel, path, act, attributes: { "data-row-move-scope": "draft", "data-row-move-path": JSON.stringify(path), "data-row-move-index": index }, args: { rowIdentityToken, path } }), /* @__PURE__ */ React.createElement(CollectionButton, { action: "remove-row", path, act, args: { row: index, rowIdentityToken }, "aria-label": context.formatChoiceLabel?.(labels.parameterRemoveAriaLabelTemplate, { parameter: rowLabel }) || `${labels.removeParameter || labels.removeRow || "Remove"} ${rowLabel}`, disabled: !controls.canRemove, title: controls.removeReason }, labels.removeParameter || labels.removeRow || "Remove"))));
  })))), /* @__PURE__ */ React.createElement(CollectionAdd, { action: "add-row", controls, path, act }, ui.labels?.addParameter || ui.labels?.addRow || "Add scan"))));
}
const Widget = createViewWidget(ScanTable);
const renderScanTable = (props) => renderWidgetMarkup(/* @__PURE__ */ React.createElement(ScanTable, { ...props }));
const mountWidget = Widget.mount;
export {
  ScanTable,
  Widget,
  applyScanTableAction,
  applyScanTableChange,
  mountWidget,
  renderScanTable,
  renderScanTableDesignEditor,
  scanTableDesignLabel,
  validateScanTableAnnotation
};

//# sourceMappingURL=widget.js.map

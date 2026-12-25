import React from "@fullmeta/module/shared/react/react-runtime.js";
import { mountReactComponent } from "@fullmeta/module/shared/react/mount.js";
function DatasetSource(props) {
  const { label = "Source", value = {}, path = [], schema = {}, ui = {}, context = {}, onCommand, disabled = false } = { ...props, ...props.view };
  const studies = ui.studies || [], current = value?.type === "study" ? "study:" + value.studyId : "file";
  const [filePath, setFilePath] = React.useState(value?.type === "file" ? value.path || "" : "");
  React.useEffect(() => {
    if (value?.type === "file") setFilePath(value.path || "");
  }, [value?.type, value?.path]);
  const change = (source, event) => {
    const text = JSON.stringify(source);
    onCommand?.({ type: "field.change", path, value: text, rawValue: text, valueType: "json-value" }, event);
  };
  const fileMode = current === "file";
  const arrayPath = path.slice(0, -2), index = path.at(-2);
  const datasets = arrayPath.reduce((item, key) => item?.[key], context.rootValue);
  const updateDatasets = (next, event) => {
    const text = JSON.stringify(next);
    onCommand?.({ type: "field.change", path: arrayPath, value: text, rawValue: text, valueType: "json-value" }, event);
  };
  const duplicateDataset = (event) => {
    const copy = structuredClone(datasets[index]);
    const base = String(copy.id || "dataset").slice(0, 48);
    let number = 1;
    while (datasets.some((row) => row.id === base + "_copy_" + number)) number++;
    copy.id = base + "_copy_" + number;
    copy.name = (copy.name || "Dataset") + " comparison";
    updateDatasets([...datasets, copy], event);
  };
  const [showFile, setShowFile] = React.useState(fileMode);
  React.useEffect(() => setShowFile(fileMode), [current]);
  return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("td", null, label), /* @__PURE__ */ React.createElement("td", null, /* @__PURE__ */ React.createElement("select", { "aria-label": "Study or file source", value: showFile ? "file" : current, disabled, onChange: (event) => {
    const selected = event.target.value;
    if (selected === "file") {
      setShowFile(true);
      return;
    }
    setShowFile(false);
    change({ type: "study", studyId: selected.slice(6) }, event);
  } }, /* @__PURE__ */ React.createElement("option", { value: "file" }, "File path"), current !== "file" && !studies.some((study) => "study:" + study.id === current) ? /* @__PURE__ */ React.createElement("option", { value: current, disabled: true }, "Unavailable study: ", value.studyId) : null, studies.map((study) => /* @__PURE__ */ React.createElement("option", { key: study.id, value: "study:" + study.id }, study.name))), /* @__PURE__ */ React.createElement("div", { className: "settings-empty" }, "Study sources follow the latest compatible completed run. File sources keep their selected path."))), showFile ? /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("td", null, "File path"), /* @__PURE__ */ React.createElement("td", null, /* @__PURE__ */ React.createElement("input", { "aria-label": "File path", value: filePath, disabled, onChange: (event) => {
    setFilePath(event.target.value);
    if (fileMode) change({ ...value, path: event.target.value }, event);
  } }), !fileMode ? /* @__PURE__ */ React.createElement("button", { type: "button", disabled: disabled || !filePath.trim(), onClick: (event) => change({ type: "file", path: filePath }, event) }, "Use file") : null)) : null, showFile && fileMode && schema.properties?.columnUnits ? /* @__PURE__ */ React.createElement(CsvSourceUnits, { label: "CSV source units", value: value.columnUnits || {}, path: [...path, "columnUnits"], context, onCommand, disabled }) : null, showFile && fileMode && !schema.properties?.columnUnits ? /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("td", null, "CSV source units"), /* @__PURE__ */ React.createElement("td", null, /* @__PURE__ */ React.createElement("div", { className: "settings-empty" }, "Apply item to select this file before setting its source units."))) : null, Array.isArray(datasets) && Number.isInteger(index) ? /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("td", null, "Comparison dataset"), /* @__PURE__ */ React.createElement("td", null, /* @__PURE__ */ React.createElement("button", { type: "button", disabled, onClick: duplicateDataset }, "Add comparison dataset"), " ", datasets.length > 1 ? /* @__PURE__ */ React.createElement("button", { type: "button", disabled, onClick: (event) => updateDatasets(datasets.filter((_, i) => i !== index), event) }, "Remove this dataset") : null, /* @__PURE__ */ React.createElement("div", { className: "settings-empty" }, "Apply the added dataset, then choose its Study or file. All datasets use the plot's selected series columns."))) : null);
}
function CsvSourceUnits(props) {
  const { label = "CSV source units", value = {}, rawValue, path = [], schema = {}, context = {}, onCommand = context.onCommand, disabled = false } = { ...props, ...props.view };
  const pending = rawValue ?? context.readDraft?.(path);
  const text = pending === void 0 ? JSON.stringify(value, null, 2) : String(pending);
  const columns = schema.type === "array" || Array.isArray(value);
  return /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("td", null, label), /* @__PURE__ */ React.createElement("td", null, /* @__PURE__ */ React.createElement(
    "textarea",
    {
      "aria-label": label,
      "data-setting-path": JSON.stringify(path),
      "data-setting-type": "json-value",
      rows: 4,
      value: text,
      disabled: disabled || schema.readOnly === true,
      onChange: (event) => onCommand?.({ type: "field.change", path, value: event.target.value, rawValue: event.target.value, valueType: "json-value" }, event)
    }
  ), /* @__PURE__ */ React.createElement("div", { className: "settings-empty" }, columns ? "Enter an ordered JSON array of literal CSV column headers." : /* @__PURE__ */ React.createElement(React.Fragment, null, "Map literal CSV column headers to units. Use ", "{}", " to leave columns unmapped. Display units are configured separately."))));
}
function Widget(props) {
  return props?.view?.ui?.sourceMode || props?.ui?.sourceMode ? /* @__PURE__ */ React.createElement(DatasetSource, { ...props }) : /* @__PURE__ */ React.createElement(CsvSourceUnits, { ...props });
}
const mountWidget = (container, props) => mountReactComponent(container, Widget, props);
export {
  Widget,
  mountWidget
};

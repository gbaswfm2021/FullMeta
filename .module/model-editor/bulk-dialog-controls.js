// Generated from bulk-dialog-controls.jsx by scripts/build-frontend.mjs.
import React from "../shared/react/react-runtime.js";
import { structuredValueDraft, readStructuredValueDraft } from "../shared/structured-value-editor.js";
const cleanBulkData = (value) => JSON.parse(JSON.stringify(value));
const bulkState = (draft) => readStructuredValueDraft(draft);
const updateBulkState = (onDraftChange, value) => onDraftChange(structuredValueDraft(cleanBulkData(value)));
const sameBulkValue = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const bulkPointer = (path) => path.length ? `#/${path.map((part) => String(part).replace(/~/g, "~0").replace(/\//g, "~1")).join("/")}` : "#";
function DialogField({
  label,
  kind = "text",
  value = "",
  choices = [],
  disabled = false,
  onChange,
  className,
  placeholder,
  keepExisting = false
}) {
  const props = { "aria-label": label, disabled, value, onChange: (event) => onChange(event.target.value) };
  if (kind === "toggle") return /* @__PURE__ */ React.createElement("label", { className }, /* @__PURE__ */ React.createElement(
    "input",
    {
      type: "checkbox",
      "aria-label": label,
      checked: value === true,
      disabled,
      onChange: (event) => onChange(event.target.checked)
    }
  ), label);
  let input;
  if (kind === "select") {
    const entries = choices.map((choice) => Array.isArray(choice) ? choice : [choice.value ?? choice, choice.label ?? choice]);
    if (keepExisting && value && !entries.some(([key]) => key === value)) entries.push([value, value + " (existing)"]);
    input = /* @__PURE__ */ React.createElement("select", { ...props }, entries.map(([key, text]) => /* @__PURE__ */ React.createElement("option", { key, value: key }, text)));
  } else input = kind === "multiline" ? /* @__PURE__ */ React.createElement("textarea", { ...props, placeholder, rows: 4 }) : /* @__PURE__ */ React.createElement("input", { ...props, type: "text", placeholder });
  return /* @__PURE__ */ React.createElement("label", { className }, label, input);
}
function BulkText({ multiline = false, placeholder = "", ...props }) {
  return /* @__PURE__ */ React.createElement(DialogField, { ...props, className: "schema-bulk-field", kind: multiline ? "multiline" : "text", placeholder });
}
function BulkSelect(props) {
  return /* @__PURE__ */ React.createElement(DialogField, { ...props, className: "schema-bulk-field", kind: "select", keepExisting: true });
}
function BulkToggle(props) {
  return /* @__PURE__ */ React.createElement(DialogField, { ...props, className: "schema-bulk-field", kind: "toggle" });
}
function BulkButton({ children, onClick, disabled = false, ...rest }) {
  return /* @__PURE__ */ React.createElement("button", { ...rest, type: "button", disabled, onClick }, children);
}
export {
  BulkButton,
  BulkSelect,
  BulkText,
  BulkToggle,
  DialogField,
  bulkPointer,
  bulkState,
  cleanBulkData,
  sameBulkValue,
  updateBulkState
};

//# sourceMappingURL=bulk-dialog-controls.js.map

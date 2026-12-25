// Generated from dialog-content.jsx by scripts/build-frontend.mjs.
import React from "./react/react-runtime.js";
function DialogContent({ title, children, close, closeLabel = "\xD7", actions, buttonClass }) {
  return /* @__PURE__ */ React.createElement("div", { className: "schema-bulk-content" }, /* @__PURE__ */ React.createElement("header", { className: "schema-validation-dialog-head" }, /* @__PURE__ */ React.createElement("h2", null, title), /* @__PURE__ */ React.createElement("button", { type: "button", className: buttonClass, "aria-label": closeLabel === "\xD7" ? "Close dialog" : void 0, onClick: close }, closeLabel)), /* @__PURE__ */ React.createElement("div", { className: "schema-bulk-body" }, children), /* @__PURE__ */ React.createElement("footer", { className: "schema-validation-dialog-actions" }, actions.map(({ label, disabled, onClick }) => /* @__PURE__ */ React.createElement("button", { key: label, type: "button", className: buttonClass, disabled, onClick }, label))));
}
export {
  DialogContent
};

//# sourceMappingURL=dialog-content.js.map

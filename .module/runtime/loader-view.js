// Generated from loader-view.jsx by scripts/build-frontend.mjs.
import React from "../shared/react/react-runtime.js";
import { mountReactComponent } from "../shared/react/mount.js";
function LoaderFailure({ message }) {
  return /* @__PURE__ */ React.createElement("p", { role: "alert" }, "Could not open the editor: ", message);
}
const mountLoaderFailure = (container, message) => mountReactComponent(container, LoaderFailure, { message });
function UnresolvedDocument({ message, value }) {
  return React.createElement(
    "div",
    { style: { height: "100%", overflow: "auto" } },
    React.createElement("p", { role: "alert" }, message + " \u2014 read-only document"),
    React.createElement("pre", null, JSON.stringify(value, null, 2))
  );
}
const mountUnresolvedDocument = (container, message, value) => mountReactComponent(container, UnresolvedDocument, { message, value });
export {
  LoaderFailure,
  mountLoaderFailure,
  mountUnresolvedDocument
};

//# sourceMappingURL=loader-view.js.map

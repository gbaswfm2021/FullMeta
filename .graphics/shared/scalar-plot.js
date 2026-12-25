// Generated from scalar-plot.jsx by scripts/build-frontend.mjs.
import React, { mountReactComponent } from "@fullmeta/module/ui.js";
import { CanvasSurface } from "./canvas-surface.js";
function createScalarPlot(draw, defaultLabel) {
  function ScalarPlot({ view, onCommand, ...props }) {
    const { label = defaultLabel, width, height, style, className, onDraw, onError, ...options } = {
      ...props,
      ...view,
      data: view?.data || view?.value || props.data
    };
    return /* @__PURE__ */ React.createElement(
      CanvasSurface,
      {
        draw,
        options,
        label,
        width,
        height,
        style,
        className,
        onDraw,
        onError
      }
    );
  }
  ScalarPlot.mount = (container, props) => mountReactComponent(container, ScalarPlot, props);
  return ScalarPlot;
}
export {
  createScalarPlot
};

//# sourceMappingURL=scalar-plot.js.map

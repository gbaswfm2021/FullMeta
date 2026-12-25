import * as plotStyle from "@fullmeta/module/shared/plots/style.js";

export const setCanvasFont = plotStyle.setCanvasFont ?? ((context, font) => {
  context.font = font;
});

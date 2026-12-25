import { parseContours, materialColor } from "../js/polygon.js";
import React from "@fullmeta/module/shared/react/react-runtime.js";
import { mountReactComponent } from "@fullmeta/module/shared/react/mount.js";
const percent = (x) => (100 * x).toFixed(3) + "%";
const phase = (a) => Math.hypot(...a) < 1e-10 ? "" : (Math.atan2(a[1], a[0]) * 180 / Math.PI).toFixed(3);
function download(samples) {
  const lines = ["Hz,m,angle_deg,R,T,r_real,r_imag,t_real,t_imag,r_phase_deg,t_phase_deg,R_total,T_total,balance_error"];
  for (const s of samples) for (const o of s.orders)
    lines.push([s.hz, o.m, o.angle, o.R, o.T, ...o.r, ...o.t, phase(o.r), phase(o.t), s.R, s.T, s.error].join(","));
  const url = URL.createObjectURL(new Blob([lines.join("\r\n")], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "acoustic-rcwa.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1e3);
}
function Results({ data, select, toggle }) {
  if (!data) return null;
  const { model, samples, index, status } = data, s = samples[index];
  return /* @__PURE__ */ React.createElement("section", { className: "field-settings", "aria-label": "\u58F0\u5B66 RCWA \u7ED3\u679C" }, /* @__PURE__ */ React.createElement("div", { style: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" } }, /* @__PURE__ */ React.createElement("strong", { style: { color: "#72deca" } }, "RCWA \xB7 ", s ? Number(s.hz.toPrecision(7)) + " Hz" : status), samples.length > 1 && /* @__PURE__ */ React.createElement("select", { "aria-label": "\u67E5\u770B\u9891\u70B9", value: index, onChange: (e) => select(Number(e.target.value)) }, samples.map((v, i) => /* @__PURE__ */ React.createElement("option", { key: i, value: i }, Number(v.hz.toPrecision(7)), " Hz"))), s && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", null, "R ", percent(s.R), "\u3000T ", percent(s.T)), /* @__PURE__ */ React.createElement("span", null, " |1 \u2212 R \u2212 T| = ", s.error.toExponential(2)), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => download(samples) }, "\u5BFC\u51FA CSV")), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: toggle }, status?.startsWith("\u8BA1\u7B97\u4E2D") || status === "\u6B63\u5728\u8BA1\u7B97\u2026" ? "\u505C\u6B62" : "\u91CD\u65B0\u8BA1\u7B97")), s && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", { className: "field-info" }, "\u6CBF +x \u5165\u5C04 \xB7 y \u5468\u671F \xB7 \u4E24\u4FA7\u4E3A\u76F8\u540C\u73AF\u5883\u6D41\u4F53\u3002\u76F8\u4F4D\u76F8\u5BF9\u6E90\u5E73\u9762\uFF0C\u6309 e\u207A\u2071\u03C9\u1D57 \u7EA6\u5B9A\u3002CSV \u542B\u5168\u90E8\u9891\u70B9\u548C\u500F\u901D\u7EA7\u3002"), model.study.method === "SlicedImpedance" && /* @__PURE__ */ React.createElement("p", { className: "field-info" }, "FullMeta FEM \u5C40\u90E8\u963B\u6297\u7AEF\u53E3 \xB7 Z = \u03C1c \xB7 \u4E24\u4FA7\u5404\u7559 ", model.source.distance, " m \u7A7A\u6C14\u5C42\u3002\u529F\u7387\u5728\u7AEF\u9762\u8BA1\u7B97\uFF0C\u5305\u542B\u6240\u6709\u5085\u91CC\u53F6\u5206\u91CF\u3002\u8868\u4E2D\u53EA\u5217\u4F20\u64AD\u7EA7\u3002"), model.study.method === "Circular" ? /* @__PURE__ */ React.createElement("p", { className: "field-info" }, "Circular \xB7 \u5706\u67F1\u8C10\u6CE2\u4E0E\u5085\u91CC\u53F6\u884D\u5C04\u7EA7\u6B21\u8026\u5408\uFF0CM = ", model.study.order, "\u3002\u9AD8\u5BC6\u5EA6\u5BF9\u6BD4\u6309\u538B\u529B\u58F0\u5B66\u5904\u7406\uFF0C\u4E0D\u4F7F\u7528\u5207\u7247\u3002") : /* @__PURE__ */ React.createElement("p", { className: "field-info" }, "Sliced \xB7 \u5085\u91CC\u53F6\u5207\u7247 RCWA\uFF0CM = ", model.study.order, "\uFF0C\u5171 ", model.layers.reduce((n, l) => n + (l.shape === "Strip" ? 1 : l.slices), 0), " \u7247\u3002\u8BF7\u5206\u522B\u52A0\u5BC6\u9636\u6570\u548C\u5207\u7247\uFF0C\u68C0\u67E5\u5404\u7EA7\u529F\u7387\u4E0E\u76F8\u4F4D\u3002"), model.layers.filter((l) => l.shape === "Polygon").map((l) => /* @__PURE__ */ React.createElement("div", { key: l.id, className: "field-info" }, /* @__PURE__ */ React.createElement("strong", null, l.name), "\u3000", Array.from(parseContours(l, model.cell.period).materials.values()).filter(Boolean).map((m) => /* @__PURE__ */ React.createElement("span", { key: m.name, style: { marginRight: 14 } }, /* @__PURE__ */ React.createElement("span", { style: { color: materialColor(m.name) } }, "\u25A0"), " ", m.name, "\u3000", m.density, " kg/m\xB3 \xB7 ", m.speed, " m/s")), /* @__PURE__ */ React.createElement("div", null, "\u6BCF\u884C\u586B\u5199\u201C\u6750\u6599\u540D \u5BC6\u5EA6 \u58F0\u901F\u201D\u6216\u201C\u6750\u6599\u540D x,y x,y x,y \u2026\u201D\u3002\u5750\u6807\u5355\u4F4D m\uFF0Cx \u81EA\u5C42\u5165\u53E3\u8D77\u7B97\uFF0Cy \u4EE5\u5468\u671F\u4E2D\u5FC3\u4E3A\u96F6\u3002\u540E\u753B\u8986\u76D6\u5148\u753B\uFF0Cair \u6316\u5B54\u3002"))), /* @__PURE__ */ React.createElement("div", { style: { overflowX: "auto" } }, /* @__PURE__ */ React.createElement("table", { className: "settings-table", style: { minWidth: 380, textAlign: "right" } }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, ["\u7EA7\u6B21 m", "\u89D2\u5EA6 \xB0", "\u53CD\u5C04 R", "\u900F\u5C04 T", "\u2220r \xB0", "\u2220t \xB0"].map((x) => /* @__PURE__ */ React.createElement("th", { key: x }, x)))), /* @__PURE__ */ React.createElement("tbody", null, s.orders.filter((o) => o.angle !== null).map((o) => /* @__PURE__ */ React.createElement("tr", { key: o.m }, /* @__PURE__ */ React.createElement("td", null, o.m), /* @__PURE__ */ React.createElement("td", null, o.angle.toFixed(2)), /* @__PURE__ */ React.createElement("td", null, percent(o.R)), /* @__PURE__ */ React.createElement("td", null, percent(o.T)), /* @__PURE__ */ React.createElement("td", null, phase(o.r) || "\u2014"), /* @__PURE__ */ React.createElement("td", null, phase(o.t) || "\u2014"))))))));
}
function mountResults(parent, select, toggle) {
  const host = parent.ownerDocument.createElement("div");
  parent.append(host);
  const root = mountReactComponent(host, Results, { data: null, select, toggle });
  return { update: (data) => root.update({ data, select, toggle }), dispose() {
    root.dispose();
    host.remove();
  } };
}
export {
  mountResults
};

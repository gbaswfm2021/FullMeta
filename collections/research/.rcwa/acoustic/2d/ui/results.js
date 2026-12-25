import { parseContours, materialColor } from "../js/geometry.js";
import React from "@fullmeta/module/shared/react/react-runtime.js";
import { mountReactComponent } from "@fullmeta/module/shared/react/mount.js";
const percent = (x) => (100 * x).toFixed(3) + "%";
const phase = (a) => Math.hypot(...a) < 1e-10 ? "" : (Math.atan2(a[1], a[0]) * 180 / Math.PI).toFixed(3);
import { pressure } from "../js/solver.js";
function field(s, cell) {
  const lines = ["Hz,x_m,y_m,z_m,p_real,p_imag,amplitude"];
  for (let j = 0; j < 64; j++) for (let i = 0; i < 64; i++) {
    const x = i * cell.periodX / 64, y = j * cell.periodY / 64, p = pressure(s, x, y);
    lines.push([s.hz, x, y, s.z, ...p, Math.hypot(...p)].join(","));
  }
  save(lines, "pressure-xy.csv");
}
function download(samples) {
  const lines = ["Hz,m,n,kx,ky,z_m,p_real,p_imag,theta_deg,phi_deg,R,T,r_real,r_imag,t_real,t_imag,r_phase_deg,t_phase_deg,R_total,T_total,balance_error"];
  for (const s of samples) for (const o of s.orders)
    lines.push([s.hz, o.m, o.n, o.kx, o.ky, s.z, ...o.p, o.angle, o.azimuth, o.R, o.T, ...o.r, ...o.t, phase(o.r), phase(o.t), s.R, s.T, s.error].join(","));
  save(lines, "acoustic-rcwa-2d.csv");
}
function save(lines, name) {
  const url = URL.createObjectURL(new Blob([lines.join("\r\n")], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1e3);
}
function Results({ data, select, toggle }) {
  if (!data) return null;
  const { model, samples, index, status } = data, s = samples[index];
  return /* @__PURE__ */ React.createElement("section", { className: "field-settings", "aria-label": "\u58F0\u5B66 RCWA \u7ED3\u679C" }, /* @__PURE__ */ React.createElement("div", { style: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" } }, /* @__PURE__ */ React.createElement("strong", { style: { color: "#72deca" } }, "RCWA \xB7 ", s ? Number(s.hz.toPrecision(7)) + " Hz" : status), samples.length > 1 && /* @__PURE__ */ React.createElement("select", { "aria-label": "\u67E5\u770B\u9891\u70B9", value: index, onChange: (e) => select(Number(e.target.value)) }, samples.map((v, i) => /* @__PURE__ */ React.createElement("option", { key: i, value: i }, Number(v.hz.toPrecision(7)), " Hz"))), s && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", null, "R ", percent(s.R), "\u3000T ", percent(s.T)), /* @__PURE__ */ React.createElement("span", null, " |1 \u2212 R \u2212 T| = ", s.error.toExponential(2)), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => download(samples) }, "\u5BFC\u51FA CSV"), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => field(s, model.cell) }, "\u5BFC\u51FA\u5207\u9762 CSV")), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: toggle }, status?.startsWith("\u8BA1\u7B97\u4E2D") || status === "\u6B63\u5728\u8BA1\u7B97\u2026" ? "\u505C\u6B62" : "\u91CD\u65B0\u8BA1\u7B97")), s && /* @__PURE__ */ React.createElement(React.Fragment, null, model.study.port === "Impedance" && /* @__PURE__ */ React.createElement("p", { className: "field-info" }, "\u5C40\u90E8\u963B\u6297 Z = \u03C1c \xB7 R\u3001T \u5305\u542B\u5168\u90E8\u7AEF\u9762\u8C10\u6CE2\uFF0C\u8868\u4E2D\u53EA\u5217\u4F20\u64AD\u7EA7\u3002"), /* @__PURE__ */ React.createElement("p", { className: "field-info" }, "\u6CBF +z \u5165\u5C04 \xB7 x/y \u53CC\u5468\u671F \xB7 e\u207A\u2071\u03C9\u1D57 \xB7 \u5165\u5C04\u58F0\u538B 1 Pa\u3002r\u3001t \u5206\u522B\u53D6\u5165\u53E3\u548C\u51FA\u53E3\u76F8\u4F4D\u3002\u7EA7\u6B21 CSV \u542B\u5168\u90E8\u9891\u70B9\u53CA\u500F\u901D\u7EA7\u3002"), /* @__PURE__ */ React.createElement("p", { className: "field-info" }, "M \xD7 N = ", model.study.mx, " \xD7 ", model.study.my, "\u3000\xB7\u3000", s.orders.length, " \u4E2A\u8C10\u6CE2\u3000\xB7\u3000z = ", Number(s.z.toPrecision(7)), " m\u3000\xB7\u3000\u5207\u9762 CSV \u4E3A\u5F53\u524D\u9891\u70B9 64 \xD7 64 \u4E2A\u590D\u58F0\u538B\u91C7\u6837\u70B9\u3002"), model.layers.map((l) => /* @__PURE__ */ React.createElement("div", { key: l.id, className: "field-info" }, /* @__PURE__ */ React.createElement("strong", null, l.name), "\u3000", Array.from(parseContours(l, model.cell).materials.values()).filter(Boolean).map((m) => /* @__PURE__ */ React.createElement("span", { key: m.name, style: { marginRight: 14 } }, /* @__PURE__ */ React.createElement("span", { style: { color: materialColor(m.name) } }, "\u25A0"), " ", m.name, "\u3000", m.density, " kg/m\xB3 \xB7 ", m.speed, " m/s")), /* @__PURE__ */ React.createElement("div", null, "\u6BCF\u884C\u586B\u5199\u201C\u6750\u6599\u540D \u5BC6\u5EA6 \u58F0\u901F\u201D\u6216\u201C\u6750\u6599\u540D x,y x,y x,y \u2026\u201D\u3002\u72EC\u7ACB\u5706\u67F1\u7528\u201C\u6750\u6599\u540D circle x y \u534A\u5F84\u201D\u3002\u5750\u6807\u5355\u4F4D m\uFF0C\u539F\u70B9\u5728\u5468\u671F\u5355\u5143\u5DE6\u4E0B\u89D2\u3002\u540E\u753B\u8986\u76D6\u5148\u753B\uFF0Cair \u6316\u5B54\u3002"))), /* @__PURE__ */ React.createElement("div", { style: { overflowX: "auto" } }, /* @__PURE__ */ React.createElement("table", { className: "settings-table", style: { minWidth: 380, textAlign: "right" } }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, ["(m, n)", "\u03B8 \xB0", "\u03C6 \xB0", "|p| Pa", "\u53CD\u5C04 R", "\u900F\u5C04 T", "\u2220r \xB0", "\u2220t \xB0"].map((x) => /* @__PURE__ */ React.createElement("th", { key: x }, x)))), /* @__PURE__ */ React.createElement("tbody", null, s.orders.filter((o) => o.angle !== null).map((o) => /* @__PURE__ */ React.createElement("tr", { key: [o.m, o.n].join(",") }, /* @__PURE__ */ React.createElement("td", null, "(", o.m, ", ", o.n, ")"), /* @__PURE__ */ React.createElement("td", null, o.angle.toFixed(2)), /* @__PURE__ */ React.createElement("td", null, o.azimuth?.toFixed(2) ?? "\u2014"), /* @__PURE__ */ React.createElement("td", null, Math.hypot(...o.p).toPrecision(4)), /* @__PURE__ */ React.createElement("td", null, percent(o.R)), /* @__PURE__ */ React.createElement("td", null, percent(o.T)), /* @__PURE__ */ React.createElement("td", null, phase(o.r) || "\u2014"), /* @__PURE__ */ React.createElement("td", null, phase(o.t) || "\u2014"))))))));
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

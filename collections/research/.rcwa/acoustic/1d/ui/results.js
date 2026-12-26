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
  return /* @__PURE__ */ React.createElement("section", { className: "field-settings", "aria-label": "Acoustic RCWA results" }, /* @__PURE__ */ React.createElement("div", { style: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" } }, /* @__PURE__ */ React.createElement("strong", { style: { color: "#72deca" } }, "RCWA \xB7 ", s ? Number(s.hz.toPrecision(7)) + " Hz" : status), samples.length > 1 && /* @__PURE__ */ React.createElement("select", { "aria-label": "View frequency", value: index, onChange: (e) => select(Number(e.target.value)) }, samples.map((v, i) => /* @__PURE__ */ React.createElement("option", { key: i, value: i }, Number(v.hz.toPrecision(7)), " Hz"))), s && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", null, "R ", percent(s.R), "\u3000T ", percent(s.T)), /* @__PURE__ */ React.createElement("span", null, " |1 \u2212 R \u2212 T| = ", s.error.toExponential(2)), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => download(samples) }, "Export CSV")), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: toggle }, status?.startsWith("Computing") ? "Stop" : "Recalculate")), s && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", { className: "field-info" }, "Incidence along +x \xB7 Periodic in y \xB7 Same ambient fluid on both sides. Phases refer to the source plane using the e\u207A\u2071\u03C9\u1D57 convention. The CSV includes all frequencies and evanescent orders."), model.study.method === "SlicedImpedance" && /* @__PURE__ */ React.createElement("p", { className: "field-info" }, "FullMeta FEM local impedance ports \xB7 Z = \u03C1c \xB7 ", model.source.distance, " m of air on each side. Port power includes every Fourier component. The table lists only propagating orders."), model.study.method === "Circular" ? /* @__PURE__ */ React.createElement("p", { className: "field-info" }, "Circular \xB7 Couples cylindrical harmonics to Fourier diffraction orders with M = ", model.study.order, ". The pressure acoustics model handles high density contrasts without slicing.") : /* @__PURE__ */ React.createElement("p", { className: "field-info" }, "Sliced \xB7 Fourier RCWA with M = ", model.study.order, " and ", model.layers.reduce((n, l) => n + (l.shape === "Strip" ? 1 : l.slices), 0), " slices. Increase the order and slice count independently to check power and phase for each order."), model.layers.filter((l) => l.shape === "Polygon").map((l) => /* @__PURE__ */ React.createElement("div", { key: l.id, className: "field-info" }, /* @__PURE__ */ React.createElement("strong", null, l.name), "\u3000", Array.from(parseContours(l, model.cell.period).materials.values()).filter(Boolean).map((m) => /* @__PURE__ */ React.createElement("span", { key: m.name, style: { marginRight: 14 } }, /* @__PURE__ */ React.createElement("span", { style: { color: materialColor(m.name) } }, "\u25A0"), " ", m.name, "\u3000", m.density, " kg/m\xB3 \xB7 ", m.speed, " m/s")), /* @__PURE__ */ React.createElement("div", null, "Enter \u201Cmaterial density speed\u201D or \u201Cmaterial x,y x,y x,y \u2026\u201D on each line. Coordinates are in metres. Measure x from the layer entrance and y from the centre of the period. Later shapes override earlier ones. Use air for holes."))), /* @__PURE__ */ React.createElement("div", { style: { overflowX: "auto" } }, /* @__PURE__ */ React.createElement("table", { className: "settings-table", style: { minWidth: 380, textAlign: "right" } }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, ["Order m", "Angle (\xB0)", "Reflectance R", "Transmittance T", "\u2220r \xB0", "\u2220t \xB0"].map((x) => /* @__PURE__ */ React.createElement("th", { key: x }, x)))), /* @__PURE__ */ React.createElement("tbody", null, s.orders.filter((o) => o.angle !== null).map((o) => /* @__PURE__ */ React.createElement("tr", { key: o.m }, /* @__PURE__ */ React.createElement("td", null, o.m), /* @__PURE__ */ React.createElement("td", null, o.angle.toFixed(2)), /* @__PURE__ */ React.createElement("td", null, percent(o.R)), /* @__PURE__ */ React.createElement("td", null, percent(o.T)), /* @__PURE__ */ React.createElement("td", null, phase(o.r) || "\u2014"), /* @__PURE__ */ React.createElement("td", null, phase(o.t) || "\u2014"))))))));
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

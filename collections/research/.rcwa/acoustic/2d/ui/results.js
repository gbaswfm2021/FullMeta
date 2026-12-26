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
  return /* @__PURE__ */ React.createElement("section", { className: "field-settings", "aria-label": "Acoustic RCWA results" }, /* @__PURE__ */ React.createElement("div", { style: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" } }, /* @__PURE__ */ React.createElement("strong", { style: { color: "#72deca" } }, "RCWA \xB7 ", s ? Number(s.hz.toPrecision(7)) + " Hz" : status), samples.length > 1 && /* @__PURE__ */ React.createElement("select", { "aria-label": "View frequency", value: index, onChange: (e) => select(Number(e.target.value)) }, samples.map((v, i) => /* @__PURE__ */ React.createElement("option", { key: i, value: i }, Number(v.hz.toPrecision(7)), " Hz"))), s && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", null, "R ", percent(s.R), "\u3000T ", percent(s.T)), /* @__PURE__ */ React.createElement("span", null, " |1 \u2212 R \u2212 T| = ", s.error.toExponential(2)), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => download(samples) }, "Export CSV"), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => field(s, model.cell) }, "Export slice CSV")), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: toggle }, status?.startsWith("Computing") ? "Stop" : "Recalculate")), s && /* @__PURE__ */ React.createElement(React.Fragment, null, model.study.port === "Impedance" && /* @__PURE__ */ React.createElement("p", { className: "field-info" }, "Local impedance Z = \u03C1c \xB7 R and T include all port harmonics. The table lists only propagating orders."), /* @__PURE__ */ React.createElement("p", { className: "field-info" }, "Incidence along +z \xB7 Periodic in x and y \xB7 e\u207A\u2071\u03C9\u1D57 \xB7 Incident pressure 1 Pa. The phases of r and t refer to the entrance and exit, respectively. The order CSV includes all frequencies and evanescent orders."), /* @__PURE__ */ React.createElement("p", { className: "field-info" }, "M \xD7 N = ", model.study.mx, " \xD7 ", model.study.my, " \xB7 ", s.orders.length, " harmonics \xB7 z = ", Number(s.z.toPrecision(7)), " m \xB7 The slice CSV contains 64 \xD7 64 complex pressure samples at the selected frequency."), model.layers.map((l) => /* @__PURE__ */ React.createElement("div", { key: l.id, className: "field-info" }, /* @__PURE__ */ React.createElement("strong", null, l.name), "\u3000", Array.from(parseContours(l, model.cell).materials.values()).filter(Boolean).map((m) => /* @__PURE__ */ React.createElement("span", { key: m.name, style: { marginRight: 14 } }, /* @__PURE__ */ React.createElement("span", { style: { color: materialColor(m.name) } }, "\u25A0"), " ", m.name, "\u3000", m.density, " kg/m\xB3 \xB7 ", m.speed, " m/s")), /* @__PURE__ */ React.createElement("div", null, "Enter \u201Cmaterial density speed\u201D or \u201Cmaterial x,y x,y x,y \u2026\u201D on each line. For an isolated cylinder, use \u201Cmaterial circle x y radius\u201D. Coordinates are in metres from the lower left of the cell. Later shapes override earlier ones. Use air for holes."))), /* @__PURE__ */ React.createElement("div", { style: { overflowX: "auto" } }, /* @__PURE__ */ React.createElement("table", { className: "settings-table", style: { minWidth: 380, textAlign: "right" } }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, ["(m, n)", "\u03B8 \xB0", "\u03C6 \xB0", "|p| Pa", "Reflectance R", "Transmittance T", "\u2220r \xB0", "\u2220t \xB0"].map((x) => /* @__PURE__ */ React.createElement("th", { key: x }, x)))), /* @__PURE__ */ React.createElement("tbody", null, s.orders.filter((o) => o.angle !== null).map((o) => /* @__PURE__ */ React.createElement("tr", { key: [o.m, o.n].join(",") }, /* @__PURE__ */ React.createElement("td", null, "(", o.m, ", ", o.n, ")"), /* @__PURE__ */ React.createElement("td", null, o.angle.toFixed(2)), /* @__PURE__ */ React.createElement("td", null, o.azimuth?.toFixed(2) ?? "\u2014"), /* @__PURE__ */ React.createElement("td", null, Math.hypot(...o.p).toPrecision(4)), /* @__PURE__ */ React.createElement("td", null, percent(o.R)), /* @__PURE__ */ React.createElement("td", null, percent(o.T)), /* @__PURE__ */ React.createElement("td", null, phase(o.r) || "\u2014"), /* @__PURE__ */ React.createElement("td", null, phase(o.t) || "\u2014"))))))));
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

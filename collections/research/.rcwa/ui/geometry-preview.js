import { setCanvasFont } from "../js/canvas-font.js";
import { boxSolid, cylinderSolid } from '@fullmeta/geometry';
const silica = '#4b95b9';
const titania = '#d5ad64';
const transparentRegion = '#223343';
const materialColors = ['#79a991', '#b589ad', '#8d97c1', '#d39777', '#53a2a3', '#b5a166'];
const standardColors = new Map([['SiO₂', silica], ['TiO₂', titania], ['Air', transparentRegion]]);

function regionStyle(owners, id, fallbackName, fallbackColor) {
  if (!owners) return { name: fallbackName, color: fallbackColor };
  const [material, conflict] = owners.get(id) || [];
  if (!material || conflict) {
    return { name: conflict ? 'Multiple materials' : 'Unassigned', color: '#4c5260' };
  }
  const index = [...material.id].reduce((value, char) => (value * 31 + char.charCodeAt(0)) % materialColors.length, 0);
  return { name: material.name, color: standardColors.get(material.name) || materialColors[index] };
}

function text(context, value, x, y, color = '#b8c7d7') {
  context.fillStyle = color;
  context.fillText(value, x, y);
}

const thicknessLabel = value => `${Number(value.toPrecision(6))} µm`;

export function filmStack(setup) {
  const films = setup.spacerThicknessesUm;
  if (!Array.isArray(films) || films.length !== 14 || !films.every(value => Number.isFinite(value) && value > 0)) return [];
  return films.map((thickness, i) => {
    const id = `f${i + 1}`;
    const { name, color } = regionStyle(setup.materialOwners, `film/${id}`,
      i % 2 === 0 ? 'TiO₂' : 'SiO₂', i % 2 === 0 ? titania : silica);
    return { id, thickness, material: name, color };
  }).reverse();
}

function drawFilmStack(context, setup, { x, y, width, height }) {
  context.save();
  context.translate(x, y);
  context.textAlign = 'left';
  setCanvasFont(context, '600 12px system-ui');
  text(context, '14-layer coating', 12, 19, '#e0ebf4');
  setCanvasFont(context, '11px system-ui');
  text(context, 'Incident side ↓', 12, 36);
  const films = filmStack(setup);
  if (!films.length) {
    text(context, 'Enter 14 positive film thicknesses.', 12, 58);
    context.restore();
    return;
  }

  const startY = 45, endY = height - 53;
  const stackX = 12, stackWidth = Math.max(24, Math.min(64, width * 0.25));
  const labelX = stackX + stackWidth + 20;
  const total = films.reduce((sum, film) => sum + film.thickness, 0);
  const scale = (endY - startY) / total;
  const rowHeight = (endY - startY) / films.length;
  const showAllLabels = rowHeight >= 10;
  let layerY = startY;
  setCanvasFont(context, `${rowHeight >= 12 ? 11 : 10}px system-ui`);
  films.forEach(({ id, thickness, material, color }, i) => {
    const layerHeight = thickness * scale;
    context.fillStyle = color;
    context.fillRect(stackX, layerY, stackWidth, layerHeight);
    context.strokeStyle = '#152334';
    context.beginPath();
    context.moveTo(stackX, layerY);
    context.lineTo(stackX + stackWidth, layerY);
    context.stroke();
    if (showAllLabels || i === 0 || i === films.length - 1) {
      const labelY = startY + (i + 0.5) * rowHeight;
      context.strokeStyle = '#536d82';
      context.beginPath();
      context.moveTo(stackX + stackWidth, layerY + layerHeight / 2);
      context.lineTo(labelX - 5, labelY);
      context.stroke();
      text(context, `${id}  ${material}  ${thicknessLabel(thickness)}`, labelX, labelY + 3);
    }
    layerY += layerHeight;
  });
  if (!showAllLabels) text(context, 'See Film stack in Settings for all 14 layers.', labelX, (startY + endY) / 2, '#9db1c3');

  // Show the physically thick substrate with a break in the longitudinal scale.
  const blockY = endY + 5;
  const substrate = regionStyle(setup.materialOwners, 'substrate', 'SiO₂', '#234359');
  context.fillStyle = substrate.color;
  context.fillRect(stackX, blockY, stackWidth, 24);
  context.strokeStyle = '#b8c7d7';
  for (const offset of [-3, 3]) {
    context.beginPath();
    context.moveTo(stackX - 1, blockY + 14 + offset);
    context.lineTo(stackX + stackWidth + 1, blockY + 10 + offset);
    context.stroke();
  }
  if (Number.isFinite(setup.substrateThicknessUm)) {
    text(context, `Substrate · ${substrate.name} · ${thicknessLabel(setup.substrateThicknessUm)}`, labelX, blockY + 14);
  }
  text(context, '↓ Tapered grating', 12, blockY + 40);
  context.restore();
}

function drawTaper(context, setup, { x, y: topY, width, height }) {
  context.save();
  context.translate(x, topY);
  context.textAlign = 'left';
  setCanvasFont(context, '600 12px system-ui');
  text(context, 'Tapered grating detail', 12, 19, '#e0ebf4');
  setCanvasFont(context, '11px system-ui');

  const { periodUm: period, bottomLengthUm: base, sidewallAngleDeg: angle,
    sliceThicknessUm: dz, bottomSliceCount: bottom, middleSliceCount: middle, topSliceCount: top } = setup;
  const hBottom = setup.bottomGratingHeightUm ?? bottom * dz;
  const hMiddle = setup.middleGratingHeightUm ?? middle * dz;
  const hTop = setup.topGratingHeightUm ?? top * dz;
  const depths = [0, hBottom, hBottom + hMiddle, hBottom + hMiddle + hTop];
  const depth = depths.at(-1);
  const slope = angle === 90 ? 0 : 2 / Math.tan(angle * Math.PI / 180);
  const ridgeWidth = z => base - slope * z;
  if (![period, base, depth, slope].every(Number.isFinite) || period <= 0 || depth <= 0 ||
      base <= 0 || base > period || ridgeWidth(depth) < 0 || depths.some((z, i) => i > 0 && z <= depths[i - 1])) {
    text(context, 'Enter a valid period, width, sidewall angle and slice count.', 20, 34);
    context.restore();
    return;
  }

  const scale = Math.min((width - 38) / period, (height - 106) / depth);
  const span = period * scale;
  const x0 = (width - span) / 2;
  const baseY = height - 62;
  const y = z => baseY - z * scale;
  const left = x0 - 1;
  const right = x0 + span + 1;
  const bands = ['bottom', 'middle', 'top'];
  const ridges = bands.map((band, i) => regionStyle(setup.materialOwners, `grating/${band}/ridge`,
    i === 1 ? 'TiO₂' : 'SiO₂', i === 1 ? titania : silica));
  for (let i = 0; i < bands.length; i++) {
    context.fillStyle = regionStyle(setup.materialOwners, `grating/${bands[i]}/groove`, 'Air', transparentRegion).color;
    context.fillRect(left, y(depths[i + 1]), right - left, y(depths[i]) - y(depths[i + 1]));
  }
  context.fillStyle = regionStyle(setup.materialOwners, 'substrate', 'SiO₂', '#234359').color;
  context.fillRect(left, baseY, right - left, 12);
  context.strokeStyle = '#344658';
  context.lineWidth = 1;
  context.setLineDash([4, 4]);
  for (const x of [x0, x0 + span]) {
    context.beginPath();
    context.moveTo(x, baseY);
    context.lineTo(x, y(depth) - 12);
    context.stroke();
  }
  context.setLineDash([]);

  const axis = width / 2;
  for (let region = 0; region < bands.length; region++) {
    const z0 = depths[region], z1 = depths[region + 1];
    const w0 = ridgeWidth(z0) * scale / 2, w1 = ridgeWidth(z1) * scale / 2;
    context.fillStyle = ridges[region].color;
    context.beginPath();
    context.moveTo(axis - w0, y(z0));
    context.lineTo(axis + w0, y(z0));
    context.lineTo(axis + w1, y(z1));
    context.lineTo(axis - w1, y(z1));
    context.closePath();
    context.fill();
  }

  context.textAlign = 'center';
  text(context, `Period ${thicknessLabel(period)} · Height ${thicknessLabel(depth)}`, width / 2, baseY + 29);
  context.fillStyle = '#b8c7d7';
  context.fillText(`Ridges · ${[...new Set(ridges.map(ridge => ridge.name))].join(' / ')}`, width / 2, baseY + 47, width - 24);
  context.restore();
}

function beginPreview(canvas, context) {
  const { width, height } = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.fillStyle = '#0c141e';
  context.fillRect(0, 0, width, height);
  return { width, height };
}

export function incidentVectors({ incidenceAngleDeg: angle, incidentIndex: index, polarization, azimuthAngleDeg: azimuth = 0 }) {
  if (!Number.isFinite(angle) || Math.abs(angle) >= 90 || !Number.isFinite(index) || index <= 0) return null;
  if (!Number.isFinite(azimuth)) return null;
  const theta = angle * Math.PI / 180;
  const s = Math.sin(theta), c = Math.cos(theta);
  const phi = azimuth * Math.PI / 180;
  const x = Math.cos(phi), y = Math.sin(phi);
  const cases = [];
  if (polarization === 'TE' || polarization === 'TE+TM') {
    cases.push({ name: 'TE', electric: [-y, x, 0], magnetic: [-c*x, -c*y, s] });
  }
  if (polarization === 'TM' || polarization === 'TE+TM') {
    cases.push({ name: 'TM', electric: [c*x, c*y, -s], magnetic: [-y, x, 0] });
  }
  return { angle, azimuth, theta, k: [index*s*x, index*s*y, index*c], cases };
}

const vectorColors = { k: '#ecf3fa', E: '#79d6f4', H: '#f4bc72' };

function arrow(context, fromX, fromY, toX, toY, color, dash = []) {
  const angle = Math.atan2(toY - fromY, toX - fromX);
  const head = 7;
  context.strokeStyle = color;
  context.lineWidth = 1.6;
  context.setLineDash(dash);
  context.beginPath();
  context.moveTo(fromX, fromY);
  context.lineTo(toX, toY);
  context.stroke();
  context.setLineDash([]);
  context.beginPath();
  context.moveTo(toX - head * Math.cos(angle - 0.44), toY - head * Math.sin(angle - 0.44));
  context.lineTo(toX, toY);
  context.lineTo(toX - head * Math.cos(angle + 0.44), toY - head * Math.sin(angle + 0.44));
  context.stroke();
}

function drawPolarization(context, vectorCase, vectors, x, y, length) {
  const components = [['E', vectorCase.electric], ['H', vectorCase.magnetic]];
  context.textAlign = 'center';
  setCanvasFont(context, '600 12px system-ui');
  text(context, vectorCase.name, x, y - length - 17, '#e0ebf4');
  setCanvasFont(context, '11px system-ui');
  const [kx, , kz] = vectors.k;
  const kLength = Math.hypot(kx, kz);
  arrow(context, x, y, x + length * kx / kLength, y + length * kz / kLength, vectorColors.k, [3, 3]);
  text(context, 'k', x + length * kx / kLength, y + length * kz / kLength + 14, vectorColors.k);
  for (const [field, [vx, vy, vz]] of components) {
    if (vy) {
      text(context, `⊙ ${field}`, x, y - 9, vectorColors[field]);
    } else {
      const endX = x + length * vx, endY = y + length * vz;
      arrow(context, x, y, endX, endY, vectorColors[field]);
      text(context, field, endX + (vx < -0.2 ? -8 : 8), endY + (vz < -0.2 ? -4 : 13), vectorColors[field]);
    }
  }
  context.textAlign = 'left';
}

export function drawIllumination({ canvas, context, setup }) {
  const { width, height } = beginPreview(canvas, context);
  // Draw in the incidence plane. The Settings table gives the global components.
  const vectors = incidentVectors({ ...setup, azimuthAngleDeg: 0 });
  if (!vectors || width < 185 || height < 145) return;
  const cellWidth = width >= 470 && height >= 168 ? width / (vectors.cases.length + 1) : width;
  const x = cellWidth / 2, y = height * 0.58;
  const length = Math.min(cellWidth * 0.33, height * 0.30, 86);
  const { theta, angle } = vectors;
  setCanvasFont(context, '12px system-ui');
  context.textAlign = 'center';
  text(context, 'Incident medium', x, 23);
  context.strokeStyle = '#496277';
  context.beginPath();
  context.moveTo(12, y);
  context.lineTo(cellWidth - 12, y);
  context.stroke();
  text(context, 'First interface', x - 0.23 * cellWidth, y + 18);
  arrow(context, x, y - length, x, y + 0.85 * length, '#819ab1', [4, 4]);
  text(context, '+z (into stack)', x, y + 0.85 * length + 17);
  arrow(context, x + 0.27 * cellWidth, y, x + 0.37 * cellWidth, y, '#819ab1');
  text(context, setup.periodYUm === undefined ? '+x' : '+ transverse', x + 0.37 * cellWidth, y - 8);
  const startX = x - length * Math.sin(theta), startY = y - length * Math.cos(theta);
  arrow(context, startX, startY, x, y, vectorColors.k);
  text(context, 'k', startX + (angle > 0 ? -8 : 9), startY - 6, vectorColors.k);
  if (angle !== 0) {
    context.strokeStyle = '#c5a576';
    context.beginPath();
    context.arc(x, y, length * 0.45, -Math.PI / 2, -Math.PI / 2 - theta, angle > 0);
    context.stroke();
  }
  text(context, `θ = ${Number(angle.toPrecision(5))}°`, x + (angle >= 0 ? 37 : -37), y - length * 0.46);
  if (cellWidth !== width) {
    vectors.cases.forEach((mode, i) => drawPolarization(context, mode, vectors, cellWidth * (i + 1.5), y, length * 0.66));
    context.textAlign = 'center';
    text(context, setup.periodYUm === undefined ? '⊙ = +y out of the page' : '⊙ = normal to the incidence plane',
      (cellWidth + width) / 2, height - 12);
  }
  context.textAlign = 'left';
}

function drawLayerSolid(ctx, layer, px, py, cx, cy, width, height) {
  const z = layer.thicknessUm;
  const dx = px * layer.fillX, dy = py * layer.fillY;
  const faces = layer.type === 'circular2d'
    ? cylinderSolid([0, 0, 0], [0, 0, 1], layer.radiusUm, z, layer.id)
    : boxSolid([-dx / 2, -dy / 2, 0], [dx, dy, z], layer.id);
  const scale = Math.min(width / (px + py), height / (z + .4 * (px + py)));
  function path(vertices) {
    ctx.beginPath();
    vertices.forEach(([x, y, h], i) => {
      const u = cx + scale * (x - y), v = cy + scale * (.4 * (x + y) + z / 2 - h);
      if (i) ctx.lineTo(u, v);
      else ctx.moveTo(u, v);
    });
    ctx.closePath();
  }
  ctx.save();
  path([[-px,-py],[px,-py],[px,py],[-px,py]].map(([x,y]) => [x/2,y/2,0]));
  ctx.strokeStyle = '#87a3b9';
  ctx.stroke();
  for (const face of faces) {
    if (!face) continue;
    const [x,y,h] = face.normal;
    if (x + y + .8 * h <= 1e-10) continue;
    path(face.vertices);
    ctx.fill();
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,' + (h > 0 ? 0 : .28 + .15 * (x - y)) + ')';
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

export function drawPeriodicCell({ canvas, context, geometry, selectedIndex, materialOwners }) {
  const { width, height } = beginPreview(canvas, context);
  const { periodUm, periodYUm, layers } = geometry;
  const layer = layers[selectedIndex] ?? layers.find(candidate => candidate.type !== 'uniform') ?? layers[0];
  setCanvasFont(context, '12px system-ui');
  context.textAlign = 'left';
  if (!layer) {
    text(context, 'Add a patterned layer or uniform film in Geometry.', 16, 30);
    return;
  }
  if (width < 180 || height < 150 || !(periodUm > 0 && periodYUm > 0)) return;
  const solid = width >= 480 && layer.thicknessUm > 0 &&
    ((layer.type === 'rectangular2d' && layer.fillX > 0 && layer.fillY > 0) ||
     (layer.type === 'circular2d' && layer.radiusUm > 0));
  const pane = solid ? width / 2 : width;
  const scale = Math.min((pane - 80) / periodUm, (height - 82) / periodYUm);
  const w = periodUm * scale, h = periodYUm * scale;
  const x = (pane - w) / 2, y = 30 + (height - 82 - h) / 2;
  const patterned = layer.type !== 'uniform';
  const base = `layer/${layer.id}/`;
  context.fillStyle = regionStyle(materialOwners, base + (patterned ? 'groove' : 'bulk'), '', transparentRegion).color;
  context.fillRect(x, y, w, h);
  if (patterned) {
    context.fillStyle = regionStyle(materialOwners, base + 'ridge', '', titania).color;
  }
  if (layer.type === 'rectangular2d') {
    const rw = layer.fillX * w, rh = layer.fillY * h;
    context.fillRect(x + (w - rw) / 2, y + (h - rh) / 2, rw, rh);
  } else if (layer.type === 'circular2d' && layer.radiusUm > 0) {
    context.save();
    context.beginPath();
    context.rect(x, y, w, h);
    context.clip();
    context.beginPath();
    context.arc(x + w / 2, y + h / 2, layer.radiusUm * scale, 0, 2 * Math.PI);
    context.fill();
    context.restore();
  }
  context.strokeStyle = '#87a3b9';
  context.lineWidth = 1;
  context.strokeRect(x, y, w, h);
  context.textAlign = 'center';
  text(context, `${layer.name} · xy view`, pane / 2, 19);
  if (solid) {
    context.fillStyle = regionStyle(materialOwners, base + 'ridge', '', titania).color;
    drawLayerSolid(context, layer, periodUm, periodYUm, 1.5 * pane, height / 2 - 11, pane - 60, height - 82);
    text(context, '3D · patterned region', 1.5 * pane, 19);
  }
  text(context, `X period ${thicknessLabel(periodUm)} · Y period ${thicknessLabel(periodYUm)}`, width / 2, height - 26);
  text(context, `Layer thickness ${thicknessLabel(layer.thicknessUm)}`, width / 2, height - 9);
  context.textAlign = 'left';
}

export function drawGrating({ canvas, context, setup }) {
  const { width, height } = beginPreview(canvas, context);
  if (width < 160 || height < 160) return;
  context.lineWidth = 1;
  if (width >= 478) {
    const coatingWidth = Math.min(262, width * 0.48);
    drawFilmStack(context, setup, { x: 0, y: 0, width: coatingWidth, height });
    context.strokeStyle = '#344658';
    context.beginPath();
    context.moveTo(coatingWidth, 10);
    context.lineTo(coatingWidth, height - 10);
    context.stroke();
    drawTaper(context, setup, { x: coatingWidth + 6, y: 0, width: width - coatingWidth - 6, height });
  } else if (height >= 440) {
    const coatingHeight = height - 190;
    drawFilmStack(context, setup, { x: 0, y: 0, width, height: coatingHeight });
    drawTaper(context, setup, { x: 0, y: coatingHeight, width, height: 190 });
  } else {
    drawFilmStack(context, setup, { x: 0, y: 0, width, height });
  }
}

export function drawCustomStack({ canvas, context, geometry, selectedIndex, materialOwners }) {
  const { width, height } = beginPreview(canvas, context);
  const layers = geometry?.layers || [];
  setCanvasFont(context, '12px system-ui');
  if (!layers.length) {
    text(context, 'Right-click Layers in Geometry to add a film or grating.', 16, 32);
    return;
  }
  const total = layers.reduce((sum, entry) => sum + entry.thicknessUm, 0);
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(geometry.periodUm)
      || geometry.periodUm <= 0 || width < 190 || height < 145) return;
  const ruler = width > 450 ? 208 : 136;
  const x = 22, span = width - x - ruler, top = 34, bottom = height - 35;
  const axis = x + span / 2, scale = (bottom - top) / total;
  const layerColor = '#417995';
  let y = top;
  text(context, 'Incident side ↓', x, 20);
  layers.forEach((layer, index) => {
    const end = y + layer.thicknessUm * scale;
    const prefix = `layer/${layer.id}/`;
    const bulk = layer.type === 'uniform';
    const region = regionStyle(materialOwners, prefix + (bulk ? 'bulk' : 'groove'), '', bulk ? layerColor : transparentRegion);
    const ridge = bulk ? null : regionStyle(materialOwners, prefix + 'ridge', '', titania);
    context.fillStyle = region.color;
    context.fillRect(x, y, span, end - y);
    if (ridge) {
      const entrance = (layer.fill ?? layer.entranceFill) * span / 2;
      const exit = (layer.fill ?? layer.exitFill) * span / 2;
      context.fillStyle = ridge.color;
      context.beginPath();
      context.moveTo(axis - entrance, y);
      context.lineTo(axis + entrance, y);
      context.lineTo(axis + exit, end);
      context.lineTo(axis - exit, end);
      context.closePath();
      context.fill();
    }
    context.strokeStyle = '#0c141e';
    context.strokeRect(x, y, span, end - y);
    if (index === selectedIndex) {
      context.strokeStyle = '#d9f3fc';
      context.strokeRect(x - 1, y, span + 2, end - y);
    }
    if (end - y >= 17) {
      context.fillStyle = '#b8c7d7';
      const center = (y + end) / 2;
      context.fillText(`${index + 1}. ${layer.name || layer.type} · ${thicknessLabel(layer.thicknessUm)}`,
        x + span + 10, center + (end - y >= 30 ? -3 : 4), ruler - 15);
      if (end - y >= 30 && region.name) {
        context.fillText(ridge ? `Ridge: ${ridge.name} · Groove: ${region.name}` : region.name,
          x + span + 10, center + 12, ruler - 15);
      }
    }
    y = end;
  });
  const incident = regionStyle(materialOwners, 'incident', '', transparentRegion).name;
  const exit = regionStyle(materialOwners, 'exit', '', transparentRegion).name;
  if (incident) text(context, incident, x + span + 10, 20);
  text(context, `Exit side · Period ${thicknessLabel(geometry.periodUm)}`, x, bottom + 22);
  if (exit) text(context, exit, x + span + 10, bottom + 22);
}


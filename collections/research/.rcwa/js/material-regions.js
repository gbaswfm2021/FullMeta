const bands = ['bottom', 'middle', 'top'];
const filmIds = Array.from({ length: 14 }, (_, i) => `film/f${i + 1}`);
const regionId = (layer, domain) => `layer/${layer.id}/${domain}`;
const indexFields = ['refractiveIndexReal', 'refractiveIndexImag'];
const portFields = ['incidentIndex', 'exitIndex'];
const presetFields = [...portFields, 'airIndex', 'silicaIndex', 'titaniaIndex'];
const real = n => ({ n, k: 0 });
const layerIndex = layer => ({ n: layer.refractiveIndexReal, k: layer.refractiveIndexImag });
const bandsLabels = { bottom: 'Bottom grating', middle: 'Middle grating', top: 'Top grating' };
const namedMaterials = new Map([['n_air', 'Air'], ['n_sio2', 'SiO₂'], ['n_tio2', 'TiO₂']]);

export function materialRegions(model) {
  const custom = model?.customGeometry;
  const preset = model?.setup || model?.materials;
  if (!custom && !preset) return [];
  const ports = custom ? model.ports : preset;
  const region = (id, label, index, allowsLoss = false) => ({ id, label, index, allowsLoss });
  const bulk = layer => region(regionId(layer, 'bulk'), layer.name, layerIndex(layer), true);
  const layers = custom ? custom.layers.flatMap(layer => {
    if (layer.type === 'uniform') return [bulk(layer)];
    const vector = layer.type === 'circular2d' || layer.type === 'rectangular2d';
    const [inside, outside] = layer.type === 'circular2d' ? ['Circular region', 'Background']
      : layer.type === 'rectangular2d' ? ['Pillar', 'Background'] : ['Ridge', 'Groove'];
    return [
      region(regionId(layer, 'ridge'), `${layer.name} · ${inside}`,
        { n: layer.ridgeIndex, k: layer.ridgeExtinction ?? 0 }, vector),
      region(regionId(layer, 'groove'), `${layer.name} · ${outside}`,
        { n: layer.grooveIndex, k: layer.grooveExtinction ?? 0 }, vector),
    ];
  }) : [
    ...filmIds.map((id, i) => region(id, `Film f${i + 1}`, real(i % 2 ? preset.silicaIndex : preset.titaniaIndex), true)).reverse(),
    region('substrate', 'Finite substrate', real(preset.silicaIndex), true),
    ...bands.flatMap((band, i) => [
      region(`grating/${band}/ridge`, `${bandsLabels[band]} · Ridge`, real(i === 1 ? preset.titaniaIndex : preset.silicaIndex)),
      region(`grating/${band}/groove`, `${bandsLabels[band]} · Groove`, real(preset.airIndex)),
    ]),
    ...(model.layers || []).map(bulk),
  ];
  return [
    region('incident', 'Incident half-space', real(ports?.incidentIndex)),
    ...layers,
    region('exit', 'Exit half-space', real(ports?.exitIndex)),
  ];
}

function removeFields(object, fields) {
  const copy = { ...object };
  for (const field of fields) delete copy[field];
  return copy;
}

function stripInlineIndices(model) {
  if (model.customGeometry) return {
    ...model,
    ports: removeFields(model.ports, portFields),
    customGeometry: { ...model.customGeometry, layers: model.customGeometry.layers.map(layer =>
      removeFields(layer, [...indexFields, 'ridgeIndex', 'grooveIndex', 'ridgeExtinction', 'grooveExtinction'])) },
  };
  return {
    ...model,
    ...(model.setup ? { setup: removeFields(model.setup, presetFields) } : { materials: removeFields(model.materials, presetFields) }),
    layers: (model.layers || []).map(layer => removeFields(layer, indexFields)),
  };
}

export function migrateMaterials(model) {
  if (model.materialLibrary) return model;
  const regions = materialRegions(model);
  if (!regions.length) return model;
  const definitions = new Map();
  const identity = value => value?.expression ?? String(value);
  const preset = model.setup || model.materials;
  const names = new Map(namedMaterials);
  if (preset) {
    names.set(identity(preset.silicaIndex), 'SiO₂');
    names.set(identity(preset.titaniaIndex), 'TiO₂');
    names.set(identity(preset.airIndex), 'Air');
  }
  for (const { id, index: { n, k = 0 } } of regions) {
    if (n === undefined) continue;
    const key = JSON.stringify([identity(n), identity(k)]);
    if (!definitions.has(key)) {
      const symbol = identity(n);
      const name = (identity(k) === '0' && (names.get(symbol) || (symbol === '1' && 'Air')))
        || `Material ${definitions.size + 1}`;
      definitions.set(key, { id: `material${definitions.size + 1}`, name,
        refractiveIndexReal: n, refractiveIndexImag: k, regions: [] });
    }
    definitions.get(key).regions.push(id);
  }
  return { ...stripInlineIndices(model), materialLibrary: [...definitions.values()] };
}

export function assignedMaterials(model) {
  const owners = new Map();
  for (const material of model?.materialLibrary || []) {
    for (const id of material.regions || []) {
      if (!owners.has(id)) owners.set(id, []);
      owners.get(id).push(material);
    }
  }
  return owners;
}

// Resolve a copy for preview and result matching. Drafts may temporarily leave regions unassigned.
export function resolveMaterials(model, strict = false) {
  if (!model?.materialLibrary) return model;
  const owners = assignedMaterials(model);
  const indices = new Map();
  const regionIds = new Set();
  for (const { id, label, allowsLoss } of materialRegions(model)) {
    if (regionIds.has(id)) throw new Error(`Duplicate RCWA layer ID in ${label}.`);
    regionIds.add(id);
    const materials = owners.get(id) || [];
    const [material] = materials;
    if (strict && !material) throw new Error(`Assign a material to ${label} in Materials.`);
    if (strict && materials.length > 1) throw new Error(`Assign only one material to ${label} (${materials.map(item => item.name).join(', ')}).`);
    if (strict && !allowsLoss && material.refractiveIndexImag !== 0) {
      throw new Error(`${label} requires a lossless material (k = 0).`);
    }
    indices.set(id, material ? { n: material.refractiveIndexReal, k: material.refractiveIndexImag } : real(undefined));
  }
  const { materialLibrary, ...numeric } = model;
  const index = id => indices.get(id);
  const ports = { incidentIndex: index('incident').n, exitIndex: index('exit').n };
  const withBulk = layer => {
    const { n, k } = index(regionId(layer, 'bulk'));
    return { ...layer, refractiveIndexReal: n, refractiveIndexImag: k };
  };
  if (numeric.customGeometry) return {
    ...numeric,
    ports,
    customGeometry: { ...numeric.customGeometry, layers: numeric.customGeometry.layers.map(layer => {
      if (layer.type === 'uniform') return withBulk(layer);
      const ridge = index(regionId(layer, 'ridge')), groove = index(regionId(layer, 'groove'));
      const vector = layer.type === 'circular2d' || layer.type === 'rectangular2d';
      return { ...layer, ridgeIndex: ridge.n, grooveIndex: groove.n,
        ...(vector ? { ridgeExtinction: ridge.k, grooveExtinction: groove.k } : {}) };
    }) },
  };
  const substrate = index('substrate');
  const filmIndices = filmIds.map(index);
  const ridgeIndices = bands.map(band => index(`grating/${band}/ridge`).n);
  const grooveIndices = bands.map(band => index(`grating/${band}/groove`).n);
  const [airIndex, silicaIndex, titaniaIndex] = [grooveIndices[0], substrate.n, ridgeIndices[1]];
  const preset = { ...ports, airIndex, silicaIndex, titaniaIndex };
  // Use the legacy numerical shape when the region assignments reproduce it.
  if (substrate.k !== 0 || filmIndices.some(({ n, k }, i) => k !== 0 || n !== (i % 2 ? silicaIndex : titaniaIndex))
      || ridgeIndices[0] !== silicaIndex || ridgeIndices[2] !== silicaIndex || grooveIndices.some(n => n !== airIndex)) {
    preset.presetMaterialRegions = { substrate, filmIndices, ridgeIndices, grooveIndices };
  }
  return {
    ...numeric,
    ...(numeric.setup ? { setup: { ...numeric.setup, ...preset } } : { materials: preset }),
    layers: (numeric.layers || []).map(withBulk),
  };
}

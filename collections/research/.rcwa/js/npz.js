const encoder = new TextEncoder();

function npy(values) {
  const bytes = values instanceof Uint8Array;
  const description = `{'descr': '${bytes ? '|u1' : '<f8'}', 'fortran_order': False, 'shape': (${values.length},), }`;
  const alignment = (64 - (10 + description.length + 1) % 64) % 64;
  const header = encoder.encode(description + ' '.repeat(alignment) + '\n');
  const output = new Uint8Array(10 + header.length + values.length * (bytes ? 1 : 8));
  output.set([0x93, 78, 85, 77, 80, 89, 1, 0]);
  const view = new DataView(output.buffer);
  view.setUint16(8, header.length, true);
  output.set(header, 10);
  if (bytes) output.set(values, 10 + header.length);
  else values.forEach((value, index) => view.setFloat64(10 + header.length + 8 * index, value ?? NaN, true));
  return output;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// An NPZ is a ZIP of named .npy files. Store the small numeric columns without compression.
export function npzParts(columns) {
  const local = [], central = [];
  let localSize = 0, centralSize = 0;
  for (const [key, values] of Object.entries(columns)) {
    const name = encoder.encode(`${key}.npy`);
    const data = npy(values);
    const crc = crc32(data);
    const header = new Uint8Array(30 + name.length);
    const h = new DataView(header.buffer);
    h.setUint32(0, 0x04034b50, true);
    h.setUint16(4, 20, true);
    h.setUint16(12, 33, true);
    h.setUint32(14, crc, true);
    h.setUint32(18, data.length, true);
    h.setUint32(22, data.length, true);
    h.setUint16(26, name.length, true);
    header.set(name, 30);
    const entry = new Uint8Array(46 + name.length);
    const e = new DataView(entry.buffer);
    e.setUint32(0, 0x02014b50, true);
    e.setUint16(4, 20, true);
    entry.set(header.subarray(4, 28), 6);
    e.setUint32(42, localSize, true);
    entry.set(name, 46);
    local.push(header, data);
    central.push(entry);
    localSize += header.length + data.length;
    centralSize += entry.length;
  }
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, central.length, true);
  e.setUint16(10, central.length, true);
  e.setUint32(12, centralSize, true);
  e.setUint32(16, localSize, true);
  return [...local, ...central, end];
}

/** Parse a numeric CSV artifact, retaining literal, unique column names. */
export function parseNumericCsv(text, path = 'CSV artifact') {
  const fail = message => { throw new Error(`${path}: ${message}`); };
  if (typeof text !== 'string') fail('expected CSV text.');
  const records = []; let row = [], cell = '', quoted = false, closed = false, recordHasSyntax = false;
  const finishCell = () => { row.push(cell.trim()); cell = ''; closed = false; };
  const finishRow = () => { finishCell(); if (recordHasSyntax || row.some(value => value !== '')) records.push(row); row = []; recordHasSyntax = false; };
  text = text.replace(/^\uFEFF/, '');
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') { cell += '"'; index++; }
        else { quoted = false; closed = true; }
      } else cell += character;
      continue;
    }
    if (character === '"') { if (cell.trim() || closed) fail('malformed CSV quoting.'); quoted = true; recordHasSyntax = true; continue; }
    if (character === ',') { finishCell(); recordHasSyntax = true; continue; }
    if (character === '\n') { finishRow(); continue; }
    if (character === '\r') { if (text[index + 1] !== '\n') fail('unexpected carriage return.'); continue; }
    if (closed && character.trim()) fail('text follows a quoted cell.');
    cell += character;
  }
  if (quoted) fail('unterminated CSV quote.');
  if (cell || row.length || recordHasSyntax) finishRow();
  const headers = records.shift();
  if (!headers?.length || headers.some(header => !header) || new Set(headers).size !== headers.length)
    fail('CSV headers must be nonempty and distinct.');
  if (!records.length) fail('CSV contains no numeric rows.');
  const rows = records.map((record, index) => {
    if (record.length !== headers.length) fail(`row ${index + 2} has the wrong column count.`);
    return Object.fromEntries(headers.map((header, column) => {
      if (!record[column]) fail(`row ${index + 2}, column ${header} is blank.`);
      const raw = record[column];
      if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw))
        fail(`row ${index + 2}, column ${header}: expected a decimal numeric sample.`);
      const number = Number(raw);
      if (!Number.isFinite(number)) fail(`row ${index + 2}, column ${header}: expected a finite numeric sample.`);
      return [header, number];
    }));
  });
  return { headers, rows };
}

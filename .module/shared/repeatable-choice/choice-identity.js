/** Stable token for preserving JSON identity types in a native select value. */
export function choiceIdentityToken(value) {
  if (value === undefined) return 'undefined';
  return JSON.stringify(value);
}

export function sameChoiceIdentity(left, right) {
  return Object.is(left, right);
}

export function choiceFromIdentityToken(records, property, token) {
  return records.find(record => choiceIdentityToken(record?.[property]) === token);
}

/** A missing provider is empty. A failed provider is distinct from an empty result. */
export function readChoices(context, source, options) {
  try {
    const records = context.choiceRecords?.(source, options) ?? [];
    return Array.isArray(records) ? {records, error:null}
      : {records:[], error:'Choice provider returned invalid records.'};
  } catch (error) {
    return {records:[], error:(error instanceof Error ? error.message : String(error)) || 'Unknown provider error.'};
  }
}

// Build once per choice list. Preserve Object.is semantics even for signed zero.
const negativeZero = Symbol('negative zero');
const keyOf = value => Object.is(value, -0) ? negativeZero : value;
export function choiceAvailability(rows, selectedValue, recordValue) {
  const used = new Set(rows.map(row=>keyOf(selectedValue(row))));
  const unused = record => !used.has(keyOf(recordValue(record)));
  return {
    unused,
    forRow: row => record => sameChoiceIdentity(selectedValue(row),recordValue(record)) || unused(record)
  };
}

// Assignments map row keys to provider keys, including renamed identity fields.
export function choiceKeys(ui) {
  const valueProperty = ui.choiceValueProperty || 'id';
  const assigned = Object.entries(ui.choiceAssignments || {}).find(([,source])=>source===valueProperty);
  return {valueProperty, uniqueBy:ui.uniqueBy || assigned?.[0] || valueProperty};
}

export function objectChoiceRows(schema,context,rows) {
  const item=context.resolveSchema?.(schema?.items) || schema?.items || {};
  return item.type==='object' || Boolean(item.properties) ||
    (Array.isArray(rows) && rows.some(row=>row!==null && typeof row==='object' && !Array.isArray(row)));
}

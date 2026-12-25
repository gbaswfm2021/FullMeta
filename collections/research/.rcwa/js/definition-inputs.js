import { evaluateQuantity, getCoreUnit, resolveParameterTable } from '@fullmeta/core/core-rust/js/api.js';
import policy from '../definition-policy.json' with { type: 'json' };

const definitionKeys = ['parameters', 'variables'];
const unboundKeys = new Set([...definitionKeys, 'results']);
const unitFor = key => key.endsWith('Um') ? 'um' : key.endsWith('Nm') ? 'nm' : '1';
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export const reservedNames = () => new Set(policy.reservedSymbols);

export function resolveDefinitions(parameters = [], variables = []) {
  const resolve = (items, path) => resolveParameterTable(items, policy.reservedSymbols, policy.allowedFunctions, path);
  const constants = resolve(parameters, 'model.parameters');
  return variables.length ? resolve([...parameters, ...variables], 'model definitions') : constants;
}

export function nextDefinitionSymbol(model, prefix) {
  const used = reservedNames();
  for (const key of definitionKeys) {
    for (const entry of model?.model?.[key] || []) used.add(entry.symbol);
  }
  let i = 1;
  while (used.has(`${prefix}${i}`)) i++;
  return `${prefix}${i}`;
}

export function createDefinition({ model, variant, makeId }) {
  const parameter = variant.key === 'parameters';
  const symbol = nextDefinitionSymbol(model, parameter ? 'p' : 'v');
  return { id: makeId(parameter ? 'parameter' : 'globalVariable'), name: symbol, symbol,
    expression: parameter ? '1' : '0', unit: '1', description: '' };
}

function visitInputs(value, visit, path = []) {
  if (Array.isArray(value)) {
    let same = true;
    const items = value.map((item, i) => {
      // Keep existing numeric arrays untouched; expression entries are resolved individually.
      const next = typeof item === 'number' ? item : visitInputs(item, visit, [...path, i]);
      if (item !== next) same = false;
      return next;
    });
    return same ? value : items;
  }
  if (!record(value) || (Object.hasOwn(value, 'expression') && Object.hasOwn(value, 'unit'))) {
    return visit(value, path);
  }
  let same = true;
  const entries = Object.entries(value).map(([key, item]) => {
    const next = !path.length && unboundKeys.has(key) ? item : visitInputs(item, visit, [...path, key]);
    if (item !== next) same = false;
    return [key, next];
  });
  return same ? value : Object.fromEntries(entries);
}

export function withExpressionFields(model) {
  return visitInputs(model, (value, path) => typeof value === 'number'
    ? { expression: String(value), unit: unitFor(path.at(-1)) }
    : value);
}

export function evaluateModelInputs(model) {
  if (!record(model)) return model;
  let symbols;
  const definitions = () => symbols ??= resolveDefinitions(model.parameters, model.variables);
  if (model.parameters?.length || model.variables?.length) definitions();
  return visitInputs(model, (value, path) => {
    if (!record(value)) return value;
    const label = `model.${path.join('.')}`;
    const field = path.findLast(part => typeof part === 'string');
    const unit = unitFor(field);
    if (value.unit !== unit) throw new Error(`${label}: expected unit ${unit}.`);
    const result = evaluateQuantity(value, definitions(), label, policy.allowedFunctions) / getCoreUnit(unit).scale;
    if (!Number.isFinite(result)) throw new Error(`${label}: the expression must produce a finite number.`);
    if (policy.integerFields.includes(path.at(-1))) {
      if (!Number.isSafeInteger(result)) throw new Error(`${label}: the expression must produce an integer.`);
      return result;
    }
    // Canonicalize the SI conversion roundoff while retaining the editor's precision.
    return Number(result.toPrecision(15));
  });
}

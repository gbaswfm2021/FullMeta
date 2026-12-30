// Scenarios are data. Only trusted method installations supply executable modules.
// Keep functions out of saved documents and structured-cloned worker messages.
export const vector = s => s?.equation === 'vector-operator/1';
export const external = s => vector(s) || s?.equation === 'scalar-operator/1';

// Shared by the study planner and direct engine callers.
export function checkModalCapacity(s,t){
  if(!vector(s))return;
  const count=s.channels.length*(2*t.order+1)*(2*(t.orderY??0)+1);
  if(count>256)throw Error('Use at most 256 modal harmonics (requested '+count+')');
}

export function operatorFile(s) {
  if (!external(s)) return null;
  if (typeof s.operator !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(s.operator))
    throw Error('Invalid physics operator ID');
  return s.operator + '.operator.mjs';
}

export async function bindOperator(s) {
  const file = operatorFile(s);
  if (!file) return s;
  try {
    const module = await import(new URL('./scenarios/' + file, import.meta.url).href);
    if (vector(s)) {
      const {medium, port, assemble} = module;
      if (module.id !== s.operator || ![medium, port, assemble].every(fn=>typeof fn==='function'))
        throw Error('Expected matching id and medium, port, assemble functions');
      return {...s, physics:{medium, port, assemble}};
    }
    if (module.id !== s.operator || typeof module.coefficients !== 'function' ||
        (module.assemble !== undefined && typeof module.assemble !== 'function'))
      throw Error('Expected matching id, coefficients and optional assemble functions');
    return {...s, physics: {coefficients: module.coefficients, assemble: module.assemble}};
  } catch (error) {
    throw Error('Cannot load ' + file + ': ' + error.message);
  }
}

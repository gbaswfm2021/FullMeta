// Check the value read from the workspace after a write. Some older Kernels
// return the hash of the parsed request before serializing it; a floating-point
// value can move by one representable step when the saved JSON is read again.
// Keep the ordinary expected-hash guard, and use the hash of the checked saved
// document for the next update.
const digest = value => /^[a-f0-9]{64}$/.test(value || '');

export function sameTransportValue(expected, actual) {
  if (typeof expected === 'number' && typeof actual === 'number') {
    if (!Number.isFinite(expected) || !Number.isFinite(actual)) return false;
    if (Number.isInteger(expected) || Number.isInteger(actual)) return expected === actual;
    return Math.abs(expected - actual) <= Math.max(Number.MIN_VALUE,
      2 * Number.EPSILON * Math.max(Math.abs(expected), Math.abs(actual)));
  }
  if (Array.isArray(expected) || Array.isArray(actual)) {
    return Array.isArray(expected) && Array.isArray(actual) && expected.length === actual.length
      && expected.every((item, index) => sameTransportValue(item, actual[index]));
  }
  if (expected && actual && typeof expected === 'object' && typeof actual === 'object') {
    const a = Object.keys(expected).sort(), b = Object.keys(actual).sort();
    return a.length === b.length && a.every((key, index) => key === b[index]
      && sameTransportValue(expected[key], actual[key]));
  }
  return expected === actual;
}

const lostResponse = error => error?.message === 'Failed to fetch' && !error.status;

// Only repeat reads. A failed POST may already have committed its document.
export async function readWithRetry(read) {
  for (const delay of [250, 1000, 2500]) {
    try { return await read(); }
    catch (error) {
      if (!lostResponse(error)) throw error;
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  return read();
}

/** Persist one optimizer-owned JSON document and return its checked readback hash. */
export async function writeCheckedDocument({path, value, expectedHash, request, readDocument,
  newId = () => crypto.randomUUID()}) {
  if (typeof path !== 'string' || !path || !value || typeof value !== 'object' || Array.isArray(value)
      || typeof request !== 'function' || typeof readDocument !== 'function'
      || (expectedHash !== undefined && !digest(expectedHash))) {
    throw new Error('Invalid optimizer document write.');
  }
  const persistenceId = newId();
  if (typeof persistenceId !== 'string' || !persistenceId) throw new Error('A unique persistence identity is required.');
  const submitted = JSON.parse(JSON.stringify({...value, persistenceId}, (_key, item) => {
    if (item === undefined || typeof item === 'function' || typeof item === 'symbol'
        || (typeof item === 'number' && !Number.isFinite(item))) {
      throw new Error('Optimizer documents must contain only finite JSON values.');
    }
    return item;
  }));
  let saved, missingResponse = false;
  try {
    saved = await request(expectedHash ? '/api/program/document/save' : '/api/program/document/create', {
    method: 'POST',
    headers: {'content-type': 'application/json', 'x-fullmeta-document': encodeURIComponent(path)},
    documentContext: false,
    body: JSON.stringify({file:path, value:submitted, ...(expectedHash ? {expectedHash} : {})}),
    });
  } catch (error) {
    if (!lostResponse(error)) throw error;
    missingResponse = true;
  }
  if (!missingResponse && !digest(saved?.contentHash)) throw new Error('The optimizer document write returned no valid hash.');
  const stored = await readWithRetry(() => readDocument(path));
  if (!digest(stored?.contentHash) || stored.model?.persistenceId !== persistenceId
      || !sameTransportValue(submitted, stored.model)) {
    throw new Error('The saved optimizer document could not be verified. Inspect it before continuing.');
  }
  return {...saved, contentHash:stored.contentHash, model:stored.model};
}

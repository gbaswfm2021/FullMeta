/** Track long-running WebMCP invocations without owning a second operation. */
export function createAsyncOperationRunner({ dispatch, createId = () => crypto.randomUUID(), limit = 50 }) {
  if (typeof dispatch !== 'function' || typeof createId !== 'function' || !Number.isInteger(limit) || limit < 1)
    throw new Error('Async operation tracking needs a dispatcher, ID factory and positive limit.');
  const records = new Map();
  let activeId = null;
  const snapshot = record => structuredClone(record);
  function start(command, args = {}, validateResult = value => value) {
    if (activeId !== null) throw new Error('An operation request is already pending; inspect its status before starting another.');
    if (!['application.action', 'operation.execute'].includes(command) || typeof validateResult !== 'function')
      throw new Error('Only declared native operations may be tracked.');
    const input = structuredClone(args);
    while (records.size >= limit) {
      const oldest = [...records].find(([, record]) => record.state !== 'pending');
      if (!oldest) throw new Error('Too many operation requests are pending.');
      records.delete(oldest[0]);
    }
    const id = createId();
    if (typeof id !== 'string' || !id || records.has(id)) throw new Error('A unique operation request ID is required.');
    const record = { format: 'fullmeta-async-operation/1', requestId: id, state: 'pending',
      message: 'Request accepted for guarded execution; inspect this request and editor progress for its outcome.' };
    records.set(id, record); activeId = id;
    // The normal dispatcher retains its revision, availability, validation, save,
    // operation and cancellation guards for the entire lifetime of the promise.
    void Promise.resolve().then(() => dispatch(command, input)).then(value => {
      const result = validateResult(value);
      record.result = result === undefined ? null : structuredClone(result); record.state = 'success';
      record.message = 'The requested operation completed.';
    }).catch(error => {
      record.state = error?.cancelled ? 'cancelled' : 'error';
      record.message = String(error?.message || error || 'The operation failed.');
      if (Array.isArray(error?.diagnostics)) record.diagnostics = structuredClone(error.diagnostics);
    }).finally(() => { if (activeId === id) activeId = null; });
    return snapshot(record);
  }
  function status(requestId) {
    if (typeof requestId !== 'string' || !records.has(requestId)) throw new Error('Choose an operation request ID from this editor session.');
    return snapshot(records.get(requestId));
  }
  return Object.freeze({ start, status });
}

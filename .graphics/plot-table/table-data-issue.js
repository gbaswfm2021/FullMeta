export function tableDataIssue(entry) {
  const view = entry?.view;
  const data = view?.value || view?.data || view;
  const error = data?.error ?? view?.error ?? entry?.error ?? entry?.missing;
  if (error) return typeof error === 'string' ? error : error.message || 'Table data is unavailable.';
  if (!data || typeof data !== 'object' || Array.isArray(data)
    || !Array.isArray(data.columns) || !Array.isArray(data.rows)) return 'Table rows and columns must be arrays.';
  return '';
}

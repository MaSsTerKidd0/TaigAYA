// Calls to the TaigAYA server. Errors carry .status and .code from the response.
export async function request(path, { method = 'GET', body, signal } = {}) {
  const response = await fetch(path, {
    method, signal,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.message || data._error_message || 'Taiga could not complete that request.');
    error.status = response.status;
    error.code = data.code;
    error.versionConflict = response.status === 400 && Boolean(data.version);
    throw error;
  }
  return { data, next: response.headers.get('X-Taiga-Next-Page') };
}

// Reads every page of a list.
export async function list(path, filters, signal) {
  const query = new URLSearchParams(filters);
  const items = [];
  let page = 1;
  do {
    query.set('page', page);
    const result = await request(`/api/${path}?${query}`, { signal });
    items.push(...result.data);
    if (!result.next) break;
    const next = Number(result.next);
    if (next <= page) throw new Error('Taiga returned an invalid next page.');
    page = next;
  } while (true);
  return items;
}

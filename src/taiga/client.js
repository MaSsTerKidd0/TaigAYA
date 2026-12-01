// Talks to the Taiga REST API. Nothing else in the app calls fetch on Taiga.
import { WorkError } from '../errors.js';

// Returns `taiga(path, { token, body, method })`, a raw fetch against the API base.
export function createTaigaClient(upstream) {
  return function taiga(path, { token, body, method = 'GET' } = {}) {
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return fetch(new URL(path, upstream), {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error', signal: AbortSignal.timeout(20_000),
    });
  };
}

// First readable message in a Taiga error payload.
export function taigaMessage(payload) {
  if (!payload || typeof payload !== 'object') return '';
  if (typeof payload._error_message === 'string') return payload._error_message;
  return Object.values(payload).flat(Infinity).find((value) => typeof value === 'string') || '';
}

// `call` is a token-bound client: (path, options) => Response.
export async function taigaData(call, path, options) {
  const result = await call(path, options);
  if (result.status >= 500) throw new WorkError(502, 'Taiga is unavailable. Try again shortly.');
  const payload = result.status === 204 ? null : await result.json();
  if (!result.ok) throw new WorkError(result.status, taigaMessage(payload) || 'Taiga could not complete that request.');
  return { payload, next: result.headers.get('x-pagination-next') };
}

// Reads every page of a Taiga list.
export async function listTaiga(call, path, query) {
  const search = new URLSearchParams(query);
  const records = [];
  let page = 1;
  while (true) {
    search.set('page', page);
    const { payload, next } = await taigaData(call, `${path}?${search}`);
    records.push(...payload);
    if (!next) return records;
    const nextPage = Number(new URL(next, 'http://localhost').searchParams.get('page'));
    if (!Number.isSafeInteger(nextPage) || nextPage <= page) throw new WorkError(502, 'Taiga returned an invalid next page.');
    page = nextPage;
  }
}

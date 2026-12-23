import { ModelApiError, type AuthStyle, type CallOptions, type Connection } from './types';

export const ANTHROPIC_VERSION = '2023-06-01';

/** `base` + `path`, one slash between. */
export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

/** Whether a URL is Anthropic's own API (which takes only `x-api-key`). */
export function isAnthropicApi(url: string): boolean {
  try { return new URL(url).hostname === 'api.anthropic.com'; } catch { return false; }
}

/** The connection's auth style, its default filled in. */
export function authStyle(c: Pick<Connection, 'api' | 'baseUrl' | 'auth'>): AuthStyle {
  if (c.auth) return c.auth;
  if (c.api !== 'anthropic') return 'bearer';
  return isAnthropicApi(c.baseUrl) ? 'x-api-key' : 'both';
}

/** The headers every request on `c` carries: its key, Anthropic's version for Messages servers, its own. */
export function connectionHeaders(c: Connection): Record<string, string> {
  const h: Record<string, string> = {};
  const key = c.apiKey?.trim();
  if (key) {
    const style = authStyle(c);
    if (style === 'bearer' || style === 'both') h.authorization = `Bearer ${key}`;
    if (style === 'x-api-key' || style === 'both') h['x-api-key'] = key;
  }
  if (c.api === 'anthropic') h['anthropic-version'] = ANTHROPIC_VERSION;
  return { ...h, ...c.headers };
}

/** The server's own error message from a JSON error body, else the body's start. */
export function errorText(body: string): string {
  try {
    const j = JSON.parse(body) as { error?: unknown; message?: unknown; detail?: unknown };
    const e = j.error;
    const msg = typeof e === 'string' ? e : (e as { message?: unknown })?.message ?? j.message ?? j.detail;
    if (typeof msg === 'string' && msg.trim()) return msg.trim();
  } catch { /* not JSON */ }
  return body.trim().slice(0, 300);
}

/** fetch, with a non-2xx answer or a network failure as a `ModelApiError`. */
export async function send(url: string, init: RequestInit, o: CallOptions = {}): Promise<Response> {
  const f = o.fetch ?? fetch;
  let res: Response;
  try {
    res = await f(url, { ...init, ...(o.signal ? { signal: o.signal } : {}) });
  } catch (e) {
    if (o.signal?.aborted) throw e;
    throw new ModelApiError(0, e instanceof Error ? e.message : String(e));
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new ModelApiError(res.status, errorText(body) || `HTTP ${res.status}`, body);
  }
  return res;
}

/** POST a JSON body on `c`; the response, checked. */
export function postJson(c: Connection, path: string, body: unknown, o: CallOptions = {}): Promise<Response> {
  return send(joinUrl(c.baseUrl, path), {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream, application/json', ...connectionHeaders(c) },
    body: JSON.stringify(body),
  }, o);
}

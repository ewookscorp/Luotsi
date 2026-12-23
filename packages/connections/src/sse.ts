/**
 * Server-sent events from a web stream: each event's `event:` name (if any) and its `data:` lines joined. Comments,
 * `id:` and `retry:` lines are skipped; `[DONE]` (OpenAI's end marker) is passed through for the caller.
 */
export interface SseEvent { event?: string; data: string }

export async function* readSse(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<SseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let event: string | undefined;
  let data: string[] = [];
  let finished = false;
  const flush = (): SseEvent | undefined => {
    const out = data.length ? { ...(event ? { event } : {}), data: data.join('\n') } : undefined;
    event = undefined;
    data = [];
    return out;
  };
  try {
    for (;;) {
      if (signal?.aborted) throw signal.reason ?? new Error('aborted');
      const { done, value } = await reader.read();
      if (done) { finished = true; buf += decoder.decode(); break; }
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.search(/\r\n|\r|\n/)) >= 0) {
        // a \r at the end may be half of a \r\n still on its way
        if (nl === buf.length - 1 && buf[nl] === '\r') break;
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + (buf.startsWith('\r\n', nl) ? 2 : 1));
        if (line === '') { const e = flush(); if (e) yield e; continue; }
        if (line.startsWith(':')) continue;
        const colon = line.indexOf(':');
        const field = colon < 0 ? line : line.slice(0, colon);
        const value_ = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
        if (field === 'event') event = value_;
        else if (field === 'data') data.push(value_);
      }
    }
    if (buf.endsWith('\r')) buf = buf.slice(0, -1);
    if (buf) {
      if (buf.startsWith('data:')) data.push(buf.slice(5).replace(/^ /, ''));
      else if (buf.startsWith('event:')) event = buf.slice(6).trim();
    }
    const e = flush();
    if (e) yield e;
  } finally {
    if (!finished) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** Parse an event's data as JSON, else undefined. */
export function jsonData<T = Record<string, unknown>>(e: SseEvent): T | undefined {
  try { return JSON.parse(e.data) as T; } catch { return undefined; }
}

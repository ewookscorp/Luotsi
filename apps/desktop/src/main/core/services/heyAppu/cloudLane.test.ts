import { describe, expect, it } from 'vitest';
import type { HeyAppuCloudToken } from '@appubot/protocol';
import { CloudLane } from './cloudLane';
import { DecisionUnavailable, MalformedDecision, PlannerError } from './contracts';

const enc = new TextEncoder();
const sse = (data: unknown) => enc.encode(`data: ${JSON.stringify(data)}\n\n`);
const req = { system: 's', text: 't', images: [], maxTokens: 100 };
const checkReq = { questions: [{ name: 'risk' as const }], text: 'press #1', images: [] };

/** a stream the test writes into, chunk by chunk */
function pipe() {
  let ctl!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start(c) { ctl = c; } });
  return { body, write: (b: Uint8Array) => ctl.enqueue(b), close: () => ctl.close() };
}

function lane(answer: (url: string, init: RequestInit, n: number) => Response | Promise<Response>, opts: { now?: () => number; tokens?: HeyAppuCloudToken[] } = {}) {
  const calls: { url: string; auth: string | null; body: unknown }[] = [];
  let issued = 0;
  const l = new CloudLane({
    token: () => { const i = issued++; return Promise.resolve(opts.tokens?.[i] ?? { token: `ha_token${i}`, expiresAt: Number.MAX_SAFE_INTEGER, baseUrl: 'https://cloud.test/v1/ai/heyappu', model: 'claude-haiku-5-5' }); },
    fetch: async (input, init) => {
      const url = String(input);
      calls.push({ url, auth: new Headers(init?.headers).get('authorization'), body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return answer(url, init ?? {}, calls.length);
    },
    now: opts.now,
  });
  return { l, calls, issued: () => issued };
}

describe('the planner stream', () => {
  it('yields each piece as it arrives, before the stream ends', async () => {
    const p = pipe();
    const { l, calls } = lane(() => new Response(p.body, { headers: { 'content-type': 'text/event-stream' } }));
    const it = l.plan(req, new AbortController().signal)[Symbol.asyncIterator]();
    const first = it.next();
    p.write(sse({ type: 'delta', text: 'press #4' }));
    expect(await first).toEqual({ done: false, value: 'press #4' });
    // nothing else has come: the next piece is still pending
    let settled = false;
    const second = it.next().then((r) => { settled = true; return r; });
    await new Promise((r) => setTimeout(r, 20));
    expect(settled).toBe(false);
    p.write(sse({ type: 'delta', text: '\ndone "ok"' }));
    expect(await second).toEqual({ done: false, value: '\ndone "ok"' });
    p.write(sse({ type: 'done', usage: { input: 10, output: 5 }, model: 'claude-haiku-5-5' }));
    p.close();
    expect((await it.next()).done).toBe(true);
    expect(l.usage()).toEqual({ input: 10, output: 5 });
    expect(l.model()).toBe('claude-haiku-5-5');
    expect(calls[0]).toMatchObject({ url: 'https://cloud.test/v1/ai/heyappu/plan', auth: 'Bearer ha_token0', body: req });
  });

  it('turns a mid-stream error and a stream that stops early into planner errors', async () => {
    const bad = lane(() => new Response(new Blob([sse({ type: 'delta', text: 'a' }), sse({ type: 'error', code: 'no-credit', message: 'used up' })]).stream()));
    const seen: string[] = [];
    await expect((async () => { for await (const c of bad.l.plan(req, new AbortController().signal)) seen.push(c); })()).rejects.toMatchObject({ name: 'PlannerError', code: 'limit', message: 'used up' });
    expect(seen).toEqual(['a']);
    const cut = lane(() => new Response(new Blob([sse({ type: 'delta', text: 'a' })]).stream()));
    await expect((async () => { for await (const _ of cut.l.plan(req, new AbortController().signal)) { /* read */ } })()).rejects.toMatchObject({ code: 'unavailable' });
  });

  it.each([
    [403, 'no-plan', 'refused'],
    [403, 'no-credit', 'limit'],
    [429, 'rate-limited', 'limit'],
    [400, 'bad-request', 'refused'],
    [503, 'unavailable', 'unavailable'],
  ])('maps a %i %s refusal to %s', async (status, code, want) => {
    const { l } = lane(() => Response.json({ type: 'error', code, message: 'm' }, { status }));
    await expect(l.plan(req, new AbortController().signal).next()).rejects.toMatchObject({ code: want });
  });

  it('fetches a new token once when the lane refuses one, then gives up', async () => {
    const ok = lane((_, __, n) => (n === 1 ? Response.json({ type: 'error', code: 'auth', message: 'expired' }, { status: 401 }) : new Response(new Blob([sse({ type: 'done', usage: { input: 1, output: 1 } })]).stream())));
    for await (const _ of ok.l.plan(req, new AbortController().signal)) { /* read */ }
    expect(ok.calls.map((c) => c.auth)).toEqual(['Bearer ha_token0', 'Bearer ha_token1']);
    const never = lane(() => Response.json({ type: 'error', code: 'auth', message: 'no' }, { status: 401 }));
    await expect(never.l.plan(req, new AbortController().signal).next()).rejects.toMatchObject({ code: 'auth' });
    expect(never.calls).toHaveLength(2);
  });

  it('replaces a token about to expire, and keeps a good one', async () => {
    let now = 1_000_000;
    const tokens = [{ token: 'ha_first000', expiresAt: now + 120_000, baseUrl: 'https://c.test' }, { token: 'ha_second00', expiresAt: now + 10 * 60_000, baseUrl: 'https://c.test' }];
    const { l, issued } = lane(() => new Response(null, { status: 204 }), { now: () => now, tokens });
    expect((await l.token()).token).toBe('ha_first000');
    expect((await l.token()).token).toBe('ha_first000');
    now += 70_000;
    expect((await l.token()).token).toBe('ha_second00');
    expect(issued()).toBe(2);
  });

  it('asks for one token when several turns start at once', async () => {
    const { l, issued } = lane(() => new Response(null, { status: 204 }));
    await Promise.all([l.token(), l.token(), l.warm()]);
    expect(issued()).toBe(1);
  });

  it('is an auth error signed out', async () => {
    const l = new CloudLane({ token: () => null, fetch: async () => new Response(null) });
    await expect(l.plan(req, new AbortController().signal).next()).rejects.toBeInstanceOf(PlannerError);
    await expect(l.token()).rejects.toMatchObject({ code: 'auth' });
  });

  it('warms the connection with the token', async () => {
    const { l, calls } = lane(() => new Response(null, { status: 204 }));
    await l.warm();
    expect(calls).toEqual([{ url: 'https://cloud.test/v1/ai/heyappu/warm', auth: 'Bearer ha_token0', body: undefined }]);
  });
});

describe('fast checks', () => {
  it('answers the lane\'s JSON', async () => {
    const { l, calls } = lane(() => Response.json({ answers: [{ name: 'risk', score: 4, levels: 5, backend: 'cloud' }], usage: { input: 1, output: 1 } }));
    expect((await l.check(checkReq, new AbortController().signal)).answers).toEqual([{ name: 'risk', score: 4, levels: 5, backend: 'cloud' }]);
    expect(calls[0]!.url).toBe('https://cloud.test/v1/ai/heyappu/check');
  });
  it('is unavailable when refused, unreachable or late, and malformed in an unknown shape', async () => {
    await expect(lane(() => Response.json({ type: 'error', code: 'no-plan', message: 'm' }, { status: 403 })).l.check(checkReq, new AbortController().signal)).rejects.toBeInstanceOf(DecisionUnavailable);
    await expect(lane(() => { throw new TypeError('fetch failed'); }).l.check(checkReq, new AbortController().signal)).rejects.toBeInstanceOf(DecisionUnavailable);
    const late = lane((_, init) => new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal!.reason))));
    await expect(late.l.check(checkReq, new AbortController().signal, 30)).rejects.toBeInstanceOf(DecisionUnavailable);
    await expect(lane(() => Response.json({ answers: 'yes' })).l.check(checkReq, new AbortController().signal)).rejects.toBeInstanceOf(MalformedDecision);
  });
  it('passes the caller\'s own abort through', async () => {
    const ctl = new AbortController();
    const { l } = lane((_, init) => new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal!.reason))));
    const p = l.check(checkReq, ctl.signal);
    ctl.abort();
    await expect(p).rejects.not.toBeInstanceOf(DecisionUnavailable);
  });
});

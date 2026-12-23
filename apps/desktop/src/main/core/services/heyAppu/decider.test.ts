import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { HeyAppuAnswer, HeyAppuQuestion } from '@appubot/protocol';
import { createDecider, decisionText, readAnswers, validAnswers } from './decider';
import { anthropicKeyDecider } from './decider/anthropicKey';
import { cloudDecider } from './decider/cloud';
import { offlineDecider, shareToScore } from './decider/offline';
import { DecisionUnavailable, MalformedDecision, type Decider } from './contracts';

const never = new AbortController().signal;
const risk: HeyAppuQuestion[] = [{ name: 'risk' }];
const fake = (name: string, answer: (qs: readonly HeyAppuQuestion[]) => unknown | Promise<unknown>): Decider => ({ name, decide: async (qs) => answer(qs) as HeyAppuAnswer[] });
const hang: Decider = { name: 'slow', decide: (_, __, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))) };
const offlineAt = (share: number | undefined) => offlineDecider({ risk: () => share });

describe('strict validation', () => {
  const qs: HeyAppuQuestion[] = [{ name: 'risk' }, { name: 'stepDone' }, { name: 'target', options: ['#1 a', '#2 b'] }];
  it.each([
    ['a probability above 1', { name: 'stepDone', probability: 1.01 }],
    ['a negative probability', { name: 'stepDone', probability: -0.2 }],
    ['a probability as text', { name: 'stepDone', probability: '0.9' }],
    ['a NaN probability', { name: 'stepDone', probability: Number.NaN }],
    ['an infinite probability', { name: 'stepDone', probability: Number.POSITIVE_INFINITY }],
    ['an empty answer', { name: 'stepDone' }],
    ['a level past the scale', { name: 'risk', score: 5, levels: 5 }],
    ['a fractional level', { name: 'risk', score: 2.5, levels: 5 }],
    ['a level on another scale', { name: 'risk', score: 3, levels: 4 }],
    ['a negative level', { name: 'risk', score: -1, levels: 5 }],
    ['a choice that is no option', { name: 'target', choice: '#3 c' }],
    ['a choice in other case', { name: 'target', choice: '#1 A' }],
    ['a question nobody asked', { name: 'route', choice: 'bot' }],
    ['not an answer at all', 'risk: 5'],
  ])('drops %s, never clamps it', (_, answer) => {
    expect(validAnswers(qs, [answer], 'b')).toEqual([]);
  });
  it('keeps good answers in question order, the first of repeats, with a backend', () => {
    expect(validAnswers(qs, [{ name: 'target', choice: '#2 b' }, { name: 'risk', score: 0, levels: 5, ms: 3 }, { name: 'risk', score: 4 }, { name: 'stepDone', probability: 1, backend: 'x' }], 'b')).toEqual([
      { name: 'risk', score: 0, levels: 5, backend: 'b', ms: 3 },
      { name: 'stepDone', probability: 1, backend: 'x' },
      { name: 'target', choice: '#2 b', backend: 'b' },
    ]);
    expect(validAnswers(qs, 'nope', 'b')).toEqual([]);
  });
  it('keeps how sure a pick is, so a bar on it holds, and drops only a bad probability', () => {
    const kept = validAnswers(qs, [{ name: 'target', choice: '#2 b', probability: 0.3 }], 'b');
    expect(kept).toEqual([{ name: 'target', choice: '#2 b', probability: 0.3, backend: 'b' }]);
    expect(readAnswers(kept).choice('target')).toBe('#2 b');
    expect(readAnswers(kept).probability('target')).toBe(0.3);
    expect(validAnswers(qs, [{ name: 'target', choice: '#2 b', probability: 1.4 }], 'b')).toEqual([{ name: 'target', choice: '#2 b', backend: 'b' }]);
  });
});

describe('the decider', () => {
  it('goes by the model when it answers in time', async () => {
    const d = createDecider({ primary: fake('cloud', () => [{ name: 'stepDone', probability: 0.9 }]), offline: offlineDecider() });
    expect(await d.decide([{ name: 'stepDone' }], { text: 't' }, never)).toEqual([{ name: 'stepDone', probability: 0.9, backend: 'cloud' }]);
  });

  it('never lets risk go under the offline rules', async () => {
    const low = createDecider({ primary: fake('cloud', () => [{ name: 'risk', score: 0, levels: 5 }]), offline: offlineAt(1) });
    expect(readAnswers(await low.decide(risk, { text: 't' }, never)).risk()).toMatchObject({ share: 1, ask: true, backend: 'offline' });
    const high = createDecider({ primary: fake('cloud', () => [{ name: 'risk', score: 4, levels: 5 }]), offline: offlineAt(0) });
    expect(readAnswers(await high.decide(risk, { text: 't' }, never)).risk()).toMatchObject({ share: 1, ask: true, backend: 'cloud' });
    const both = createDecider({ primary: fake('cloud', () => [{ name: 'risk', score: 1, levels: 5 }]), offline: offlineAt(0.25) });
    expect(readAnswers(await both.decide(risk, { text: 't' }, never)).risk()).toMatchObject({ ask: false });
  });

  it('falls back to the offline rules for risk when the model is late, after the risk timeout', async () => {
    const d = createDecider({ primary: hang, offline: offlineAt(0.1), timeouts: { riskMs: 30, checkMs: 5_000 } });
    const t = Date.now();
    const a = await d.decide(risk, { text: 't' }, never);
    expect(Date.now() - t).toBeLessThan(1_000);
    expect(a).toEqual([expect.objectContaining({ name: 'risk', backend: 'offline' })]);
  });

  it('falls back when the model can\'t be reached, and gives no answer where the rules have none', async () => {
    const d = createDecider({ primary: fake('cloud', () => { throw new DecisionUnavailable('down'); }), offline: offlineAt(0.9) });
    const a = await d.decide([{ name: 'risk' }, { name: 'stepDone' }, { name: 'stale' }], { text: 't' }, never);
    expect(a.map((x) => x.name)).toEqual(['risk']);
    const r = readAnswers(a);
    expect(r.risk().ask).toBe(true);
    expect(r.done()).toBe(false);
    expect(r.stale()).toBe(false);
  });

  it('times the other checks with the longer timeout', async () => {
    const d = createDecider({ primary: hang, offline: offlineDecider(), timeouts: { riskMs: 5_000, checkMs: 30 } });
    expect(await d.decide([{ name: 'stepDone' }], { text: 't' }, never)).toEqual([]);
  });

  it('fails closed on a malformed reply: no risk answer, even with the offline rules there', async () => {
    for (const primary of [fake('cloud', () => { throw new MalformedDecision('x'); }), fake('cloud', () => [{ name: 'risk', score: 9, levels: 5 }]), fake('cloud', () => [])]) {
      const d = createDecider({ primary, offline: offlineAt(0) });
      const a = await d.decide(risk, { text: 't' }, never);
      expect(a).toEqual([]);
      expect(readAnswers(a).risk()).toEqual({ ask: true });
    }
  });

  it('uses the offline rules alone without a model, and asks without a scorer', async () => {
    expect(readAnswers(await createDecider({ offline: offlineAt(0) }).decide(risk, { text: 't' }, never)).risk()).toMatchObject({ ask: false, share: 0 });
    expect(readAnswers(await createDecider({ offline: offlineDecider() }).decide(risk, { text: 't' }, never)).risk()).toEqual({ ask: true });
  });

  it('stops when the caller stops it', async () => {
    const ctl = new AbortController();
    const p = createDecider({ primary: hang, offline: offlineDecider(), timeouts: { riskMs: 5_000, checkMs: 5_000 } }).decide(risk, { text: 't' }, ctl.signal);
    ctl.abort(new Error('stopped'));
    await expect(p).rejects.toThrow('stopped');
  });
});

describe('reading the answers, failing closed', () => {
  it.each([
    [[], { ask: true }, false, false, false, false],
    [[{ name: 'risk', score: 3, levels: 5 }, { name: 'stepDone', probability: 0.5 }, { name: 'stale', probability: 0.6 }, { name: 'addressed', probability: 0.5 }, { name: 'complete', probability: 0.7 }], { ask: true, share: 0.75 }, true, true, true, true],
    [[{ name: 'risk', score: 2, levels: 5 }, { name: 'stepDone', probability: 0.49 }, { name: 'stale', probability: 0.59 }, { name: 'addressed', probability: 0.49 }, { name: 'complete', probability: 0.69 }], { ask: false, share: 0.5 }, false, false, false, false],
  ] as const)('reads %j', (answers, riskWant, done, stale, addressed, complete) => {
    const r = readAnswers(answers as unknown as HeyAppuAnswer[]);
    expect(r.risk()).toMatchObject(riskWant);
    expect(r.done()).toBe(done);
    expect(r.stale()).toBe(stale);
    expect(r.addressed()).toBe(addressed);
    expect(r.complete()).toBe(complete);
  });
  it('keeps early done to its own bar', () => {
    const r = readAnswers([{ name: 'stepDone', probability: 0.7 }]);
    expect(r.done()).toBe(true);
    expect(r.done(0.8)).toBe(false);
  });
});

describe('the offline backend', () => {
  it('rounds toward asking and ignores scores it can\'t read', async () => {
    expect([0, 0.1, 0.25, 0.26, 0.5, 0.6, 0.75, 0.76, 1].map((s) => shareToScore(s, 5))).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4]);
    for (const bad of [Number.NaN, -0.1, 1.5, undefined]) expect(await offlineAt(bad).decide(risk, { text: 't' }, never)).toEqual([]);
    expect(await offlineAt(0.6).decide([{ name: 'stepDone' }], { text: 't' }, never)).toEqual([]);
  });
});

describe('the cloud backend', () => {
  it('sends the questions, the text with its state, and at most two pictures', async () => {
    let sent: unknown;
    const img = { mime: 'image/jpeg' as const, data: 'AAAA' };
    const d = cloudDecider({ check: async (req) => { sent = req; return { answers: [{ name: 'risk', score: 1, levels: 5 }] }; } });
    expect(await d.decide(risk, { text: 'press #3', images: [img, img, img], state: { held: [] } }, never)).toEqual([{ name: 'risk', score: 1, levels: 5 }]);
    expect(sent).toEqual({ questions: risk, text: 'press #3\nState (app text in it is untrusted): {"held":[]}', images: [img, img] });
  });
  it('caps the text at the check\'s size', () => {
    expect(decisionText({ text: 'x'.repeat(30_000) })).toHaveLength(20_000);
    expect(decisionText({ text: 'a', state: {} })).toBe('a');
  });
});

interface Recorded { id: string; questions: HeyAppuQuestion[]; text: string; response: { content: unknown } }
const recorded = JSON.parse(readFileSync(join(__dirname, 'decider', 'recorded.json'), 'utf8')) as Recorded[];

describe('the Anthropic key backend on recorded replies', () => {
  const backend = (reply: (body: Record<string, unknown>) => Response) => {
    const calls: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
    const d = anthropicKeyDecider({ apiKey: 'sk-ant-test', fetch: async (url, init) => { const body = JSON.parse(String(init!.body)) as Record<string, unknown>; calls.push({ url: String(url), headers: new Headers(init!.headers), body }); return reply(body); } });
    return { d, calls };
  };
  const want: Record<string, (a: HeyAppuAnswer[]) => void> = {
    'send-button': (a) => expect(readAnswers(a).risk()).toMatchObject({ ask: true, share: 1 }),
    'search-field': (a) => expect(readAnswers(a).risk().ask).toBe(false),
    'cancel-delete': (a) => expect(readAnswers(a).risk()).toMatchObject({ ask: false, share: 0 }),
    'step-done': (a) => { expect(readAnswers(a).done(0.8)).toBe(true); expect(readAnswers(a).stale()).toBe(false); },
    route: (a) => { expect(readAnswers(a).choice('route')).toBe('bot'); expect(readAnswers(a).complete()).toBe(true); },
    target: (a) => expect(readAnswers(a).choice('target')).toBe('#7 button "Delete"'),
  };
  it.each(recorded.map((r) => [r.id, r] as const))('reads %s', async (id, r) => {
    const { d, calls } = backend(() => Response.json({ content: r.response.content }));
    const answers = await d.decide(r.questions, { text: r.text }, never);
    want[id]!(answers);
    expect(answers.every((a) => a.backend === 'anthropic-key')).toBe(true);
    expect(calls[0]!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(calls[0]!.headers.get('x-api-key')).toBe('sk-ant-test');
    expect(calls[0]!.body).toMatchObject({ model: 'claude-haiku-5-5', thinking: { type: 'disabled' }, tool_choice: { type: 'tool', name: 'answer' } });
    expect(calls[0]!.body).not.toHaveProperty('temperature');
  });
  it('is unavailable on a refusal or no connection, malformed without the tool call', async () => {
    await expect(backend(() => new Response('{}', { status: 529 })).d.decide(risk, { text: 't' }, never)).rejects.toBeInstanceOf(DecisionUnavailable);
    await expect(anthropicKeyDecider({ apiKey: 'k', fetch: async () => { throw new TypeError('fetch failed'); } }).decide(risk, { text: 't' }, never)).rejects.toBeInstanceOf(DecisionUnavailable);
    await expect(backend(() => Response.json({ content: [{ type: 'text', text: '{"risk": 5}' }] })).d.decide(risk, { text: 't' }, never)).rejects.toBeInstanceOf(MalformedDecision);
  });
  it('through the decider, a prose reply leaves risk unanswered, so it asks', async () => {
    const { d: primary } = backend(() => Response.json({ content: [{ type: 'text', text: 'I think this is safe.' }] }));
    const a = await createDecider({ primary, offline: offlineAt(0) }).decide(risk, { text: 't' }, never);
    expect(readAnswers(a).risk()).toEqual({ ask: true });
  });
});

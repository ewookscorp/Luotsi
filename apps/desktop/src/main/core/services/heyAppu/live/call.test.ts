import { describe, expect, it } from 'vitest';
import { HeyAppuSettingsSchema, type HeyAppuCommand, type HeyAppuSettings, type HeyAppuState, type HeyAppuVerdict, type LiveCallEvent } from '@appubot/protocol';
import { ActorLeaseHolder } from '../../actorLease';
import type { Gate, HelperEvent, HeyAppuHelper, SendRequest, SendResult } from '../contracts';
import { FakeClock, FakeDecider, FakeElements, FakeFrames, ScriptedPlanner, frameOf } from '../fakes';
import type { FrameImages } from '../frames';
import { createLineParser } from '../grammar';
import { HeyAppuSession } from '../session';
import { HeyAppuLive, LIVE_CALL_COMPANY, type LiveCalls } from './call';

class FakeHelper implements HeyAppuHelper {
  sent: SendRequest[] = [];
  listeners: Array<(e: HelperEvent) => void> = [];
  streamsStopped = 0;
  constructor(private readonly clock: FakeClock) {}
  async startTap() {}
  async stopTap() {}
  async startStream() {}
  async stopStream() { this.streamsStopped++; }
  async elements() { return { id: 'x', app: { pid: 1, name: 'x' }, rows: [] }; }
  async send(r: SendRequest): Promise<SendResult> { this.sent.push(r); return { ok: true, route: 'ax', at: this.clock.now() }; }
  async release() {}
  async copyImage() {}
  on(l: (e: HelperEvent) => void) { this.listeners.push(l); return () => { this.listeners = this.listeners.filter((x) => x !== l); }; }
  fire(e: HelperEvent) { for (const l of this.listeners) l(e); }
}

class FakeGate implements Gate {
  verdicts: Record<string, HeyAppuVerdict['outcome']> = {};
  checked: HeyAppuCommand[] = [];
  async check(cmd: HeyAppuCommand): Promise<HeyAppuVerdict> {
    this.checked.push(cmd);
    const outcome = this.verdicts[cmd.raw] ?? 'allow';
    return { cmdId: cmd.id, outcome, reason: outcome === 'allow' ? 'low-risk' : 'chord-send' };
  }
  recheck(_cmd: HeyAppuCommand, v: HeyAppuVerdict): HeyAppuVerdict { return v; }
}

class FakeCalls implements LiveCalls {
  started: Array<{ sdp: string; prompt: string; on: (e: LiveCallEvent) => void }> = [];
  stopped: string[] = [];
  fail?: Error;
  async startHeyAppu(p: { sdp: string; prompt: string; on: (e: LiveCallEvent) => void }) {
    if (this.fail) throw this.fail;
    this.started.push(p);
    return { callId: `call${this.started.length}`, sdp: 'answer' };
  }
  async stop(callId: string) { this.stopped.push(callId); return { ok: true as const }; }
}

function setup(settings: Partial<HeyAppuSettings> = {}, images?: FrameImages) {
  const clock = new FakeClock();
  const frames = new FakeFrames(clock);
  const helper = new FakeHelper(clock);
  const gate = new FakeGate();
  const lease = new ActorLeaseHolder(90_000, () => clock.now());
  const states: HeyAppuState[] = [];
  const s = HeyAppuSettingsSchema.parse({ enabled: true, consent: [{ company: 'Anthropic', at: 1 }], ...settings });
  const model = new ScriptedPlanner([], 'haiku', 'Haiku', 'Anthropic');
  const session = new HeyAppuSession({
    clock, platform: 'mac', settings: () => s, helper, frames, elements: new FakeElements(), gate,
    models: { resolve: async () => ({ planners: [model], decider: new FakeDecider({ stepDone: [0.9] }) }) },
    createParser: createLineParser, matchInstant: () => null, lease, agree: (company) => s.consent.push({ company, at: 1 }),
    emit: (event: string, payload: unknown) => { if (event === 'heyAppu.state') states.push(payload as HeyAppuState); },
    sleep: (_ms, signal) => new Promise<void>((done) => signal.addEventListener('abort', () => done(), { once: true })),
  });
  const calls = new FakeCalls();
  const live = new HeyAppuLive({ session, calls, platform: 'mac', waitMs: 20, ...(images ? { images } : {}) });
  return { clock, frames, helper, gate, lease, states, session, calls, live, settings: s, last: () => session.get() };
}

async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !ready(); i++) await new Promise((done) => setTimeout(done, 5));
  if (!ready()) throw new Error('timed out waiting');
}

/** a finished reply with one call, as the channel brings it */
const callEvents = (id: string, callId: string, name: string, args: unknown): Record<string, unknown>[] => [
  { type: 'response.created', response: { id } },
  { type: 'response.output_item.done', response_id: id, item: { type: 'function_call', status: 'completed', call_id: callId, name, arguments: JSON.stringify(args) } },
  { type: 'response.done', response: { id, status: 'completed' } },
];

/** a Live call started, the call's company already agreed to */
async function started(h: ReturnType<typeof setup>) {
  h.settings.consent.push({ company: LIVE_CALL_COMPANY, at: 1 });
  const answer = await h.live.start('offer');
  return answer.callId;
}

describe('starting Live mode', () => {
  it('asks consent for the call\'s company before the call starts, then runs as a held run', async () => {
    const h = setup();
    const going = h.live.start('offer');
    await until(() => h.last().consent?.company === LIVE_CALL_COMPANY);
    expect(h.calls.started).toHaveLength(0);
    h.session.consent(LIVE_CALL_COMPANY, true);
    const answer = await going;
    expect(answer).toEqual({ callId: 'call1', sdp: 'answer' });
    expect(h.calls.started[0]!.prompt).toContain('Tools:');
    expect(h.last()).toMatchObject({ status: 'working', live: { callId: 'call1' }, screenTo: LIVE_CALL_COMPANY, request: { text: 'Live' } });
    expect(h.lease.holder()).toMatchObject({ kind: 'heyAppu' });
    const { events } = await h.live.next('call1');
    expect(events[0]).toMatchObject({ type: 'session.update' });
    h.live.dispose();
  });
  it('a no ends the run as denied, and the call never starts', async () => {
    const h = setup();
    const going = h.live.start('offer');
    await until(() => h.last().consent?.company === LIVE_CALL_COMPANY);
    h.session.consent(LIVE_CALL_COMPANY, false);
    await expect(going).rejects.toMatchObject({ code: 'forbidden' });
    await h.session.settled();
    expect(h.calls.started).toHaveLength(0);
    expect(h.last()).toMatchObject({ result: { status: 'denied' } });
    expect(h.last().live).toBeUndefined();
    expect(h.lease.holder()).toBeUndefined();
  });
  it('is busy while a request runs, and a failed call ends its run', async () => {
    const h = setup();
    h.calls.fail = new Error('Codex is signed out');
    h.settings.consent.push({ company: LIVE_CALL_COMPANY, at: 1 });
    await expect(h.live.start('offer')).rejects.toThrow('signed out');
    await h.session.settled();
    expect(h.last().result).toMatchObject({ status: 'failed' });
    expect(h.lease.holder()).toBeUndefined();
  });
});

describe('a Live call', () => {
  it('runs its lines through the session: the gate and the helper, as live lines', async () => {
    const h = setup();
    const callId = await started(h);
    for (const e of callEvents('r1', 'c1', 'act', { lines: ['press tab'] })) h.live.event(callId, e);
    await until(() => h.helper.sent.length === 1);
    expect(h.helper.sent[0]!.cmd).toMatchObject({ raw: 'press tab', origin: 'live' });
    expect(h.gate.checked[0]).toMatchObject({ origin: 'live' });
    await until(() => h.live.callId() === callId);
    let out: Record<string, unknown>[] = [];
    await until(() => { void h.live.next(callId).then((r) => { out = [...out, ...r.events]; }); return out.some((e) => (e.item as { type?: string } | undefined)?.type === 'function_call_output'); });
    h.live.dispose();
  });
  it('while its confirm is up, a typed request, a mode change and every tool are refused', async () => {
    const h = setup();
    const callId = await started(h);
    h.gate.verdicts['press return'] = 'confirm';
    for (const e of callEvents('r1', 'c1', 'act', { lines: ['press return'] })) h.live.event(callId, e);
    await until(() => !!h.last().confirm);
    expect(h.session.liveAsking()).toBe(true);
    expect(h.session.start('send it', 'typed')).toEqual({ status: 'busy' });
    expect(() => h.session.mode('guide')).toThrow(/waiting/);
    for (const e of callEvents('r2', 'c2', 'say', { text: 'hi' })) h.live.event(callId, e);
    let out: Record<string, unknown>[] = [];
    await until(() => { void h.live.next(callId).then((r) => { out = [...out, ...r.events]; }); return out.some((e) => (e.item as { call_id?: string } | undefined)?.call_id === 'c2'); });
    const c2 = out.find((e) => (e.item as { call_id?: string } | undefined)?.call_id === 'c2')!;
    expect(JSON.parse((c2.item as { output: string }).output)).toMatchObject({ ok: false });
    expect(h.last().answer).toBeUndefined();
    h.session.confirm(h.last().confirm!.confirmId, true);
    await until(() => h.helper.sent.length === 1);
    expect(h.session.liveAsking()).toBe(false);
    expect(h.session.start('later', 'typed').status).toBe('queued');
    h.live.dispose();
    await h.session.settled();
  });
  it('Esc twice ends the run and the call, once', async () => {
    const h = setup();
    const callId = await started(h);
    h.helper.fire({ kind: 'escape', count: 2, at: h.clock.now() });
    await h.session.settled();
    expect(h.calls.stopped).toEqual([callId]);
    expect(h.last().live).toBeUndefined();
    expect(h.last().result).toMatchObject({ status: 'stopped' });
    expect(h.helper.streamsStopped).toBe(1);
    expect(() => h.live.event(callId, { type: 'x' })).toThrow(/ended/);
    await expect(h.live.stop(callId)).rejects.toThrow(/ended/);
  });
  it('the call closing ends the run as done', async () => {
    const h = setup();
    const callId = await started(h);
    h.calls.started[0]!.on({ callId, kind: 'closed' });
    await h.session.settled();
    expect(h.last()).toMatchObject({ status: 'done', result: { status: 'done' } });
    expect(h.lease.holder()).toBeUndefined();
    expect(h.helper.streamsStopped).toBe(1);
  });
  it('refuses another call\'s events, and stop ends it', async () => {
    const h = setup();
    const callId = await started(h);
    expect(() => h.live.event('call9', { type: 'x' })).toThrow(/ended/);
    expect(() => h.live.next('call9')).toThrow(/ended/);
    await h.live.stop(callId);
    await h.session.settled();
    expect(h.calls.stopped).toEqual([callId]);
    expect(h.last().result?.status).toBe('done');
  });
  it('sends the session\'s frames only, shrunk to fit the channel, and none while frames are held', async () => {
    const small = new Uint8Array([0xff, 0xd8, 1, 0xff, 0xd9]);
    const crops: Array<{ width: number; height: number }> = [];
    const h = setup({}, { crop: async (_j, _r, size) => { crops.push(size); return small; } });
    const callId = await started(h);
    const big = frameOf(2, h.clock.now() + 1, { x: 0, y: 0, w: 10, h: 10 });
    big.jpeg = new Uint8Array(200_000).fill(7);
    big.jpeg.set([0xff, 0xd8], 0);
    big.jpeg.set([0xff, 0xd9], big.jpeg.length - 2);
    h.frames.push(big);
    h.helper.fire({ kind: 'frame', frame: big });
    let out: Record<string, unknown>[] = [];
    const images = () => out.filter((e) => (e.item as { type?: string } | undefined)?.type === 'message');
    await until(() => { void h.live.next(callId).then((r) => { out = [...out, ...r.events]; }); return images().length > 0; });
    const content = (images()[0]!.item as { content: Array<{ type: string; image_url?: string }> }).content;
    expect(content[1]!.image_url).toBe(`data:image/jpeg;base64,${Buffer.from(small).toString('base64')}`);
    expect(crops[0]).toEqual({ width: 1024, height: 640 });
    h.live.dispose();
  });
});

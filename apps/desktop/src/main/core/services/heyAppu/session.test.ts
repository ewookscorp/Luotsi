import { describe, expect, it } from 'vitest';
import { HeyAppuSettingsSchema, type HeyAppuCommand, type HeyAppuDrawEvent, type HeyAppuSafety, type HeyAppuSettings, type HeyAppuState, type HeyAppuVerdict } from '@appubot/protocol';
import { ActorLeaseHolder } from '../actorLease';
import type { Gate, HelperEvent, HeyAppuHelper, MatchInstant, SendRequest, SendResult } from './contracts';
import { FakeClock, FakeDecider, FakeElements, FakeFrames, ScriptedPlanner, fakeParser, frameOf, type ScriptedReply } from './fakes';
import { HeyAppuSession, type SessionParts } from './session';

class FakeHelper implements HeyAppuHelper {
  sent: SendRequest[] = [];
  released: number[] = [];
  copied = 0;
  listeners: Array<(e: HelperEvent) => void> = [];
  constructor(private readonly frames: FakeFrames, private readonly clock: FakeClock, public reply: (r: SendRequest) => Partial<SendResult> = () => ({})) {}
  streams: Array<Parameters<HeyAppuHelper['startStream']>[0]> = [];
  taps = 0;
  stopped = 0;
  async startTap() { this.taps++; }
  async stopTap() {}
  async startStream(target: Parameters<HeyAppuHelper['startStream']>[0]) { this.streams.push(target); }
  async stopStream() { this.stopped++; }
  async elements() { return { id: 'x', app: { pid: 1, name: 'x' }, rows: [] }; }
  async send(r: SendRequest): Promise<SendResult> {
    this.sent.push(r);
    this.clock.t += 20;
    const at = this.clock.now();
    this.clock.t += 50;
    this.frames.next(true);
    return { ok: true, route: 'ax', at, ...this.reply(r) };
  }
  async release(gen: number) { this.released.push(gen); }
  async copyImage() { this.copied++; }
  on(l: (e: HelperEvent) => void) { this.listeners.push(l); return () => { this.listeners = this.listeners.filter((x) => x !== l); }; }
  fire(e: HelperEvent) { for (const l of this.listeners) l(e); }
}

/** a gate that allows everything unless told otherwise per raw line; `wait` holds its answer until released */
class FakeGate implements Gate {
  checked: string[] = [];
  verdicts: Record<string, HeyAppuVerdict['outcome']> = {};
  hold?: Promise<void>;
  async check(cmd: HeyAppuCommand): Promise<HeyAppuVerdict> {
    this.checked.push(cmd.raw);
    if (this.hold) await this.hold;
    const outcome = this.verdicts[cmd.raw] ?? 'allow';
    return { cmdId: cmd.id, outcome, reason: outcome === 'allow' ? 'low-risk' : outcome === 'deny' ? 'shell-danger' : 'chord-send' };
  }
  recheck(_cmd: HeyAppuCommand, v: HeyAppuVerdict): HeyAppuVerdict { return v; }
}

const instant: MatchInstant = (text, ctx) => {
  if (text === 'stop') return { kind: 'stop' };
  if (text === 'scroll down') return { kind: 'lines', lines: [{ verb: 'scroll', x: ctx.pointer?.x ?? 0, y: ctx.pointer?.y ?? 0, dx: 0, dy: 3 }], chip: 'Scroll down' };
  if (text === 'open javascript:x') return { kind: 'refused', reason: 'that kind of link is not allowed' };
  return null;
};

type Resolve = NonNullable<ConstructorParameters<typeof HeyAppuSession>[0]['resolvePrivate']>;

function setup(replies: ScriptedReply[] = [], settings: Partial<HeyAppuSettings> = {}, resolvePrivate?: Resolve, needsConsent?: string[], more: Partial<SessionParts> = {}) {
  const clock = new FakeClock();
  const frames = new FakeFrames(clock);
  frames.frames[0] = frameOf(1, clock.now() - 10);
  frames.frames[0].meta.origin = { x: 100, y: 50 };
  frames.frames[0].meta.scale = 0.5;
  const helper = new FakeHelper(frames, clock);
  const gate = new FakeGate();
  const model = new ScriptedPlanner(replies, 'haiku', 'Haiku', 'Anthropic');
  const decider = new FakeDecider({ stepDone: [0.9] });
  const lease = new ActorLeaseHolder(90_000, () => clock.now());
  const states: HeyAppuState[] = [];
  const safety: HeyAppuSafety[] = [];
  const drawn: HeyAppuDrawEvent[] = [];
  let fireCountdown: (() => void) | undefined;
  const s = HeyAppuSettingsSchema.parse({ enabled: true, consent: [{ company: 'Anthropic', at: 1 }], ...settings });
  const session = new HeyAppuSession({
    clock, platform: 'mac', settings: () => s, helper, frames, elements: new FakeElements(), gate,
    models: { resolve: async () => ({ planners: [model], decider, ...(needsConsent ? { needsConsent: needsConsent.filter((c) => !s.consent.some((x) => x.company === c)) } : {}) }) },
    createParser: fakeParser, matchInstant: instant, lease, ...(resolvePrivate ? { resolvePrivate } : {}), draw: { show: (e) => drawn.push(e) }, agree: (company) => s.consent.push({ company, at: 1 }),
    emit: (event: string, payload: unknown) => { if (event === 'heyAppu.state') states.push(payload as HeyAppuState); else safety.push(payload as HeyAppuSafety); },
    sleep: (_ms, signal) => new Promise<void>((done) => { fireCountdown = done; signal.addEventListener('abort', () => done(), { once: true }); }),
    ...more,
  });
  return { clock, frames, helper, gate, model, lease, states, safety, drawn, session, settings: s, countdown: () => fireCountdown?.(), last: () => session.get() };
}

/** waits until `ready()` holds (a run's steps take a few turns of the event loop) */
async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !ready(); i++) await new Promise((done) => setTimeout(done, 5));
  if (!ready()) throw new Error('timed out waiting');
}

describe('the Hey Appu session', () => {
  it('runs a request through the gate to the helper, in screen points, and ends done', async () => {
    const h = setup(['click 200 100\npress #3\ndone "Searched"\n']);
    expect(h.session.start('search for goa', 'typed')).toMatchObject({ status: 'started' });
    await h.session.idle;
    expect(h.last()).toMatchObject({ status: 'done', result: { status: 'done' }, screenTo: 'Anthropic' });
    expect(h.helper.sent.map((r) => r.cmd.raw)).toEqual(['click 200 100', 'press #3']);
    expect(h.helper.sent[0]).toMatchObject({ mode: 'background', gen: 0, at: { x: 200, y: 100 } });
    expect(h.helper.sent[1]).toMatchObject({ element: { n: 3 }, app: { name: 'Safari' } });
    expect(h.gate.checked).toEqual(['click 200 100', 'press #3']);
    expect(h.last().steps.map((s) => [s.label, s.state])).toEqual([['Click', 'done'], ['Press "Search"', 'done']]);
    expect(h.last().tasks.at(-1)).toMatchObject({ title: 'search for goa', state: 'done', origin: 'person' });
    expect(h.safety.filter((e) => e.phase === 'started')).toHaveLength(2);
    expect(h.helper.released).toEqual([0]);
    expect(h.lease.holder()).toBeUndefined();
  });

  it('queues a request while one runs, refuses past the queue, and runs the queue in order', async () => {
    const h = setup(['say "one"\n', 'say "two"\n']);
    expect(h.session.start('first', 'typed').status).toBe('started');
    expect(h.session.start('second', 'typed').status).toBe('queued');
    h.session.start('third', 'typed');
    h.session.start('fourth', 'typed');
    expect(h.session.start('fifth', 'typed').status).toBe('busy');
    await h.session.settled();
    expect(h.model.requests.map((r) => r.text.split('\n')[0])).toEqual(['Request: first', 'Request: second', 'Request: third', 'Request: fourth']);
  });

  it('stops: a line checked before the stop never posts, and Esc twice clears the queue', async () => {
    const h = setup(['click 200 100\nclick 300 100\n']);
    let release!: () => void;
    h.gate.hold = new Promise((done) => { release = done; });
    h.session.start('click it', 'typed');
    h.session.start('then this', 'typed');
    await until(() => h.gate.checked.length > 0);
    expect(h.gate.checked).toEqual(['click 200 100']);
    h.helper.fire({ kind: 'escape', count: 2, at: 0 });
    release();
    await h.session.idle;
    expect(h.helper.sent).toHaveLength(0);
    expect(h.last()).toMatchObject({ result: { status: 'stopped' } });
    expect(h.last().steps.at(-1)).toMatchObject({ label: 'Click', state: 'skipped' });
    expect(h.model.requests).toHaveLength(1);
    expect(h.helper.released.at(-1)).toBe(1);
  });

  it('drops a command id it has already taken', async () => {
    const h = setup(['wait 1\n']);
    const dispatch = (h.session as unknown as { dispatch: (...a: unknown[]) => Promise<{ kind: string }> }).dispatch.bind(h.session);
    const run = { id: 'r', request: 'x', gen: 0, mode: 'background', ctl: new AbortController(), steps: [], typedLine: '' };
    const cmd = { id: 'same', runId: 'r', turn: 1, index: 0, line: { verb: 'click', x: 1, y: 1, button: 'left', count: 1 }, raw: 'click 1 1', origin: 'outside' };
    expect((await dispatch(run, cmd, h.frames.latest())).kind).toBe('sent');
    expect((await dispatch(run, cmd, h.frames.latest())).kind).toBe('skipped');
    expect(h.helper.sent).toHaveLength(1);
  });

  it('asks with the confirm pill: Yes sends, No ends the run, and time running out is No', async () => {
    const yes = setup(['press #4\ndone\n']);
    yes.gate.verdicts['press #4'] = 'confirm';
    yes.session.start('send it', 'typed');
    await until(() => yes.last().status === 'asking');
    expect(yes.last()).toMatchObject({ status: 'asking', confirm: { summary: 'Press "Send"', reason: 'chord-send', countdownS: 3 } });
    yes.session.confirm(yes.last().confirm!.confirmId, true);
    await yes.session.idle;
    expect(yes.helper.sent).toHaveLength(1);
    expect(yes.last().result?.status).toBe('done');

    const no = setup(['press #4\n']);
    no.gate.verdicts['press #4'] = 'confirm';
    no.session.start('send it', 'typed');
    await until(() => no.last().status === 'asking');
    no.session.confirm(no.last().confirm!.confirmId, false);
    await no.session.idle;
    expect(no.helper.sent).toHaveLength(0);
    expect(no.last()).toMatchObject({ status: 'error', result: { status: 'denied', message: 'You said no.' } });

    const late = setup(['press #4\n']);
    late.gate.verdicts['press #4'] = 'confirm';
    late.session.start('send it', 'typed');
    await until(() => late.last().status === 'asking');
    late.countdown();
    await late.session.idle;
    expect(late.helper.sent).toHaveLength(0);
    expect(late.last().result?.status).toBe('denied');
  });

  it('keeps modes: Drive only when allowed, Guide refuses acting lines before the gate, dry run posts nothing', async () => {
    const drive = setup(['say "hi"\n']);
    expect(drive.session.mode('drive').mode).toBe('background');
    const allowed = setup(['say "hi"\n'], { driveAllowed: true });
    expect(allowed.session.mode('drive').mode).toBe('drive');

    const guide = setup(['click 200 100\npoint 400 40 "Search"\n'], { mode: 'guide' });
    guide.session.start('where is search', 'typed');
    await guide.session.idle;
    expect(guide.gate.checked).toEqual([]);
    expect(guide.helper.sent).toHaveLength(0);
    expect(guide.last()).toMatchObject({ mode: 'guide', result: { status: 'answered' } });

    const dry = setup(['click 200 100\ndone\n'], { mode: 'dry-run' });
    dry.lease.acquire({ kind: 'bot', name: 'Ada', threadId: 't1' });
    dry.session.start('click it', 'typed');
    await dry.session.idle;
    expect(dry.gate.checked).toEqual(['click 200 100']);
    expect(dry.helper.sent).toHaveLength(0);
    expect(dry.last().result?.status).toBe('done');
  });

  it('tells the person who is acting when a bot holds the computer, and holds it against bots while it runs', async () => {
    const h = setup(['click 200 100\ndone\n']);
    h.lease.acquire({ kind: 'bot', name: 'Ada', threadId: 't1' });
    h.session.start('click it', 'typed');
    await h.session.idle;
    expect(h.last()).toMatchObject({ status: 'error', result: { status: 'busy', message: 'Ada is using the computer.' } });
    h.lease.turnEnded('t1');
    let release!: () => void;
    h.gate.hold = new Promise((done) => { release = done; });
    h.session.start('click it', 'typed');
    await until(() => h.gate.checked.length > 0);
    expect(h.lease.acquire({ kind: 'bot', name: 'Ada', threadId: 't1' })).toMatchObject({ ok: false, holder: { name: 'Hey Appu' } });
    release();
    await h.session.idle;
    expect(h.lease.acquire({ kind: 'bot', name: 'Ada', threadId: 't1' }).ok).toBe(true);
  });

  it('runs instant commands with no model, at the pointer, and a stop word stops', async () => {
    const h = setup();
    h.session.start('scroll down', 'voice', { x: 300, y: 150 });
    await h.session.idle;
    expect(h.model.requests).toHaveLength(0);
    expect(h.helper.sent[0]).toMatchObject({ cmd: { origin: 'instant', line: { verb: 'scroll', x: 400, y: 200, dy: 3 } }, at: { x: 300, y: 150 } });
    expect(h.last()).toMatchObject({ status: 'done', instant: 'Scroll down' });
    h.session.start('open javascript:x', 'typed');
    await h.session.idle;
    expect(h.last().result).toMatchObject({ status: 'denied', message: 'Not allowed: that kind of link is not allowed' });
    expect(h.session.start('stop', 'voice')).toEqual({ status: 'stopped' });
    await h.session.idle;
    expect(h.last().result?.status).toBe('denied');
  });

  it('asks about a fast-check company the resolver left out, and runs without it on Not now', async () => {
    const h = setup(['done\n'], {}, undefined, ['OpenAI']);
    h.session.start('what is this', 'typed');
    await until(() => h.last().status === 'asking');
    expect(h.last().consent).toEqual({ company: 'OpenAI' });
    h.session.consent('OpenAI', false);
    await h.session.idle;
    expect(h.model.requests).toHaveLength(1);
    expect(h.last().result?.status).toBe('done');
    expect(h.settings.consent.map((c) => c.company)).toEqual(['Anthropic']);
  });

  it('asks before the screen first goes to a company, and sends nothing until the person agrees', async () => {
    const h = setup(['done\n', 'done\n'], { consent: [] });
    h.session.start('what is this', 'typed');
    await until(() => h.last().status === 'asking');
    expect(h.last().consent).toEqual({ company: 'Anthropic' });
    h.session.consent('Anthropic', false);
    await h.session.idle;
    expect(h.model.requests).toHaveLength(0);
    expect(h.last()).toMatchObject({ result: { status: 'denied', message: 'You said no.' } });
    expect(h.last().consent).toBeUndefined();
    h.session.start('what is this', 'typed');
    await until(() => h.last().status === 'asking');
    h.session.consent('Someone else', true);
    expect(h.last().status).toBe('asking');
    h.session.consent('Anthropic', true);
    await h.session.idle;
    expect(h.settings.consent.map((c) => c.company)).toEqual(['Anthropic']);
    expect(h.model.requests).toHaveLength(1);
    expect(h.last().result?.status).toBe('done');
  });

  it('pauses Drive when the person takes over', async () => {
    const h = setup(['click 200 100\n'], { mode: 'drive', driveAllowed: true });
    let release!: () => void;
    h.gate.hold = new Promise((done) => { release = done; });
    h.session.start('click it', 'typed');
    await until(() => h.gate.checked.length > 0);
    h.helper.fire({ kind: 'takeover', input: 'mouse', at: 0 });
    release();
    await h.session.idle;
    expect(h.helper.sent).toHaveLength(0);
    expect(h.last()).toMatchObject({ status: 'paused', paused: { reason: 'took-over' }, result: { status: 'stopped' } });
  });

  it('says when Esc can\'t stop it, and refuses Background and Drive where no global hook can run', async () => {
    const h = setup(['say "hi"\n']);
    h.helper.fire({ kind: 'tap', on: false, reason: 'elevated' });
    expect(h.last().stopBlind).toBe('elevated');
    h.helper.fire({ kind: 'tap', on: true });
    expect(h.last().stopBlind).toBeUndefined();
    h.helper.fire({ kind: 'tap', on: false, reason: 'no-global-input' });
    h.session.start('click send', 'typed');
    await h.session.idle;
    expect(h.last()).toMatchObject({ stopBlind: 'no-global-input', result: { status: 'denied', message: "Esc can't stop Hey Appu here" } });
    expect(h.model.requests).toHaveLength(0);
    h.session.mode('guide');
    h.session.start('what is this', 'typed');
    await h.session.idle;
    expect(h.model.requests).toHaveLength(1);
    expect(h.last().result?.status).not.toBe('denied');
  });

  it('starts the stream and the stop keys for a run, and stops them when nothing is left to run', async () => {
    const h = setup(['say "hi"\n'], { seeAppu: true });
    h.session.start('hello', 'typed');
    await h.session.idle;
    expect(h.helper.streams).toEqual([{ seeAppu: true }]);
    expect(h.helper.taps).toBe(1);
    expect(h.helper.stopped).toBe(1);
  });

  it('binds a Private run to its one app, and says plainly when the app is not there', async () => {
    const app = { pid: 77, startedAt: 5, name: 'Notes', bundleId: 'com.apple.Notes' };
    const ok = setup(['done\n'], { privateApp: 'com.apple.Notes' }, async () => ({ ok: true, app }));
    ok.session.start('tidy this note', 'typed');
    await ok.session.idle;
    expect(ok.helper.streams).toEqual([{ seeAppu: false, private: app }]);
    for (const [reason, message] of [['not-running', 'Open Notes first.'], ['ambiguous', 'More than one Notes is open.'], ['no-window', 'Notes has no window.']] as const) {
      const h = setup(['done\n'], { privateApp: '/Applications/Notes.app' }, async () => ({ ok: false, reason }));
      h.session.start('tidy this note', 'typed');
      await h.session.idle;
      expect(h.last().result).toEqual({ status: 'failed', message });
      expect(h.helper.streams).toEqual([]);
      expect(h.model.requests).toHaveLength(0);
    }
    const none = setup(['done\n'], { privateApp: 'com.apple.Notes' });
    none.session.start('tidy this note', 'typed');
    await none.session.idle;
    expect(none.last().result?.status).toBe('failed');
  });

  it('keeps a run in the mode it started in, whatever comes in while it runs', async () => {
    const h = setup(['click 200 100\nclick 300 100\ndone\n'], { mode: 'dry-run', driveAllowed: true });
    let release!: () => void;
    h.gate.hold = new Promise((done) => { release = done; });
    h.session.start('click twice', 'typed');
    await until(() => h.gate.checked.length > 0);
    expect(h.session.mode('drive').mode).toBe('dry-run');
    release();
    h.gate.hold = undefined;
    await h.session.idle;
    expect(h.helper.sent).toHaveLength(0);
    expect(h.last().result?.status).toBe('done');
    expect(h.session.get().mode).toBe('drive');
  });

  it('places what Guide shows on the screen in points, refuses what it cannot place, and tells the planner what the person did', async () => {
    const h = setup(['point 400 40 "Search"\n'], { mode: 'guide' });
    h.session.drawn({ kind: 'dismissed', ids: ['a', 'b'] });
    h.session.drawn({ kind: 'cleared' });
    h.frames.frames[0]!.meta.secure = [{ x: 200, y: 100, w: 100, h: 20 }];
    h.session.start('where is search', 'typed');
    await h.session.idle;
    expect(h.drawn).toEqual([{ op: 'add', id: expect.any(String), drawing: { shape: 'label', at: { x: 300, y: 70 }, text: 'Search' }, displayId: 1, runId: h.last().runId, turn: 1, secure: [{ x: 200, y: 100, w: 50, h: 10 }] }]);
    expect(h.model.text(0)).toMatch(/The person dismissed 2 of your drawings\. \| The person cleared your drawings\./);
    const lost = (h.session as unknown as { send: (...a: unknown[]) => Promise<{ kind: string; reason?: string }> }).send.bind(h.session);
    const run = { id: 'r', request: 'x', gen: 0, mode: 'guide', ctl: new AbortController(), steps: [], typedLine: '' };
    const cmd = { id: 'p', runId: 'r', turn: 1, index: 0, line: { verb: 'elPoint', el: 99 }, raw: 'point #99', origin: 'planner' };
    expect(await lost(run, cmd, h.frames.latest(), {}, undefined, { cmdId: 'p', outcome: 'allow', reason: 'no-effect' })).toEqual({ kind: 'denied', reason: "that element isn't in this turn's list" });
  });
});

describe('stop words and routing', () => {
  it('a stop word stops the run and the queue at once instead of waiting its turn', async () => {
    const h = setup(['click 200 100\n']);
    let release!: () => void;
    h.gate.hold = new Promise((done) => { release = done; });
    h.session.start('click it', 'voice');
    h.session.start('then this', 'voice');
    await until(() => h.gate.checked.length > 0);
    expect(h.session.start('Stop!', 'voice')).toEqual({ status: 'stopped' });
    release();
    await h.session.settled();
    expect(h.helper.sent).toHaveLength(0);
    expect(h.model.requests).toHaveLength(1);
    expect(h.last()).toMatchObject({ status: 'idle', result: { status: 'stopped' } });
  });

  it('at rest a stop word does nothing: no run, and not paused', async () => {
    const h = setup();
    expect(h.session.start('ruko', 'voice')).toEqual({ status: 'stopped' });
    expect(h.session.start('cancel', 'typed')).toEqual({ status: 'stopped' });
    await h.session.settled();
    expect(h.helper.taps).toBe(0);
    expect(h.last().status).toBe('idle');
    expect(h.states).toHaveLength(0);
  });

  it('a long job goes to a bot: no lease, no planner, and the island says where it went', async () => {
    const asked: Array<[string, string | undefined]> = [];
    const h = setup([], {}, undefined, undefined, {
      route: { route: async () => ({ lane: 'bot', botId: 'b1' }) },
      handoff: async (text, to) => { asked.push([text, to]); return { botId: to ?? 'x', threadId: 't1' }; },
    });
    h.session.start('ask Ledger to file my receipts', 'voice');
    await h.session.idle;
    expect(asked).toEqual([['ask Ledger to file my receipts', 'b1']]);
    expect(h.model.requests).toHaveLength(0);
    expect(h.last()).toMatchObject({ status: 'handed-off', handoff: { botId: 'b1', threadId: 't1' }, result: { status: 'handed-off' } });
    expect(h.lease.holder()).toBeUndefined();
  });

  it('a question plays in Guide: it never acts', async () => {
    const h = setup(['click 200 100\nsay "The cheapest is the 9:40"\n'], {}, undefined, undefined, { route: { route: async () => ({ lane: 'answer' }) } });
    h.session.start('which flight is cheapest', 'typed');
    await h.session.idle;
    expect(h.helper.sent).toHaveLength(0);
    expect(h.states.some((x) => x.mode === 'guide' && x.runId)).toBe(true);
    expect(h.last().result?.status).toBe('answered');
  });

  it('routes only what the person said or typed, never an instant command, a routine or an outside agent', async () => {
    let routed = 0;
    const h = setup(['say "ok"\n', 'say "ok"\n'], {}, undefined, undefined, { route: { route: async () => { routed++; return { lane: 'bot' }; } }, handoff: async () => ({ botId: 'b', threadId: 't' }) });
    h.session.start('scroll down', 'voice');
    h.session.start('check the news', 'routine');
    h.session.start('check the weather', 'outside');
    await h.session.settled();
    expect(routed).toBe(0);
    expect(h.model.requests).toHaveLength(2);
  });

  it('a saved routine said by name replays and is never routed', async () => {
    let routed = 0;
    const h = setup([], {}, undefined, undefined, { route: { route: async () => { routed++; return { lane: 'bot' }; } }, handoff: async () => ({ botId: 'b', threadId: 't' }), lead: () => async () => ({ status: 'done' }) });
    h.session.start('morning tabs', 'voice');
    await h.session.idle;
    expect(routed).toBe(0);
    expect(h.last().result?.status).toBe('done');
  });

  it('a router that fails or takes too long sends the request to the fast lane', async () => {
    const failing = setup(['say "ok"\n'], {}, undefined, undefined, { route: { route: async () => { throw new Error('down'); } } });
    failing.session.start('archive this', 'typed');
    await failing.session.idle;
    expect(failing.model.requests).toHaveLength(1);
    const slow = setup(['say "ok"\n'], {}, undefined, undefined, { route: { route: (_t, _a, signal) => new Promise((done) => signal.addEventListener('abort', () => done({ lane: 'bot' }))) } });
    slow.session.start('archive this', 'typed');
    await until(() => slow.helper.taps > 0);
    await new Promise((done) => setTimeout(done, 10));
    slow.countdown();
    await slow.session.idle;
    expect(slow.model.requests).toHaveLength(1);
    expect(slow.last().result?.status).not.toBe('handed-off');
  });

  it('warms the bot with the planner, and says whether speech stays on this computer', async () => {
    let warmed = 0;
    let local = true;
    const h = setup([], {}, undefined, undefined, { route: { route: async () => ({ lane: 'quick' }), warm: () => { warmed++; } }, voiceLocal: () => local });
    await h.session.warm();
    expect(warmed).toBe(1);
    expect(h.session.get().voiceLocal).toBe(true);
    local = false;
    expect(h.session.get().voiceLocal).toBe(false);
  });
});

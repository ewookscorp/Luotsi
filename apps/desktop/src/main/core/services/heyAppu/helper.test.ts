import { describe, expect, it } from 'vitest';
import { HeyAppuFrameMetaSchema, type HeyAppuCommand, type HeyAppuLine } from '@appubot/protocol';
import type { HelperTransport } from '../nativeHelper';
import { HelperError } from '../nativeHelper';
import type { HelperEvent, SendRequest } from './contracts';
import { MacHeyAppuHelper } from './helper';

type Call = { cmd: string; params: Record<string, unknown> };

/** The helper's side of the pipe: answers per command, and events pushed by the test. */
function fakeHelper(answers: Record<string, (params: Record<string, unknown>) => unknown> = {}) {
  const calls: Call[] = [];
  const listeners = new Set<(ev: Record<string, unknown>) => void>();
  const transport: HelperTransport = {
    async request<T>(cmd: string, params: Record<string, unknown> = {}): Promise<T> {
      calls.push({ cmd, params });
      const answer = answers[cmd];
      return (answer ? answer(params) : {}) as T;
    },
    onEvent(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    close() {},
  };
  const raw = (ev: Record<string, unknown>) => { for (const l of listeners) l(ev); };
  const push = (ev: Record<string, unknown>) => raw({ event: 'heyappu', ...ev });
  return { transport, calls, push, raw, sent: () => calls.filter((c) => c.cmd === 'ha_send') };
}

/** a session clock 1,000 ms behind the wall clock, so conversions show */
const clock = { now: () => Date.now() - 1_000 };

const cmd = (line: HeyAppuLine, more: Partial<HeyAppuCommand> = {}): HeyAppuCommand => ({ id: 'c1', runId: 'r1', turn: 0, index: 0, line, raw: '', origin: 'planner', ...more });
const app = { pid: 42, startedAt: 1_700_000_000_123, name: 'Mail' };

const frameEvent = (seq: number, more: Record<string, unknown> = {}) => ({
  kind: 'frame',
  meta: { seq, width: 1280, height: 800, captured_at: Date.now(), display_id: 1, origin: { x: 0, y: 0 }, scale: 1.18125, windows: 3, ...more },
  jpeg: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64'),
});

describe("the helper's events", () => {
  it('reach the session in its shapes, on its clock', () => {
    const h = fakeHelper();
    const helper = new MacHeyAppuHelper(h.transport, { clock });
    const seen: HelperEvent[] = [];
    helper.on((e) => seen.push(e));
    const wall = Date.now();
    h.push({ kind: 'escape', count: 2, at: wall });
    h.push({ kind: 'takeover', input: 'key', at: wall });
    h.push({ kind: 'held', reason: 'app-hung', since: wall });
    h.push({ kind: 'held', reason: 'something-else', since: wall });
    h.push({ kind: 'released', at: wall });
    h.push({ kind: 'tap', on: false, reason: 'no-permission' });
    h.push({ kind: 'stream', on: true });
    expect(seen.map((e) => e.kind)).toEqual(['escape', 'takeover', 'held', 'released', 'tap']);
    const esc = seen[0] as Extract<HelperEvent, { kind: 'escape' }>;
    expect(esc.count).toBe(2);
    expect(Math.abs(esc.at - (wall - 1_000))).toBeLessThan(50);
    expect(seen[2]).toMatchObject({ kind: 'held', reason: 'app-hung' });
    expect(seen[4]).toEqual({ kind: 'tap', on: false, reason: 'no-permission' });
  });

  it('ignores lines that are not Hey Appu\'s', () => {
    const h = fakeHelper();
    const helper = new MacHeyAppuHelper(h.transport, { clock });
    const seen: HelperEvent[] = [];
    helper.on((e) => seen.push(e));
    h.raw({ event: 'input', kind: 'click', x: 1, y: 2 });
    h.push({ kind: 'nonsense' });
    expect(seen).toEqual([]);
  });

  it('turns a frame into its facts and its picture, and drops one whose facts are wrong', () => {
    const h = fakeHelper();
    const helper = new MacHeyAppuHelper(h.transport, { clock });
    const seen: HelperEvent[] = [];
    helper.on((e) => seen.push(e));
    h.push(frameEvent(1, { changed_rect: { x: 10, y: 20, w: 30, h: 40 }, masked: 1, private: true }));
    h.push(frameEvent(2, { width: 0 }));
    expect(seen).toHaveLength(1);
    const frame = (seen[0] as Extract<HelperEvent, { kind: 'frame' }>).frame;
    expect(frame.meta).toMatchObject({ seq: 1, width: 1280, height: 800, displayId: 1, origin: { x: 0, y: 0 }, changedRect: { x: 10, y: 20, w: 30, h: 40 }, masked: 1, private: true, windows: 3 });
    expect([...frame.jpeg]).toEqual([0xff, 0xd8, 0xff, 0xd9]);
    expect(frame.meta.capturedAt).toBeLessThan(Date.now() - 900);
  });

  it("passes the password fields' rects on as the contract reads them", () => {
    const h = fakeHelper();
    const helper = new MacHeyAppuHelper(h.transport, { clock });
    const seen: HelperEvent[] = [];
    helper.on((e) => seen.push(e));
    const secure = [{ x: 100, y: 200, w: 180, h: 24 }];
    h.push(frameEvent(1, { masked: 1, secure }));
    const meta = (seen[0] as Extract<HelperEvent, { kind: 'frame' }>).frame.meta;
    const read = HeyAppuFrameMetaSchema.parse({ ...meta, secure });
    expect(meta).toEqual(read);
  });

  it('reports what has the focus, tagged with its line, and a password field with no name', () => {
    const h = fakeHelper();
    const helper = new MacHeyAppuHelper(h.transport, { clock });
    const seen: HelperEvent[] = [];
    helper.on((e) => seen.push(e));
    h.push({ kind: 'focus', cmd_id: 'c9', at: Date.now(), app: { pid: 42, started_at: 1, name: 'Mail', bundle_id: 'com.apple.mail' }, role: 'searchfield', name: 'Search', secure: false });
    h.push({ kind: 'focus', at: Date.now(), app: { pid: 42, name: 'Mail' }, role: 'textfield', name: '', secure: true, dialog: 'Sign in' });
    expect(seen[0]).toMatchObject({ kind: 'focus', report: { cmdId: 'c9', app: { pid: 42, startedAt: 1, name: 'Mail', bundleId: 'com.apple.mail' }, role: 'searchfield', name: 'Search', secure: false } });
    expect(seen[1]).toMatchObject({ kind: 'focus', report: { secure: true, name: '', dialog: 'Sign in' } });
    expect((seen[1] as Extract<HelperEvent, { kind: 'focus' }>).report.cmdId).toBeUndefined();
  });
});

describe('element tables', () => {
  const table = (params: Record<string, unknown>) => ({
    id: 't1', app: { pid: (params.app as { pid: number }).pid, started_at: 5, name: 'Mail' }, unchanged: true,
    rows: [{ n: 1, role: 'menuitem', title: 'Delete…', enabled: true, layer: 'menu', x: 10, y: 20, w: 100, h: 18 }],
  });

  it('are read for the part of the screen a frame shows, rows in its pixels', async () => {
    const h = fakeHelper({ ha_elements: table });
    const helper = new MacHeyAppuHelper(h.transport, { clock });
    helper.on(() => {});
    h.push(frameEvent(7, { origin: { x: 1512, y: 0 }, scale: 2 }));
    const t = await helper.elements(app, 7);
    expect(h.calls.at(-1)).toEqual({ cmd: 'ha_elements', params: { app: { pid: 42, started_at: app.startedAt }, area: { x: 1512, y: 0, width: 2560, height: 1600, pixels_wide: 1280, pixels_high: 800 }, frame_seq: 7 } });
    expect(t).toMatchObject({ id: 't1', frameSeq: 7, app: { pid: 42, startedAt: 5 }, rows: [{ n: 1, layer: 'menu', title: 'Delete…' }] });
  });

  it('are unchanged only against a table of the same app this caller holds', async () => {
    const h = fakeHelper({ ha_elements: table });
    const helper = new MacHeyAppuHelper(h.transport, { clock });
    helper.on(() => {});
    h.push(frameEvent(1));
    const before = { id: 't0', app: { pid: 7, name: 'Notes' }, rows: [] };
    expect((await helper.elements(app, 1, before)).unchanged).toBeUndefined();
    /* the helper compares with the last table it read, which may have gone to another caller: nothing to carry over here */
    expect((await helper.elements(app, 1)).unchanged).toBeUndefined();
    expect((await helper.elements(app, 1, { id: 't0', app: { pid: 42, name: 'Mail' }, rows: [] })).unchanged).toBe(true);
  });

  it('need a frame', async () => {
    const helper = new MacHeyAppuHelper(fakeHelper().transport, { clock });
    await expect(helper.elements(app, 1)).rejects.toThrow(/frame/);
  });

  it('name their table and row in an element line, and a line with no table is stale', async () => {
    const h = fakeHelper({ ha_elements: table, ha_send: () => ({ ok: true, route: 'ax', at: Date.now() }) });
    const helper = new MacHeyAppuHelper(h.transport, { clock });
    helper.on(() => {});
    const none = await helper.send({ cmd: cmd({ verb: 'elPress', el: 1 }, { frameSeq: 3 }), mode: 'background', gen: 1, app });
    expect(none).toMatchObject({ ok: false, refused: 'stale-element' });
    expect(h.sent()).toHaveLength(0);
    h.push(frameEvent(3));
    await helper.elements(app, 3);
    const r = await helper.send({ cmd: cmd({ verb: 'elType', el: 1, text: 'hi' }, { frameSeq: 3 }), mode: 'background', gen: 1, app });
    expect(r).toMatchObject({ ok: true, route: 'ax' });
    expect(h.sent()[0]!.params).toMatchObject({ element: { table: 't1', n: 1 }, line: { verb: 'elType', text: 'hi' } });
  });
});

describe('sending lines', () => {
  const ok = () => ({ ok: true, route: 'posted', at: Date.now() });

  it('sends a pointer line in screen points with its stop generation, and says how it went', async () => {
    const h = fakeHelper({ ha_send: ok });
    const helper = new MacHeyAppuHelper(h.transport, { clock });
    const req: SendRequest = { cmd: cmd({ verb: 'click', x: 100, y: 50, button: 'left', count: 2 }), mode: 'background', gen: 4, app, at: { x: 300, y: 210 } };
    const r = await helper.send(req);
    expect(r.ok).toBe(true);
    expect(r.route).toBe('posted');
    expect(Math.abs(r.at - clock.now())).toBeLessThan(50);
    expect(h.sent()[0]!.params).toEqual({ id: 'c1', gen: 4, mode: 'background', app: { pid: 42, started_at: app.startedAt }, line: { verb: 'click', at: { x: 300, y: 210 }, button: 'left', count: 2 } });
  });

  it('tells the tap the session is busy before the first line, and not after a release', async () => {
    const h = fakeHelper({ ha_send: ok });
    const helper = new MacHeyAppuHelper(h.transport, { clock });
    await helper.send({ cmd: cmd({ verb: 'type', text: 'hello' }), mode: 'drive', gen: 1 });
    await helper.send({ cmd: cmd({ verb: 'press', keys: ['cmd', 'l'] }), mode: 'drive', gen: 1 });
    await helper.release(2);
    expect(h.calls.map((c) => c.cmd)).toEqual(['ha_tap_busy', 'ha_send', 'ha_send', 'ha_release', 'ha_tap_busy']);
    expect(h.calls[0]!.params).toEqual({ busy: true });
    expect(h.calls[3]!.params).toEqual({ gen: 2 });
    expect(h.calls[4]!.params).toEqual({ busy: false });
  });

  it('passes on what the helper refused, and a stop part-way is a stop', async () => {
    const h = fakeHelper({ ha_send: (p) => ((p.line as { verb: string }).verb === 'type' ? { ok: false, refused: 'background-focus', route: 'none', at: Date.now() } : { ok: false, refused: 'made-up' }) });
    const helper = new MacHeyAppuHelper(h.transport, { clock });
    expect(await helper.send({ cmd: cmd({ verb: 'type', text: 'x' }), mode: 'background', gen: 1, app, axOnly: true })).toMatchObject({ ok: false, refused: 'background-focus', route: 'none' });
    expect(h.sent()[0]!.params.ax_only).toBe(true);
    const odd = await helper.send({ cmd: cmd({ verb: 'press', keys: ['return'] }), mode: 'background', gen: 1, app });
    expect(odd.ok).toBe(false);
    expect(odd.refused).toBeUndefined();
    const stopping = fakeHelper({ ha_send: () => { throw new HelperError('interrupted', 'stopped'); } });
    expect(await new MacHeyAppuHelper(stopping.transport, { clock }).send({ cmd: cmd({ verb: 'type', text: 'long' }), mode: 'drive', gen: 1 })).toMatchObject({ ok: false, refused: 'stopped' });
  });

  it('never sends in dry run or Guide', async () => {
    const h = fakeHelper({ ha_send: ok });
    const helper = new MacHeyAppuHelper(h.transport, { clock });
    for (const mode of ['dry-run', 'guide'] as const) {
      expect(await helper.send({ cmd: cmd({ verb: 'click', x: 1, y: 1, button: 'left', count: 1 }), mode, gen: 1, app, at: { x: 1, y: 1 } })).toMatchObject({ ok: false, refused: 'unsupported' });
    }
    expect(h.calls).toEqual([]);
  });

  it('opens links, paths and apps, bringing an app forward only in Drive', async () => {
    const h = fakeHelper();
    const helper = new MacHeyAppuHelper(h.transport, { clock });
    await helper.send({ cmd: cmd({ verb: 'open', target: 'https://appu.bot' }), mode: 'background', gen: 1 });
    await helper.send({ cmd: cmd({ verb: 'open', target: '~/Downloads' }), mode: 'background', gen: 1 });
    await helper.send({ cmd: cmd({ verb: 'open', target: 'Notes' }), mode: 'background', gen: 1 });
    await helper.send({ cmd: cmd({ verb: 'open', target: 'Notes' }), mode: 'drive', gen: 1 });
    expect(h.calls).toEqual([
      { cmd: 'open_url', params: { url: 'https://appu.bot' } },
      { cmd: 'open_path', params: { path: '~/Downloads' } },
      { cmd: 'open_app', params: { name: 'Notes', activate: false } },
      { cmd: 'open_app', params: { name: 'Notes', activate: true } },
    ]);
    const missing = fakeHelper({ open_app: () => { throw new HelperError('not_found', 'no app'); } });
    expect(await new MacHeyAppuHelper(missing.transport, { clock }).send({ cmd: cmd({ verb: 'open', target: 'Nope' }), mode: 'background', gen: 1 })).toMatchObject({ ok: false, refused: 'not-found' });
  });

  it('puts a picture on the clipboard', async () => {
    const h = fakeHelper();
    await new MacHeyAppuHelper(h.transport, { clock }).copyImage(new Uint8Array([1, 2, 3]));
    expect(h.calls).toEqual([{ cmd: 'clipboard_set', params: { items: [{ 'public.jpeg': 'AQID' }] } }]);
  });
});

describe('Private mode', () => {
  const shared = { pid: 42, startedAt: 1_700_000_000_123, name: 'Notes' };

  async function privateHelper() {
    const h = fakeHelper({ ha_stream_start: () => ({ display_id: 1, private: { pid: 42, started_at: shared.startedAt, name: 'Notes' } }), ha_send: () => ({ ok: true, route: 'real', at: Date.now() }) });
    const helper = new MacHeyAppuHelper(h.transport, { clock, ownPids: [99] });
    await helper.startStream({ private: shared, seeAppu: false });
    return { h, helper };
  }

  it('binds the stream to the app and its start time, leaving AppuBot out', async () => {
    const { h } = await privateHelper();
    expect(h.calls[0]).toEqual({ cmd: 'ha_stream_start', params: { see_appu: false, exclude_pids: [99], private: { pid: 42, started_at: shared.startedAt } } });
  });

  it('sends every line to the shared app alone', async () => {
    const { h, helper } = await privateHelper();
    await helper.send({ cmd: cmd({ verb: 'type', text: 'hi' }), mode: 'drive', gen: 1 });
    expect(h.sent()[0]!.params).toMatchObject({ private: true, app: { pid: 42, started_at: shared.startedAt } });
    const other = await helper.send({ cmd: cmd({ verb: 'press', keys: ['return'] }), mode: 'drive', gen: 1, app: { pid: 7, name: 'Terminal' } });
    expect(other).toMatchObject({ ok: false, refused: 'off-target' });
    expect(h.sent()).toHaveLength(1);
    expect(await helper.send({ cmd: cmd({ verb: 'open', target: 'Terminal' }), mode: 'drive', gen: 1 })).toMatchObject({ ok: false, refused: 'off-target' });
    await expect(helper.elements({ pid: 7, name: 'Terminal' }, 1)).rejects.toThrow();
  });

  it('ends with the stream', async () => {
    const { h, helper } = await privateHelper();
    await helper.stopStream();
    await helper.send({ cmd: cmd({ verb: 'type', text: 'hi' }), mode: 'background', gen: 1, app: { pid: 7, name: 'Terminal' } });
    expect(h.sent()[0]!.params.private).toBeUndefined();
    expect(h.sent()[0]!.params.app).toEqual({ pid: 7 });
  });
});

describe('running apps for Private mode', () => {
  it('lists the apps with the windows each shows', async () => {
    const h = fakeHelper({
      running_apps: () => [
        { pid: 501, name: 'Notes', bundle_id: 'com.apple.Notes', path: '/System/Applications/Notes.app' },
        { pid: 503, name: 'Music', bundle_id: 'com.apple.Music' },
        { name: 'no pid' },
      ],
      list_windows: () => [{ window_id: 1, pid: 501 }, { window_id: 2, pid: 501 }, { window_id: 3, pid: 9 }],
    });
    const helper = new MacHeyAppuHelper(h.transport, { clock });
    expect(await helper.runningApps()).toEqual([
      { pid: 501, name: 'Notes', bundleId: 'com.apple.Notes', path: '/System/Applications/Notes.app', windows: 2 },
      { pid: 503, name: 'Music', bundleId: 'com.apple.Music', windows: 0 },
    ]);
    expect(h.calls.find((c) => c.cmd === 'list_windows')?.params).toEqual({ on_screen_only: true });
  });
});

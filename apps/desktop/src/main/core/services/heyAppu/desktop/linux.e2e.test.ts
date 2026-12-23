/**
 * Hey Appu's helper on a real X11 desktop: Xvfb with a window manager and the accessibility bus (CI's "Hey Appu on
 * Linux" job sets HEYAPPU_LINUX_E2E=1; skipped elsewhere). A GTK window with a name field, a password field and a
 * button is read through Cua's AT-SPI walk and acted on through the helper; the password is never in a table, its
 * field is blacked out in every frame, and the global hook sees Esc twice.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { HelperEvent } from '../contracts';
import { DesktopHeyAppuHelper } from './helper';
import { CuaCallError, type CuaCall, type DesktopHost } from './ports';
import { buildTable, type WalkedNode } from './table';

const run = process.platform === 'linux' && process.env.HEYAPPU_LINUX_E2E === '1';

const FIXTURE = `
import gi, json
gi.require_version('Gtk', '3.0')
from gi.repository import Gtk, GLib
w = Gtk.Window(title='Hey Appu fixture')
w.set_default_size(420, 240)
w.move(200, 150)
box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12)
box.set_border_width(20)
name = Gtk.Entry(); name.get_accessible().set_name('User name')
pw = Gtk.Entry(); pw.set_visibility(False); pw.set_text('hunter2'); pw.get_accessible().set_name('Password')
b = Gtk.Button(label='Sign in')
b.connect('clicked', lambda _: print('clicked', flush=True))
name.connect('changed', lambda e: print('name:' + e.get_text(), flush=True))
for x in (name, pw, b): box.pack_start(x, False, False, 0)
w.add(box)
w.connect('destroy', Gtk.main_quit)
w.show_all()
def shown():
    ox, oy = w.get_window().get_origin()[1:]
    def at(x):
        a = x.get_allocation()
        return {'x': ox + a.x, 'y': oy + a.y, 'width': a.width, 'height': a.height}
    import os
    print(json.dumps({'pid': os.getpid(), 'pw': at(pw), 'button': at(b), 'name': at(name)}), flush=True)
    return False
GLib.timeout_add(1500, shown)
Gtk.main()
`;

interface Box { x: number; y: number; width: number; height: number }
interface Shown { pid: number; pw: Box; button: Box; name: Box }

describe.runIf(run)('Hey Appu on a real X11 desktop', () => {
  let dir = '';
  let fixture: ChildProcess;
  let shown: Shown;
  const lines: string[] = [];
  let cua: CuaCall;
  const refusals: string[] = [];
  let windowId = 0;

  const said = async (want: string, ms = 15_000): Promise<void> => {
    const end = Date.now() + ms;
    while (Date.now() < end && !lines.includes(want)) await new Promise((r) => setTimeout(r, 50));
    expect(lines).toContain(want);
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'heyappu-x11-'));
    writeFileSync(join(dir, 'fixture.py'), FIXTURE, 'utf8');
    fixture = spawn('python3', [join(dir, 'fixture.py')], { stdio: ['ignore', 'pipe', 'inherit'] });
    shown = await new Promise<Shown>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the fixture window did not show')), 30_000);
      createInterface({ input: fixture.stdout! }).on('line', (line) => {
        lines.push(line.trim());
        if (line.startsWith('{')) { clearTimeout(timer); resolve(JSON.parse(line) as Shown); }
      });
    });
    const mod = (await import('@trycua/cua-driver')) as unknown as { CuaDriver: { create(o: { embedded: boolean }): { callTool(n: string, a: string): Promise<{ text: string; isError: boolean; structuredJson?: string; errorCode?: string }> } } };
    const driver = mod.CuaDriver.create({ embedded: true });
    cua = async (name, args) => {
      const r = await driver.callTool(name, JSON.stringify(args));
      if (r.isError) { refusals.push(`${name} ${JSON.stringify(args)}: ${r.errorCode ?? ''} ${r.text}`); throw new CuaCallError(r.text, r.errorCode); }
      return { text: r.text, ...(r.structuredJson ? { structured: JSON.parse(r.structuredJson) as Record<string, unknown> } : {}) };
    };
    for (let i = 0; i < 50 && !windowId; i++) {
      const ws = ((await cua('list_windows', { on_screen_only: true })).structured?.windows ?? []) as { pid?: number; window_id?: number }[];
      windowId = ws.find((w) => w.pid === shown.pid)?.window_id ?? 0;
      if (!windowId) await new Promise((r) => setTimeout(r, 200));
    }
    expect(windowId).toBeGreaterThan(0);
  }, 90_000);

  afterAll(() => {
    fixture?.kill();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('lists the window\'s controls, never the password field or its text', async () => {
    const st = await cua('get_window_state', { pid: shown.pid, window_id: windowId, full_output: true, include_screenshot: false });
    const elements = (st.structured?.elements ?? []) as Record<string, unknown>[];
    expect(elements.some((e) => e.role === 'password text')).toBe(true);
    const nodes: WalkedNode[] = elements.map((e) => {
      const f = e.frame as { x: number; y: number; w: number; h: number } | undefined;
      return {
        index: e.element_index as number, token: e.element_token as string, role: e.role as string, label: e.label as string, value: e.value,
        parent: e.parent_index as number | undefined, ...(f ? { rect: { x: f.x, y: f.y, width: f.w, height: f.h } } : {}),
      };
    });
    const { rows } = buildTable({ nodes, platform: 'linux', area: { x: 0, y: 0, width: 1280, height: 800, pixelsWide: 1280, pixelsHigh: 800 } });
    expect(rows.some((r) => r.row.role === 'button' && r.row.label === 'Sign in')).toBe(true);
    expect(rows.some((r) => r.row.label === 'User name')).toBe(true);
    expect(rows.some((r) => r.row.label === 'Password')).toBe(false);
    expect(JSON.stringify(rows)).not.toContain('hunter2');
  }, 60_000);

  it('blacks out the password field in its frames and acts through the helper', async () => {
    const host: DesktopHost = {
      screen: {
        displays: () => [{ id: 1, bounds: { x: 0, y: 0, width: 1280, height: 800 }, scaleFactor: 1 }],
        pointer: () => ({ x: 5, y: 5 }),
        capture: async (_id, size) => ({ width: size.width, height: size.height, stride: size.width * 4, data: new Uint8Array(size.width * size.height * 4).fill(255) }),
        encode: () => new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
        toPoints: (r) => r,
        toPixels: (p) => p,
        copyImage: async () => undefined,
      },
      hooks: { available: async () => ({ ok: true }), start: async () => () => undefined },
    };
    const helper = new DesktopHeyAppuHelper({ platform: 'linux', host, cua: async () => cua, ownPids: [process.pid], tickMs: 100 });
    const events: HelperEvent[] = [];
    helper.on((e) => events.push(e));
    try {
      await helper.startTap('standard');
      await helper.startStream({ seeAppu: false, private: { pid: shown.pid, name: 'fixture' } });
      for (let i = 0; i < 300 && !events.some((e) => e.kind === 'frame'); i++) await new Promise((r) => setTimeout(r, 100));
      const frame = events.find((e) => e.kind === 'frame') as Extract<HelperEvent, { kind: 'frame' }> | undefined;
      expect(frame, JSON.stringify(events.filter((e) => e.kind !== 'frame'))).toBeDefined();
      const meta = frame!.frame.meta;
      expect(meta.masked).toBe(1);
      const r = meta.secure![0]!;
      // the blacked-out box covers the field (frame pixels from the crop's origin, at scale 1)
      expect(meta.origin.x + r.x).toBeLessThanOrEqual(shown.pw.x);
      expect(meta.origin.y + r.y).toBeLessThanOrEqual(shown.pw.y);
      expect(meta.origin.x + r.x + r.w).toBeGreaterThanOrEqual(shown.pw.x + shown.pw.width);
      const app = { pid: shown.pid, name: 'fixture' };
      const table = await helper.elements(app, meta.seq);
      expect(JSON.stringify(table)).not.toContain('hunter2');
      const button = table.rows.find((x) => x.label === 'Sign in')!;
      const name = table.rows.find((x) => x.label === 'User name')!;
      const base = { runId: 'r', turn: 0, index: 0, origin: 'planner' as const, frameSeq: meta.seq };
      const pressed = await helper.send({ cmd: { ...base, id: 'r.0.0', line: { verb: 'elPress', el: button.n }, raw: 'press' }, mode: 'background', gen: 0, app });
      expect(pressed, JSON.stringify({ pressed, refusals })).toMatchObject({ ok: true });
      await said('clicked');
      const typed = await helper.send({ cmd: { ...base, id: 'r.0.1', line: { verb: 'elType', el: name.n, text: 'maya' }, raw: 'type' }, mode: 'background', gen: 0, app });
      expect(typed, JSON.stringify({ typed, refusals, name })).toMatchObject({ ok: true });
      await said('name:maya');
    } finally {
      helper.close();
    }
  }, 120_000);

  it('sees Esc pressed twice through the global hook (XRecord)', async () => {
    const mod = (await import('uiohook-napi')) as unknown as { uIOhook?: { on(e: string, f: (x: { keycode: number }) => void): void; start(): void; stop(): void }; default?: { uIOhook: { on(e: string, f: (x: { keycode: number }) => void): void; start(): void; stop(): void } } };
    const hook = mod.uIOhook ?? mod.default!.uIOhook;
    const seen: number[] = [];
    hook.on('keydown', (e) => seen.push(e.keycode));
    hook.start();
    try {
      await new Promise((r) => setTimeout(r, 500));
      execFileSync('xdotool', ['key', '--delay', '150', 'Escape', 'Escape']);
      for (let i = 0; i < 40 && seen.filter((k) => k === 1).length < 2; i++) await new Promise((r) => setTimeout(r, 50));
      expect(seen.filter((k) => k === 1).length).toBeGreaterThanOrEqual(2);
    } finally {
      hook.stop();
    }
  }, 60_000);
});

/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
/**
 * Hey Appu's helper port on macOS: `HeyAppuHelper` over the Swift helper's `ha_*` commands (native/appubot-helper,
 * InputTap, SessionStream, SecureFields, ElementTable, HeyAppuSend). The helper does the work that has to be next to
 * the system: the standing tap, the frame stream with its change gate and password-field black-out, the element
 * table, and sending gated lines. This file turns its JSON into the contract's shapes and back:
 *  - Times come from the helper as ms since 1970 and go to the session on its own clock.
 *  - Element tables are read for a frame, so a row's place is in that frame's pixels; the frames' facts are kept here
 *    (the last eight) to tell the helper which part of the screen a frame shows.
 *  - Private mode is the stream's: once a stream is bound to one app, every line goes to that app alone, and one
 *    aimed at any other app is refused before the helper sees it.
 *  - While lines are being sent the tap is told the session is busy (the person touching the mouse in Drive is a
 *    takeover; Esc twice stops what is sending at once); a release ends that.
 */
import {
  HeyAppuElementTableSchema, HeyAppuFrameMetaSchema, HeyAppuHeldReason, type HeyAppuAppRef, type HeyAppuElementTable, type HeyAppuFrameMeta,
  type HeyAppuTolerance,
} from '@appubot/protocol';
import type { HelperTransport } from '../nativeHelper';
import type { Clock, FocusReport, Frame, HelperEvent, HeyAppuHelper, SendRefusal, SendRequest, SendResult } from './contracts';
import type { RunningApp, RunningApps } from './private';

type Reply = Record<string, unknown>;

const REFUSALS: ReadonlySet<string> = new Set<SendRefusal>(['no-target', 'off-target', 'not-found', 'disabled', 'background-focus', 'stale-element', 'changed', 'stopped', 'unsupported']);
/** frames whose facts are kept, for the element table of a frame */
const METAS = 8;

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const obj = (v: unknown): Reply | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Reply) : undefined);
const code = (e: unknown): string | undefined => (e as { code?: string } | null)?.code;

/** An app as the helper names it ({pid, started_at, name, bundle_id}) in the contract's shape. */
export function appRef(v: unknown): HeyAppuAppRef | undefined {
  const o = obj(v);
  const pid = num(o?.pid);
  if (!o || pid === undefined) return undefined;
  const ref: HeyAppuAppRef = { pid, name: (str(o.name) ?? '').slice(0, 120) };
  const started = num(o.started_at);
  if (started !== undefined) ref.startedAt = started;
  const bundle = str(o.bundle_id);
  if (bundle) ref.bundleId = bundle;
  return ref;
}

const appParam = (app: HeyAppuAppRef): Reply => (app.startedAt === undefined ? { pid: app.pid } : { pid: app.pid, started_at: app.startedAt });

export interface MacHelperOptions {
  /** the session's clock (default: ms since 1970, the helper's own) */
  clock?: Clock;
  /** Luotsi's own processes, left out of frames unless the person lets the model see Appu */
  ownPids?: number[];
  /**
   * added to the session's stop generations on the way to the helper. The helper keeps the highest stop it was told
   * for as long as it runs, and a new session counts from 0 again: a base above every earlier session's (the time it
   * started, in ms) keeps the new session's lines from being taken for ones made before an old stop.
   */
  genBase?: number;
}

export class MacHeyAppuHelper implements HeyAppuHelper, RunningApps {
  private readonly clock: Clock;
  private readonly ownPids: number[];
  private readonly listeners = new Set<(event: HelperEvent) => void>();
  private readonly metas: HeyAppuFrameMeta[] = [];
  /** the helper's table id for each frame a table was read for, and the latest table */
  private readonly tables = new Map<number, string>();
  private latestTable?: string;
  private shared?: HeyAppuAppRef;
  private busy = false;
  private unsubscribe?: () => void;
  private readonly genBase: number;

  constructor(private readonly transport: HelperTransport, options: MacHelperOptions = {}) {
    this.clock = options.clock ?? { now: () => Date.now() };
    this.ownPids = options.ownPids ?? [process.pid];
    this.genBase = Math.max(0, Math.floor(options.genBase ?? 0));
  }

  /** a time of the helper's (ms since 1970) on the session's clock */
  private at(wall: unknown): number {
    const t = num(wall) ?? Date.now();
    return this.clock.now() - (Date.now() - t);
  }

  async startTap(tolerance: HeyAppuTolerance): Promise<void> {
    this.listen();
    await this.transport.request('ha_tap_start', { tolerance }, 5_000);
  }

  async stopTap(): Promise<void> {
    this.busy = false;
    await this.transport.request('ha_tap_stop', {}, 5_000);
  }

  /** A run is sending (or has stopped): the tap counts takeovers only while it is. */
  async setBusy(on: boolean): Promise<void> {
    if (this.busy === on) return;
    this.busy = on;
    try {
      await this.transport.request('ha_tap_busy', { busy: on }, 2_000);
    } catch (e) {
      if (code(e) !== 'unknown_command') throw e;
    }
  }

  async startStream(target: { displayId?: number; private?: HeyAppuAppRef; seeAppu: boolean }): Promise<void> {
    this.listen();
    const params: Reply = { see_appu: target.seeAppu, exclude_pids: this.ownPids };
    if (target.displayId !== undefined) params.display_id = target.displayId;
    if (target.private) params.private = appParam(target.private);
    const reply = await this.transport.request<Reply>('ha_stream_start', params, 15_000);
    this.shared = target.private ? (appRef(reply.private) ?? target.private) : undefined;
    this.metas.length = 0;
  }

  async stopStream(): Promise<void> {
    this.shared = undefined;
    await this.transport.request('ha_stream_stop', {}, 5_000);
  }

  async elements(app: HeyAppuAppRef | undefined, frameSeq: number, previous?: HeyAppuElementTable): Promise<HeyAppuElementTable> {
    const meta = this.metas.find((m) => m.seq === frameSeq) ?? this.metas[this.metas.length - 1];
    if (!meta) throw new Error('no frame to read a table for');
    const target = this.shared ?? app ?? appRef(await this.transport.request('frontmost_app', {}, 3_000));
    if (!target) throw new Error('no app to read');
    if (this.shared && app && app.pid !== this.shared.pid) throw new Error('Private mode reads only the shared app');
    const reply = await this.transport.request<Reply>('ha_elements', {
      app: appParam(target),
      area: { x: meta.origin.x, y: meta.origin.y, width: meta.width * meta.scale, height: meta.height * meta.scale, pixels_wide: meta.width, pixels_high: meta.height },
      frame_seq: frameSeq,
    }, 5_000);
    const rows = Array.isArray(reply.rows) ? reply.rows : [];
    const table = HeyAppuElementTableSchema.parse({
      id: str(reply.id),
      frameSeq,
      app: appRef(reply.app) ?? target,
      rows,
      ...(reply.truncated === true ? { truncated: true } : {}),
      ...(reply.unchanged === true && previous && previous.app.pid === target.pid ? { unchanged: true } : {}),
    });
    this.tables.set(frameSeq, table.id);
    if (this.tables.size > METAS) this.tables.delete(this.tables.keys().next().value as number);
    this.latestTable = table.id;
    return table;
  }

  async send(request: SendRequest): Promise<SendResult> {
    const refused = (why: SendRefusal): SendResult => ({ ok: false, route: 'none', refused: why, at: this.clock.now() });
    if (request.mode !== 'background' && request.mode !== 'drive') return refused('unsupported');
    const app = this.shared ?? request.app;
    if (this.shared && request.app && request.app.pid !== this.shared.pid) return refused('off-target');
    const line = request.cmd.line;
    if (line.verb === 'open') return this.open(line.target, request);
    const params: Reply = { id: request.cmd.id, gen: this.genBase + request.gen, mode: request.mode };
    if (app) params.app = appParam(app);
    if (this.shared) params.private = true;
    if (request.axOnly) params.ax_only = true;
    const wire = this.line(request);
    if (!wire) return refused('unsupported');
    params.line = wire;
    if (line.verb === 'elPress' || line.verb === 'elType' || line.verb === 'elFocus') {
      const table = (request.cmd.frameSeq !== undefined ? this.tables.get(request.cmd.frameSeq) : undefined) ?? this.latestTable;
      if (!table || (request.element && request.element.n !== line.el)) return refused('stale-element');
      params.element = { table, n: line.el };
    }
    await this.setBusy(true);
    try {
      const reply = await this.transport.request<Reply>('ha_send', params, 60_000);
      const route = str(reply.route);
      const why = str(reply.refused);
      return {
        ok: reply.ok === true,
        route: route === 'ax' || route === 'posted' || route === 'real' ? route : 'none',
        ...(why && REFUSALS.has(why) ? { refused: why as SendRefusal } : {}),
        at: this.at(reply.at),
      };
    } catch (e) {
      const c = code(e);
      if (c === 'interrupted') return refused('stopped');
      if (c === 'unknown_command' || c === 'unsupported') return refused('unsupported');
      throw e;
    }
  }

  /** The line as the helper takes it: places in screen points. Nil for a line the helper has no use for. */
  private line(request: SendRequest): Reply | undefined {
    const line = request.cmd.line;
    const at = request.at ? { x: request.at.x, y: request.at.y } : undefined;
    switch (line.verb) {
      case 'click':
        return at && { verb: 'click', at, button: line.button, count: line.count };
      case 'double':
      case 'move':
        return at && { verb: line.verb, at };
      case 'drag':
        return at && request.to && { verb: 'drag', from: at, to: { x: request.to.x, y: request.to.y } };
      case 'scroll':
        return at && { verb: 'scroll', at, dx: line.dx, dy: line.dy };
      case 'type':
        return { verb: 'type', text: line.text };
      case 'press':
        return { verb: 'press', keys: line.keys };
      case 'hold':
      case 'release':
        return { verb: line.verb, key: line.key, ...(line.button ? { button: line.button } : {}) };
      case 'elPress':
      case 'elFocus':
        return { verb: line.verb };
      case 'elType':
        return { verb: 'elType', text: line.text };
      default:
        return undefined;
    }
  }

  /**
   * `open`: a web or mail address, a folder or file path, or an app by name. Background opens without bringing it
   * forward; Drive brings it forward. Private mode opens nothing but its own app.
   */
  private async open(target: string, request: SendRequest): Promise<SendResult> {
    const now = () => this.clock.now();
    if (this.shared) return { ok: false, route: 'none', refused: 'off-target', at: now() };
    const activate = request.mode === 'drive';
    try {
      if (/^(https?:|mailto:)/i.test(target)) await this.transport.request('open_url', { url: target }, 10_000);
      else if (/^[/~]/.test(target)) await this.transport.request('open_path', { path: target }, 10_000);
      else await this.transport.request('open_app', { name: target, activate }, 15_000);
      return { ok: true, route: activate ? 'real' : 'posted', at: now() };
    } catch (e) {
      if (code(e) === 'not_found' || code(e) === 'launch_failed') return { ok: false, route: 'none', refused: 'not-found', at: now() };
      throw e;
    }
  }

  async release(gen: number): Promise<void> {
    this.busy = false;
    await this.transport.request('ha_release', { gen: this.genBase + gen }, 5_000);
    try {
      await this.transport.request('ha_tap_busy', { busy: false }, 2_000);
    } catch { /* an older helper, or no tap */ }
  }

  /** Private mode's `RunningApps`: the regular apps, each with the windows it shows on screen now. */
  async runningApps(): Promise<RunningApp[]> {
    const [apps, windows] = await Promise.all([
      this.transport.request<unknown>('running_apps', {}, 3_000),
      this.transport.request<unknown>('list_windows', { on_screen_only: true }, 3_000),
    ]);
    const shown = new Map<number, number>();
    for (const w of Array.isArray(windows) ? windows : []) {
      const pid = num(obj(w)?.pid);
      if (pid !== undefined) shown.set(pid, (shown.get(pid) ?? 0) + 1);
    }
    const out: RunningApp[] = [];
    for (const a of Array.isArray(apps) ? apps : []) {
      const ref = appRef(a);
      if (!ref || ref.pid <= 0) continue;
      const path = str(obj(a)?.path);
      out.push({ ...ref, ...(path ? { path } : {}), windows: shown.get(ref.pid) ?? 0 });
    }
    return out;
  }

  async copyImage(jpeg: Uint8Array): Promise<void> {
    await this.transport.request('clipboard_set', { items: [{ 'public.jpeg': Buffer.from(jpeg).toString('base64') }] }, 5_000);
  }

  on(listener: (event: HelperEvent) => void): () => void {
    this.listen();
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  close(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.listeners.clear();
  }

  private listen(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = this.transport.onEvent((ev) => {
      if (ev.event !== 'heyappu') return;
      const event = this.event(ev);
      if (!event) return;
      for (const l of this.listeners) {
        try { l(event); } catch { /* a listener's own failure */ }
      }
    });
  }

  /** One of the helper's events in the contract's shape, or undefined for one that isn't Hey Appu's business. */
  private event(ev: Reply): HelperEvent | undefined {
    switch (ev.kind) {
      case 'escape':
        return ev.count === 1 || ev.count === 2 ? { kind: 'escape', count: ev.count, at: this.at(ev.at) } : undefined;
      case 'takeover':
        return { kind: 'takeover', input: ev.input === 'key' ? 'key' : 'mouse', at: this.at(ev.at) };
      case 'frame':
        return this.frame(ev);
      case 'held': {
        const reason = HeyAppuHeldReason.safeParse(ev.reason);
        return reason.success ? { kind: 'held', reason: reason.data, since: this.at(ev.since) } : undefined;
      }
      case 'released':
        return { kind: 'released', at: this.at(ev.at) };
      case 'focus':
        return this.focus(ev);
      case 'tap':
        return {
          kind: 'tap',
          on: ev.on === true,
          ...(ev.reason === 'no-permission' || ev.reason === 'disabled-by-system' ? { reason: ev.reason } : {}),
        };
      default:
        return undefined;
    }
  }

  private frame(ev: Reply): HelperEvent | undefined {
    const m = obj(ev.meta);
    const jpeg = str(ev.jpeg);
    if (!m || !jpeg) return undefined;
    const changed = obj(m.changed_rect);
    const parsed = HeyAppuFrameMetaSchema.safeParse({
      seq: m.seq,
      width: m.width,
      height: m.height,
      capturedAt: this.at(m.captured_at),
      displayId: m.display_id,
      origin: m.origin,
      scale: m.scale,
      ...(changed ? { changedRect: { x: changed.x, y: changed.y, w: changed.w, h: changed.h } } : {}),
      windows: m.windows,
      ...(num(m.masked) ? { masked: m.masked } : {}),
      ...(Array.isArray(m.secure) ? { secure: m.secure.slice(0, 64).map((r) => { const o = obj(r); return { x: o?.x, y: o?.y, w: o?.w, h: o?.h }; }) } : {}),
      ...(m.private === true ? { private: true } : {}),
    });
    if (!parsed.success) return undefined;
    this.metas.push(parsed.data);
    if (this.metas.length > METAS) this.metas.shift();
    const frame: Frame = { meta: parsed.data, jpeg: new Uint8Array(Buffer.from(jpeg, 'base64')) };
    return { kind: 'frame', frame };
  }

  private focus(ev: Reply): HelperEvent | undefined {
    const app = appRef(ev.app);
    if (!app) return undefined;
    const report: FocusReport = {
      at: this.at(ev.at),
      app,
      role: (str(ev.role) ?? '').slice(0, 48),
      name: (str(ev.name) ?? '').slice(0, 120),
      secure: ev.secure === true,
    };
    const cmdId = str(ev.cmd_id);
    if (cmdId) report.cmdId = cmdId;
    const dialog = str(ev.dialog);
    if (dialog) report.dialog = dialog.slice(0, 300);
    return { kind: 'focus', report };
  }
}

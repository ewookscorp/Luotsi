/**
 * Password fields in Hey Appu's frames on Windows and Linux: which to black out in a frame, or that the frame is held.
 *
 * - The focused element is read for every frame and fails closed: a password field is blacked out; an element that
 *   can't be read, a read that doesn't come back in time, or one still running from before holds the frame.
 * - The front app's other password fields come from a scan refreshed in the background every `ttlMs`. A frame of an
 *   app whose first scan hasn't finished, or failed, is held; later frames use the newest scan of that app. A scan
 *   that has run for longer than `scanLimitMs` while the newest one is old means the app has stopped answering: held.
 */
import type { HeyAppuHeldReason } from '@appubot/protocol';
import type { ScreenRect } from './screen';

/** What the focused element means for a frame. */
export type FocusedField =
  | { kind: 'none' }
  | { kind: 'secure'; rect: ScreenRect }
  /** a password field without usable bounds */
  | { kind: 'no-bounds' }
  /** an error or an unreadable element: it may be a password field */
  | { kind: 'unknown' }
  /** the app didn't answer in time */
  | { kind: 'hung' }
  /** accessibility can't be reached at all */
  | { kind: 'no-access' };

/** A scan of one app's windows: password fields' bounds (never values). `failed`: the windows couldn't be read. */
export interface FieldScan { rects: ScreenRect[]; capped?: boolean; failed?: boolean }

export type SecureScope = { kind: 'screen'; front?: number } | { kind: 'app'; pid: number };

export interface SecureProbes {
  focused(scope: SecureScope): Promise<FocusedField>;
  scan(pid: number): Promise<FieldScan>;
}

export type SecureVerdict = { mask: ScreenRect[] } | { hold: HeyAppuHeldReason };

export class SecureFieldGuard {
  private last?: { pid: number; at: number; scan: FieldScan };
  private scanning?: { pid: number; since: number };
  private focusing = false;

  constructor(
    private readonly probes: SecureProbes,
    private readonly now: () => number,
    private readonly opts: { ttlMs?: number; focusLimitMs?: number; scanLimitMs?: number } = {},
  ) {}

  private get ttl(): number { return this.opts.ttlMs ?? 500; }

  async verdict(scope: SecureScope): Promise<SecureVerdict> {
    const focus = await this.focused(scope);
    const out: ScreenRect[] = [];
    switch (focus.kind) {
      case 'none': break;
      case 'secure': out.push(focus.rect); break;
      case 'hung': return { hold: 'app-hung' };
      case 'no-access': return { hold: 'no-accessibility' };
      default: return { hold: 'focus-unknown' };
    }
    const pid = scope.kind === 'app' ? scope.pid : scope.front;
    if (pid === undefined) return { mask: out };
    const t = this.now();
    const known = this.last?.pid === pid ? this.last : undefined;
    if (!this.scanning && (!known || t - known.at >= this.ttl)) this.startScan(pid, t);
    const s = this.scanning;
    if (s && s.pid === pid && t - s.since > (this.opts.scanLimitMs ?? 1_500) && (!known || t - known.at > this.ttl * 2 + (this.opts.scanLimitMs ?? 1_500))) return { hold: 'app-hung' };
    if (!known || known.scan.failed) return { hold: 'scan-failed' };
    return { mask: [...out, ...known.scan.rects] };
  }

  /** The scans are forgotten (the stream stopped, or the front app changed for good). */
  reset(): void { this.last = undefined; }

  /** Resolves once a scan going on has ended (tests). */
  scanned?: Promise<void>;

  private startScan(pid: number, at: number): void {
    this.scanning = { pid, since: at };
    this.scanned = this.probes.scan(pid)
      .catch((): FieldScan => ({ rects: [], failed: true }))
      .then((scan) => { this.last = { pid, at: this.now(), scan }; })
      .finally(() => { if (this.scanning?.pid === pid && this.scanning.since === at) this.scanning = undefined; });
  }

  /** One read of the focused element at a time, each at most `focusLimitMs`: one still running means the app hangs. */
  private async focused(scope: SecureScope): Promise<FocusedField> {
    if (this.focusing) return { kind: 'hung' };
    this.focusing = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = this.probes.focused(scope).catch((): FocusedField => ({ kind: 'unknown' }));
    void read.finally(() => { this.focusing = false; });
    try {
      return await Promise.race([read, new Promise<FocusedField>((done) => { timer = setTimeout(() => done({ kind: 'hung' }), this.opts.focusLimitMs ?? 300); })]);
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Tells the session when frames start and stop being held: a new reason is said once, and so is the first frame out again. */
export class HoldState {
  private reason?: HeyAppuHeldReason;
  private since?: number;

  hold(why: HeyAppuHeldReason, at: number): { reason: HeyAppuHeldReason; since: number } | undefined {
    const start = this.since ?? at;
    this.since = start;
    if (this.reason === why) return undefined;
    this.reason = why;
    return { reason: why, since: start };
  }

  /** a frame went out: true when that ends a hold */
  sent(): boolean {
    const was = this.reason !== undefined;
    this.reason = undefined;
    this.since = undefined;
    return was;
  }
}

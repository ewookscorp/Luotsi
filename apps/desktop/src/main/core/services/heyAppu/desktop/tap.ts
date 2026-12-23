/**
 * Hey Appu's standing tap on Windows and Linux (X11): what the person's input means, from the global hooks
 * (uiohook-napi: a low-level hook on Windows, XRecord on X11).
 *
 * - Esc is told apart first: one Esc stops speech and clears the drawings, a second within a second stops everything.
 * - While a run is sending (`busy`), anything else the person does is a takeover; at rest nothing is. How readily a
 *   pointer move counts is the tolerance: `sensitive` on two moves in a quarter second, `standard` on three,
 *   `assistive` on three in half a second that also travel 48 points, so a head pointer drifting in place never
 *   pauses a run. Clicks, keys and wheel turns count in every tolerance.
 * - The hooks can't tell our own posted input from the person's (no marker reaches them), so the helper says what
 *   it is about to post (`expect`): until a moment after, keys and pointer events that match it are ours. An Esc the
 *   line itself presses is ours too; any other Esc is the person's, even mid-line.
 * - A modifier that goes down while already down (a key remapper repeating the state) is not input.
 */
import type { HeyAppuTolerance } from '@appubot/protocol';

/** uiohook-napi's key code for Escape */
export const ESCAPE = 1;
/** a key event with no key code: text Cua types as Unicode packets (never a key the person pressed) */
const PACKET = 0;
const MODIFIERS = new Set([29, 3613, 42, 54, 56, 3640, 3675, 3676]);

export type RawKind = 'keydown' | 'keyup' | 'mousedown' | 'mouseup' | 'mousemove' | 'wheel';
/** One hook event: `time` ms since 1970 (the clock `expect` is given in), `x y` in points. */
export interface RawInput { kind: RawKind; time: number; keycode?: number; x?: number; y?: number }

export type TapDecision = { kind: 'none' } | { kind: 'escape'; count: 1 | 2 } | { kind: 'takeover'; input: 'mouse' | 'key' };

/** What the helper is about to post: keys (with or without Esc among them), and the points the pointer goes through. */
export interface Expected { keys: boolean; escape: boolean; points: readonly { x: number; y: number }[]; path?: readonly { x: number; y: number }[]; until: number }

const TOLERANCE = {
  sensitive: { moves: 2, window: 250, travel: 0 },
  standard: { moves: 3, window: 250, travel: 0 },
  assistive: { moves: 3, window: 500, travel: 48 },
} as const;

/** how far (points) a pointer event may be from where we sent the pointer and still be ours */
const NEAR = 6;
/** how long after a send ends its echo may still arrive (ms) */
export const ECHO_MS = 150;

export class TapArbiter {
  private lastEscape?: number;
  private moves: { time: number; x?: number; y?: number }[] = [];
  private down = new Set<number>();
  private expected: Expected[] = [];

  constructor(private tolerance: HeyAppuTolerance = 'standard', private readonly escapeWindowMs = 1_000) {}

  use(tolerance: HeyAppuTolerance): void {
    this.tolerance = tolerance;
    this.moves = [];
  }

  /** The helper is about to post this (until `until`; `settled` cuts it to a moment after the post returned). */
  expect(e: Expected): Expected {
    this.expected.push(e);
    return e;
  }

  /** The post returned: its echo may still come for `ECHO_MS`. */
  settled(e: Expected, now: number): void {
    e.until = now + ECHO_MS;
  }

  private ours(e: RawInput): boolean {
    this.expected = this.expected.filter((x) => x.until >= e.time);
    if (!this.expected.length) return false;
    if (e.kind === 'keydown' || e.kind === 'keyup') {
      if (e.keycode === ESCAPE) return this.expected.some((x) => x.escape);
      return this.expected.some((x) => x.keys);
    }
    if (e.x === undefined || e.y === undefined) return this.expected.some((x) => x.points.length > 0 || !!x.path?.length);
    return this.expected.some((x) => x.points.some((p) => Math.abs(p.x - e.x!) <= NEAR && Math.abs(p.y - e.y!) <= NEAR)
      || (!!x.path && x.path.length >= 2 && between(x.path, e.x!, e.y!)));
  }

  observe(e: RawInput, busy: boolean): TapDecision {
    if (e.kind === 'keydown' || e.kind === 'keyup') {
      const code = e.keycode ?? PACKET;
      if (code === PACKET) return { kind: 'none' };
      if (MODIFIERS.has(code)) {
        const was = this.down.has(code);
        if (e.kind === 'keydown') this.down.add(code); else this.down.delete(code);
        if (e.kind === 'keydown' && was) return { kind: 'none' };
      }
    }
    if (this.ours(e)) return { kind: 'none' };
    if (e.kind === 'keydown' && e.keycode === ESCAPE) {
      const last = this.lastEscape;
      if (last !== undefined && e.time - last >= 0 && e.time - last <= this.escapeWindowMs) {
        this.lastEscape = undefined;
        return { kind: 'escape', count: 2 };
      }
      this.lastEscape = e.time;
      return { kind: 'escape', count: 1 };
    }
    if (!busy) { this.moves = []; return { kind: 'none' }; }
    switch (e.kind) {
      case 'keydown': return { kind: 'takeover', input: 'key' };
      case 'mousedown':
      case 'wheel': return { kind: 'takeover', input: 'mouse' };
      case 'mousemove': {
        const t = TOLERANCE[this.tolerance];
        this.moves = [...this.moves.filter((m) => e.time - m.time <= t.window), { time: e.time, x: e.x, y: e.y }];
        if (this.moves.length < t.moves) return { kind: 'none' };
        const first = this.moves[0]!;
        if (t.travel > 0 && first.x !== undefined && first.y !== undefined && e.x !== undefined && e.y !== undefined && Math.hypot(e.x - first.x, e.y - first.y) < t.travel) return { kind: 'none' };
        this.moves = [];
        return { kind: 'takeover', input: 'mouse' };
      }
      default: return { kind: 'none' };
    }
  }
}

/** A point on the box around a drag's path (a drag passes everything between its ends). */
function between(points: readonly { x: number; y: number }[], x: number, y: number): boolean {
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  return x >= Math.min(...xs) - NEAR && x <= Math.max(...xs) + NEAR && y >= Math.min(...ys) - NEAR && y <= Math.max(...ys) + NEAR;
}

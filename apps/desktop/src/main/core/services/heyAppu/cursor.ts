/**
 * Hey Appu's companion cursor: the session's `CursorPort` over the agent cursor's overlay (electron/agentCursor.ts).
 * It comes out when a run starts and goes when Hey Appu is idle again, wearing Hey Appu's look (`look`, the bot it
 * hands long jobs to). Its states show around the tip: listening (rings that follow the voice level), thinking,
 * working (flights to each target with a trail and the click's ripple), waiting (the confirm pill), paused, error (a
 * shake) and done (a burst); error and done rest again after a few seconds.
 *
 * Preview flight: while the gate decides about a line with a place, the cursor flies there and marks it; a refusal
 * or a stop takes the mark away and flies back to where it was. With Reduce Motion every flight is a jump.
 */
import type { BotMood } from '@appubot/chat-core';
import type { HeyAppuCursorState, HeyAppuPoint, HeyAppuSafety } from '@appubot/protocol';
import { glideMs, type AgentCursorHost } from '../agentCursor';
import type { CursorPort } from './contracts';

/** how long an error or done shows before the cursor rests (the page's own reset is the same) */
export const CURSOR_RESET_MS = 4_000;

export interface HeyAppuCursorDeps {
  host: AgentCursorHost;
  /** the look it wears, read each time it comes out */
  look: () => Parameters<AgentCursorHost['show']>[0];
  /** the system's Reduce Motion: flights jump */
  reduced: () => boolean;
  /** timers (tests pass fakes) */
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (t: unknown) => void;
}

const MOOD: Record<HeyAppuCursorState, BotMood> = {
  idle: 'rest', listening: 'listening', thinking: 'thinking', working: 'working', waiting: 'needs-you', paused: 'rest', error: 'rest', done: 'happy',
};

export class HeyAppuCursor implements CursorPort {
  private shown = false;
  private now: HeyAppuCursorState = 'idle';
  /** where the cursor is (global points), once it has flown somewhere */
  private at: HeyAppuPoint | null = null;
  /** the line being previewed, and where the cursor was before it flew there */
  private preview: { cmdId: string; from: HeyAppuPoint | null } | null = null;
  private reset: unknown;
  private readonly later: (fn: () => void, ms: number) => unknown;
  private readonly cancel: (t: unknown) => void;

  constructor(private readonly d: HeyAppuCursorDeps) {
    this.later = d.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
    this.cancel = d.clearTimeout ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  }

  state(state: HeyAppuCursorState, level?: number): void {
    this.cancel(this.reset);
    this.reset = undefined;
    if (state === 'idle') { this.rest(); return; }
    this.out();
    if (state !== this.now) {
      this.now = state;
      this.d.host.mood(MOOD[state]);
      this.d.host.heyAppu?.(state);
    }
    if (state === 'listening' && level !== undefined) this.d.host.level?.(Math.max(0, Math.min(1, level)));
    if (state === 'error' || state === 'done') this.reset = this.later(() => { this.reset = undefined; this.rest(); }, CURSOR_RESET_MS);
  }

  safety(e: HeyAppuSafety): void {
    if (e.phase === 'started') {
      if (!e.target) return;
      this.out();
      this.preview = { cmdId: e.cmdId, from: this.preview?.from ?? this.at };
      this.d.host.preview?.(e.target.x, e.target.y);
      this.fly(e.target);
      return;
    }
    if (this.preview?.cmdId !== e.cmdId) return;
    const { from } = this.preview;
    this.preview = null;
    this.d.host.unpreview?.();
    if ((e.withdrawn || e.verdict?.outcome === 'deny') && from) this.fly(from);
  }

  private fly(to: HeyAppuPoint): void {
    const ms = this.d.reduced() ? 0 : this.at ? glideMs(to.x - this.at.x, to.y - this.at.y) : 240;
    this.at = to;
    void this.d.host.moveTo(to.x, to.y, ms).catch(() => undefined);
  }

  private out(): void {
    if (this.shown) return;
    this.shown = true;
    this.d.host.show(this.d.look());
  }

  private rest(): void {
    if (this.preview) { this.preview = null; this.d.host.unpreview?.(); }
    this.now = 'idle';
    this.at = null;
    if (!this.shown) return;
    this.shown = false;
    this.d.host.heyAppu?.('idle');
    this.d.host.hide();
  }
}

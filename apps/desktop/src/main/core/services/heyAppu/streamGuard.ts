/**
 * Each streamed line runs once. A planner's reply arrives as text pieces and each line runs as soon as it is complete,
 * but a transport can hand over the same text twice: a piece delivered again, pieces out of order, or a retried
 * request that starts the reply over. Without a guard the parser would see `click 10 20` twice and click twice.
 *
 * A model that can repeat itself yields `PlanDelta`s (text with its offset in the reply and the attempt it belongs to);
 * the guard turns them back into the reply's text, in order and once:
 * - a piece already seen (same offset, same text) is dropped;
 * - a piece ahead of a gap waits until the gap fills (at most `HEY_APPU_LIMITS.pendingChunks` wait);
 * - a new attempt passes on only the text beyond what already ran, once it agrees with that text. A new attempt that
 *   disagrees with lines that already ran is another plan: the guard says so (`diverged`) and the turn stops, so the
 *   planner looks at the screen again rather than running half of two plans.
 * Plain strings carry no position and pass straight through: the model may write the same line twice on purpose.
 */
import { HEY_APPU_LIMITS } from '@appubot/protocol';
import type { PlanDelta } from './contracts';

export class StreamGuard {
  /** what was passed on: the reply as the parser sees it */
  text = '';
  attempt = 0;
  repeats = 0;
  reordered = 0;
  restarts = 0;
  /** why the stream can't be trusted any more */
  diverged: string | null = null;
  private got = '';
  private pending = new Map<number, string>();

  /** pieces still waiting for a gap that never filled */
  get missing(): number { return this.pending.size; }

  /** the new text to pass on ('' when the piece adds nothing yet) */
  feed(chunk: string | PlanDelta): string {
    if (this.diverged !== null) return '';
    if (typeof chunk === 'string') {
      this.got += chunk;
      return this.emit();
    }
    if (chunk.attempt < this.attempt) { this.repeats++; return ''; }
    if (chunk.attempt > this.attempt) {
      this.attempt = chunk.attempt;
      this.restarts++;
      this.got = '';
      this.pending.clear();
    }
    const { offset: o, text: s } = chunk;
    if (o < 0 || !Number.isInteger(o)) return this.stop('a piece with a bad offset');
    const end = o + s.length;
    const have = this.got.length;
    if (end <= have) {
      if (this.got.slice(o, end) !== s) return this.stop('the same part of the reply arrived with different text');
      this.repeats++;
      return '';
    }
    if (o > have) {
      const waiting = this.pending.get(o);
      if (waiting !== undefined) {
        if (waiting !== s) return this.stop('the same part of the reply arrived with different text');
        this.repeats++;
        return '';
      }
      if (this.pending.size >= HEY_APPU_LIMITS.pendingChunks) return this.stop('too many pieces out of order');
      this.pending.set(o, s);
      this.reordered++;
      return '';
    }
    if (this.got.slice(o) !== s.slice(0, have - o)) return this.stop('the same part of the reply arrived with different text');
    this.got += s.slice(have - o);
    this.drain();
    return this.emit();
  }

  private drain(): void {
    while (this.pending.size && this.diverged === null) {
      const have = this.got.length;
      const ready = [...this.pending.keys()].filter((o) => o <= have).sort((a, b) => a - b);
      if (!ready.length) return;
      for (const o of ready) {
        const s = this.pending.get(o)!;
        this.pending.delete(o);
        const now = this.got.length;
        if (o + s.length <= now) {
          if (this.got.slice(o, o + s.length) !== s) { this.stop('the same part of the reply arrived with different text'); return; }
          continue;
        }
        if (this.got.slice(o) !== s.slice(0, now - o)) { this.stop('the same part of the reply arrived with different text'); return; }
        this.got += s.slice(now - o);
      }
    }
  }

  /** the part of this attempt beyond what already ran, once it agrees with everything that ran */
  private emit(): string {
    if (this.diverged !== null) return '';
    const n = this.text.length;
    if (this.got.length <= n) {
      if (this.text.slice(0, this.got.length) !== this.got) return this.stop('the model started its reply over with different lines');
      return '';
    }
    if (this.got.slice(0, n) !== this.text) return this.stop('the model started its reply over with different lines');
    const fresh = this.got.slice(n);
    this.text = this.got;
    return fresh;
  }

  private stop(why: string): string {
    this.diverged = why;
    this.pending.clear();
    return '';
  }
}

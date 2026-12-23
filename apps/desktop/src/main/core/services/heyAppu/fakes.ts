/**
 * Stand-ins for Hey Appu's parts, for tests and the bench: a scripted planner, a fast check with set answers, a frame
 * store that frames can be pushed into, an element store, and a small parser for the lines tests write. The real
 * modules replace them one by one as they land; tests of the loop and the session keep using these.
 */
import type { HeyAppuAnswer, HeyAppuElementTable, HeyAppuLine, HeyAppuPlanRequest, HeyAppuQuestionName, HeyAppuRect } from '@appubot/protocol';
import {
  PlannerError,
  type Clock, type CreateLineParser, type Decider, type DecisionInput, type ElementStore, type Frame, type FrameStore, type ParsedLine,
  type PlanDelta, type PlannerErrorCode, type PlannerModel,
} from './contracts';

export class FakeClock implements Clock {
  constructor(public t = 1_000_000) {}
  now(): number { return this.t; }
  /** a sleep that moves this clock instead of waiting */
  sleep = async (ms: number): Promise<void> => { this.t += Math.max(0, ms); await Promise.resolve(); };
}

/* ---------- lines ---------- */

const quoted = (s: string): string => s.replace(/\\n/g, '\n');

/** A small grammar for the lines tests write (the real one is grammar.ts). */
export const fakeParser: CreateLineParser = (o) => {
  let buffer = '';
  let index = 0;
  const prose: string[] = [];
  const inFrame = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < o.width && y < o.height;
  const one = (text: string): ParsedLine[] => {
    const s = text.trim();
    if (!s) return [];
    const i = index++;
    let m: RegExpMatchArray | null;
    let line: HeyAppuLine | undefined;
    if ((m = s.match(/^click (-?\d+) (-?\d+)$/))) {
      const [x, y] = [Number(m[1]), Number(m[2])];
      if (!inFrame(x, y)) return [{ ok: false, rejected: { raw: s, reason: `${x} ${y} is outside the ${o.width}x${o.height} screenshot`, index: i } }];
      line = { verb: 'click', x, y, button: 'left', count: 1 };
    } else if ((m = s.match(/^press #(\d+)$/))) {
      if (!o.table?.rows.some((r) => r.n === Number(m![1]))) return [{ ok: false, rejected: { raw: s, reason: `there is no #${m[1]} in this turn's list`, index: i } }];
      line = { verb: 'elPress', el: Number(m[1]) };
    } else if ((m = s.match(/^type #(\d+) "(.*)"$/))) line = { verb: 'elType', el: Number(m[1]), text: quoted(m[2]!) };
    else if ((m = s.match(/^type "(.*)"$/))) line = { verb: 'type', text: quoted(m[1]!) };
    else if ((m = s.match(/^press ([a-z0-9+]+)$/))) line = { verb: 'press', keys: m[1]!.split('+') };
    else if ((m = s.match(/^scroll (\d+) (\d+) (-?\d+) (-?\d+)$/))) line = { verb: 'scroll', x: Number(m[1]), y: Number(m[2]), dx: Number(m[3]), dy: Number(m[4]) };
    else if ((m = s.match(/^open "(.*)"$/))) line = { verb: 'open', target: m[1]! };
    else if ((m = s.match(/^point (\d+) (\d+)(?: "(.*)")?$/))) line = { verb: 'point', x: Number(m[1]), y: Number(m[2]), ...(m[3] ? { label: m[3] } : {}) };
    else if ((m = s.match(/^say "(.*)"$/))) line = { verb: 'say', text: m[1]! };
    else if ((m = s.match(/^done(?: "(.*)")?$/))) line = { verb: 'done', text: m[1] ?? '' };
    else if ((m = s.match(/^note "(.*)"$/))) line = { verb: 'note', text: m[1]! };
    else if ((m = s.match(/^task add "(.*)"$/))) line = { verb: 'task', op: 'add', text: m[1]! };
    else if ((m = s.match(/^task (activate|done) (\d+)$/))) line = { verb: 'task', op: m[1] as 'activate' | 'done', id: Number(m[2]) };
    else if ((m = s.match(/^inspect (\d+) (\d+) (\d+) (\d+)$/))) line = { verb: 'inspect', rect: { x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) } };
    else if ((m = s.match(/^wait (\d+)$/))) line = { verb: 'wait', ms: Number(m[1]) };
    else if ((m = s.match(/^handoff "(.*)"$/))) line = { verb: 'handoff', text: m[1]! };
    if (!line) { index--; prose.push(s); return []; }
    return [{ ok: true, line, raw: s, index: i }];
  };
  return {
    feed(chunk) {
      buffer += chunk;
      const out: ParsedLine[] = [];
      for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) { out.push(...one(buffer.slice(0, at))); buffer = buffer.slice(at + 1); }
      return out;
    },
    flush() { const rest = buffer; buffer = ''; return one(rest); },
    get prose() { return prose; },
  };
};

/* ---------- the model ---------- */

/** One turn's reply: text (streamed a line at a time), pieces as they arrive, or a failure. */
export type ScriptedReply = string | { chunks: Array<string | PlanDelta> } | { fail: PlannerErrorCode | 'crash' } | { hang: true };

export class ScriptedPlanner implements PlannerModel {
  readonly requests: HeyAppuPlanRequest[] = [];
  /** pieces handed out so far, over all turns */
  yielded = 0;
  warmed = 0;
  closed = false;
  constructor(private readonly replies: ScriptedReply[], readonly id = 'scripted', readonly label = 'Scripted', readonly company = 'Test', readonly space: 'pixels' | 'grid1000' = 'pixels') {}

  async warm(): Promise<void> { this.warmed++; }
  close(): void { this.closed = true; }

  async *plan(request: HeyAppuPlanRequest, signal: AbortSignal): AsyncIterable<string | PlanDelta> {
    this.requests.push(request);
    const reply = this.replies.shift() ?? 'done\n';
    if (typeof reply === 'object' && 'fail' in reply) {
      if (reply.fail === 'crash') throw new Error('socket hang up');
      throw new PlannerError(reply.fail, `planner said ${reply.fail}`);
    }
    if (typeof reply === 'object' && 'hang' in reply) {
      await new Promise<void>((done) => signal.addEventListener('abort', () => done(), { once: true }));
      return;
    }
    const pieces = typeof reply === 'string' ? reply.split(/(?<=\n)/) : reply.chunks;
    for (const piece of pieces) {
      if (signal.aborted) return;
      await new Promise((done) => setTimeout(done, 0));
      this.yielded++;
      yield piece;
    }
  }

  /** the text of the turn the model was given, by its index */
  text(i: number): string { return this.requests[i]?.text ?? ''; }
}

/* ---------- the fast check ---------- */

export class FakeDecider implements Decider {
  readonly name = 'fake';
  readonly asked: Array<{ name: HeyAppuQuestionName; input: DecisionInput }> = [];
  /** probability per question, in order of asking (the last one repeats); undefined answers nothing */
  constructor(public answers: Partial<Record<HeyAppuQuestionName, Array<number | undefined>>> = {}) {}

  async decide(questions: readonly { name: HeyAppuQuestionName }[], input: DecisionInput): Promise<HeyAppuAnswer[]> {
    const out: HeyAppuAnswer[] = [];
    for (const q of questions) {
      this.asked.push({ name: q.name, input });
      const list = this.answers[q.name];
      const p = list && list.length > 1 ? list.shift() : list?.[0];
      if (p !== undefined) out.push({ name: q.name, probability: p, backend: 'fake' });
    }
    return out;
  }

  count(name: HeyAppuQuestionName): number { return this.asked.filter((a) => a.name === name).length; }
}

/* ---------- the screen ---------- */

export const frameOf = (seq: number, capturedAt: number, changedRect?: HeyAppuRect, windows = 1): Frame => ({
  meta: { seq, width: 1280, height: 800, capturedAt, displayId: 1, origin: { x: 0, y: 0 }, scale: 1, windows, ...(changedRect ? { changedRect } : {}) },
  jpeg: new Uint8Array([0xff, 0xd8, seq & 0xff, 0xff, 0xd9]),
});

export class FakeFrames implements FrameStore {
  readonly frames: Frame[] = [];
  heldNow?: { reason: 'focus-unknown'; since: number };
  constructor(private readonly clock: Clock) { this.push(frameOf(1, clock.now() - 10)); }

  push(frame: Frame): void { this.frames.push(frame); }
  /** a new frame now: changed (a 300x200 area) or a heartbeat */
  next(changed: boolean | HeyAppuRect = true, windows = 1): Frame {
    const last = this.latest();
    const rect = changed === true ? { x: 100, y: 100, w: 300, h: 200 } : changed || undefined;
    const f = frameOf((last?.meta.seq ?? 0) + 1, Math.max(this.clock.now(), (last?.meta.capturedAt ?? 0) + 1), rect, windows);
    this.push(f);
    return f;
  }
  latest(): Frame | undefined { return this.frames.at(-1); }
  async after(at: number): Promise<Frame | undefined> { return this.frames.find((f) => f.meta.capturedAt > at); }
  staleTarget(): boolean { return false; }
  held(): { reason: 'focus-unknown'; since: number } | undefined { return this.heldNow; }
  async crop(): Promise<{ mime: 'image/jpeg'; data: string }> { return { mime: 'image/jpeg', data: 'Y3JvcA==' }; }
}

export const TABLE: HeyAppuElementTable = {
  id: 't1', frameSeq: 1, app: { pid: 42, name: 'Safari', bundleId: 'com.apple.Safari' },
  rows: [
    { n: 1, role: 'button', title: 'Back', enabled: true, layer: 'window', x: 12, y: 40, w: 28, h: 28 },
    { n: 3, role: 'searchfield', label: 'Search', enabled: true, layer: 'window', x: 400, y: 40, w: 480, h: 30 },
    { n: 4, role: 'button', title: 'Send', enabled: true, layer: 'window', x: 1180, y: 40, w: 72, h: 28 },
  ],
};

export class FakeElements implements ElementStore {
  constructor(public table: HeyAppuElementTable | undefined = TABLE) {}
  push(table: HeyAppuElementTable): void { this.table = table; }
  async forFrame(): Promise<HeyAppuElementTable | undefined> { return this.table; }
  row(tableId: string, n: number) { return this.table?.id === tableId ? this.table.rows.find((r) => r.n === n) : undefined; }
  render(table: HeyAppuElementTable): string {
    return table.rows.map((r) => `#${r.n} ${r.role} "${r.title ?? r.label ?? ''}" @ ${r.x + Math.round(r.w / 2)},${r.y + Math.round(r.h / 2)}`).join('\n');
  }
}

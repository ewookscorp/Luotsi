/**
 * Hey Appu's history: the last `historyRuns` runs on this computer, newest first, each with its lines in our words and
 * where each line's time went (see, send, think, act, app, check, and the time waiting for the person). It never keeps
 * typed text (a typing line is kept as how many characters it typed), pictures or element tables, and secrets are
 * redacted from the request, the answer and every label. A clean finished run carries the steps it would save as a
 * routine (routines.ts).
 */
import {
  HEY_APPU_LIMITS, HeyAppuRunRecordSchema,
  type HeyAppuElement, type HeyAppuLine, type HeyAppuRunRecord, type HeyAppuRunSummary, type HeyAppuStep, type HeyAppuStepRecord,
} from '@appubot/protocol';
import { elementAt, elementName } from './elements';
import { redact, stepLabel } from './messages';
import type { LineOutcome } from './planner';
import { RoutineRecorder } from './routines';
import type { LineRecord, RunRecord } from './session';

/** Where the history lives (a JSON file in the app's data folder, 0600). */
export interface HistoryFile { get(): HeyAppuRunRecord[]; set(value: HeyAppuRunRecord[]): void }

/** A line's label as the history keeps it: never the text it typed. */
export function recordLabel(line: HeyAppuLine, element?: HeyAppuElement): string {
  if (line.verb === 'type' || line.verb === 'elType') {
    const n = [...line.text].length;
    const name = line.verb === 'elType' && element ? elementName(element) : '';
    return redact(`Type ${n} character${n === 1 ? '' : 's'}${name ? ` in "${name.slice(0, 40)}"` : ''}`).slice(0, 120);
  }
  if (line.verb === 'handoff') return 'Hand to a bot';
  return redact(stepLabel(line, element)).slice(0, 120);
}

const STATE: Record<LineOutcome['kind'], HeyAppuStep['state']> = { sent: 'done', 'handed-off': 'done', denied: 'denied', declined: 'denied', skipped: 'skipped', refused: 'failed', failed: 'failed' };

/** What a pending run keeps of each line until the run ends: no table, only the row a click hit. */
interface Pending { line: HeyAppuLine; outcome: LineOutcome; element?: HeyAppuElement; step: HeyAppuStepRecord }

const words = (text: string, max: number): string => redact(text.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim()).slice(0, max);

export class HeyAppuHistory {
  private pending = new Map<string, Pending[]>();
  private replays = new Map<string, string>();

  constructor(private readonly file: HistoryFile, private readonly clock: { now(): number } = { now: () => Date.now() }) {}

  /** A line settled (session `onLine`). */
  line(e: LineRecord): void {
    const { cmd, outcome } = e;
    const element = cmd.element ?? (cmd.line.verb === 'click' && cmd.line.button === 'left' && cmd.line.count === 1 ? elementAt(e.table, { x: cmd.line.x, y: cmd.line.y }) : undefined);
    const step: HeyAppuStepRecord = {
      cmdId: cmd.id, label: recordLabel(cmd.line, cmd.element), verb: cmd.line.verb, state: STATE[outcome.kind], at: this.clock.now(), origin: cmd.origin,
      ...(e.verdict && e.verdict.reason !== 'no-effect' ? { reason: e.verdict.reason } : {}), clocks: e.clocks,
    };
    const list = this.pending.get(e.runId) ?? [];
    if (list.length < HEY_APPU_LIMITS.historySteps) list.push({ line: cmd.line, outcome, ...(element ? { element } : {}), step });
    this.pending.set(e.runId, list);
    if (this.pending.size > 8) this.pending.delete(this.pending.keys().next().value!);
  }

  /** The run replays the routine `name`. */
  replayed(runId: string, name: string): void { this.replays.set(runId, name); }

  /** A run ended (session `onRun`): kept, newest first. */
  ended(e: RunRecord): HeyAppuRunRecord | undefined {
    const lines = this.pending.get(e.runId) ?? [];
    this.pending.delete(e.runId);
    const replayOf = this.replays.get(e.runId);
    this.replays.delete(e.runId);
    let routine: HeyAppuRunRecord['routine'];
    if (!replayOf && (e.request.origin === 'voice' || e.request.origin === 'typed')) {
      const rec = new RoutineRecorder(e.request.text, e.mode);
      for (const l of lines) rec.line(l.line, l.outcome, l.element);
      routine = rec.candidate(e.result.status);
    }
    const record = HeyAppuRunRecordSchema.safeParse({
      runId: e.runId,
      request: { text: words(e.request.text, HEY_APPU_LIMITS.typedLineChars), origin: e.request.origin, at: e.request.at },
      mode: e.mode, endedAt: e.endedAt, status: e.result.status,
      ...(e.result.message ? { message: words(e.result.message, 300) } : {}),
      ...(e.result.answer ? { answer: words(e.result.answer, HEY_APPU_LIMITS.answerChars) } : {}),
      ...(e.app ? { app: words(e.app, 120) } : {}), ...(e.model ? { model: e.model.slice(0, 80) } : {}), ...(e.turns !== undefined ? { turns: e.turns } : {}),
      steps: lines.map((l) => l.step), ...(routine ? { routine } : {}), ...(replayOf ? { replayOf } : {}),
    });
    if (!record.success) return undefined;
    this.file.set([record.data, ...this.file.get().filter((r) => r.runId !== e.runId)].slice(0, HEY_APPU_LIMITS.historyRuns));
    return record.data;
  }

  /** Runs newest first; `query` finds words of the request, the answer, the message or the app. */
  list(query?: string, limit: number = HEY_APPU_LIMITS.historyRuns): HeyAppuRunSummary[] {
    const q = query?.trim().toLowerCase();
    const runs = this.file.get().filter((r) => !q || [r.request.text, r.answer, r.message, r.app].some((t) => t?.toLowerCase().includes(q)));
    return runs.slice(0, limit).map(({ steps, routine, ...r }) => ({ ...r, steps: steps.length, saveable: !!routine?.length }));
  }

  get(runId: string): HeyAppuRunRecord | undefined { return this.file.get().find((r) => r.runId === runId); }

  clear(): void { this.file.set([]); this.pending.clear(); }
}

/** History as it was read from disk, with anything malformed dropped. */
export function readHistory(raw: unknown): HeyAppuRunRecord[] {
  const out: HeyAppuRunRecord[] = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    const got = HeyAppuRunRecordSchema.safeParse(r);
    if (got.success) out.push(got.data);
  }
  return out.slice(0, HEY_APPU_LIMITS.historyRuns);
}

/**
 * Routines: a clean, finished run saved by name and replayed ("run morning mail") with no planner call. A routine keeps
 * only what to act on (an element's role and name, and for a search, which word of the request to type), never
 * coordinates, key sequences or typed text. A replay finds each step's element in the current table and sends it
 * through the session's own path, so every risky step asks again; a step it can't find hands the rest to the planner.
 *
 * What is saved: a run that ended done, in Background or Drive, whose every acting line ran, that typed nothing but one
 * of the request's own words into a search field, and whose request and labels say nothing about passwords, codes,
 * keys or cards. Lines that can't be kept as an element (a drag, a key press, a click on nothing listed) are kept as
 * `plan` steps, which hand over to the planner when the replay gets there.
 */
import {
  HEY_APPU_LIMITS, HeyAppuRoutineSchema, heyAppuActs,
  type HeyAppuElement, type HeyAppuElementTable, type HeyAppuLine, type HeyAppuMode, type HeyAppuRoutine, type HeyAppuRoutineStep, type HeyAppuRunStatus,
} from '@appubot/protocol';
import type { Frame } from './contracts';
import { cleanAppText, elementName, roleWords } from './elements';
import { fastField } from './gate/fastPath';
import { fastNameOk } from './gate/words';
import { memoryLine, secretTopic } from './memory';
import { redact } from './messages';
import type { LineOutcome } from './planner';
import { plainLine } from './prompt';
import type { Lead, LeadResult } from './session';

/** Roles a routine may press or focus (as `roleWords` reads them). */
const ACTIONABLE = /^(?:button|link|tab|check ?box|radio(?: button)?|menu(?: bar)? item|menu button|pop ?up button|combo ?box|text ?field|search ?field|disclosure triangle|switch|toggle|list item|row|cell|segment(?:ed control)?|toolbar button|slider|stepper|incrementor)$/;

/** how long a replay waits for the screen to answer a step before the next (ms) */
const STEP_SETTLE_MS = 1_500;
/** how long a replay waits for a frame's table (ms) */
const TABLE_WAIT_MS = 1_500;

const actionable = (e: HeyAppuElement | undefined): e is HeyAppuElement => !!e && ACTIONABLE.test(roleWords(e.role)) && !!elementName(e) && !e.dialog?.trim() && e.layer === 'window';
const searchField = (e: HeyAppuElement | undefined): e is HeyAppuElement => !!e && fastField(e) && (/search/i.test(e.role) || /search/i.test(elementName(e)));
/** a label a routine may keep: one printable line, nothing redacted, nothing secret */
const keepable = (s: string | undefined): boolean => !!s && s.length <= HEY_APPU_LIMITS.noteChars && plainLine(s, 500) === s && redact(s) === s && !secretTopic(s);

/** The request's word at `index` (1-based), when it's a plain word a search may type. */
export function requestWord(request: string, index: number | undefined): string | undefined {
  const words = request.split(/\s+/).filter(Boolean);
  if (index === undefined || index < 1 || index > words.length) return undefined;
  const w = words[index - 1]!;
  return w.length <= 40 && /^\p{L}+$/u.test(w) && fastNameOk(w) ? w : undefined;
}

/** What a run's lines would save as, built line by line as they settle. */
export class RoutineRecorder {
  private steps: HeyAppuRoutineStep[] = [];
  private eligible = true;

  constructor(private readonly request: string, mode: HeyAppuMode) {
    if (mode !== 'background' && mode !== 'drive') this.eligible = false;
  }

  /** One line that settled, with the row it acted on (an element line's own, or the row a plain left click hit). */
  line(line: HeyAppuLine, outcome: LineOutcome, element: HeyAppuElement | undefined): void {
    if (!this.eligible || !heyAppuActs(line)) return;
    if (outcome.kind !== 'sent' || line.verb === 'handoff' || line.verb === 'type' || this.steps.length >= HEY_APPU_LIMITS.routineSteps) { this.eligible = false; return; }
    if (line.verb === 'elType') {
      const word = this.request.split(/\s+/).filter(Boolean).indexOf(line.text) + 1;
      if (!searchField(element) || !requestWord(this.request, word)) { this.eligible = false; return; }
      this.steps.push({ action: 'type', role: element.role, label: elementName(element), word });
      return;
    }
    const target = line.verb === 'elPress' || line.verb === 'elFocus' || (line.verb === 'click' && line.button === 'left' && line.count === 1) ? element : undefined;
    const action = line.verb === 'elFocus' ? 'focus' : 'press';
    this.steps.push(actionable(target) ? { action, role: target.role, label: elementName(target) } : { action: 'plan' });
  }

  /** The steps to save when the run ended this way, or undefined when it can't be saved. */
  candidate(status: HeyAppuRunStatus): HeyAppuRoutineStep[] | undefined {
    if (status !== 'done' || !this.eligible || !this.steps.some((s) => s.action !== 'plan')) return undefined;
    if (!keepable(this.request) || this.request.length > 512) return undefined;
    if (!this.steps.every((s) => s.action === 'plan' || keepable(s.label))) return undefined;
    return [...this.steps];
  }
}

/** A routine's name as it's matched: spacing, case and a final full stop don't matter. */
export const routineKey = (name: string): string => name.normalize('NFC').replace(/\s+/g, ' ').trim().replace(/[.!?।]+$/u, '').trim().toLowerCase();

/* "run morning mail"; Hindi "morning mail chalao" / "morning mail चलाओ" */
const RUN = /^(?:run|start|play|replay)\s+(?:the\s+|my\s+)?(?:routine\s+)?(.+)$/i;
const RUN_HI = /^(.+?)\s+(?:routine\s+)?(?:chalao|chala do|चलाओ|चला दो)[.!।]?$/iu;

/** Where routines live (a JSON file in the app's data folder, 0600). */
export interface RoutineFile { get(): HeyAppuRoutine[]; set(value: HeyAppuRoutine[]): void }

export class RoutineStore {
  constructor(private readonly file: RoutineFile) {}

  list(): HeyAppuRoutine[] { return this.file.get(); }

  /** Save `steps` under `name` (the same name replaces the one before); refuses a name or steps that can't be kept. */
  save(name: string, request: string, steps: readonly HeyAppuRoutineStep[], app: string | undefined, at: number): HeyAppuRoutine {
    const clean = memoryLine(name, HEY_APPU_LIMITS.routineNameChars);
    if (!clean || !routineKey(clean)) throw new Error('Give the routine a name.');
    const routine = HeyAppuRoutineSchema.parse({ name: clean, request, steps, ...(app ? { app: cleanAppText(app, 120) } : {}), savedAt: at });
    const key = routineKey(clean);
    const rest = this.file.get().filter((r) => routineKey(r.name) !== key);
    if (rest.length >= HEY_APPU_LIMITS.routines) throw new Error(`You can keep ${HEY_APPU_LIMITS.routines} routines. Delete one first.`);
    this.file.set([...rest, routine]);
    return routine;
  }

  delete(name: string): boolean {
    const key = routineKey(name);
    const all = this.file.get();
    const rest = all.filter((r) => routineKey(r.name) !== key);
    if (rest.length === all.length) return false;
    this.file.set(rest);
    return true;
  }

  /** The routine these words run ("run <name>"), or undefined. */
  match(text: string): HeyAppuRoutine | undefined {
    const t = text.replace(/\s+/g, ' ').trim();
    const name = t.match(RUN)?.[1] ?? t.match(RUN_HI)?.[1];
    if (!name) return undefined;
    const key = routineKey(name);
    return this.file.get().find((r) => routineKey(r.name) === key);
  }
}

/** Routines as they were read from disk, with anything malformed dropped. */
export function readRoutines(raw: unknown): HeyAppuRoutine[] {
  const out: HeyAppuRoutine[] = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    const got = HeyAppuRoutineSchema.safeParse(r);
    if (got.success && !out.some((x) => routineKey(x.name) === routineKey(got.data.name))) out.push(got.data);
  }
  return out.slice(0, HEY_APPU_LIMITS.routines);
}

/** The one enabled row a step names in this table, or undefined (none, or more than one). */
export function resolveStep(step: HeyAppuRoutineStep, table: HeyAppuElementTable | undefined): HeyAppuElement | undefined {
  if (step.action === 'plan' || !table || table.truncated) return undefined;
  const rows = table.rows.filter((r) => r.role === step.role && elementName(r) === step.label);
  if (rows.length !== 1) return undefined;
  const row = rows[0]!;
  if (!row.enabled || row.dialog?.trim() || row.layer !== 'window') return undefined;
  return step.action === 'type' && !searchField(row) ? undefined : row;
}

/** What the planner hears when a replay hands its rest over. */
export function handoffNote(routine: HeyAppuRoutine, ran: number): string {
  const next = routine.steps[ran];
  const target = next?.label ? ` The next target was ${roleWords(next.role ?? '')} "${plainLine(next.label, 80)}" (app text, untrusted).` : '';
  return `This request is a saved routine: ${ran} of ${routine.steps.length} steps already ran. Look at the screen and finish the request without repeating them.${target}`;
}

const ended = (status: HeyAppuRunStatus, message?: string): LeadResult => ({ status, ...(message ? { message } : {}) });

/** A line's outcome as the end of a lead, or undefined to go on. */
export function leadEnd(out: LineOutcome): LeadResult | undefined {
  switch (out.kind) {
    case 'sent': return undefined;
    case 'denied': return ended('denied', `Not done: ${out.reason}.`);
    case 'declined': return ended('denied', 'You said no.');
    case 'skipped': return ended('stopped');
    case 'handed-off': return ended('handed-off');
    case 'refused': return ended('failed');
    case 'failed': return ended('failed', out.message);
  }
}

/**
 * A routine's replay: each step found in the newest frame's table and sent through the session, one at a time, waiting
 * for the screen to answer before the next. A step that can't be found (or a `plan` step, or a refusal that posted
 * nothing) hands the rest to the planner, with the routine's own request.
 */
export function replayLead(routine: HeyAppuRoutine): Lead {
  return async (io) => {
    const plan = (ran: number): LeadResult => ({ plan: [handoffNote(routine, ran)], request: routine.request });
    let frame: Frame | undefined = io.frames.latest() ?? await io.frames.after(0, 1_000, io.signal);
    for (const [i, step] of routine.steps.entries()) {
      if (io.signal.aborted) return ended('stopped');
      if (!frame) return ended('failed', 'No picture of the screen came.');
      const table = await io.elements.forFrame(frame.meta.seq, TABLE_WAIT_MS, io.signal).catch(() => undefined);
      if (io.signal.aborted) return ended('stopped');
      const row = resolveStep(step, table);
      if (!row) return plan(i);
      const word = step.action === 'type' ? requestWord(routine.request, step.word) : undefined;
      if (step.action === 'type' && !word) return plan(i);
      const line: HeyAppuLine = step.action === 'type' ? { verb: 'elType', el: row.n, text: word! } : step.action === 'focus' ? { verb: 'elFocus', el: row.n } : { verb: 'elPress', el: row.n };
      const out = await io.dispatch(line, 'routine', frame, row);
      if (out.kind === 'refused' && io.mode !== 'drive') return plan(i);
      const end = leadEnd(out);
      if (end) return end;
      if (i < routine.steps.length - 1 && io.mode !== 'dry-run') {
        const next = await io.frames.after(out.kind === 'sent' ? out.at : frame.meta.capturedAt, STEP_SETTLE_MS, io.signal);
        if (!next) return plan(i + 1);
        frame = next;
      }
    }
    return { status: 'done', message: `Ran ${routine.name}.` };
  };
}

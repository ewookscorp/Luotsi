/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
/**
 * Hey Appu for agents outside the app (MCP clients on this computer, through the API's MCP key: outsideRoutes.ts and
 * packages/mcp-bridge heyAppuTools.ts). An agent can look at the screen, start a task, follow its own tasks, send
 * action lines, ask a fast check, stop, and pick the mode for the next run. Everything it does goes through the same
 * session as the person's requests: the same gate, confirm pill, modes and Settings.
 *
 * - **Its own tasks only.** Each MCP connection is a caller (`sid`); a task's status is told only to the caller that
 *   started it. A task id from another caller, or from before the app restarted, is unknown, never someone else's.
 * - **One controller.** Starting, acting, stopping and picking the mode take control; while one caller has it, another
 *   is refused (told to try again later) until the first lets go or has been idle `CONTROL_IDLE_MS` with nothing
 *   running. Looking and reading never need it.
 * - **Models stay the person's.** A caller may name a planner only when it is the one picked in Settings › Hey Appu,
 *   Luotsi AI (already the fallback), or a model server on this computer: the screen never goes anywhere the person
 *   didn't set up. Companies still need the person's yes, as for every run.
 * - **The screen goes out only with a yes.** Showing it to an outside agent asks once, like any company.
 */
import {
  APPUBOT_AI_PROVIDER_ID, HEY_APPU_LIMITS, HeyAppuQuestionName,
  type HeyAppuMode, type HeyAppuModelPick, type HeyAppuPlatform, type HeyAppuRunRecord, type HeyAppuState,
} from '@appubot/protocol';
import type { CreateLineParser, Decider, ElementStore, ModelResolver } from './contracts';
import type { LineOutcome } from './planner';
import type { HeyAppuSession, Lead, Observed } from './session';

/** The company an outside agent's screen goes to, as the person agrees to it. */
export const OUTSIDE_COMPANY = 'Outside agents';
/** control lapses after this long without a call from its caller, while nothing of its own runs (ms) */
export const CONTROL_IDLE_MS = 60_000;
/** callers remembered (a caller's tasks go with it) */
const CALLERS = 16;
/** tasks remembered per caller */
const TASKS = 50;
/** an `act` waits this long for its lines (ms) */
const ACT_WAIT_MS = 120_000;
/** lines in one `act` */
export const ACT_LINES = 20;

export class OutsideError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409 | 503, message: string) { super(message); }
}

export interface OutsideDeps {
  /** the running session, or why there isn't one ("Hey Appu is off") */
  session(): HeyAppuSession;
  platform: HeyAppuPlatform;
  createParser: CreateLineParser;
  elements?: ElementStore;
  /** a run's record once it ended */
  record(runId: string): HeyAppuRunRecord | undefined;
  /** resolves when that run ends (undefined on timeout) */
  ended(runId: string, ms: number, signal?: AbortSignal): Promise<HeyAppuRunRecord | undefined>;
  /** the person's models, with this planner instead of their pick */
  models(planner?: HeyAppuModelPick): ModelResolver;
  /** the planner the person picked in Settings (absent: Automatic) */
  picked(): HeyAppuModelPick | undefined;
  /** whether a planner pick keeps the screen on this computer (a local model server) */
  local(pick: HeyAppuModelPick): Promise<boolean>;
  clock?: { now(): number };
}

export interface TaskView { id: string; request: string; state: 'queued' | 'running' | 'done' | 'ended'; status?: string; message?: string; answer?: string; steps?: number }
export interface ObserveView { jpeg?: string; frame?: { seq: number; width: number; height: number; capturedAt: number }; elements?: string; held?: string; status: string; mode: HeyAppuMode; tasks: TaskView[] }

interface Caller { tasks: string[]; requests: Map<string, string>; last: number }

const same = (a: HeyAppuModelPick, b: HeyAppuModelPick | undefined): boolean => !!b && a.providerId === b.providerId && (a.modelId ?? '') === (b.modelId ?? '');

export class HeyAppuOutside {
  private callers = new Map<string, Caller>();
  private controller?: string;
  private readonly now: () => number;

  constructor(private readonly deps: OutsideDeps) {
    this.now = () => (deps.clock ?? Date).now();
  }

  private caller(sid: string): Caller {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(sid)) throw new OutsideError(400, 'Send a session id (x-appubot-session).');
    let c = this.callers.get(sid);
    if (!c) {
      c = { tasks: [], requests: new Map(), last: this.now() };
      this.callers.set(sid, c);
      if (this.callers.size > CALLERS) {
        const oldest = [...this.callers.entries()].filter(([id]) => id !== this.controller && id !== sid).sort((a, b) => a[1].last - b[1].last)[0];
        if (oldest) this.callers.delete(oldest[0]);
      }
    }
    c.last = this.now();
    return c;
  }

  /** a task of the caller's hasn't ended (queued or running: no record yet) */
  private running(c: Caller): boolean {
    return c.tasks.some((id) => !this.deps.record(id));
  }

  /** Control for `sid`: its own already, free, or lapsed. */
  private claim(sid: string): void {
    const c = this.caller(sid);
    if (this.controller && this.controller !== sid) {
      const holder = this.callers.get(this.controller);
      const lapsed = !holder || (this.now() - holder.last >= CONTROL_IDLE_MS && !this.running(holder));
      if (!lapsed) throw new OutsideError(409, 'Another agent is using Hey Appu. Try again in a minute.');
    }
    this.controller = sid;
    c.last = this.now();
  }

  /** `sid` lets go of control (its MCP connection closed). */
  release(sid: string): void { if (this.controller === sid) this.controller = undefined; }

  /** The screen as Hey Appu sees it now: the frame, its element table, the status and the caller's tasks. */
  async observe(sid: string, signal: AbortSignal): Promise<ObserveView> {
    this.caller(sid);
    const session = this.deps.session();
    if (!(await session.allowScreen(OUTSIDE_COMPANY, signal))) throw new OutsideError(403, 'The person said no to showing the screen to outside agents.');
    const seen: Observed = await session.observe(signal);
    const view: ObserveView = { status: seen.state.status, mode: seen.state.mode, tasks: this.tasks(sid) };
    if (seen.held) return { ...view, held: `The screen can't be shown now (${seen.held}): a password field may be on it.` };
    if (!seen.frame) return { ...view, held: 'No picture of the screen came. Try again.' };
    const { meta } = seen.frame;
    return {
      ...view,
      jpeg: Buffer.from(seen.frame.jpeg).toString('base64'),
      frame: { seq: meta.seq, width: meta.width, height: meta.height, capturedAt: meta.capturedAt },
      ...(seen.table && this.deps.elements ? { elements: this.deps.elements.render(seen.table) } : {}),
    };
  }

  /** Start a task: it runs now or waits behind the one running. */
  async runTask(sid: string, p: { text: string; mode?: HeyAppuMode; planner?: HeyAppuModelPick }): Promise<TaskView> {
    const session = this.deps.session();
    this.claim(sid);
    const c = this.caller(sid);
    let models: ModelResolver | undefined;
    if (p.planner) {
      const ok = same(p.planner, this.deps.picked()) || (p.planner.providerId === APPUBOT_AI_PROVIDER_ID && !p.planner.modelId) || await this.deps.local(p.planner);
      if (!ok) throw new OutsideError(403, 'That model isn\'t one the person set up for Hey Appu. Leave it out to use theirs, or name a model server on this computer.');
      models = this.deps.models(p.planner);
    }
    const text = p.text.slice(0, HEY_APPU_LIMITS.typedLineChars);
    const got = session.start(text, 'outside', undefined, { ...(p.mode ? { mode: p.mode } : {}), ...(models ? { models } : {}) });
    if (got.status === 'busy' || !got.runId) throw new OutsideError(409, 'Hey Appu has too much waiting. Try again when a task ends.');
    this.remember(c, got.runId, text);
    return { id: got.runId, request: text, state: got.status === 'queued' ? 'queued' : 'running' };
  }

  private remember(c: Caller, id: string, request: string): void {
    c.tasks.push(id);
    c.requests.set(id, request);
    while (c.tasks.length > TASKS) c.requests.delete(c.tasks.shift()!);
  }

  /** One of the caller's own tasks. */
  taskStatus(sid: string, id: string): TaskView {
    const c = this.caller(sid);
    if (!c.tasks.includes(id)) throw new OutsideError(404, 'Unknown task: this connection didn\'t start it.');
    return this.view(c, id, this.deps.session().get());
  }

  /** The caller's own tasks, newest last. */
  tasks(sid: string): TaskView[] {
    const c = this.caller(sid);
    let state: HeyAppuState | undefined;
    try { state = this.deps.session().get(); } catch { state = undefined; }
    return c.tasks.map((id) => this.view(c, id, state));
  }

  private view(c: Caller, id: string, state: HeyAppuState | undefined): TaskView {
    const request = c.requests.get(id) ?? '';
    const r = this.deps.record(id);
    if (r) return { id, request, state: r.status === 'done' || r.status === 'answered' ? 'done' : 'ended', status: r.status, ...(r.message ? { message: r.message } : {}), ...(r.answer ? { answer: r.answer } : {}), steps: r.steps.length };
    return { id, request, state: state?.runId === id ? 'running' : 'queued' };
  }

  /** Action lines (the planner's own words, in the newest frame's pixels and table), run in order; what became of each. */
  async act(sid: string, lines: readonly string[], signal: AbortSignal): Promise<{ id: string; results: string[]; status?: string; message?: string }> {
    if (!lines.length) throw new OutsideError(400, 'Send at least one line.');
    if (lines.length > ACT_LINES) throw new OutsideError(400, `Send at most ${ACT_LINES} lines at a time.`);
    const session = this.deps.session();
    this.claim(sid);
    const c = this.caller(sid);
    const results: string[] = [];
    const lead: Lead = async (io) => {
      const frame = io.frames.latest() ?? await io.frames.after(0, 1_000, io.signal);
      if (!frame) return { status: 'failed', message: 'No picture of the screen came.' };
      const table = await io.elements.forFrame(frame.meta.seq, 1_000, io.signal).catch(() => undefined);
      const parser = this.deps.createParser({ width: frame.meta.width, height: frame.meta.height, space: 'pixels', table, platform: this.deps.platform });
      for (const text of lines) {
        if (io.signal.aborted) { results.push('not run: stopped'); continue; }
        const parsed = [...parser.feed(`${text.replace(/[\r\n]+/g, ' ')}\n`), ...parser.flush()];
        const p = parsed[0];
        if (!p) { results.push('not run: not an action line'); continue; }
        if (!p.ok) { results.push(`not run: ${p.rejected.reason}`); continue; }
        const element = 'el' in p.line && table ? table.rows.find((r) => r.n === (p.line as { el: number }).el) : undefined;
        const out: LineOutcome = await io.dispatch(p.line, 'outside', frame, element);
        results.push(outcomeWords(out));
        if (out.kind !== 'sent') break;
      }
      return { status: 'done' };
    };
    const got = session.start(`Lines from an outside agent (${lines.length})`, 'outside', undefined, { lead });
    if (got.status === 'busy' || !got.runId) throw new OutsideError(409, 'Hey Appu has too much waiting. Try again when a task ends.');
    this.remember(c, got.runId, `${lines.length} line${lines.length === 1 ? '' : 's'}`);
    const end = await this.deps.ended(got.runId, ACT_WAIT_MS, signal);
    while (results.length < lines.length) results.push('not run');
    return { id: got.runId, results, ...(end ? { status: end.status, ...(end.message && end.status !== 'done' ? { message: end.message } : {}) } : {}) };
  }

  /** Fast checks on the screen now, with the person's fast-check model; nothing acts. */
  async decide(sid: string, p: { questions: { name: string; options?: string[] }[]; text: string }, signal: AbortSignal): Promise<{ name: string; probability?: number; choice?: string; score?: number }[]> {
    this.caller(sid);
    const session = this.deps.session();
    const questions = p.questions.map((q) => {
      const name = HeyAppuQuestionName.safeParse(q.name);
      if (!name.success) throw new OutsideError(400, `Ask one of: ${HeyAppuQuestionName.options.join(', ')}.`);
      return { name: name.data, ...(q.options?.length ? { options: q.options.slice(0, 40).map((o) => o.slice(0, 200)) } : {}) };
    });
    if (!questions.length || questions.length > 6) throw new OutsideError(400, 'Ask one to six questions.');
    const seen = await session.observe(signal);
    if (seen.held || !seen.frame) throw new OutsideError(409, 'The screen can\'t be checked now: a password field may be on it.');
    const choice = await this.deps.models().resolve();
    const decider: Decider = choice.decider;
    for (const p of choice.planners) p.close();
    const answers = await decider.decide(questions, { text: p.text.slice(0, 4_000), images: [{ mime: 'image/jpeg', data: Buffer.from(seen.frame.jpeg).toString('base64') }] }, signal);
    return answers.map((a) => ({ name: a.name, ...(a.probability !== undefined ? { probability: a.probability } : {}), ...(a.choice !== undefined ? { choice: a.choice } : {}), ...(a.score !== undefined ? { score: a.score } : {}) }));
  }

  /** Stop the running task and what waits behind it. */
  stop(sid: string): void {
    const session = this.deps.session();
    this.claim(sid);
    session.stop(true);
  }

  /** The mode for the next run (Drive only when Settings allows it). */
  setMode(sid: string, mode: HeyAppuMode): HeyAppuMode {
    const session = this.deps.session();
    this.claim(sid);
    return session.mode(mode).mode;
  }
}

/** A line's outcome in words, for the agent. */
export function outcomeWords(out: LineOutcome): string {
  switch (out.kind) {
    case 'sent': return 'ran';
    case 'denied': return `refused: ${out.reason}`;
    case 'declined': return 'refused: the person said no';
    case 'skipped': return 'not run: stopped';
    case 'refused': return `not run: ${out.refusal}`;
    case 'handed-off': return 'handed to a bot';
    case 'failed': return `failed: ${out.message}`;
  }
}

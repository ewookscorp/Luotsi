/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
/**
 * Hey Appu's fast lane on Luotsi AI (the cloud's `/v1/ai/heyappu`): planner turns streamed back as they are written,
 * and fast checks answered as JSON, both paid from the account's plan credit. It holds a short-lived token in memory
 * (fetched with the account's session, `cloudAccount.heyAppuToken`), fetches a new one before it expires or when the
 * lane refuses it, and opens the connection ahead of the first turn (`warm`: the island opened or the talk key went
 * down). Nothing here is written to disk, and no prompt, frame or reply is logged.
 */
import {
  HEY_APPU_TIMEOUTS, HeyAppuCheckResultSchema, HeyAppuCloudErrorSchema, HeyAppuPlanEventSchema, HeyAppuSseReader,
  type HeyAppuCheckRequest, type HeyAppuCheckResult, type HeyAppuCloudError, type HeyAppuCloudToken, type HeyAppuPlanRequest, type HeyAppuUsage,
} from '@appubot/protocol';
import { DecisionUnavailable, MalformedDecision, PlannerError, type PlannerErrorCode } from './contracts';

export interface CloudLaneDeps {
  /** a fresh token from the backend; null when signed out (no Luotsi AI here) */
  token(): Promise<HeyAppuCloudToken> | null;
  fetch?: typeof fetch;
  now?: () => number;
}

/** a token this close to expiring is replaced before it is used */
const TOKEN_MARGIN_MS = 60_000;
/** how long the lane may take to start answering a planner turn */
const PLAN_START_MS = 15_000;

/** the cloud's refusal as a planner error: what the fallback chain branches on */
export function plannerCode(code: HeyAppuCloudError['code']): PlannerErrorCode {
  switch (code) {
    case 'auth': return 'auth';
    case 'no-credit': case 'rate-limited': return 'limit';
    case 'unavailable': return 'unavailable';
    default: return 'refused';
  }
}

const linked = (signal: AbortSignal, ms: number): AbortSignal => AbortSignal.any([signal, AbortSignal.timeout(ms)]);
const aborted = (e: unknown): boolean => (e as Error)?.name === 'AbortError' || (e as Error)?.name === 'TimeoutError';

export class CloudLane {
  private held: HeyAppuCloudToken | null = null;
  private pending: Promise<HeyAppuCloudToken> | null = null;
  private lastUsage: HeyAppuUsage | undefined;
  private lastModel: string | undefined;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;

  constructor(private deps: CloudLaneDeps) {
    this.fetchFn = deps.fetch ?? ((input, init) => fetch(input, init));
    this.now = deps.now ?? Date.now;
  }

  /** the model Luotsi AI plans with when none is named, once a token said */
  get defaultModel(): string | undefined { return this.held?.model; }

  /** a token that isn't about to expire; `fresh` drops the one held (the lane refused it) */
  async token(fresh = false): Promise<HeyAppuCloudToken> {
    if (fresh) this.held = null;
    if (this.held && this.held.expiresAt - TOKEN_MARGIN_MS > this.now()) return this.held;
    this.pending ??= (async () => {
      try {
        const asked = this.deps.token();
        if (!asked) throw new PlannerError('auth', 'Sign in to Luotsi to use Luotsi AI.');
        const t = await asked;
        this.held = t;
        return t;
      } catch (e) {
        if (e instanceof PlannerError) throw e;
        throw new PlannerError('unavailable', `Luotsi AI couldn’t be reached: ${(e as Error).message}`);
      } finally { this.pending = null; }
    })();
    return this.pending;
  }

  /** the token and the connection, ready before the first turn */
  async warm(): Promise<void> {
    const t = await this.token();
    try { await this.fetchFn(`${t.baseUrl}/warm`, { method: 'POST', headers: { authorization: `Bearer ${t.token}` }, signal: AbortSignal.timeout(5_000) }); } catch { /* a warm-up that failed costs nothing */ }
  }

  /** POST to the lane with the token; one retry with a new token when the lane refuses it */
  private async post(path: string, body: unknown, signal: AbortSignal, accept: string): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const t = await this.token(attempt > 0);
      signal.throwIfAborted();
      const res = await this.fetchFn(`${t.baseUrl}${path}`, { method: 'POST', headers: { authorization: `Bearer ${t.token}`, 'content-type': 'application/json', accept }, body: JSON.stringify(body), signal });
      if (res.status === 401 && attempt === 0) { await res.body?.cancel().catch(() => undefined); continue; }
      return res;
    }
  }

  private async refusal(res: Response): Promise<HeyAppuCloudError> {
    const json: unknown = await res.json().catch(() => null);
    const p = HeyAppuCloudErrorSchema.safeParse(json);
    if (p.success) return p.data;
    return { type: 'error', code: res.status === 401 ? 'auth' : res.status === 429 ? 'rate-limited' : res.status >= 500 ? 'unavailable' : 'bad-request', message: `Luotsi AI answered ${res.status}.` };
  }

  /** the last planner turn's usage, once its stream ended */
  usage(): HeyAppuUsage | undefined { return this.lastUsage; }
  /** the model the last planner turn ran on, as the lane said */
  model(): string | undefined { return this.lastModel; }

  /**
   * One planner turn: the model's text as it is written, chunk by chunk, never buffered to a line. A refusal, an error
   * mid-stream or a stream that stops before its end is a `PlannerError`.
   */
  async *plan(request: HeyAppuPlanRequest, signal: AbortSignal): AsyncGenerator<string> {
    this.lastUsage = undefined; this.lastModel = undefined;
    const start = new AbortController();
    const timer = setTimeout(() => start.abort(), PLAN_START_MS);
    const both = AbortSignal.any([signal, start.signal]);
    let res: Response;
    try {
      res = await this.post('/plan', request, both, 'text/event-stream');
    } catch (e) {
      clearTimeout(timer);
      if (e instanceof PlannerError) throw e;
      if (signal.aborted) throw e;
      throw new PlannerError(aborted(e) ? 'timeout' : 'unavailable', aborted(e) ? 'Luotsi AI took too long to answer.' : `Luotsi AI couldn’t be reached: ${(e as Error).message}`);
    }
    clearTimeout(timer);
    if (!res.ok || !res.body) {
      const r = await this.refusal(res);
      throw new PlannerError(plannerCode(r.code), r.message);
    }
    const reader = new HeyAppuSseReader();
    const decoder = new TextDecoder();
    let ended = false;
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        for (const e of reader.feed(decoder.decode(chunk, { stream: true }))) {
          let parsed: ReturnType<typeof HeyAppuPlanEventSchema.safeParse>;
          try { parsed = HeyAppuPlanEventSchema.safeParse(JSON.parse(e.data)); } catch { continue; }
          if (!parsed.success) continue;
          const ev = parsed.data;
          if (ev.type === 'delta') { if (ev.text) yield ev.text; }
          else if (ev.type === 'done') { this.lastUsage = ev.usage; this.lastModel = ev.model; ended = true; }
          else throw new PlannerError(plannerCode(ev.code), ev.message);
        }
      }
    } catch (e) {
      if (e instanceof PlannerError || signal.aborted) throw e;
      throw new PlannerError('unavailable', `Luotsi AI’s answer was cut off: ${(e as Error).message}`);
    }
    if (!ended) throw new PlannerError('unavailable', 'Luotsi AI’s answer ended before it finished.');
  }

  /**
   * One fast check. No answer in time, or the lane unreachable or refusing, is `DecisionUnavailable` (the caller falls
   * back); a reply in a shape this app doesn't know is `MalformedDecision`. The answers are read again by the decider.
   */
  async check(request: HeyAppuCheckRequest, signal: AbortSignal, timeoutMs: number = HEY_APPU_TIMEOUTS.checkMs): Promise<HeyAppuCheckResult> {
    let res: Response;
    try {
      res = await this.post('/check', request, linked(signal, timeoutMs), 'application/json');
    } catch (e) {
      if (signal.aborted) throw e;
      throw new DecisionUnavailable(e instanceof PlannerError ? e.message : aborted(e) ? 'Luotsi AI took too long to answer.' : 'Luotsi AI couldn’t be reached.');
    }
    if (!res.ok) throw new DecisionUnavailable((await this.refusal(res)).message);
    const json: unknown = await res.json().catch(() => null);
    const p = HeyAppuCheckResultSchema.safeParse(json);
    if (!p.success) throw new MalformedDecision('Luotsi AI answered a check in a shape this app doesn’t know.');
    return p.data;
  }

  /** forget the token (signed out) */
  close(): void { this.held = null; }
}

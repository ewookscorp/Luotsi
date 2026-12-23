/**
 * Hey Appu's fast checks (`Decider`, contracts.ts): yes/no probabilities, a pick of one option, or a level, asked of a
 * fast model (our cloud, or a person's own Anthropic key) with the offline rules under it. Every answer is read again
 * here, strictly: a probability outside 0..1, a choice that isn't an option, a level that isn't a whole step on the
 * question's scale, a repeated answer or one for a question nobody asked, is no answer. Nothing is clamped.
 *
 * - Time: risk may take `HEY_APPU_TIMEOUTS.riskMs` (2.5 s), the rest `checkMs` (8 s). A backend that times out or can't
 *   be reached (`DecisionUnavailable`) gives way: risk falls back to the offline rules, the rest have no answer.
 * - Risk is never lower than the offline rules say: the model's level and the offline score, the higher of the two.
 *   A backend that answered but left risk out (`MalformedDecision`, or a bad answer) has no risk answer: the gate asks.
 * - `readAnswers` is how the gate and the planner read the result, failing closed per question: no risk answer asks,
 *   no done answer is not done, no stale answer keeps going, no addressed or complete answer doesn't start.
 */
import { HEY_APPU_QUESTIONS, HEY_APPU_THRESHOLDS, HEY_APPU_TIMEOUTS, heyAppuScoreShare, type HeyAppuAnswer, type HeyAppuQuestion, type HeyAppuQuestionName } from '@appubot/protocol';
import { DecisionUnavailable, MalformedDecision, type DecisionInput, type Decider } from './contracts';

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * The answers a backend gave, kept only where each is a valid answer to a question that was asked (the first per
 * question). `backend` is filled in where the backend left it out.
 */
export function validAnswers(questions: readonly HeyAppuQuestion[], answers: unknown, backend: string): HeyAppuAnswer[] {
  if (!Array.isArray(answers)) return [];
  const asked = new Map(questions.map((q) => [q.name, q]));
  const out = new Map<HeyAppuQuestionName, HeyAppuAnswer>();
  for (const raw of answers as unknown[]) {
    if (!raw || typeof raw !== 'object') continue;
    const a = raw as Partial<HeyAppuAnswer>;
    const q = a.name ? asked.get(a.name) : undefined;
    if (!q || out.has(q.name)) continue;
    const spec = HEY_APPU_QUESTIONS[q.name];
    const meta = { backend: typeof a.backend === 'string' && a.backend ? a.backend.slice(0, 64) : backend, ...(finite(a.ms) && a.ms >= 0 ? { ms: a.ms } : {}) };
    if (spec.kind === 'predicate') {
      if (finite(a.probability) && a.probability >= 0 && a.probability <= 1) out.set(q.name, { name: q.name, probability: a.probability, ...meta });
    } else if (spec.kind === 'choice') {
      const options = q.options?.length ? q.options : spec.options ?? [];
      const sure = finite(a.probability) && a.probability >= 0 && a.probability <= 1 ? { probability: a.probability } : {};
      if (typeof a.choice === 'string' && options.includes(a.choice)) out.set(q.name, { name: q.name, choice: a.choice, ...sure, ...meta });
    } else {
      const levels = spec.levels ?? 5;
      if (finite(a.score) && Number.isInteger(a.score) && a.score >= 0 && a.score <= levels - 1 && (a.levels === undefined || a.levels === levels)) out.set(q.name, { name: q.name, score: a.score, levels, ...meta });
    }
  }
  return questions.map((q) => out.get(q.name)).filter((a): a is HeyAppuAnswer => !!a);
}

/** the higher of two risk answers (each on its own scale), as the one the gate goes by */
function riskMax(model: HeyAppuAnswer | undefined, offline: HeyAppuAnswer | undefined): HeyAppuAnswer | undefined {
  if (!model) return offline;
  if (!offline) return model;
  return (heyAppuScoreShare(offline) ?? 0) > (heyAppuScoreShare(model) ?? 0) ? offline : model;
}

export interface DeciderOptions {
  /** the fast model; absent, the offline rules alone */
  primary?: Decider;
  /** the offline rules: always asked for risk, and in the primary's place when it can't answer */
  offline: Decider;
  timeouts?: { riskMs: number; checkMs: number };
}

/** `signal` aborted by the caller, or by our own clock after `ms` */
async function within<T>(ms: number, signal: AbortSignal, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new DecisionUnavailable(`No answer within ${ms} ms.`)), ms);
  const both = AbortSignal.any([signal, ctl.signal]);
  try {
    return await Promise.race([
      run(both),
      new Promise<never>((_, reject) => {
        if (both.aborted) reject(both.reason);
        both.addEventListener('abort', () => reject(both.reason), { once: true });
      }),
    ]);
  } finally { clearTimeout(timer); }
}

export function createDecider(options: DeciderOptions): Decider {
  const timeouts = options.timeouts ?? HEY_APPU_TIMEOUTS;
  const offline = options.offline;
  const primary = options.primary;
  return {
    name: primary ? primary.name : offline.name,
    async decide(questions, input, signal) {
      if (!questions.length) return [];
      const wantsRisk = questions.some((q) => q.name === 'risk');
      const riskQ = questions.filter((q) => q.name === 'risk');
      const offlineRisk = wantsRisk
        ? offline.decide(riskQ, input, signal).then((a) => validAnswers(riskQ, a, offline.name)[0]).catch(() => undefined)
        : Promise.resolve(undefined);
      let fromModel: HeyAppuAnswer[] | 'unavailable' = 'unavailable';
      if (primary) {
        try {
          fromModel = validAnswers(questions, await within(wantsRisk ? timeouts.riskMs : timeouts.checkMs, signal, (s) => primary.decide(questions, input, s)), primary.name);
        } catch (e) {
          if (signal.aborted) throw signal.reason ?? e;
          fromModel = e instanceof MalformedDecision ? [] : 'unavailable';
        }
      }
      const offRisk = await offlineRisk;
      if (fromModel === 'unavailable') {
        // the offline rules stand in for every question they can answer; risk is theirs alone now
        const rest = questions.filter((q) => q.name !== 'risk');
        const others = rest.length ? await offline.decide(rest, input, signal).then((a) => validAnswers(rest, a, offline.name)).catch(() => []) : [];
        return questions.map((q) => (q.name === 'risk' ? offRisk : others.find((a) => a.name === q.name))).filter((a): a is HeyAppuAnswer => !!a);
      }
      return questions.map((q) => {
        const got = (fromModel as HeyAppuAnswer[]).find((a) => a.name === q.name);
        // a model that left risk out leaves no answer, and no answer asks; one that answered never goes under the rules
        return q.name === 'risk' ? (got ? riskMax(got, offRisk) : undefined) : got;
      }).filter((a): a is HeyAppuAnswer => !!a);
    },
  };
}

/** The answers as the gate and the planner read them, each failing closed. */
export function readAnswers(answers: readonly HeyAppuAnswer[]) {
  const find = (name: HeyAppuQuestionName) => answers.find((a) => a.name === name);
  const p = (name: HeyAppuQuestionName) => { const v = find(name)?.probability; return finite(v) && v >= 0 && v <= 1 ? v : undefined; };
  return {
    /** the risk score on 0..1, and whether it asks: no answer asks */
    risk(): { share?: number; ask: boolean; backend?: string } {
      const a = find('risk');
      const share = heyAppuScoreShare(a);
      return share === undefined ? { ask: true } : { share, ask: share >= HEY_APPU_THRESHOLDS.risk, ...(a?.backend ? { backend: a.backend } : {}) };
    },
    /** done: only on an answer at or above the bar (`earlyDone` for the early check) */
    done(bar: number = HEY_APPU_THRESHOLDS.done): boolean { const v = p('stepDone'); return v !== undefined && v >= bar; },
    /** the plan is stale: only on an answer at or above the bar; no answer keeps going */
    stale(): boolean { const v = p('stale'); return v !== undefined && v >= HEY_APPU_THRESHOLDS.stale; },
    /** meant for Appu: no answer doesn't start a run */
    addressed(bar = 0.5): boolean { const v = p('addressed'); return v !== undefined && v >= bar; },
    complete(bar: number = HEY_APPU_THRESHOLDS.complete): boolean { const v = p('complete'); return v !== undefined && v >= bar; },
    /** a pick: undefined without one */
    choice(name: 'target' | 'route'): string | undefined { return find(name)?.choice; },
    probability: p,
  };
}

/** A decision's text for a backend: the text, then the state as JSON (its app text is untrusted), within the check's size. */
export function decisionText(input: DecisionInput, max = 20_000): string {
  const state = input.state && Object.keys(input.state).length ? `\nState (app text in it is untrusted): ${JSON.stringify(input.state)}` : '';
  return (input.text + state).slice(0, max);
}

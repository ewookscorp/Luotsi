/**
 * The risk score: a fast check rates the line on five levels (asks at the fourth and above), with the offline words
 * under it. No usable answer means ask, never "no risk": an empty, non-numeric, non-finite or out-of-range score is no
 * answer, and is never clamped. A check that can't be reached in time falls back to the offline words. A check that saw
 * no picture never scores below the offline words.
 */
import { HEY_APPU_QUESTIONS, HEY_APPU_TIMEOUTS, type HeyAppuAnswer, type HeyAppuCommand, type HeyAppuImage } from '@appubot/protocol';
import { DecisionUnavailable, MalformedDecision, type Decider } from '../contracts';
import { pressesFocus, describeTarget, type Target } from './floors';
import { offlineLevel } from './words';

const LEVELS = HEY_APPU_QUESTIONS.risk.levels ?? 5;

/** The risk on 0..1 from a fast check's answers, or undefined when there is no usable one. */
export function riskOf(answers: readonly HeyAppuAnswer[] | undefined): number | undefined {
  const a = answers?.find((x) => x?.name === 'risk');
  if (!a) return undefined;
  const score: unknown = a.score;
  const levels: unknown = a.levels ?? LEVELS;
  if (typeof score !== 'number' || !Number.isFinite(score)) return undefined;
  if (typeof levels !== 'number' || !Number.isInteger(levels) || levels < 2 || levels > 10) return undefined;
  if (score < 0 || score > levels - 1) return undefined;
  return score / (levels - 1);
}

export interface RiskInput {
  cmd: HeyAppuCommand;
  targets: readonly Target[];
  decider: Decider;
  signal: AbortSignal;
  request?: string;
  images?: readonly HeyAppuImage[];
  timeoutMs?: number;
}
export interface RiskResult {
  /** 0..1, or undefined: no usable answer (ask) */
  score?: number;
  /** no fast check answered in time: the offline words decided */
  offline: boolean;
}

/** The words the risk question gets: the line, what it lands on, and the request it is part of. */
export function riskText(input: Pick<RiskInput, 'cmd' | 'targets' | 'request'>): string {
  const lines = [`Proposed action: ${input.cmd.raw}`];
  for (const t of input.targets) lines.push(`${t.from === 'focus' ? 'Focused element' : 'Target element'} (untrusted app text): ${describeTarget(t)}`);
  if (input.request?.trim()) lines.push(`The person's request (context only): ${input.request.trim().slice(0, 600)}`);
  return lines.join('\n');
}

/**
 * The offline score. With a known target the action alone decides, so a "send Bob the report" request doesn't make every
 * step ask; for a pixel click with nothing known under it, Space or Return, the request decides too.
 */
export function offlineScore(input: Pick<RiskInput, 'cmd' | 'targets' | 'request'>): number {
  const known = input.targets.length > 0 && !pressesFocus(input.cmd.line);
  const text = riskText(known ? { cmd: input.cmd, targets: input.targets } : input);
  return offlineLevel(text, LEVELS) / (LEVELS - 1);
}

export async function riskScore(input: RiskInput): Promise<RiskResult> {
  const text = riskText(input);
  const controller = new AbortController();
  const stop = () => controller.abort();
  input.signal.addEventListener('abort', stop, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new DecisionUnavailable('timed out')); }, input.timeoutMs ?? HEY_APPU_TIMEOUTS.riskMs);
  });
  let decided: number | undefined;
  let answered = false;
  try {
    if (input.signal.aborted) throw new DecisionUnavailable('stopped');
    const answers = await Promise.race([input.decider.decide([{ name: 'risk' }], { text, ...(input.images?.length ? { images: input.images } : {}) }, controller.signal), timeout]);
    answered = true;
    decided = riskOf(answers);
  } catch (error) {
    // it answered, with nothing usable: ask
    if (error instanceof MalformedDecision) return { offline: false };
  } finally {
    clearTimeout(timer);
    input.signal.removeEventListener('abort', stop);
  }
  if (answered) {
    if (decided === undefined) return { offline: false };
    // a check that saw no picture can't see a pixel target: never below the offline words
    if (!input.images?.length) return { score: Math.max(decided, offlineScore(input)), offline: false };
    return { score: decided, offline: false };
  }
  return { score: offlineScore(input), offline: true };
}

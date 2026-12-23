/**
 * The offline rules as a `Decider`: what answers when no model can, and what risk never goes under. It answers only
 * what a rule can say: risk from a scorer the gate supplies (its risky words, names and dialogs, `gate/words.ts`), as
 * a level on the same five steps the models use. Done, stale, addressed, complete, target and route have no offline
 * answer, and no answer fails closed where it is read (`readAnswers`). Without a scorer it answers nothing, so risk
 * asks.
 */
import { HEY_APPU_QUESTIONS, type HeyAppuAnswer } from '@appubot/protocol';
import type { DecisionInput, Decider } from '../contracts';

/** a risk score on 0..1 for the action in the input, or undefined when the rules can't tell */
export type OfflineRiskScorer = (input: DecisionInput) => number | undefined;

/** 0..1 to a level on `levels` steps, rounded up: the rules only ever lean toward asking */
export function shareToScore(share: number, levels: number): number {
  return Math.min(levels - 1, Math.max(0, Math.ceil(share * (levels - 1) - 1e-9)));
}

export function offlineDecider(opts: { risk?: OfflineRiskScorer } = {}): Decider {
  return {
    name: 'offline',
    async decide(questions, input) {
      const out: HeyAppuAnswer[] = [];
      for (const q of questions) {
        if (q.name !== 'risk' || !opts.risk) continue;
        const share = opts.risk(input);
        if (share === undefined || !Number.isFinite(share) || share < 0 || share > 1) continue;
        const levels = HEY_APPU_QUESTIONS.risk.levels ?? 5;
        out.push({ name: 'risk', score: shareToScore(share, levels), levels, backend: 'offline', ms: 0 });
      }
      return out;
    },
  };
}

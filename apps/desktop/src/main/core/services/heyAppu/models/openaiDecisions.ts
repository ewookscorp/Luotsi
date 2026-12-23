/**
 * Fast checks on OpenAI's Decisions API with the person's own key (`gpt-6-luna`): typed answers with real
 * probabilities, offered for the done and stale checks as an option beside Haiku. Asked with the same wording as
 * every other backend (`HEY_APPU_QUESTIONS`), read by the decider's strict check. Errors carry no key.
 */
import { HEY_APPU_QUESTIONS, HEY_APPU_TIMEOUTS, type HeyAppuAnswer, type HeyAppuQuestion } from '@appubot/protocol';
import { decisionText } from '../decider';
import { DecisionUnavailable, MalformedDecision, type Decider } from '../contracts';

export const OPENAI_API = 'https://api.openai.com/v1';
export const DECISIONS_MODEL = 'gpt-6-luna';

/** one question as the Decisions API takes it */
export function decisionsQuestion(q: HeyAppuQuestion): Record<string, unknown> {
  const spec = HEY_APPU_QUESTIONS[q.name];
  const item: Record<string, unknown> = { name: q.name, type: spec.kind, instructions: spec.ask };
  if (spec.kind === 'choice') item.choices = (q.options?.length ? q.options : spec.options ?? []).map((value) => ({ value }));
  if (spec.kind === 'score') item.levels = Array.from({ length: spec.levels ?? 5 }, (_, i) => ({ label: String(i), description: `Level ${i} on a scale from 0 to ${(spec.levels ?? 5) - 1}` }));
  return item;
}

export function openaiDecisionsDecider(opts: { apiKey: string; baseUrl?: string; fetch?: typeof fetch }): Decider {
  const f = opts.fetch ?? ((input, init) => fetch(input, init));
  const base = (opts.baseUrl ?? OPENAI_API).replace(/\/+$/, '');
  return {
    name: 'openai-decisions',
    async decide(questions, input, signal) {
      const content: unknown[] = [{ type: 'input_text', text: decisionText(input) }];
      for (const i of (input.images ?? []).slice(0, 2)) content.push({ type: 'input_image', image_url: `data:${i.mime};base64,${i.data}` });
      const started = Date.now();
      let res: Response;
      try {
        res = await f(`${base}/decisions`, {
          method: 'POST',
          headers: { authorization: `Bearer ${opts.apiKey}`, 'content-type': 'application/json' },
          body: JSON.stringify({ model: DECISIONS_MODEL, input: [{ role: 'user', content }], questions: questions.map(decisionsQuestion) }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(HEY_APPU_TIMEOUTS.checkMs)]),
        });
      } catch (e) {
        if (signal.aborted) throw e;
        throw new DecisionUnavailable('OpenAI couldn’t be reached.');
      }
      if (!res.ok) { await res.body?.cancel().catch(() => undefined); throw new DecisionUnavailable(`OpenAI answered ${res.status}.`); }
      const json = (await res.json().catch(() => null)) as { answers?: unknown } | null;
      if (!Array.isArray(json?.answers)) throw new MalformedDecision('OpenAI answered without its answers.');
      const ms = Date.now() - started;
      const levelsOf = (name: string) => HEY_APPU_QUESTIONS[name as HeyAppuQuestion['name']]?.levels;
      // a row of another kind than asked (a refusal) is dropped; the decider reads the rest strictly
      return (json.answers as Record<string, unknown>[]).filter((r) => r && typeof r === 'object' && (r.type === undefined || r.type === HEY_APPU_QUESTIONS[r.name as HeyAppuQuestion['name']]?.kind)).map((r) => ({
        name: r.name, ...(r.probability !== undefined ? { probability: r.probability } : {}), ...(r.choice !== undefined ? { choice: r.choice } : {}),
        ...(r.score !== undefined ? { score: r.score, levels: levelsOf(String(r.name)) } : {}), backend: 'openai-decisions', ms,
      }) as HeyAppuAnswer);
    },
  };
}

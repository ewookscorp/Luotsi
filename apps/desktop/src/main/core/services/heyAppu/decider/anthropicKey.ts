/**
 * Fast checks with the person's own Anthropic key: the Messages API straight from this computer, asked exactly as our
 * cloud asks (`heyAppuCheckBody`: thinking off, one forced tool call) and read by the same strict reader. Errors carry
 * no key and no reply: a refusal, a timeout or no connection is `DecisionUnavailable`; an answer without the tool
 * call is `MalformedDecision`.
 */
import { HEY_APPU_TIMEOUTS, heyAppuCheckBody, heyAppuCheckToolInput, heyAppuReadCheck } from '@appubot/protocol';
import { decisionText } from '../decider';
import { DecisionUnavailable, MalformedDecision, type Decider } from '../contracts';

export const ANTHROPIC_API_URL = 'https://api.anthropic.com';
export const HEY_APPU_CHECK_MODEL = 'claude-haiku-5-5';

export interface AnthropicKeyDeciderOptions {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  fetch?: typeof fetch;
}

export function anthropicKeyDecider(opts: AnthropicKeyDeciderOptions): Decider {
  const f = opts.fetch ?? ((input, init) => fetch(input, init));
  const model = opts.model ?? HEY_APPU_CHECK_MODEL;
  const base = (opts.baseUrl ?? ANTHROPIC_API_URL).replace(/\/+$/, '');
  return {
    name: 'anthropic-key',
    async decide(questions, input, signal) {
      const body = heyAppuCheckBody({ questions: [...questions], text: decisionText(input), images: [...(input.images ?? [])].slice(0, 2) }, model);
      const started = Date.now();
      let res: Response;
      try {
        res = await f(`${base}/v1/messages`, {
          method: 'POST',
          headers: { 'x-api-key': opts.apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.any([signal, AbortSignal.timeout(HEY_APPU_TIMEOUTS.checkMs)]),
        });
      } catch (e) {
        if (signal.aborted) throw e;
        throw new DecisionUnavailable('Anthropic couldn’t be reached.');
      }
      if (!res.ok) { await res.body?.cancel().catch(() => undefined); throw new DecisionUnavailable(`Anthropic answered ${res.status}.`); }
      const json = (await res.json().catch(() => null)) as { content?: unknown } | null;
      const call = heyAppuCheckToolInput(json?.content);
      if (call === undefined) throw new MalformedDecision('The model answered without its answers.');
      return heyAppuReadCheck(call, questions, { backend: 'anthropic-key', ms: Date.now() - started });
    },
  };
}

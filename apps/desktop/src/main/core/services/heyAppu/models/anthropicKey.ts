/**
 * A planner on the person's own Anthropic key: the Messages API straight from this computer, streamed, thinking off,
 * no temperature (`heyAppuPlanBody`, the same request our cloud makes). Text pieces go out as they come. The key never
 * reaches a log or an error.
 */
import { HeyAppuSseReader, heyAppuPlanBody, type HeyAppuPlanRequest, type HeyAppuUsage } from '@appubot/protocol';
import { PlannerError, type PlannerModel } from '../contracts';
import { claudeApiModel, claudeSlow, modelLabel } from './catalog';
import { readStream, refusalCode } from './stream';

export const ANTHROPIC_API = 'https://api.anthropic.com';

export interface AnthropicKeyOptions { apiKey: string; model?: string; baseUrl?: string; fetch?: typeof fetch }

export class AnthropicKeyPlanner implements PlannerModel {
  readonly id: string;
  readonly label: string;
  readonly company = 'Anthropic';
  readonly space = 'pixels' as const;
  readonly slow: boolean;
  private readonly model: string;
  private readonly base: string;
  private readonly f: typeof fetch;
  private last: HeyAppuUsage | undefined;

  constructor(private opts: AnthropicKeyOptions) {
    this.model = claudeApiModel(opts.model);
    this.id = `anthropic-key:${this.model}`;
    this.label = modelLabel(this.model);
    this.slow = claudeSlow(this.model);
    this.base = (opts.baseUrl ?? ANTHROPIC_API).replace(/\/+$/, '');
    this.f = opts.fetch ?? ((input, init) => fetch(input, init));
  }

  private headers(): Record<string, string> {
    return { 'x-api-key': this.opts.apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' };
  }

  async warm(): Promise<void> {
    try { await this.f(`${this.base}/v1/models?limit=1`, { headers: this.headers(), signal: AbortSignal.timeout(5_000) }).then((r) => r.body?.cancel()); } catch { /* the first turn says what's wrong */ }
  }

  usage(): HeyAppuUsage | undefined { return this.last; }

  async *plan(request: HeyAppuPlanRequest, signal: AbortSignal): AsyncGenerator<string> {
    this.last = undefined;
    let res: Response;
    try {
      res = await this.f(`${this.base}/v1/messages`, { method: 'POST', headers: this.headers(), body: JSON.stringify(heyAppuPlanBody(request, this.model)), signal });
    } catch (e) {
      if (signal.aborted) throw e;
      throw new PlannerError('unavailable', 'Anthropic couldn’t be reached.');
    }
    if (!res.ok || !res.body) { await res.body?.cancel().catch(() => undefined); throw new PlannerError(refusalCode(res.status), `Anthropic answered ${res.status}.`); }
    const usage: HeyAppuUsage = { input: 0, output: 0 };
    let ended = false;
    const reader = new HeyAppuSseReader();
    for await (const text of readStream(res.body, signal, 'Anthropic')) {
      for (const e of reader.feed(text)) {
        let d: { type?: string; delta?: { type?: string; text?: unknown }; message?: { usage?: Record<string, number> }; usage?: Record<string, number>; error?: { type?: string } };
        try { d = JSON.parse(e.data) as typeof d; } catch { continue; }
        if (d.type === 'content_block_delta' && d.delta?.type === 'text_delta' && typeof d.delta.text === 'string' && d.delta.text) yield d.delta.text;
        else if (d.type === 'message_start') { const u = d.message?.usage ?? {}; usage.input = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0); if (u.cache_read_input_tokens) usage.cacheRead = u.cache_read_input_tokens; }
        else if (d.type === 'message_delta') usage.output = d.usage?.output_tokens ?? usage.output;
        else if (d.type === 'message_stop') ended = true;
        else if (d.type === 'error') throw new PlannerError(d.error?.type === 'overloaded_error' || d.error?.type === 'rate_limit_error' ? 'limit' : 'unavailable', 'Anthropic stopped answering.');
      }
    }
    if (!ended) throw new PlannerError('unavailable', 'Anthropic’s answer ended early.');
    this.last = usage;
  }

  close(): void { /* nothing held */ }
}

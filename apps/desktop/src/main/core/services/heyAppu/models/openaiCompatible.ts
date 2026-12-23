/**
 * A planner on any server with OpenAI's chat completions API: OpenAI with the person's key, xAI, OpenRouter, Groq,
 * Google's OpenAI-compatible endpoint, and the custom model servers in Settings (Ollama, LM Studio…). Streamed, one
 * system and one user message, the frame as a data URL. Models that write on a 0–1000 grid say so (`space`). A local
 * server is marked Slow; nothing of the screen leaves this computer through one.
 */
import { HeyAppuSseReader, type HeyAppuCoordinateSpace, type HeyAppuPlanRequest, type HeyAppuUsage } from '@appubot/protocol';
import { PlannerError, type PlannerModel } from '../contracts';
import { coordinateSpaceOf, modelLabel } from './catalog';
import { readStream, refusalCode } from './stream';

export interface OpenAiCompatibleOptions {
  /** for the history: `openai`, `xai`, `openrouter`, an endpoint's key */
  provider: string;
  /** who receives the screen (consent is per company): `OpenAI`, `xAI`… */
  company: string;
  baseUrl: string;
  model: string;
  apiKey?: string;
  slow?: boolean;
  space?: HeyAppuCoordinateSpace;
  /** OpenAI's own API names the output cap `max_completion_tokens` */
  completionTokens?: boolean;
  /** extra request fields (a reasoning effort) */
  extra?: Record<string, unknown>;
  fetch?: typeof fetch;
}

/** a server on this computer (its answers are slow, and the screen stays here) */
export function isLocalUrl(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return h === 'localhost' || h === '::1' || h === '[::1]' || /^127\./.test(h) || h.endsWith('.local');
  } catch { return false; }
}

export class OpenAiCompatiblePlanner implements PlannerModel {
  readonly id: string;
  readonly label: string;
  readonly company: string;
  readonly space: HeyAppuCoordinateSpace;
  readonly slow: boolean;
  private readonly base: string;
  private readonly f: typeof fetch;
  private last: HeyAppuUsage | undefined;

  constructor(private opts: OpenAiCompatibleOptions) {
    this.base = opts.baseUrl.replace(/\/+$/, '');
    this.id = `${opts.provider}:${opts.model}`;
    this.label = modelLabel(opts.model);
    this.company = opts.company;
    this.space = opts.space ?? coordinateSpaceOf(opts.model);
    this.slow = opts.slow ?? isLocalUrl(this.base);
    this.f = opts.fetch ?? ((input, init) => fetch(input, init));
  }

  private headers(): Record<string, string> {
    return { 'content-type': 'application/json', accept: 'text/event-stream', ...(this.opts.apiKey ? { authorization: `Bearer ${this.opts.apiKey}` } : {}) };
  }

  /** the request body: one turn, the frames first as data URLs */
  body(request: HeyAppuPlanRequest): Record<string, unknown> {
    return {
      model: this.opts.model,
      stream: true,
      stream_options: { include_usage: true },
      [this.opts.completionTokens ? 'max_completion_tokens' : 'max_tokens']: request.maxTokens,
      messages: [
        { role: 'system', content: request.system },
        { role: 'user', content: [...request.images.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.mime};base64,${i.data}` } })), { type: 'text', text: request.text }] },
      ],
      ...this.opts.extra,
    };
  }

  async warm(): Promise<void> {
    try { await this.f(`${this.base}/models`, { headers: this.headers(), signal: AbortSignal.timeout(5_000) }).then((r) => r.body?.cancel()); } catch { /* the first turn says what's wrong */ }
  }

  usage(): HeyAppuUsage | undefined { return this.last; }

  async *plan(request: HeyAppuPlanRequest, signal: AbortSignal): AsyncGenerator<string> {
    this.last = undefined;
    const who = this.company;
    let res: Response;
    try {
      res = await this.f(`${this.base}/chat/completions`, { method: 'POST', headers: this.headers(), body: JSON.stringify(this.body(request)), signal });
    } catch (e) {
      if (signal.aborted) throw e;
      throw new PlannerError('unavailable', `${who} couldn’t be reached.`);
    }
    if (!res.ok || !res.body) { await res.body?.cancel().catch(() => undefined); throw new PlannerError(refusalCode(res.status), `${who} answered ${res.status}.`); }
    const reader = new HeyAppuSseReader();
    let ended = false;
    let any = false;
    for await (const text of readStream(res.body, signal, who)) {
      for (const e of reader.feed(text)) {
        if (e.data.trim() === '[DONE]') { ended = true; continue; }
        let d: { choices?: { delta?: { content?: unknown }; finish_reason?: unknown }[]; usage?: { prompt_tokens?: number; completion_tokens?: number }; error?: { message?: string } };
        try { d = JSON.parse(e.data) as typeof d; } catch { continue; }
        if (d.error) throw new PlannerError('unavailable', `${who} stopped answering.`);
        const piece = d.choices?.[0]?.delta?.content;
        if (typeof piece === 'string' && piece) { any = true; yield piece; }
        if (d.choices?.[0]?.finish_reason) ended = true;
        if (d.usage) this.last = { input: d.usage.prompt_tokens ?? 0, output: d.usage.completion_tokens ?? 0 };
      }
    }
    if (!ended && !any) throw new PlannerError('unavailable', `${who}’s answer ended early.`);
  }

  close(): void { /* nothing held */ }
}

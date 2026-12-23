/** A planner on xAI's API with the person's `XAI_API_KEY` (OpenAI-compatible). A Grok sign-in without a key has no fast path. */
import { OpenAiCompatiblePlanner } from './openaiCompatible';

export const XAI_API = 'https://api.x.ai/v1';

export function xaiPlanner(opts: { apiKey: string; model: string; fetch?: typeof fetch }): OpenAiCompatiblePlanner {
  return new OpenAiCompatiblePlanner({ provider: 'xai', company: 'xAI', baseUrl: XAI_API, model: opts.model, apiKey: opts.apiKey, ...(opts.fetch ? { fetch: opts.fetch } : {}) });
}

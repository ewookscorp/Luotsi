/**
 * OpenAI Chat Completions (`POST /chat/completions`, streamed): what most providers and gateways speak. Tool calls
 * arrive in pieces by index and are given whole at the end; `reasoning_content` / `reasoning` deltas (DeepSeek,
 * OpenRouter, vLLM…) come out as reasoning.
 */
import { postJson } from '../http';
import { jsonData, readSse } from '../sse';
import type { CallOptions, Connection, FinishReason, Message, ModelEvent, ModelRequest } from '../types';

function chatMessages(req: ModelRequest): unknown[] {
  const out: unknown[] = [];
  if (req.system) out.push({ role: 'system', content: req.system });
  for (const m of req.messages) out.push(...chatMessage(m));
  return out;
}

function chatMessage(m: Message): unknown[] {
  if (m.role === 'tool') return [{ role: 'tool', tool_call_id: m.toolCallId, content: m.content }];
  if (m.role === 'user') {
    if (typeof m.content === 'string') return [{ role: 'user', content: m.content }];
    return [{ role: 'user', content: m.content.map((p) => (p.type === 'text' ? { type: 'text', text: p.text } : { type: 'image_url', image_url: { url: `data:${p.mediaType};base64,${p.data}` } })) }];
  }
  if (typeof m.content === 'string') return [{ role: 'assistant', content: m.content }];
  const text = m.content.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('');
  const calls = m.content.flatMap((p) => (p.type === 'tool-call' ? [{ id: p.id, type: 'function', function: { name: p.name, arguments: JSON.stringify(p.input ?? {}) } }] : []));
  return [{ role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls } : {}) }];
}

export function chatBody(req: ModelRequest): Record<string, unknown> {
  return {
    model: req.model,
    messages: chatMessages(req),
    stream: true,
    stream_options: { include_usage: true },
    ...(req.maxTokens ? { max_tokens: req.maxTokens } : {}),
    ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: 'function', function: { name: t.name, ...(t.description ? { description: t.description } : {}), parameters: t.parameters } })) } : {}),
    ...req.extra,
  };
}

const FINISH: Record<string, FinishReason> = { stop: 'stop', length: 'length', tool_calls: 'tool-calls', function_call: 'tool-calls', content_filter: 'content-filter' };

export function parseArgs(text: string): unknown {
  if (!text.trim()) return {};
  try { return JSON.parse(text); } catch { return text; }
}

interface ChatChunk {
  choices?: { delta?: { content?: string | null; reasoning_content?: string | null; reasoning?: string | null; tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] }; finish_reason?: string | null }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } | null;
  error?: { message?: string };
}

export async function* streamChat(c: Connection, req: ModelRequest, o: CallOptions = {}): AsyncGenerator<ModelEvent> {
  const res = await postJson(c, 'chat/completions', chatBody(req), o);
  const calls = new Map<number, { id: string; name: string; args: string }>();
  let finish: FinishReason | undefined;
  for await (const e of readSse(res.body!, o.signal)) {
    if (e.data === '[DONE]') break;
    const j = jsonData<ChatChunk>(e);
    if (!j) continue;
    if (j.error?.message) throw new Error(j.error.message);
    for (const ch of j.choices ?? []) {
      const d = ch.delta;
      const reasoning = d?.reasoning_content ?? d?.reasoning;
      if (reasoning) yield { type: 'reasoning', text: reasoning };
      if (d?.content) yield { type: 'text', text: d.content };
      for (const tc of d?.tool_calls ?? []) {
        const i = tc.index ?? calls.size;
        const cur = calls.get(i) ?? { id: '', name: '', args: '' };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.name += tc.function.name;
        if (tc.function?.arguments) cur.args += tc.function.arguments;
        calls.set(i, cur);
      }
      if (ch.finish_reason) finish = FINISH[ch.finish_reason] ?? 'other';
    }
    if (j.usage) {
      const cached = j.usage.prompt_tokens_details?.cached_tokens;
      yield { type: 'usage', usage: { inputTokens: j.usage.prompt_tokens ?? 0, outputTokens: j.usage.completion_tokens ?? 0, ...(cached ? { cachedTokens: cached } : {}) } };
    }
  }
  for (const [i, call] of [...calls.entries()].sort((a, b) => a[0] - b[0])) {
    yield { type: 'tool-call', id: call.id || `call_${i}`, name: call.name, input: parseArgs(call.args) };
  }
  yield { type: 'finish', reason: finish ?? (calls.size ? 'tool-calls' : 'stop') };
}

/**
 * OpenAI Responses (`POST /responses`, streamed): OpenAI's own newer API, also served by Meta's Model API, xAI and
 * Ramp's router. Sent without server-side state (`store: false`), the whole conversation every time, like the others.
 */
import { postJson } from '../http';
import { jsonData, readSse } from '../sse';
import type { CallOptions, Connection, FinishReason, ModelEvent, ModelRequest } from '../types';
import { parseArgs } from './chat';

export function responsesBody(req: ModelRequest): Record<string, unknown> {
  const input: unknown[] = [];
  for (const m of req.messages) {
    if (m.role === 'tool') { input.push({ type: 'function_call_output', call_id: m.toolCallId, output: m.content }); continue; }
    if (m.role === 'user') {
      const parts = typeof m.content === 'string' ? [{ type: 'input_text', text: m.content }]
        : m.content.map((p) => (p.type === 'text' ? { type: 'input_text', text: p.text } : { type: 'input_image', image_url: `data:${p.mediaType};base64,${p.data}` }));
      input.push({ role: 'user', content: parts });
      continue;
    }
    const parts = typeof m.content === 'string' ? [{ type: 'text' as const, text: m.content }] : m.content;
    const text = parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('');
    if (text) input.push({ role: 'assistant', content: [{ type: 'output_text', text }] });
    for (const p of parts) if (p.type === 'tool-call') input.push({ type: 'function_call', call_id: p.id, name: p.name, arguments: JSON.stringify(p.input ?? {}) });
  }
  return {
    model: req.model,
    input,
    stream: true,
    store: false,
    ...(req.system ? { instructions: req.system } : {}),
    ...(req.maxTokens ? { max_output_tokens: req.maxTokens } : {}),
    ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: 'function', name: t.name, ...(t.description ? { description: t.description } : {}), parameters: t.parameters })) } : {}),
    ...req.extra,
  };
}

interface ResponsesEvent {
  type?: string;
  delta?: string;
  item?: { type?: string; call_id?: string; id?: string; name?: string; arguments?: string };
  response?: { status?: string; incomplete_details?: { reason?: string } | null; usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } }; error?: { message?: string } | null };
  message?: string;
  error?: { message?: string };
}

export async function* streamResponses(c: Connection, req: ModelRequest, o: CallOptions = {}): AsyncGenerator<ModelEvent> {
  const res = await postJson(c, 'responses', responsesBody(req), o);
  let calls = 0;
  let finish: FinishReason | undefined;
  for await (const e of readSse(res.body!, o.signal)) {
    if (e.data === '[DONE]') break;
    const j = jsonData<ResponsesEvent>(e);
    if (!j) continue;
    const type = j.type ?? e.event;
    if (type === 'response.output_text.delta' && j.delta) yield { type: 'text', text: j.delta };
    else if ((type === 'response.reasoning_summary_text.delta' || type === 'response.reasoning_text.delta') && j.delta) yield { type: 'reasoning', text: j.delta };
    else if (type === 'response.output_item.done' && j.item?.type === 'function_call') {
      calls++;
      yield { type: 'tool-call', id: j.item.call_id ?? j.item.id ?? `call_${calls}`, name: j.item.name ?? '', input: parseArgs(j.item.arguments ?? '') };
    } else if (type === 'response.completed' || type === 'response.incomplete') {
      const u = j.response?.usage;
      if (u) {
        const cached = u.input_tokens_details?.cached_tokens;
        yield { type: 'usage', usage: { inputTokens: u.input_tokens ?? 0, outputTokens: u.output_tokens ?? 0, ...(cached ? { cachedTokens: cached } : {}) } };
      }
      const why = j.response?.incomplete_details?.reason;
      finish = type === 'response.incomplete' ? (why === 'max_output_tokens' ? 'length' : why === 'content_filter' ? 'content-filter' : 'other') : calls ? 'tool-calls' : 'stop';
    } else if (type === 'response.failed' || type === 'error') {
      throw new Error(j.response?.error?.message ?? j.error?.message ?? j.message ?? 'The model failed');
    }
  }
  yield { type: 'finish', reason: finish ?? (calls ? 'tool-calls' : 'stop') };
}

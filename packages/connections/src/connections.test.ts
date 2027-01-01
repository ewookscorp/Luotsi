/* Modified for Luotsi: changes from the original version. */
/**
 * The three request shapes against a fake server: what each sends, how each stream (split at awkward places) reads
 * back as the same events, model lists in every shape the providers answer with, and the presets.
 */
import { describe, expect, it } from 'vitest';
import {
  PROVIDER_PRESETS, anthropicBody, chatBody, checkConnection, completeModel, connectionHeaders, fetchModels, modelIdsOf, presetApis, presetBaseUrl,
  presetModels, providerPreset, readSse, responsesBody, streamModel, type Connection, type ModelEvent, type ModelRequest,
} from './index';

interface Seen { url: string; method: string; headers: Record<string, string>; body?: unknown }

/** A fetch that answers `answer(url)`, as SSE split into 7-byte chunks when it's a string list. */
function fakeFetch(answer: (url: string, seen: Seen) => Response): { fetch: typeof fetch; seen: Seen[] } {
  const seen: Seen[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const s: Seen = { url, method: init?.method ?? 'GET', headers: Object.fromEntries(new Headers(init?.headers).entries()), ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) };
    seen.push(s);
    return answer(url, s);
  }) as typeof fetch;
  return { fetch: f, seen };
}

function sse(events: (object | string)[], named = false): Response {
  const text = events.map((e) => (typeof e === 'string' ? `data: ${e}\r\n\r\n` : `${named ? `event: ${(e as { type: string }).type}\n` : ''}data: ${JSON.stringify(e)}\n\n`)).join('');
  const bytes = new TextEncoder().encode(`: keep-alive\n\n${text}`);
  let i = 0;
  return new Response(new ReadableStream<Uint8Array>({ pull(c) { if (i >= bytes.length) { c.close(); return; } c.enqueue(bytes.slice(i, i + 7)); i += 7; } }), { headers: { 'content-type': 'text/event-stream' } });
}

const collect = async (g: AsyncGenerator<ModelEvent>) => { const out: ModelEvent[] = []; for await (const e of g) out.push(e); return out; };

const REQ: ModelRequest = {
  model: 'm1', system: 'Be brief.',
  messages: [
    { role: 'user', content: [{ type: 'text', text: 'Look' }, { type: 'image', mediaType: 'image/png', data: 'AAAA' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'Checking' }, { type: 'tool-call', id: 't1', name: 'look', input: { at: 1 } }] },
    { role: 'tool', toolCallId: 't1', content: 'seen' },
  ],
  tools: [{ name: 'look', description: 'Looks', parameters: { type: 'object', properties: { at: { type: 'number' } } } }],
  maxTokens: 100,
};

describe('request bodies', () => {
  it('writes the same conversation in each shape', () => {
    expect(chatBody(REQ)).toMatchObject({
      model: 'm1', stream: true, max_tokens: 100,
      messages: [
        { role: 'system', content: 'Be brief.' },
        { role: 'user', content: [{ type: 'text', text: 'Look' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] },
        { role: 'assistant', content: 'Checking', tool_calls: [{ id: 't1', type: 'function', function: { name: 'look', arguments: '{"at":1}' } }] },
        { role: 'tool', tool_call_id: 't1', content: 'seen' },
      ],
      tools: [{ type: 'function', function: { name: 'look', description: 'Looks' } }],
    });
    expect(responsesBody(REQ)).toMatchObject({
      model: 'm1', instructions: 'Be brief.', store: false, max_output_tokens: 100,
      input: [
        { role: 'user', content: [{ type: 'input_text', text: 'Look' }, { type: 'input_image', image_url: 'data:image/png;base64,AAAA' }] },
        { role: 'assistant', content: [{ type: 'output_text', text: 'Checking' }] },
        { type: 'function_call', call_id: 't1', name: 'look', arguments: '{"at":1}' },
        { type: 'function_call_output', call_id: 't1', output: 'seen' },
      ],
      tools: [{ type: 'function', name: 'look' }],
    });
    expect(anthropicBody(REQ)).toMatchObject({
      model: 'm1', system: 'Be brief.', max_tokens: 100,
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'Look' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] },
        { role: 'assistant', content: [{ type: 'text', text: 'Checking' }, { type: 'tool_use', id: 't1', name: 'look', input: { at: 1 } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'seen' }] },
      ],
      tools: [{ name: 'look', input_schema: { type: 'object' } }],
    });
    expect(anthropicBody({ model: 'm', messages: [{ role: 'user', content: 'hi' }] }).max_tokens).toBe(8192);
  });
});

describe('streaming', () => {
  it('reads Chat Completions: text, reasoning, a tool call in pieces, usage', async () => {
    const { fetch, seen } = fakeFetch(() => sse([
      { choices: [{ delta: { role: 'assistant', reasoning_content: 'hmm' } }] },
      { choices: [{ delta: { content: 'Hel' } }] },
      { choices: [{ delta: { content: 'lo' } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'look', arguments: '{"a' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 't":2}' } }] }, finish_reason: 'tool_calls' }] },
      { choices: [], usage: { prompt_tokens: 10, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 6 } } },
      '[DONE]',
    ]));
    const c: Connection = { api: 'chat', baseUrl: 'https://x.test/v1/', apiKey: 'k' };
    expect(await collect(streamModel(c, { model: 'm', messages: [{ role: 'user', content: 'hi' }] }, { fetch }))).toEqual([
      { type: 'reasoning', text: 'hmm' }, { type: 'text', text: 'Hel' }, { type: 'text', text: 'lo' },
      { type: 'usage', usage: { inputTokens: 10, outputTokens: 4, cachedTokens: 6 } },
      { type: 'tool-call', id: 'c1', name: 'look', input: { at: 2 } },
      { type: 'finish', reason: 'tool-calls' },
    ]);
    expect(seen[0]).toMatchObject({ url: 'https://x.test/v1/chat/completions', method: 'POST', headers: { authorization: 'Bearer k' } });
  });

  it('reads Responses: text, a function call, usage', async () => {
    const { fetch, seen } = fakeFetch(() => sse([
      { type: 'response.created', response: { status: 'in_progress' } },
      { type: 'response.output_text.delta', delta: 'Hi' },
      { type: 'response.output_item.done', item: { type: 'function_call', call_id: 'f1', name: 'look', arguments: '{"at":3}' } },
      { type: 'response.completed', response: { status: 'completed', usage: { input_tokens: 9, output_tokens: 2 } } },
    ], true));
    const c: Connection = { api: 'responses', baseUrl: 'https://api.openai.com/v1', apiKey: 'k' };
    const out = await completeModel(c, { model: 'm', messages: [{ role: 'user', content: 'hi' }] }, { fetch });
    expect(out).toEqual({ text: 'Hi', reasoning: '', toolCalls: [{ type: 'tool-call', id: 'f1', name: 'look', input: { at: 3 } }], usage: { inputTokens: 9, outputTokens: 2 }, finish: 'tool-calls' });
    expect(seen[0]!.url).toBe('https://api.openai.com/v1/responses');
  });

  it('reads Messages: text, thinking, tool use, cache reads counted in', async () => {
    const { fetch, seen } = fakeFetch(() => sse([
      { type: 'message_start', message: { usage: { input_tokens: 3, output_tokens: 1, cache_read_input_tokens: 20 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'thinking' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'so' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Done' } },
      { type: 'content_block_stop', index: 1 },
      { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'tu1', name: 'look' } },
      { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"at"' } },
      { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: ':4}' } },
      { type: 'content_block_stop', index: 2 },
      { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 7 } },
      { type: 'message_stop' },
    ], true));
    const c: Connection = { api: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', apiKey: 'sk-ant' };
    expect(await collect(streamModel(c, { model: 'm', messages: [{ role: 'user', content: 'hi' }] }, { fetch }))).toEqual([
      { type: 'reasoning', text: 'so' }, { type: 'text', text: 'Done' },
      { type: 'tool-call', id: 'tu1', name: 'look', input: { at: 4 } },
      { type: 'usage', usage: { inputTokens: 23, outputTokens: 7, cachedTokens: 20 } },
      { type: 'finish', reason: 'tool-calls' },
    ]);
    expect(seen[0]!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(seen[0]!.headers).toMatchObject({ 'x-api-key': 'sk-ant', 'anthropic-version': '2023-06-01' });
    expect(seen[0]!.headers.authorization).toBeUndefined();
  });

  it('turns a refusal into a ModelApiError with the server\'s own message', async () => {
    const { fetch } = fakeFetch(() => Response.json({ error: { message: 'Invalid API key' } }, { status: 401 }));
    await expect(completeModel({ api: 'chat', baseUrl: 'https://x.test/v1', apiKey: 'bad' }, { model: 'm', messages: [] }, { fetch }))
      .rejects.toMatchObject({ name: 'ModelApiError', status: 401, message: 'Invalid API key', unauthorized: true });
  });

  it('reads events split across chunks and CRLF line ends', async () => {
    const res = sse([{ a: 1 }, 'x\r\ndata: y']);
    const out: string[] = [];
    for await (const e of readSse(res.body!)) out.push(e.data);
    expect(out).toEqual(['{"a":1}', 'x\ny']);
  });
});

describe('model lists', () => {
  it('reads every shape providers answer with, chat models only', () => {
    expect(modelIdsOf({ data: [{ id: 'gpt-x' }, { id: 'text-embedding-3-small' }, { id: 'whisper-1' }, { id: 'gpt-x' }] })).toEqual(['gpt-x']);
    expect(modelIdsOf([{ id: 'meta-llama/x', type: 'chat' }, { id: 'BAAI/bge-reranker' }])).toEqual(['meta-llama/x']);
    expect(modelIdsOf({ models: [{ name: 'models/gemini-x' }] }, 'models/')).toEqual(['gemini-x']);
  });

  it("follows Anthropic's pages with its own headers", async () => {
    const { fetch, seen } = fakeFetch((url) => (url.includes('after_id') ? Response.json({ data: [{ id: 'claude-b' }], has_more: false }) : Response.json({ data: [{ id: 'claude-a' }], has_more: true, last_id: 'claude-a' })));
    expect(await fetchModels({ api: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', apiKey: 'k' }, { fetch })).toEqual(['claude-a', 'claude-b']);
    expect(seen.map((s) => s.url)).toEqual(['https://api.anthropic.com/v1/models?limit=1000', 'https://api.anthropic.com/v1/models?limit=1000&after_id=claude-a']);
  });

  it('falls back to suggestions when a plan has no readable list, but not when the key is refused', async () => {
    const kimi = providerPreset('kimi-code')!;
    const down = fakeFetch(() => new Response('nope', { status: 404 }));
    expect(await presetModels(kimi, { api: 'anthropic', baseUrl: kimi.apis.anthropic!, apiKey: 'k' }, { fetch: down.fetch })).toEqual(kimi.suggested);
    const refused = fakeFetch(() => new Response('{}', { status: 401 }));
    expect(await checkConnection(kimi, { api: 'anthropic', baseUrl: kimi.apis.anthropic!, apiKey: 'k' }, { fetch: refused.fetch })).toMatchObject({ ok: false, reason: 'unauthorized' });
  });

  it('checks a provider with no list by asking the model the person named', async () => {
    const bedrock = providerPreset('bedrock')!;
    const { fetch, seen } = fakeFetch(() => sse([{ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }] }, '[DONE]']));
    const base = presetBaseUrl(bedrock, 'chat', { region: 'eu-west-1' });
    expect(base).toEqual({ ok: true, baseUrl: 'https://bedrock-runtime.eu-west-1.amazonaws.com/openai/v1' });
    const res = await checkConnection(bedrock, { api: 'chat', baseUrl: (base as { baseUrl: string }).baseUrl, apiKey: 'k' }, { fetch, model: 'openai.gpt-oss-120b-1:0' });
    expect(res).toEqual({ ok: true, models: ['openai.gpt-oss-120b-1:0'] });
    expect(seen[0]!.body).toMatchObject({ model: 'openai.gpt-oss-120b-1:0', max_tokens: 16 });
  });

  it('checks a Foundry Claude deployment through Messages with its deployment name', async () => {
    const preset = providerPreset('foundry-claude')!;
    const address = presetBaseUrl(preset, 'anthropic', { resource: 'my-foundry' });
    expect(address).toEqual({ ok: true, baseUrl: 'https://my-foundry.services.ai.azure.com/anthropic/v1' });
    const { fetch, seen } = fakeFetch(() => sse([
      { type: 'message_start', message: { usage: { input_tokens: 1 } } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'OK' } },
      { type: 'message_stop' },
    ], true));
    const res = await checkConnection(preset, { api: 'anthropic', baseUrl: (address as { baseUrl: string }).baseUrl, apiKey: 'key', auth: preset.auth }, { fetch, model: 'my-claude-deployment' });
    expect(res).toEqual({ ok: true, models: ['my-claude-deployment'] });
    expect(seen[0]).toMatchObject({ url: 'https://my-foundry.services.ai.azure.com/anthropic/v1/messages', method: 'POST' });
    expect(seen[0]!.headers).toMatchObject({ 'x-api-key': 'key', 'anthropic-version': '2023-06-01' });
    expect(seen[0]!.headers.authorization).toBeUndefined();
    expect(seen[0]!.body).toMatchObject({ model: 'my-claude-deployment' });
  });
});

describe('presets', () => {
  it('each has a base for its default shape, a key page, unique ids and filled templates', () => {
    const ids = new Set<string>();
    for (const p of PROVIDER_PRESETS) {
      expect(ids.has(p.id), p.id).toBe(false);
      ids.add(p.id);
      expect(p.apis[p.defaultApi], p.id).toMatch(/^https:\/\//);
      expect(presetApis(p)[0]).toBe(p.defaultApi);
      const values = Object.fromEntries((p.fields ?? []).map((f) => [f.id, f.default ?? 'x1']));
      for (const api of presetApis(p)) expect(presetBaseUrl(p, api, values), `${p.id} ${api}`).toMatchObject({ ok: true });
    }
    expect(presetBaseUrl(providerPreset('cloudflare')!, 'chat', {})).toEqual({ ok: false, missing: 'account' });
    expect(presetBaseUrl(providerPreset('cloudflare')!, 'chat', { account: 'abc123' })).toEqual({ ok: true, baseUrl: 'https://gateway.ai.cloudflare.com/v1/abc123/default/compat' });
    expect(presetBaseUrl(providerPreset('neon')!, 'chat', { host: 'https://ep-x.neon.tech/' })).toEqual({ ok: true, baseUrl: 'https://ep-x.neon.tech/v1' });
  });

  it('sends the key the way each server takes it', () => {
    expect(connectionHeaders({ api: 'anthropic', baseUrl: 'https://api.z.ai/api/anthropic/v1', apiKey: 'z' })).toEqual({ authorization: 'Bearer z', 'x-api-key': 'z', 'anthropic-version': '2023-06-01' });
    expect(connectionHeaders({ api: 'chat', baseUrl: 'http://127.0.0.1:11434/v1' })).toEqual({});
    expect(connectionHeaders({ api: 'chat', baseUrl: 'https://opencode.ai/zen/go/v1', apiKey: 'o', headers: { 'x-opencode-session': 's1' } })).toEqual({ authorization: 'Bearer o', 'x-opencode-session': 's1' });
  });
});

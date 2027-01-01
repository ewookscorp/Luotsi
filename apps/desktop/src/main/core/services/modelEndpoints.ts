/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
/**
 * Model connections (Settings › Agents › Add): model providers and servers handed to OpenCode as providers of its own.
 * A provider from @appubot/connections' list (Anthropic, OpenRouter, Bedrock, Z.ai…), Ollama, LM Studio or any server
 * of the user's own, each in the request shape it speaks: OpenAI Chat Completions through OpenCode's
 * `@ai-sdk/openai-compatible`, OpenAI Responses through `@ai-sdk/openai`, Anthropic Messages through
 * `@ai-sdk/anthropic` (all three ship inside OpenCode). They go in an inline config (`OPENCODE_CONFIG_CONTENT`, which
 * OpenCode merges over the user's own config) given to every OpenCode start with the saved keys
 * (`ProvidersService.secretEnv`). Endpoints and their keys live in `<dataDir>/model-endpoints.json` (0600); the wire
 * only says whether a key is saved.
 */
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkConnection, connectionHeaders, presetBaseUrl, providerPreset, type ApiStyle, type Connection } from '@appubot/connections';
import { newId, providerBase, slugify, type MethodParams, type MethodResult, type ModelEndpoint } from '@appubot/protocol';
import type { CoreCtx } from '../context';
import { errMsg, notFound, RpcError } from '../util';
import { t } from '../i18n';

interface StoredEndpoint extends Omit<ModelEndpoint, 'keySaved'> {
  apiKey?: string;
}

const FILE = 'model-endpoints.json';
const PROBE_TIMEOUT_MS = 6000;
/** OpenCode's own provider ids, which a custom endpoint must not replace */
const OPENCODE_PROVIDERS = new Set([
  'openai', 'anthropic', 'google', 'google-vertex', 'openrouter', 'groq', 'xai', 'mistral', 'deepseek', 'github-copilot',
  'opencode', 'amazon-bedrock', 'azure', 'vercel', 'togetherai', 'fireworks-ai', 'cerebras', 'huggingface', 'zai',
  'opencode-go', 'zai-coding-plan', 'ollama-cloud', 'kimi-for-coding', 'moonshotai', 'nvidia', 'deepinfra', 'baseten', 'morph',
  'cloudflare-ai-gateway', 'cloudflare-workers-ai', 'meta', 'llama', 'google-ai-plan',
]);

/** `http(s)://host[:port]/path` without a trailing slash, else an error worded for people. */
export function cleanBaseUrl(raw: string): string {
  let url: URL;
  try { url = new URL(raw.trim()); } catch { throw new RpcError('invalid_params', t('main.modelEndpoints.enterAddress', { example: 'http://127.0.0.1:11434/v1' })); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new RpcError('invalid_params', t('main.modelEndpoints.scheme'));
  url.hash = '';
  url.search = '';
  return url.toString().replace(/\/+$/, '');
}

/** The chat models in an OpenAI `/models` answer (`data[].id`), embedding models left out, sorted. */
export function modelIds(body: unknown): string[] {
  const data = (body as { data?: unknown })?.data ?? (body as { models?: unknown })?.models;
  if (!Array.isArray(data)) return [];
  const ids = data
    .map((m) => (typeof m === 'string' ? m : typeof m?.id === 'string' ? m.id : typeof m?.name === 'string' ? m.name : ''))
    .filter((id) => id && !/embed/i.test(id));
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}

/**
 * What OpenCode calls an endpoint: `ollama`, `lmstudio`, a provider's id, else its name as a slug, kept clear of
 * OpenCode's own and the others.
 */
export function providerKeyFor(e: Pick<ModelEndpoint, 'kind' | 'name' | 'preset'>, taken: Set<string>): string {
  const base = e.kind === 'openai' ? (e.preset && providerPreset(e.preset) ? e.preset : slugify(e.name) || 'custom') : e.kind;
  let key = OPENCODE_PROVIDERS.has(base) ? `${base}-custom` : base;
  for (let n = 2; taken.has(key); n++) key = `${OPENCODE_PROVIDERS.has(base) ? `${base}-custom` : base}-${n}`;
  return key;
}

/**
 * OpenCode's config as `OPENCODE_CONFIG_CONTENT` carries it: these endpoints as `provider` entries, and its Code Mode
 * off. OpenCode 2 starts the MCP servers a session brings but keeps their tools from the model: they sit in a catalog
 * reached only by writing JavaScript for its `execute` tool, so a bot had none of Luotsi's tools to call
 * (Luotsi#41). With `execute` denied OpenCode offers every tool to the model itself, as the other agents do.
 * OpenCode 1 has no such tool and ignores the rule; OpenCode 2.0 and 2.1 (`version`) have no other way to a server's
 * tools than Code Mode, so there it stays on.
 */
export function openCodeConfig(endpoints: StoredEndpoint[], version?: string): string {
  const provider = Object.fromEntries(endpoints.map((e) => {
    const api = e.api ?? 'chat';
    // what the AI SDK sends itself (its key, Anthropic's version) stays its own; the rest (a Messages server's Bearer
    // copy of the key, a session id the provider asks for) goes in as headers
    const own = new Set(api === 'anthropic' ? ['x-api-key', 'anthropic-version'] : ['authorization']);
    const headers = Object.fromEntries(Object.entries(connectionHeaders(connectionOf(e))).filter(([k]) => !own.has(k)));
    return [e.providerKey, {
      npm: OPENCODE_SDK[api],
      name: e.name,
      options: { baseURL: e.baseUrl, ...(e.apiKey ? { apiKey: e.apiKey } : {}), ...(Object.keys(headers).length ? { headers } : {}) },
      models: Object.fromEntries(e.models.map((m) => [m, { name: m }])),
    }];
  }));
  const codeModeOnly = /^v?2\.[01]\./.test(version ?? '');
  return JSON.stringify({
    $schema: 'https://opencode.ai/config.json',
    permission: codeModeOnly ? {} : { execute: 'deny' },
    ...(endpoints.length ? { provider } : {}),
  });
}

/** The AI SDK provider inside OpenCode for each request shape. */
const OPENCODE_SDK: Record<ApiStyle, string> = { chat: '@ai-sdk/openai-compatible', responses: '@ai-sdk/openai', anthropic: '@ai-sdk/anthropic' };

/** A saved endpoint as a connection: its shape, address, key, and the session header its provider asks for. */
export function connectionOf(e: Pick<StoredEndpoint, 'id' | 'baseUrl' | 'apiKey' | 'api' | 'preset'>): Connection {
  const preset = providerPreset(e.preset);
  const session = preset?.sessionHeader;
  return { api: e.api ?? 'chat', baseUrl: e.baseUrl, ...(e.apiKey ? { apiKey: e.apiKey } : {}), ...(preset?.auth ? { auth: preset.auth } : {}), ...(session ? { headers: { [session]: e.id } } : {}) };
}

/** The address to use: a provider's own (from its fields) when it is one, else the one typed in, cleaned. */
function endpointAddress(p: { baseUrl: string; preset?: string; api?: ApiStyle; fields?: Record<string, string> }): string {
  const preset = providerPreset(p.preset);
  if (!preset) return cleanBaseUrl(p.baseUrl);
  const api = p.api && preset.apis[p.api] ? p.api : preset.defaultApi;
  const r = presetBaseUrl(preset, api, p.fields);
  if (!r.ok) throw new RpcError('invalid_params', t('main.modelEndpoints.needField', { field: preset.fields?.find((f) => f.id === r.missing)?.label ?? r.missing }));
  return r.baseUrl;
}

export class ModelEndpointsService {
  private items: StoredEndpoint[] | null = null;

  constructor(private ctx: CoreCtx) {}

  list(): ModelEndpoint[] {
    return this.read().map(({ apiKey, ...e }) => ({ ...e, keySaved: !!apiKey }));
  }

  /** A server by the provider key OpenCode knows it as, with its saved key: for Hey Appu's planner, which calls it directly. */
  server(providerKey: string): { baseUrl: string; apiKey?: string; name: string; api: ApiStyle } | undefined {
    const e = this.read().find((x) => x.providerKey === providerKey);
    return e ? { baseUrl: e.baseUrl, name: e.name, api: e.api ?? 'chat', ...(e.apiKey ? { apiKey: e.apiKey } : {}) } : undefined;
  }

  /** The environment OpenCode starts with: its inline config (`version`: the OpenCode it is for, when known). */
  openCodeEnv(version?: string): Record<string, string> {
    return { OPENCODE_CONFIG_CONTENT: openCodeConfig(this.read(), version) };
  }

  /** Ask the server for its models; an address without `/v1` that fails is tried again with it. */
  async probe(p: MethodParams<'endpoints.probe'>): Promise<MethodResult<'endpoints.probe'>> {
    const apiKey = p.apiKey?.trim() || (p.id ? this.read().find((e) => e.id === p.id)?.apiKey : undefined);
    if (p.preset || (p.api && p.api !== 'chat')) return this.check(p, apiKey);
    const baseUrl = cleanBaseUrl(p.baseUrl);
    const first = await this.fetchModels(baseUrl, apiKey);
    if (!first.ok && !/\/v1$/.test(baseUrl)) {
      const again = await this.fetchModels(`${baseUrl}/v1`, apiKey);
      if (again.ok) return { ...again, baseUrl: `${baseUrl}/v1` };
    }
    return { ...first, baseUrl };
  }

  /** A provider's models, or a server of the user's own in the Responses or Messages shape, read through its connection. */
  private async check(p: MethodParams<'endpoints.probe'>, apiKey: string | undefined): Promise<MethodResult<'endpoints.probe'>> {
    const preset = providerPreset(p.preset);
    const baseUrl = endpointAddress(p);
    const api: ApiStyle = preset ? (p.api && preset.apis[p.api] ? p.api : preset.defaultApi) : p.api ?? 'chat';
    const conn = connectionOf({ id: p.id ?? 'probe', baseUrl, api, ...(apiKey ? { apiKey } : {}), ...(preset ? { preset: preset.id } : {}) });
    const res = await checkConnection(preset, conn, { fetch: this.ctx.deps.fetch ?? fetch, signal: AbortSignal.timeout(preset?.models === 'none' ? 30_000 : PROBE_TIMEOUT_MS * 2), ...(p.model ? { model: p.model } : {}) });
    if (res.ok) return { ok: true, models: res.models, baseUrl };
    const error = res.reason === 'unauthorized' ? t('main.modelEndpoints.refused')
      : res.reason === 'no-models' ? t('main.modelEndpoints.noModels')
        : res.reason === 'unreachable' ? (/abort|timeout/i.test(res.message ?? '') ? t('main.modelEndpoints.timeout') : t('main.modelEndpoints.nothingThere'))
          : res.status ? `${t('main.modelEndpoints.status', { status: res.status })}${res.message ? ` ${res.message}` : ''}` : res.message ?? '';
    return { ok: false, models: [], baseUrl, error };
  }

  private async fetchModels(baseUrl: string, apiKey?: string): Promise<Omit<MethodResult<'endpoints.probe'>, 'baseUrl'>> {
    const f = this.ctx.deps.fetch ?? fetch;
    try {
      const res = await f(`${baseUrl}/models`, {
        headers: { accept: 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      if (res.status === 401 || res.status === 403) return { ok: false, models: [], error: t('main.modelEndpoints.refused') };
      if (!res.ok) return { ok: false, models: [], error: t('main.modelEndpoints.status', { status: res.status }) };
      const models = modelIds(await res.json());
      return models.length ? { ok: true, models } : { ok: false, models: [], error: t('main.modelEndpoints.noModels') };
    } catch (e) {
      const msg = errMsg(e);
      return { ok: false, models: [], error: /abort|timeout/i.test(msg) ? t('main.modelEndpoints.timeout') : /ECONNREFUSED|fetch failed/i.test(msg) ? t('main.modelEndpoints.nothingThere') : msg };
    }
  }

  async save(p: MethodParams<'endpoints.save'>): Promise<ModelEndpoint> {
    const all = this.read();
    const prev = p.id ? all.find((e) => e.id === p.id) : undefined;
    if (p.id && !prev) throw notFound('Endpoint', p.id);
    const preset = providerPreset(p.preset);
    const api: ApiStyle = preset ? (p.api && preset.apis[p.api] ? p.api : preset.defaultApi) : p.api ?? 'chat';
    const baseUrl = endpointAddress({ ...p, api });
    const models = [...new Set(p.models.map((m) => m.trim()).filter(Boolean))];
    const apiKey = p.apiKey === undefined ? prev?.apiKey : p.apiKey.trim() || undefined;
    const others = all.filter((e) => e.id !== prev?.id);
    // the key OpenCode knows it by stays as it was (chats on its models keep them), unless the kind changed
    const providerKey = prev && prev.kind === p.kind && prev.preset === preset?.id ? prev.providerKey : providerKeyFor({ kind: p.kind, name: p.name, ...(preset ? { preset: preset.id } : {}) }, new Set(others.map((e) => e.providerKey)));
    const fields = preset?.fields?.length && p.fields ? Object.fromEntries(preset.fields.flatMap((f) => (p.fields![f.id] ? [[f.id, p.fields![f.id]!.trim()]] : []))) : undefined;
    const next: StoredEndpoint = {
      id: prev?.id ?? newId('ep'), kind: p.kind, name: p.name.trim(), baseUrl, models, providerKey,
      createdAt: prev?.createdAt ?? Date.now(), ...(apiKey ? { apiKey } : {}),
      ...(preset ? { preset: preset.id } : {}), ...(api !== 'chat' ? { api } : {}), ...(fields && Object.keys(fields).length ? { fields } : {}),
    };
    this.write(prev ? all.map((e) => (e.id === prev.id ? next : e)) : [...all, next]);
    await this.changed();
    return this.list().find((e) => e.id === next.id)!;
  }

  async delete(id: string): Promise<{ ok: true }> {
    const all = this.read();
    if (!all.some((e) => e.id === id)) throw notFound('Endpoint', id);
    this.write(all.filter((e) => e.id !== id));
    await this.changed();
    return { ok: true };
  }

  /** OpenCode starts again with the new config: its chats at their next turn, its model list read again. */
  private async changed(): Promise<void> {
    const isOpenCode = (id: string) => providerBase(id) === 'opencode';
    this.ctx.s.chat.restartAgents(isOpenCode);
    for (const p of this.ctx.s.providers.list().filter((x) => isOpenCode(x.id))) this.ctx.s.providers.forgetChoices(p.id);
    await this.ctx.s.providers.refresh(this.ctx.s.providers.list().filter((x) => isOpenCode(x.id)).map((x) => x.id)).catch(() => undefined);
  }

  private read(): StoredEndpoint[] {
    if (this.items) return this.items;
    try {
      const raw = JSON.parse(readFileSync(join(this.ctx.paths.dataDir, FILE), 'utf8')) as unknown;
      this.items = Array.isArray(raw) ? (raw as StoredEndpoint[]) : [];
    } catch {
      this.items = [];
    }
    return this.items;
  }

  /** Written for this user only (0600): it holds API keys. */
  private write(items: StoredEndpoint[]): void {
    this.items = items;
    const file = join(this.ctx.paths.dataDir, FILE);
    try {
      mkdirSync(this.ctx.paths.dataDir, { recursive: true });
      writeFileSync(file, JSON.stringify(items, null, 2), { mode: 0o600 });
      chmodSync(file, 0o600);
    } catch (e) {
      throw new RpcError('internal', t('main.modelEndpoints.saveFailed', { error: errMsg(e) }));
    }
  }
}

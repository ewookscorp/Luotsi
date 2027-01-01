/* Modified for Luotsi on 2026-12-21: local desktop navigation and user-selected models. */
/**
 * The model providers a person can connect with a key, as data: where each one's API is for each request shape it
 * speaks, which shape to use by default, how its key is sent, the extra values its address needs (a region, an
 * account id), whether it lists its models, and the one thing to know about its terms. Adding a provider that speaks
 * one of the three shapes is a new entry here, nothing else.
 */
import type { ApiStyle, AuthStyle } from './types';

/** A value the base address needs: `{region}`, `{account}`… in `apis`. */
export interface PresetField {
  id: string;
  label: string;
  placeholder?: string;
  default?: string;
}

/**
 * The one thing about a provider's terms to show beside it (never a block): `interactive`, its plan is for turns a
 * person starts; `trial`, its free key is for trying it out, not production; `us`, it serves only the US;
 * `supported-tools`, its plan works only in tools it supports (OpenCode, which runs it here, is one); `personal`,
 * the plan is one person's.
 */
export type PresetNote = 'interactive' | 'trial' | 'us' | 'supported-tools' | 'personal';

export interface ProviderPreset {
  id: string;
  name: string;
  /** `key`: a pay-as-you-go API key; `plan`: a subscription that hands out a key */
  kind: 'key' | 'plan';
  /** each request shape it speaks, at its base address (`{field}` filled from `fields`) */
  apis: Partial<Record<ApiStyle, string>>;
  defaultApi: ApiStyle;
  auth?: AuthStyle;
  fields?: PresetField[];
  /** `list`: its `/models` answers with the models the key can use; `none`: it has no list, so models are typed */
  models: 'list' | 'none';
  /** models to start with when it has no list, or until the list is read */
  suggested?: string[];
  note?: PresetNote;
  /** where a person gets a key */
  keyUrl?: string;
  /** a header with a stable id per connection that the provider asks clients to send */
  sessionHeader?: string;
  /** the provider's own model ids carry a prefix to drop (`models/`) */
  modelPrefix?: string;
}

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  { id: 'mistral', name: 'Mistral', kind: 'key', apis: { chat: 'https://api.mistral.ai/v1' }, defaultApi: 'chat', models: 'list', keyUrl: 'https://console.mistral.ai' },
  { id: 'anthropic', name: 'Anthropic', kind: 'key', apis: { anthropic: 'https://api.anthropic.com/v1' }, defaultApi: 'anthropic', auth: 'x-api-key', models: 'list', keyUrl: 'https://console.anthropic.com/settings/keys' },
  {
    id: 'foundry-claude', name: 'Microsoft Foundry · Claude', kind: 'key',
    apis: { anthropic: 'https://{resource}.services.ai.azure.com/anthropic/v1' }, defaultApi: 'anthropic', auth: 'x-api-key',
    fields: [{ id: 'resource', label: 'Foundry resource name', placeholder: 'my-foundry-resource' }],
    models: 'none', keyUrl: 'https://ai.azure.com',
  },
  { id: 'openai', name: 'OpenAI', kind: 'key', apis: { responses: 'https://api.openai.com/v1', chat: 'https://api.openai.com/v1' }, defaultApi: 'responses', models: 'list', keyUrl: 'https://platform.openai.com/api-keys' },
  { id: 'openrouter', name: 'OpenRouter', kind: 'key', apis: { chat: 'https://openrouter.ai/api/v1' }, defaultApi: 'chat', models: 'list', keyUrl: 'https://openrouter.ai/settings/keys' },
  { id: 'google', name: 'Google Gemini', kind: 'key', apis: { chat: 'https://generativelanguage.googleapis.com/v1beta/openai' }, defaultApi: 'chat', models: 'list', modelPrefix: 'models/', keyUrl: 'https://aistudio.google.com/apikey' },
  { id: 'xai', name: 'xAI', kind: 'key', apis: { chat: 'https://api.x.ai/v1', responses: 'https://api.x.ai/v1' }, defaultApi: 'chat', models: 'list', keyUrl: 'https://console.x.ai' },
  { id: 'baseten', name: 'Baseten', kind: 'key', apis: { chat: 'https://inference.baseten.co/v1' }, defaultApi: 'chat', models: 'list', keyUrl: 'https://app.baseten.co/settings/api_keys' },
  { id: 'vercel', name: 'Vercel AI Gateway', kind: 'key', apis: { chat: 'https://ai-gateway.vercel.sh/v1' }, defaultApi: 'chat', models: 'list', keyUrl: 'https://vercel.com/dashboard/ai-gateway' },
  { id: 'nvidia', name: 'NVIDIA', kind: 'key', apis: { chat: 'https://integrate.api.nvidia.com/v1' }, defaultApi: 'chat', models: 'list', note: 'trial', keyUrl: 'https://build.nvidia.com' },
  { id: 'fireworks', name: 'Fireworks', kind: 'key', apis: { chat: 'https://api.fireworks.ai/inference/v1' }, defaultApi: 'chat', models: 'list', keyUrl: 'https://app.fireworks.ai/settings/users/api-keys' },
  {
    id: 'bedrock', name: 'Amazon Bedrock', kind: 'key', apis: { chat: 'https://bedrock-runtime.{region}.amazonaws.com/openai/v1' }, defaultApi: 'chat',
    fields: [{ id: 'region', label: 'Region', placeholder: 'us-east-1', default: 'us-east-1' }], models: 'none', keyUrl: 'https://console.aws.amazon.com/bedrock/home#/api-keys',
  },
  { id: 'meta', name: 'Meta Model API', kind: 'key', apis: { responses: 'https://api.meta.ai/v1', chat: 'https://api.meta.ai/v1' }, defaultApi: 'responses', models: 'list', keyUrl: 'https://dev.meta.ai' },
  {
    id: 'cloudflare', name: 'Cloudflare AI Gateway', kind: 'key', apis: { chat: 'https://gateway.ai.cloudflare.com/v1/{account}/{gateway}/compat' }, defaultApi: 'chat',
    fields: [{ id: 'account', label: 'Account ID' }, { id: 'gateway', label: 'Gateway', default: 'default' }], models: 'none', keyUrl: 'https://dash.cloudflare.com/?to=/:account/ai/ai-gateway',
  },
  {
    id: 'neon', name: 'Neon AI Gateway', kind: 'key', apis: { chat: 'https://{host}/v1' }, defaultApi: 'chat',
    fields: [{ id: 'host', label: 'Branch host', placeholder: 'ep-example.neon.tech' }], models: 'list', keyUrl: 'https://console.neon.tech',
  },
  { id: 'ramp', name: 'Ramp Router', kind: 'key', apis: { responses: 'https://api.router.com/v1', anthropic: 'https://api.router.com/v1' }, defaultApi: 'responses', models: 'list', note: 'us', keyUrl: 'https://router.com' },
  { id: 'together', name: 'Together AI', kind: 'key', apis: { chat: 'https://api.together.ai/v1' }, defaultApi: 'chat', models: 'list', keyUrl: 'https://api.together.ai/settings/api-keys' },
  { id: 'deepinfra', name: 'DeepInfra', kind: 'key', apis: { chat: 'https://api.deepinfra.com/v1/openai' }, defaultApi: 'chat', models: 'list', keyUrl: 'https://deepinfra.com/dash/api_keys' },
  { id: 'opencode-go', name: 'OpenCode Go', kind: 'plan', apis: { chat: 'https://opencode.ai/zen/go/v1', anthropic: 'https://opencode.ai/zen/go/v1' }, defaultApi: 'chat', models: 'list', sessionHeader: 'x-opencode-session', keyUrl: 'https://opencode.ai/auth' },
  { id: 'zai', name: 'GLM Coding Plan', kind: 'plan', apis: { chat: 'https://api.z.ai/api/coding/paas/v4', anthropic: 'https://api.z.ai/api/anthropic/v1' }, defaultApi: 'chat', models: 'list', note: 'supported-tools', keyUrl: 'https://z.ai/manage-apikey/apikey-list' },
  { id: 'ollama-cloud', name: 'Ollama Cloud', kind: 'plan', apis: { chat: 'https://ollama.com/v1', anthropic: 'https://ollama.com/v1' }, defaultApi: 'chat', models: 'list', keyUrl: 'https://ollama.com/settings/keys' },
  { id: 'kimi-code', name: 'Kimi Code', kind: 'plan', apis: { anthropic: 'https://api.kimi.ai/coding/v1', chat: 'https://api.kimi.ai/coding/v1' }, defaultApi: 'anthropic', models: 'list', suggested: ['k3.1-pro', 'kimi-for-coding'], note: 'interactive', keyUrl: 'https://www.kimi.com/code' },
  { id: 'morph', name: 'Morph Ultra', kind: 'plan', apis: { chat: 'https://api.morphllm.com/v1', anthropic: 'https://api.morphllm.com/v1' }, defaultApi: 'chat', models: 'list', suggested: ['morph-kimik31', 'morph-dsv41flash'], note: 'personal', keyUrl: 'https://morphllm.com/dashboard/api-keys' },
];

/** A server of the person's own: any address, any of the three shapes. */
export const CUSTOM_PRESET_ID = 'custom';

export function providerPreset(id: string | undefined): ProviderPreset | undefined {
  return id ? PROVIDER_PRESETS.find((p) => p.id === id) : undefined;
}

/** The base address for `api` with the fields filled in, or an error naming the first one missing. */
export function presetBaseUrl(p: ProviderPreset, api: ApiStyle, values: Record<string, string> = {}): { ok: true; baseUrl: string } | { ok: false; missing: string } {
  const template = p.apis[api] ?? p.apis[p.defaultApi]!;
  let missing: string | undefined;
  const baseUrl = template.replace(/\{(\w+)\}/g, (_, id: string) => {
    const v = (values[id] ?? p.fields?.find((f) => f.id === id)?.default ?? '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
    if (!v || !/^[\w.-]+$/.test(v)) missing ??= id;
    return v;
  });
  return missing ? { ok: false, missing } : { ok: true, baseUrl };
}

/** The shapes a preset speaks, its default first. */
export function presetApis(p: ProviderPreset): ApiStyle[] {
  const all = Object.keys(p.apis) as ApiStyle[];
  return [p.defaultApi, ...all.filter((a) => a !== p.defaultApi)];
}

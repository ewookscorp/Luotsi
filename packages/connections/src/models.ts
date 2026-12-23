/**
 * A connection's models, as its `/models` answers: OpenAI's `{ data: [{ id }] }` (most), a bare array (Together),
 * `{ models: [...] }` (some gateways), Anthropic's pages (`has_more`, `last_id`). Models that can't chat
 * (embeddings, speech, images, moderation) are left out.
 */
import { connectionHeaders, joinUrl, send } from './http';
import type { ProviderPreset } from './presets';
import type { CallOptions, Connection } from './types';

const NOT_CHAT = /(^|[-_/.:])(embed|embedding|embeddings|whisper|tts|transcribe|dall-e|image-gen|moderation|rerank|reranker)([-_/.:]|$)|text-embedding/i;

/** The model ids in one `/models` answer, chat models only, in the server's order without repeats. */
export function modelIdsOf(body: unknown, prefix?: string): string[] {
  const list = Array.isArray(body) ? body : (body as { data?: unknown })?.data ?? (body as { models?: unknown })?.models;
  if (!Array.isArray(list)) return [];
  const ids = list
    .map((m) => (typeof m === 'string' ? m : typeof m?.id === 'string' ? m.id : typeof m?.name === 'string' ? m.name : typeof m?.model === 'string' ? m.model : ''))
    .map((id: string) => (prefix && id.startsWith(prefix) ? id.slice(prefix.length) : id))
    .filter((id: string) => id && !NOT_CHAT.test(id));
  return [...new Set(ids)];
}

/** Ask the connection for its models (every page). Throws `ModelApiError` when it refuses or can't be reached. */
export async function fetchModels(c: Connection, o: CallOptions & { prefix?: string } = {}): Promise<string[]> {
  const headers = { accept: 'application/json', ...connectionHeaders(c) };
  const out: string[] = [];
  let after: string | undefined;
  for (let page = 0; page < 20; page++) {
    const url = joinUrl(c.baseUrl, 'models') + (c.api === 'anthropic' ? `?limit=1000${after ? `&after_id=${encodeURIComponent(after)}` : ''}` : '');
    const body = await (await send(url, { headers }, o)).json() as { has_more?: boolean; last_id?: string };
    out.push(...modelIdsOf(body, o.prefix));
    if (c.api !== 'anthropic' || !body?.has_more || !body.last_id) break;
    after = body.last_id;
  }
  return [...new Set(out)];
}

/**
 * The models to offer for a connection to `preset`: its list when it has one (falling back to its suggestions when
 * the list can't be read and it has some), else its suggestions.
 */
export async function presetModels(preset: ProviderPreset | undefined, c: Connection, o: CallOptions = {}): Promise<string[]> {
  if (preset?.models === 'none') return [...(preset.suggested ?? [])];
  try {
    const ids = await fetchModels(c, { ...o, ...(preset?.modelPrefix ? { prefix: preset.modelPrefix } : {}) });
    return ids.length ? ids : [...(preset?.suggested ?? [])];
  } catch (e) {
    if (preset?.suggested?.length && !(e as { unauthorized?: boolean }).unauthorized) return [...preset.suggested];
    throw e;
  }
}

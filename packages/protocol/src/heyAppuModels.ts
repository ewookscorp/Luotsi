/**
 * Which agents and models Hey Appu can plan and check with, read the same way by the desktop's model resolver and by
 * Settings › Hey Appu (which greys out a row with no fast path and marks Slow ones): the ids chat's model picker
 * saves, the API model each Claude id runs, and what each agent's pick supports before any key is looked at.
 */
import { APPUBOT_AI_DEFAULT_MODEL, APPUBOT_AI_PROVIDER_ID } from './cloud';
import { providerBase } from './util';

/** Claude Code's aliases, as a picker may save them, and the model each runs */
const CLAUDE_ALIASES: Record<string, string> = {
  haiku: 'claude-haiku-5-5',
  sonnet: 'claude-sonnet-5-5',
  opus: 'claude-opus-5-5',
  fable: 'claude-fable-5-1',
  default: APPUBOT_AI_DEFAULT_MODEL,
};

/** A Claude model's API id: an alias resolved, a context suffix (`[1m]`) and a cloud prefix taken off. Absent: Haiku. */
export function claudeApiModel(id: string | undefined): string {
  if (!id) return APPUBOT_AI_DEFAULT_MODEL;
  const bare = id.trim().toLowerCase().replace(/\[[^\]]*\]$/, '').replace(/^(?:[a-z]{2,4}\.)?anthropic\./, '');
  return CLAUDE_ALIASES[bare] ?? bare;
}

/** Claude's bigger models take well over a second a turn: Slow. Haiku isn't. */
export function claudeSlow(apiModel: string): boolean {
  return !/^claude-haiku-/.test(apiModel);
}

/**
 * An OpenCode model id (`openrouter/google/gemini-3.1-flash-lite`, `ollama/qwen3`) split into the provider it goes
 * through and the model's own id there.
 */
export function openCodeModel(id: string): { provider: string; model: string } | undefined {
  const at = id.indexOf('/');
  if (at <= 0 || at === id.length - 1) return undefined;
  return { provider: id.slice(0, at), model: id.slice(at + 1) };
}

/** How a picked agent and model can serve Hey Appu: planner `fast`, `slow` (marked Slow) or `none` (greyed); fast checks or not. */
export interface HeyAppuPickSupport { planner: 'fast' | 'slow' | 'none'; fastCheck: boolean }

/** What an agent's model supports before any key is looked at (a key or sign-in is checked when a run starts). */
export function heyAppuPickSupport(providerId: string, modelId?: string): HeyAppuPickSupport {
  const base = providerBase(providerId);
  if (providerId === APPUBOT_AI_PROVIDER_ID || base === 'claude-code') {
    const slow = claudeSlow(claudeApiModel(modelId));
    return { planner: slow ? 'slow' : 'fast', fastCheck: !slow };
  }
  if (base === 'codex') return { planner: 'slow', fastCheck: false };
  if (base === 'grok') return { planner: 'fast', fastCheck: false };
  if (base === 'opencode') {
    const m = modelId ? openCodeModel(modelId) : undefined;
    if (!m || m.provider === 'opencode') return { planner: 'none', fastCheck: false };
    return { planner: m.provider === 'ollama' || m.provider === 'lmstudio' ? 'slow' : 'fast', fastCheck: false };
  }
  return { planner: 'none', fastCheck: false };
}

/** the companies OpenCode reaches with the person's own key, by its provider key */
const OPENCODE_COMPANIES: Record<string, string> = { openrouter: 'OpenRouter', groq: 'Groq', google: 'Google', openai: 'OpenAI', xai: 'xAI' };
/** OpenCode providers that are servers on this computer */
const LOCAL_PROVIDERS = new Set(['ollama', 'lmstudio']);

/**
 * The company a pick sends the screen to (consent is per company), as the desktop's planners and fast checks name it;
 * null when no screen leaves this computer (a local server, or a pick with no fast path). Automatic (no pick) is
 * AppuBot AI: Anthropic. A custom model server is its provider key unless the caller knows it runs on this computer.
 */
export function heyAppuCompany(providerId: string | undefined, modelId?: string, opts: { localServer?: boolean } = {}): string | null {
  if (!providerId || providerId === APPUBOT_AI_PROVIDER_ID) return 'Anthropic';
  const base = providerBase(providerId);
  if (base === 'claude-code') return 'Anthropic';
  if (base === 'codex') return 'OpenAI';
  if (base === 'grok') return 'xAI';
  if (base === 'opencode') {
    const m = modelId ? openCodeModel(modelId) : undefined;
    if (!m || m.provider === 'opencode') return null;
    const known = OPENCODE_COMPANIES[m.provider];
    if (known) return known;
    return opts.localServer || LOCAL_PROVIDERS.has(m.provider) ? null : m.provider;
  }
  return null;
}

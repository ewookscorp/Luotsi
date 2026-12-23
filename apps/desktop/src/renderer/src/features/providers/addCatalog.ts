/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
/**
 * Settings › Agents › Add: one list of everything that can be added, agents and model providers alike, by brand. A
 * brand with more than one way in is one row (Claude: its agent, or a key; Ollama: on this computer, or its cloud plan),
 * opened to pick the way. The agents come from the ACP registry (the ones that can't run here too, each with why), the
 * built-ins from the agents list, the providers from @appubot/connections' presets.
 */
import { PROVIDER_PRESETS, type ProviderPreset } from '@appubot/connections';
import type { Provider, RegistryAgent, RegistryUnavailableAgent } from '@appubot/protocol';

/** An agent: one built into Luotsi (`provider`), one from the registry to add, or one that can't run here. */
export interface AgentWay {
  kind: 'agent';
  account?: 'microsoft365';
  name: string;
  description: string;
  /** the agent as it is on this computer: a built-in, or a registry agent already added */
  provider?: Provider;
  registry?: RegistryAgent;
  unavailable?: RegistryUnavailableAgent;
}

export type Way =
  | AgentWay
  | { kind: 'key'; preset: ProviderPreset }
  | { kind: 'local'; type: 'ollama' | 'lmstudio' }
  | { kind: 'server' }
  | { kind: 'command' };

export interface AddItem {
  key: string;
  name: string;
  /** what draws its mark: an agent's (built-in or registry icon), a connection's, or a line icon */
  mark: { agentId?: string; iconSvg?: string; connection?: string; icon?: 'server' | 'command' };
  ways: Way[];
  /** lower-case words it is found by */
  terms: string;
}

/** Brands with more than one way in, by the agent's registry id and the provider's preset id. */
const BRANDS: readonly { key: string; name: string; agent?: string; builtin?: string; preset?: string; local?: 'ollama' }[] = [
  { key: 'claude', name: 'Claude', builtin: 'claude-code', preset: 'anthropic' },
  { key: 'openai', name: 'OpenAI', builtin: 'codex', preset: 'openai' },
  { key: 'grok', name: 'Grok', builtin: 'grok', preset: 'xai' },
  { key: 'gemini', name: 'Gemini', agent: 'gemini', preset: 'google' },
  { key: 'kimi', name: 'Kimi', agent: 'kimi-code', preset: 'kimi-code' },
  { key: 'opencode', name: 'OpenCode', builtin: 'opencode', preset: 'opencode-go' },
  { key: 'ollama', name: 'Ollama', local: 'ollama', preset: 'ollama-cloud' },
];

/** First in the list, in this order (the most asked for); the rest by name. */
const FIRST = ['mistral', 'ollama', 'claude', 'openai', 'gemini', 'lmstudio', 'opencode', 'grok', 'copilot', 'openrouter', 'cursor'];

/** The registry ids of the built-ins (their row is the built-in's). */
const BUILTIN_OF_REGISTRY: Record<string, string> = { 'claude-acp': 'claude-code', 'codex-acp': 'codex', cursor: 'cursor', 'github-copilot-cli': 'copilot', 'grok-build': 'grok', opencode: 'opencode' };

export function buildAddCatalog(input: { providers: readonly Provider[]; agents: readonly RegistryAgent[]; unavailable: readonly RegistryUnavailableAgent[] }): AddItem[] {
  const items: AddItem[] = [];
  const builtins = new Map(input.providers.filter((p) => p.builtin && !p.profile).map((p) => [p.id, p]));
  const usedAgents = new Set<string>();
  const usedPresets = new Set<string>();

  const agentWay = (a: RegistryAgent): AgentWay => ({
    kind: 'agent', name: a.name, description: a.description, registry: a,
    ...(a.providerId ? { provider: input.providers.find((p) => p.id === a.providerId) } : {}),
  });
  const builtinWay = (p: Provider): AgentWay => ({ kind: 'agent', name: p.name, description: p.description ?? '', provider: p });
  const keyWay = (id: string): Way | undefined => { const preset = PROVIDER_PRESETS.find((p) => p.id === id); if (!preset) return undefined; usedPresets.add(id); return { kind: 'key', preset }; };

  for (const b of BRANDS) {
    const ways: Way[] = [];
    let agentId: string | undefined;
    let iconSvg: string | undefined;
    if (b.builtin) {
      const p = builtins.get(b.builtin);
      if (p) { ways.push(builtinWay(p)); agentId = p.id; }
      usedAgents.add(b.builtin);
    }
    if (b.agent) {
      const a = input.agents.find((x) => x.id === b.agent);
      if (a) { ways.push(agentWay(a)); agentId = a.providerId ?? a.id; iconSvg = a.iconSvg; }
      usedAgents.add(b.agent);
    }
    if (b.local) ways.push({ kind: 'local', type: b.local });
    const key = b.preset ? keyWay(b.preset) : undefined;
    if (key) ways.push(key);
    if (!ways.length) continue;
    const terms = [b.name, ...ways.map(wayTerms)].join(' ');
    items.push({ key: b.key, name: b.name, mark: agentId || iconSvg ? { ...(agentId ? { agentId } : {}), ...(iconSvg ? { iconSvg } : {}) } : { connection: b.preset ?? b.local! }, ways, terms: terms.toLowerCase() });
  }

  for (const p of builtins.values()) {
    if (usedAgents.has(p.id)) continue;
    items.push({ key: p.id, name: p.name, mark: { agentId: p.id }, ways: [builtinWay(p)], terms: `${p.name} ${p.id} ${p.description ?? ''}`.toLowerCase() });
    if (p.id === 'copilot') items.push({
      key: 'microsoft365', name: 'Microsoft 365 Copilot', mark: { agentId: p.id },
      ways: [{ ...builtinWay(p), account: 'microsoft365', description: '' }],
      terms: 'microsoft 365 m365 office entra copilot cli organization preview esikatselu',
    });
  }
  for (const a of input.agents) {
    if (usedAgents.has(a.id) || a.builtinId || BUILTIN_OF_REGISTRY[a.id]) continue;
    items.push({ key: `agent:${a.id}`, name: a.name, mark: { agentId: a.providerId ?? a.id, ...(a.iconSvg ? { iconSvg: a.iconSvg } : {}) }, ways: [agentWay(a)], terms: `${a.name} ${a.id} ${a.description}`.toLowerCase() });
  }
  for (const u of input.unavailable) {
    // another entry's old id is the same agent, listed once already
    if (u.reason === 'alias' || usedAgents.has(u.id)) continue;
    items.push({ key: `agent:${u.id}`, name: u.name, mark: { agentId: u.id, ...(u.iconSvg ? { iconSvg: u.iconSvg } : {}) }, ways: [{ kind: 'agent', name: u.name, description: u.description, unavailable: u }], terms: `${u.name} ${u.id} ${u.description}`.toLowerCase() });
  }
  for (const preset of PROVIDER_PRESETS) {
    if (usedPresets.has(preset.id)) continue;
    items.push({ key: preset.id, name: preset.name, mark: { connection: preset.id }, ways: [{ kind: 'key', preset }], terms: `${preset.name} ${preset.id}`.toLowerCase() });
  }
  items.push({ key: 'lmstudio', name: 'LM Studio', mark: { connection: 'lmstudio' }, ways: [{ kind: 'local', type: 'lmstudio' }], terms: 'lm studio lmstudio local' });

  const rank = (i: AddItem) => { const n = FIRST.indexOf(i.key); return n < 0 ? FIRST.length : n; };
  items.sort((a, b) => rank(a) - rank(b) || Number(isUnavailable(a)) - Number(isUnavailable(b)) || a.name.localeCompare(b.name));
  items.push(
    { key: 'server', name: '', mark: { icon: 'server' }, ways: [{ kind: 'server' }], terms: 'own server custom endpoint openai anthropic compatible base url vllm llama.cpp' },
    { key: 'command', name: '', mark: { icon: 'command' }, ways: [{ kind: 'command' }], terms: 'own agent custom command acp stdio' },
  );
  return items;
}

function wayTerms(w: Way): string {
  if (w.kind === 'agent') return `${w.name} ${w.registry?.id ?? w.provider?.id ?? ''}`;
  if (w.kind === 'key') return `${w.preset.name} ${w.preset.id}`;
  if (w.kind === 'local') return w.type;
  return '';
}

export function isUnavailable(i: AddItem): boolean {
  return i.ways.length === 1 && i.ways[0]!.kind === 'agent' && !!i.ways[0]!.unavailable;
}

/** Whether something of it is already here: an agent that's on, or (`endpointPresets`) a provider with a key saved. */
export function isAdded(i: AddItem, endpointPresets: ReadonlySet<string>): boolean {
  return i.ways.some((w) => (w.kind === 'agent' ? !!w.provider && (!w.provider.builtin || w.provider.enabled) : w.kind === 'key' ? endpointPresets.has(w.preset.id) : w.kind === 'local' ? endpointPresets.has(w.type) : false));
}

/** The items whose words have every word of `query` (any order). */
export function searchAdd(items: readonly AddItem[], query: string, label: (i: AddItem) => string = (i) => i.name): AddItem[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...items];
  return items.filter((i) => { const t = `${label(i).toLowerCase()} ${i.terms}`; return words.every((w) => t.includes(w)); });
}

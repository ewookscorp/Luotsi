/* Modified for Luotsi on 2026-12-21: local desktop navigation and user-selected models. */
/** Settings › Agents › Add's one list (addCatalog.ts): every registry agent and every provider, each once, by brand. */
import { describe, expect, it } from 'vitest';
import { PROVIDER_PRESETS } from '@appubot/connections';
import type { Provider } from '@appubot/protocol';
import { MOCK_REGISTRY, MOCK_UNAVAILABLE } from '../../dev/mockRegistry';
import { buildAddCatalog, isUnavailable, searchAdd } from './addCatalog';

const builtin = (id: string, name: string): Provider => ({ id, name, builtin: true, enabled: id !== 'grok' } as Provider);
const PROVIDERS = [builtin('claude-code', 'Claude Code'), builtin('codex', 'Codex'), builtin('grok', 'Grok'), builtin('copilot', 'GitHub Copilot'), builtin('cursor', 'Cursor'), builtin('opencode', 'OpenCode')];
const items = buildAddCatalog({ providers: PROVIDERS, agents: MOCK_REGISTRY, unavailable: MOCK_UNAVAILABLE });

describe('the Add list', () => {
  it('lists every provider preset once', () => {
    const presets = items.flatMap((i) => i.ways).flatMap((w) => (w.kind === 'key' ? [w.preset.id] : []));
    expect(presets.sort()).toEqual(PROVIDER_PRESETS.map((p) => p.id).sort());
  });

  it('lists every registry agent once, the built-ins under their own row and old ids not at all', () => {
    const agents = items.flatMap((i) => i.ways).flatMap((w) => (w.kind === 'agent' && !w.account ? [w.registry?.id ?? w.unavailable?.id ?? w.provider!.id] : []));
    expect(new Set(agents).size).toBe(agents.length);
    for (const a of MOCK_REGISTRY) if (!a.builtinId) expect(agents).toContain(a.id);
    for (const u of MOCK_UNAVAILABLE) expect(agents.includes(u.id)).toBe(u.reason !== 'alias');
    expect(agents).not.toContain('claude-acp');
  });

  it('puts a brand with several ways in on one row', () => {
    const claude = items.find((i) => i.key === 'claude')!;
    expect(claude.ways.map((w) => w.kind)).toEqual(['agent', 'key']);
    expect(items.find((i) => i.key === 'kimi')!.ways.map((w) => w.kind)).toEqual(['agent', 'key']);
    expect(items.find((i) => i.key === 'ollama')!.ways.map((w) => w.kind)).toEqual(['local', 'key']);
  });

  it('starts with the most asked for, ends with a server and an agent of your own, and puts the ones that cannot run last among the rest', () => {
    expect(items.slice(0, 3).map((i) => i.key)).toEqual(['mistral', 'ollama', 'claude']);
    expect(items.slice(-2).map((i) => i.key)).toEqual(['server', 'command']);
    const rest = items.slice(0, -2);
    const firstOff = rest.findIndex(isUnavailable);
    expect(firstOff).toBeGreaterThan(0);
    expect(rest.slice(firstOff).every(isUnavailable)).toBe(true);
  });

  it('finds by any word, in any order', () => {
    expect(searchAdd(items, 'coding plan glm').map((i) => i.key)).toEqual(['agent:glm-acp-agent', 'zai']);
    expect(searchAdd(items, 'OPENROUTER').map((i) => i.key)).toEqual(['openrouter']);
    expect(searchAdd(items, 'nothing like this')).toEqual([]);
  });

  it('offers Microsoft 365 setup explicitly while sharing the existing Copilot agent', () => {
    const microsoft = searchAdd(items, 'microsoft 365');
    expect(microsoft.map((i) => i.key)).toEqual(['microsoft365']);
    expect(microsoft[0]?.ways[0]).toMatchObject({ kind: 'agent', account: 'microsoft365', provider: { id: 'copilot' } });
    expect(searchAdd(items, 'entra').map((i) => i.key)).toEqual(['microsoft365']);
  });
});

import { describe, expect, it } from 'vitest';
import { APPUBOT_AI_DEFAULT_MODEL, HEY_APPU_SETTINGS_DEFAULTS, type HeyAppuSettings } from '@appubot/protocol';
import type { CoreCtx } from '../../../context';
import { coreModelDeps, gateOfflineRisk, heyAppuModelsFor } from './fromCore';

function core(o: { signedIn?: boolean; settings?: Partial<HeyAppuSettings>; catalog?: Record<string, string[]> } = {}) {
  const settings = { ...HEY_APPU_SETTINGS_DEFAULTS, consent: [{ company: 'Anthropic', at: 1 }], ...o.settings };
  const catalogs = o.catalog ?? {};
  const ctx = {
    s: {
      settings: { get: () => ({ heyAppu: settings }) },
      providers: {
        list: () => [{ id: 'claude-code', installed: true, enabled: true }, { id: 'opencode', installed: true, enabled: true }],
        secretEnv: (id: string) => (id === 'claude-code' ? { ANTHROPIC_API_KEY: 'k' } : undefined),
        catalog: {
          get: (ids: string[]) => ids.map((id) => ({ providerId: id, models: (catalogs[id] ?? []).map((m) => ({ id: m })), defaultModelId: catalogs[id]?.[0] })),
          model: (id: string, modelId: string | undefined) => (catalogs[id] ?? []).includes(modelId ?? '') ? { id: modelId } : undefined,
        },
      },
      cloudAccount: { isSignedIn: () => !!o.signedIn, heyAppuToken: () => (o.signedIn ? Promise.resolve({ token: 'ha_12345678', expiresAt: Date.now() + 3_600_000, baseUrl: 'https://appu.bot/app', ready: true }) : null) },
      endpoints: { server: (key: string) => (key === 'ollama' ? { baseUrl: 'http://127.0.0.1:11434/v1', name: 'Ollama' } : undefined) },
      logins: { homeOf: () => undefined },
    },
    runtime: { getProviders: () => [] },
    deps: { version: '9.9.9' },
    paths: { dataDir: '/tmp/appu-data' },
  } as unknown as CoreCtx;
  return ctx;
}

describe("Hey Appu's models from the core", () => {
  it('reads the catalog: unknown before it is read, then in or out', () => {
    expect(coreModelDeps(core()).inCatalog('codex', 'gpt-5.5')).toBeUndefined();
    const deps = coreModelDeps(core({ catalog: { codex: ['gpt-5.5'] } }));
    expect(deps.inCatalog('codex', 'gpt-5.5')).toBe(true);
    expect(deps.inCatalog('codex', 'gone')).toBe(false);
    expect(deps.defaultModel?.('codex')).toBe('gpt-5.5');
  });

  it('has AppuBot AI only while signed in, and passes the servers and the version through', () => {
    expect(coreModelDeps(core()).lane).toBeNull();
    const deps = coreModelDeps(core({ signedIn: true }));
    expect(deps.lane).not.toBeNull();
    expect(deps.endpoint?.('ollama')).toEqual({ baseUrl: 'http://127.0.0.1:11434/v1', name: 'Ollama' });
    expect(deps.version).toBe('9.9.9');
    expect(deps.workDir).toContain('hey-appu');
  });

  it('resolves on the person’s key when signed out, and on AppuBot AI first when signed in', async () => {
    const out = await heyAppuModelsFor(core()).resolve();
    expect(out.planners.map((p) => p.id)).toEqual([`anthropic-key:${APPUBOT_AI_DEFAULT_MODEL}`]);
    const signedIn = await heyAppuModelsFor(core({ signedIn: true })).resolve();
    expect(signedIn.planners.map((p) => p.id)).toEqual([`appubot-ai:${APPUBOT_AI_DEFAULT_MODEL}`, `anthropic-key:${APPUBOT_AI_DEFAULT_MODEL}`]);
  });

  it('floors fast checks with the gate’s risk words', () => {
    expect(gateOfflineRisk({ text: 'Proposed action: click "Delete account"' })).toBe(1);
    expect(gateOfflineRisk({ text: 'Proposed action: click "Search"' })).toBe(0);
  });
});

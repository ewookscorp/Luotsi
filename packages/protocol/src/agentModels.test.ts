import { describe, expect, it } from 'vitest';
import { APPUBOT_AI_PROVIDER_ID, agentModels, findCatalogModel, modelRoute, optionRowId, reasoningSelect, rowSelections, startRowId, type AgentSessionRow, type CatalogModel } from './index';

const lv = (...ids: string[]) => ids.map((id) => ({ id, name: id.charAt(0).toUpperCase() + id.slice(1) }));
const levels = (m: CatalogModel | undefined) => reasoningSelect(m?.capabilities?.optionDescriptors)?.options.map((o) => o.id + (o.isDefault ? '*' : '')) ?? [];
const switches = (m: CatalogModel | undefined) => (m?.capabilities?.optionDescriptors ?? []).filter((d) => d.type === 'boolean').map((d) => d.id);
const byId = (models: CatalogModel[], id: string) => models.find((m) => m.id === id);

/** Claude Code's own rows, then the older versions it was handed, as a session lists them */
const CLAUDE_ROWS: AgentSessionRow[] = [
  { id: 'default', name: 'Default (recommended)', description: 'Opus 5.5 · Most capable for complex work' },
  { id: 'opus', name: 'Opus 5.5', description: 'Opus 5.5 · Most capable for complex work' },
  { id: 'claude-fable-5-2[1m]', name: 'Fable 5.2', description: 'Fable 5.2 with 1M context' },
  { id: 'sonnet', name: 'Sonnet 5.5', description: 'Sonnet 5.5 · Best for everyday tasks' },
  { id: 'haiku', name: 'Haiku 5.5', description: 'Haiku 5.5 · Fastest for quick answers' },
  { id: 'claude-opus-4-7', name: 'Opus 4.7' },
  { id: 'claude-opus-4-6', name: 'Opus 4.6' },
  { id: 'claude-sonnet-4-6', name: 'Sonnet 4.6' },
  { id: 'claude-haiku-4-5', name: 'Haiku 4.5' },
];

describe("Claude Code's models", () => {
  it('lists the whole catalog before any session is read, each model with its own levels and default', () => {
    const { models, routes, defaultModelId } = agentModels({ providerId: 'claude-code', rows: [] });
    expect(routes).toEqual({});
    expect(defaultModelId).toBe('claude-opus-5-5');
    expect(levels(byId(models, 'claude-opus-5-5'))).toEqual(['low', 'medium*', 'high', 'xhigh', 'max', 'ultrathink']);
    expect(levels(byId(models, 'claude-sonnet-5-5'))).toEqual(['low', 'medium', 'high*', 'xhigh', 'max', 'ultrathink']);
    expect(levels(byId(models, 'claude-opus-4-7'))).toEqual(['low', 'medium', 'high', 'xhigh*', 'max', 'ultrathink']);
    expect(levels(byId(models, 'claude-opus-4-6'))).toEqual(['low', 'medium', 'high*', 'max', 'ultrathink']);
    expect(levels(byId(models, 'claude-opus-4-5'))).toEqual(['low', 'medium', 'high*', 'max']);
    expect(levels(byId(models, 'claude-haiku-4-5'))).toEqual([]);
  });

  it('gives Haiku 4.5 a Thinking switch instead of levels, and fast mode only to the models that have it', () => {
    const { models } = agentModels({ providerId: 'claude-code', rows: [] });
    expect(switches(byId(models, 'claude-haiku-4-5'))).toEqual(['thinking']);
    expect(switches(byId(models, 'claude-opus-5-5'))).toEqual(['ultracode', 'fastMode']);
    expect(switches(byId(models, 'claude-sonnet-5-5'))).toEqual(['ultracode']);
  });

  const windowOf = (m: CatalogModel | undefined) => {
    const d = m?.capabilities?.optionDescriptors?.find((x) => x.id === 'contextWindow');
    return d?.type === 'select' ? d.options.map((o) => o.label + (o.isDefault ? '*' : '')) : undefined;
  };

  it('gives Opus 4.6 and Sonnet 4.6 a Context Window choice whose choices are the rows a session lists them by', () => {
    const rows = [...CLAUDE_ROWS, { id: 'claude-opus-4-6[1m]', name: 'Opus 4.6 (1M)' }, { id: 'claude-sonnet-4-6[1m]', name: 'Sonnet 4.6 (1M)' }];
    const { models, routes } = agentModels({ providerId: 'claude-code', rows, startModelId: 'default' });
    // one model for the two rows
    expect(models.map((m) => m.id)).toEqual(['opus', 'sonnet', 'claude-fable-5-2[1m]', 'claude-opus-4-7', 'claude-opus-4-6', 'claude-sonnet-4-6', 'haiku', 'claude-haiku-4-5']);
    expect(Object.keys(routes)).not.toContain('claude-opus-4-6');
    const opus = byId(models, 'claude-opus-4-6')!;
    const sonnet = byId(models, 'claude-sonnet-4-6')!;
    expect(windowOf(opus)).toEqual(['200k', '1M*']);
    expect(windowOf(sonnet)).toEqual(['200k*', '1M']);
    expect(opus.optionModelIds).toEqual({ contextWindow: { '200k': 'claude-opus-4-6', '1m': 'claude-opus-4-6[1m]' } });
    expect(sonnet.optionModelIds).toEqual({ contextWindow: { '200k': 'claude-sonnet-4-6', '1m': 'claude-sonnet-4-6[1m]' } });
    // no other model has the choice, and a chat on the wider row is still that model
    expect(models.filter((m) => windowOf(m)).map((m) => m.id)).toEqual(['claude-opus-4-6', 'claude-sonnet-4-6']);
    expect(findCatalogModel(models, 'claude-opus-4-6[1m]')?.id).toBe('claude-opus-4-6');
    // the row a pick of a choice runs, the choice a row stands for, and the row a fresh pick of the model starts on
    expect(optionRowId(opus, 'contextWindow', '1m')).toBe('claude-opus-4-6[1m]');
    expect(optionRowId(opus, 'effort', 'high')).toBeUndefined();
    expect(rowSelections(opus, 'claude-opus-4-6[1m]')).toEqual([{ id: 'contextWindow', value: '1m' }]);
    expect(rowSelections(opus, 'claude-opus-4-6')).toEqual([{ id: 'contextWindow', value: '200k' }]);
    expect(rowSelections(opus, 'opus-4.6')).toEqual([{ id: 'contextWindow', value: '200k' }]);
    expect(rowSelections(byId(models, 'opus'), 'opus')).toEqual([]);
    expect(startRowId(opus)).toBe('claude-opus-4-6[1m]');
    expect(startRowId(sonnet)).toBe('claude-sonnet-4-6');
    expect(startRowId(byId(models, 'opus')!)).toBe('opus');
  });

  it('offers no Context Window where the session lists no row for the wider one', () => {
    // a session from before the rows were handed to it, or an account that can't run them
    const { models } = agentModels({ providerId: 'claude-code', rows: CLAUDE_ROWS, startModelId: 'default' });
    expect(models.filter((m) => windowOf(m))).toEqual([]);
    expect(models.some((m) => m.optionModelIds)).toBe(false);
    const half = agentModels({ providerId: 'claude-code', rows: [...CLAUDE_ROWS, { id: 'claude-opus-4-6[1m]', name: 'Opus 4.6 (1M)' }] }).models;
    expect(half.filter((m) => windowOf(m)).map((m) => m.id)).toEqual(['claude-opus-4-6']);
  });

  it('offers the Context Window before any session is read, by the catalog\'s own ids', () => {
    const { models } = agentModels({ providerId: 'claude-code', rows: [] });
    expect(windowOf(byId(models, 'claude-opus-4-6'))).toEqual(['200k', '1M*']);
    expect(byId(models, 'claude-sonnet-4-6')!.optionModelIds).toEqual({ contextWindow: { '200k': 'claude-sonnet-4-6', '1m': 'claude-sonnet-4-6[1m]' } });
  });

  it('says the levels again for apps that read only those, without the level a prompt asks for', () => {
    const { models } = agentModels({ providerId: 'claude-code', rows: [] });
    const opus = byId(models, 'claude-opus-5-5')!;
    expect(opus.efforts?.map((e) => e.id)).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(opus.defaultEffort).toBe('medium');
    expect(byId(models, 'claude-haiku-4-5')!.efforts).toEqual([]);
  });

  it('keeps the models a session lists, routed to the ids it lists them by', () => {
    const { models, routes, defaultModelId } = agentModels({ providerId: 'claude-code', rows: CLAUDE_ROWS, startModelId: 'default' });
    // each under the id the session lists it by: what a chat on it reports, and what was kept for it before
    expect(models.map((m) => m.id)).toEqual(['opus', 'sonnet', 'claude-fable-5-2[1m]', 'claude-opus-4-7', 'claude-opus-4-6', 'claude-sonnet-4-6', 'haiku', 'claude-haiku-4-5']);
    expect(models.map((m) => m.name).slice(0, 3)).toEqual(['Claude Opus 5.5', 'Claude Sonnet 5.5', 'Claude Fable 5.2']);
    expect(routes).toEqual({ 'claude-opus-5-5': 'opus', 'claude-sonnet-5-5': 'sonnet', 'claude-fable-5-2': 'claude-fable-5-2[1m]', 'claude-haiku-5-5': 'haiku' });
    // Claude Code's Default row names Opus 5.5: that is the model a chat starts on, and a chat on `default` finds it
    expect(defaultModelId).toBe('opus');
    expect(byId(models, 'opus')).toMatchObject({ isDefault: true, description: 'Opus 5.5 · Most capable for complex work' });
    expect(byId(models, 'opus')!.aliases).toEqual(expect.arrayContaining(['claude-opus-5-5', 'default']));
    expect(models.filter((m) => m.isDefault)).toHaveLength(1);
    // the levels are the catalog's, whatever id the model goes by
    expect(levels(byId(models, 'opus'))).toEqual(['low', 'medium*', 'high', 'xhigh', 'max', 'ultrathink']);
    expect(levels(byId(models, 'sonnet'))).toEqual(['low', 'medium', 'high*', 'xhigh', 'max', 'ultrathink']);
    expect(switches(byId(models, 'claude-fable-5-2[1m]'))).toEqual(['ultracode', 'fastMode']);
  });

  it('sends the id the session lists, whichever id the model was picked by', () => {
    const { models, routes } = agentModels({ providerId: 'claude-code', rows: CLAUDE_ROWS, startModelId: 'default' });
    expect(modelRoute(routes, 'claude-opus-5-5')).toBe('opus');
    expect(modelRoute(routes, 'Claude-Opus-5-5')).toBe('opus');
    expect(modelRoute(routes, 'claude-fable-5-2')).toBe('claude-fable-5-2[1m]');
    // an id the session lists is sent as it is: its own Default row too
    for (const id of ['opus', 'claude-fable-5-2[1m]', 'claude-opus-4-6', 'default', 'something-else', '']) expect(modelRoute(routes, id)).toBe(id);
    // and any of them finds its model
    expect(findCatalogModel(models, 'opus')?.id).toBe('opus');
    expect(findCatalogModel(models, 'claude-opus-5-5')?.id).toBe('opus');
    expect(findCatalogModel(models, 'default')?.id).toBe('opus');
    expect(findCatalogModel(models, '')?.id).toBe('opus');
    expect(findCatalogModel(models, 'claude-fable-5-2[1m]')?.id).toBe('claude-fable-5-2[1m]');
    expect(findCatalogModel(models, 'claude-fable-5-2')?.id).toBe('claude-fable-5-2[1m]');
    expect(findCatalogModel(models, 'claude-opus-4-6[1m]')?.id).toBe('claude-opus-4-6');
    expect(findCatalogModel(models, 'gpt-5.5')).toBeUndefined();
  });

  it('adds a model the session lists that the catalog does not know, with the levels read for it', () => {
    const rows = [...CLAUDE_ROWS, { id: 'claude-opus-6', name: 'Opus 6', efforts: lv('default', 'low', 'high') }];
    const { models } = agentModels({ providerId: 'claude-code', rows, startModelId: 'default' });
    expect(byId(models, 'claude-opus-6')).toMatchObject({ name: 'Opus 6' });
    // its default level isn't known: Claude Code's own Default stands for it
    expect(levels(byId(models, 'claude-opus-6'))).toEqual(['default*', 'low', 'high']);
  });

  it('gives a profile the same catalog', () => {
    const own = agentModels({ providerId: 'claude-code', rows: CLAUDE_ROWS, startModelId: 'default' });
    const profile = agentModels({ providerId: 'claude-code@work', rows: CLAUDE_ROWS, startModelId: 'default' });
    expect(profile).toEqual(own);
  });
});

describe("AppuBot AI's models", () => {
  /** as its session lists them: `opus` runs Sonnet there */
  const rows: AgentSessionRow[] = [
    { id: 'sonnet', name: 'Sonnet', description: 'Sonnet 5.5 · Efficient for routine tasks · $2/$10 per Mtok' },
    { id: 'opus', name: 'Opus', description: 'Sonnet 5.5 · Best for everyday, complex tasks' },
    { id: 'haiku', name: 'Haiku 5.5', description: 'Haiku 5.5 · Fastest for quick answers' },
    { id: 'claude-sonnet-5', name: 'Sonnet 5', description: 'Custom model (claude-sonnet-5)' },
    { id: 'claude-sonnet-4-6', name: 'Sonnet 4.6' },
    { id: 'claude-haiku-4-5', name: 'Haiku 4.5' },
  ];

  it('lists the Sonnet and Haiku models its credit pays for, with the levels the Claude Code tab shows for them', () => {
    const ai = agentModels({ providerId: APPUBOT_AI_PROVIDER_ID, rows, startModelId: 'haiku' });
    const own = agentModels({ providerId: 'claude-code', rows: [] });
    expect(ai.models.map((m) => m.id)).toEqual(['sonnet', 'claude-sonnet-5', 'claude-sonnet-4-6', 'haiku', 'claude-haiku-4-5']);
    for (const m of ai.models) {
      expect(levels(m), m.id).toEqual(levels(findCatalogModel(own.models, m.id)));
      expect(switches(m), m.id).toEqual(switches(findCatalogModel(own.models, m.id)).filter((id) => id !== 'fastMode'));
    }
    expect(ai.defaultModelId).toBe('haiku');
    expect(ai.routes).toMatchObject({ 'claude-sonnet-5-5': 'sonnet', 'claude-haiku-5-5': 'haiku' });
  });

  it('shows Haiku 4.5 its Thinking switch and no model a fast mode', () => {
    const { models } = agentModels({ providerId: APPUBOT_AI_PROVIDER_ID, rows, startModelId: 'haiku' });
    expect(switches(byId(models, 'claude-haiku-4-5'))).toEqual(['thinking']);
    expect(models.flatMap(switches)).not.toContain('fastMode');
  });

  it('lists only Sonnet and Haiku before a session is read too', () => {
    const { models } = agentModels({ providerId: APPUBOT_AI_PROVIDER_ID, rows: [] });
    expect(models.length).toBeGreaterThan(0);
    expect(models.every((m) => /sonnet|haiku/.test(m.id))).toBe(true);
  });

  it('offers no Context Window: the credit pays for a model at its own window', () => {
    for (const listed of [[], [...rows, { id: 'claude-sonnet-4-6[1m]', name: 'Sonnet 4.6 (1M)' }]]) {
      const { models } = agentModels({ providerId: APPUBOT_AI_PROVIDER_ID, rows: listed });
      expect(models.flatMap((m) => m.capabilities?.optionDescriptors ?? []).some((d) => d.id === 'contextWindow')).toBe(false);
      expect(models.some((m) => m.optionModelIds)).toBe(false);
    }
  });
});

describe("Codex's models", () => {
  const rows: AgentSessionRow[] = [
    { id: 'gpt-6.1-sol', name: '6.1 Sol', efforts: lv('low', 'medium', 'high', 'xhigh', 'max', 'ultra'), defaultEffort: 'low' },
    { id: 'gpt-6-astra', name: '6 Astra', efforts: lv('low', 'medium', 'high', 'xhigh', 'max', 'ultra'), defaultEffort: 'low' },
    { id: 'gpt-6-luna', name: '6 Luna', efforts: lv('low', 'medium', 'high', 'xhigh', 'max'), defaultEffort: 'medium' },
    { id: 'gpt-5.5', name: '5.5', efforts: lv('low', 'medium', 'high', 'xhigh'), defaultEffort: 'medium' },
    { id: 'gpt-7-nova', name: '7 Nova' },
  ];

  it('gives each model the levels and default Codex reported for it, named the same on every model', () => {
    const { models, routes, defaultModelId } = agentModels({ providerId: 'codex', rows, startModelId: 'gpt-6.1-sol' });
    expect(routes).toEqual({});
    expect(defaultModelId).toBe('gpt-6.1-sol');
    expect(levels(byId(models, 'gpt-6.1-sol'))).toEqual(['low*', 'medium', 'high', 'xhigh', 'max', 'ultra']);
    expect(levels(byId(models, 'gpt-6-luna'))).toEqual(['low', 'medium*', 'high', 'xhigh', 'max']);
    expect(levels(byId(models, 'gpt-5.5'))).toEqual(['low', 'medium*', 'high', 'xhigh']);
    expect(reasoningSelect(byId(models, 'gpt-5.5')!.capabilities!.optionDescriptors)!.options.map((o) => o.label)).toEqual(['Low', 'Medium', 'High', 'Extra High']);
    // the Astra family runs at Medium whatever default Codex lists for it
    expect(levels(byId(models, 'gpt-6-astra'))).toEqual(['low', 'medium*', 'high', 'xhigh', 'max', 'ultra']);
  });

  it('marks the older models and the one a chat starts on', () => {
    const { models } = agentModels({ providerId: 'codex', rows, startModelId: 'gpt-6.1-sol' });
    expect(models.filter((m) => m.isLegacy).map((m) => m.id)).toEqual(['gpt-5.5']);
    expect(models.filter((m) => m.isDefault).map((m) => m.id)).toEqual(['gpt-6.1-sol']);
  });

  it('gives a model not read yet the known levels', () => {
    const { models } = agentModels({ providerId: 'codex', rows, startModelId: 'gpt-6.1-sol' });
    expect(levels(byId(models, 'gpt-7-nova')).length).toBeGreaterThan(1);
  });
});

describe("any other agent's models", () => {
  it('lists what its session lists, each with the levels read for it', () => {
    const rows: AgentSessionRow[] = [
      { id: 'a/one', name: 'One', efforts: lv('low', 'medium', 'high', 'default') },
      { id: 'a/two', name: 'Two', efforts: [] },
      { id: 'a/three', name: 'Three' },
      { id: 'a/four', name: 'Four', efforts: lv('xhigh', 'high', 'low'), defaultEffort: 'high' },
    ];
    const { models, defaultModelId } = agentModels({ providerId: 'some-agent', rows, startModelId: 'a/one' });
    expect(models.map((m) => m.id)).toEqual(['a/one', 'a/two', 'a/three', 'a/four']);
    expect(defaultModelId).toBe('a/one');
    // the agent's own Default row stands for the default where the model's isn't known
    expect(levels(byId(models, 'a/one'))).toEqual(['low', 'medium', 'high', 'default*']);
    // "no levels" is an answer; "not read yet" is not
    expect(byId(models, 'a/two')!.capabilities).toEqual({ optionDescriptors: [] });
    expect(byId(models, 'a/three')!.capabilities).toBeNull();
    // the levels stay in the order the agent sent them
    expect(levels(byId(models, 'a/four'))).toEqual(['xhigh', 'high*', 'low']);
  });

  it('gives Grok the known levels before it has been read', () => {
    const { models } = agentModels({ providerId: 'grok', rows: [{ id: 'grok-4.6', name: 'Grok 4.6' }] });
    expect(levels(models[0])).toEqual(['low', 'medium', 'high*', 'xhigh']);
  });

  it("gives a listed model what its agent states beside its levels, never the agent's own mode", () => {
    const style = { id: 'style', label: 'Style', type: 'select' as const, options: [{ id: 'brief', label: 'Brief' }, { id: 'full', label: 'Full' }], currentValue: 'brief' };
    const mode = { id: '_appubot/session-mode', label: 'Mode', type: 'select' as const, role: 'mode' as const, options: [{ id: 'ask', label: 'Ask' }], currentValue: 'ask' };
    const thought = { id: 'thought_level', label: 'Thinking', type: 'select' as const, role: 'reasoning' as const, options: [{ id: 'low', label: 'Low' }, { id: 'high', label: 'High' }], currentValue: 'low' };
    const { models } = agentModels({ providerId: 'some-agent', rows: [{ id: 'a/one', name: 'One', efforts: lv('low', 'high'), options: [mode, thought, style] }, { id: 'a/two', name: 'Two', options: [mode, thought] }, { id: 'a/three', name: 'Three', efforts: [], options: [style] }] });
    // the levels read for it are its one reasoning option; what else it states follows
    expect(models[0]!.capabilities?.optionDescriptors?.map((d) => d.id)).toEqual(['effort', 'style']);
    // nothing read yet: what it states stands, its levels among it
    expect(models[1]!.capabilities?.optionDescriptors?.map((d) => d.id)).toEqual(['thought_level']);
    expect(models[1]!.efforts?.map((e) => e.id)).toEqual(['low', 'high']);
    expect(models[2]!.capabilities?.optionDescriptors?.map((d) => d.id)).toEqual(['style']);
  });
});

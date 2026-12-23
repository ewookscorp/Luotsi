import { describe, expect, it } from 'vitest';
import { AgentCatalogSchema, catalogEffortSteps, catalogModel } from './modelCatalog';

const lv = (...ids: string[]) => ids.map((id) => ({ id, name: id }));
const ids = (s: { levels: { id: string }[] }) => s.levels.map((l) => l.id);

describe("an agent's model catalog", () => {
  const catalog = AgentCatalogSchema.parse({
    providerId: 'codex',
    defaultModelId: 'gpt-6.2-sol',
    models: [
      { id: 'gpt-6.2-sol', name: '6.2 Sol', efforts: lv('low', 'medium', 'high', 'xhigh', 'max', 'ultra'), defaultEffort: 'low' },
      { id: 'gpt-5.5', name: '5.5', efforts: lv('low', 'medium', 'high') },
      { id: 'tiny', name: 'Tiny', efforts: [] },
      { id: 'gpt-6-luna', name: '6 Luna' },
    ],
  });

  it('finds a model, the agent default for none', () => {
    expect(catalogModel(catalog, 'gpt-5.5')?.name).toBe('5.5');
    expect(catalogModel(catalog, '')?.id).toBe('gpt-6.2-sol');
    expect(catalogModel(undefined, 'x')).toBeUndefined();
    expect(catalog).toMatchObject({ modes: [], checkedAt: 0, refreshing: false });
  });

  it("gives each model the levels its agent sent for it, with the agent's default", () => {
    const sol = catalogEffortSteps('codex', 'gpt-6.2-sol', catalogModel(catalog, 'gpt-6.2-sol'));
    expect(ids(sol)).toEqual(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
    expect(sol.defaultId).toBe('low');
    expect(ids(catalogEffortSteps('codex', 'gpt-5.5', catalogModel(catalog, 'gpt-5.5')))).toEqual(['low', 'medium', 'high']);
  });

  it('takes "no levels" as an answer, and falls back to the known levels for a model not read yet', () => {
    expect(catalogEffortSteps('codex', 'tiny', catalogModel(catalog, 'tiny'))).toEqual({ levels: [], defaultId: '', resetId: '' });
    expect(ids(catalogEffortSteps('codex', 'gpt-6-luna', catalogModel(catalog, 'gpt-6-luna')))).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(ids(catalogEffortSteps('claude-code', 'opus', undefined))).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
  });

  it("drops Claude Code's own Default row as a stop, the reset still sending it", () => {
    const s = catalogEffortSteps('claude-code', 'opus', { efforts: lv('default', 'low', 'medium', 'high', 'xhigh', 'max') });
    expect(ids(s)).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(s.resetId).toBe('default');
  });
});

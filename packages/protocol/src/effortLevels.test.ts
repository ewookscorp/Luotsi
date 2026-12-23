import { describe, expect, it } from 'vitest';
import { agentChoices } from './util';
import { effortName, effortSteps, shownEffort } from './effortLevels';

const lv = (...ids: string[]) => ids.map((id) => ({ id, name: id }));
const ids = (s: { levels: { id: string }[] }) => s.levels.map((l) => l.id);

describe('effort levels per agent and model', () => {
  it("Claude Code: the agent's own Default row is no stop of its own; Medium is the default and the reset sends default", () => {
    const s = effortSteps('claude-code', 'opus', lv('default', 'low', 'medium', 'high', 'xhigh', 'max'));
    expect(ids(s)).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(s.defaultId).toBe('medium');
    expect(s.resetId).toBe('default');
    expect(shownEffort('default', s)).toBe('medium');
    expect(s.levels.map((l) => l.name)).toEqual(['Low', 'Medium', 'High', 'Extra High', 'Max']);
  });

  it('knows the levels before the agent has said, per model (profiles and AppuBot AI too)', () => {
    expect(ids(effortSteps('claude-code', '', []))).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(ids(effortSteps('claude-code@appubot-ai', 'sonnet', []))).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(ids(effortSteps('claude-code', 'claude-haiku-4-5', []))).toEqual([]);
    // the newer ones and the family aliases, as a profile or AppuBot AI lists them
    for (const m of ['claude-sonnet-5', 'claude-haiku-5-5', 'sonnet', 'haiku']) expect(ids(effortSteps('claude-code@work', m, []))).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(ids(effortSteps('claude-code@appubot-ai', 'claude-sonnet-4-6', []))).toEqual(['low', 'medium', 'high', 'max']);
    expect(effortSteps('codex', 'gpt-5.5', [])).toMatchObject({ defaultId: 'medium', levels: lv('low', 'medium', 'high', 'xhigh').map((l) => ({ id: l.id })) });
    const sol = effortSteps('codex', 'gpt-6.2-sol', []);
    expect(ids(sol)).toEqual(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
    expect(sol.defaultId).toBe('low');
    expect(effortSteps('codex', 'gpt-6-sol', []).defaultId).toBe('medium');
    expect(ids(effortSteps('codex', 'gpt-6-luna', []))).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(effortSteps('grok', 'grok-4.5', [])).toMatchObject({ defaultId: 'high' });
    expect(ids(effortSteps('grok', 'grok-4.6', []))).toEqual(['low', 'medium', 'high', 'xhigh']);
  });

  it("puts Grok's highest-first levels in order and gives every agent the same names", () => {
    const s = effortSteps('grok', 'grok-4.6', [
      { id: 'xhigh', name: 'Extra High Effort' }, { id: 'high', name: 'High Effort' }, { id: 'medium', name: 'Medium Effort' }, { id: 'low', name: 'Low Effort' },
    ]);
    expect(s.levels.map((l) => l.name)).toEqual(['Low', 'Medium', 'High', 'Extra High']);
    expect(s.defaultId).toBe('high');
    expect(effortName('xhigh', 'Xhigh')).toBe('Extra High');
    expect(effortName('thinking', 'Thinking')).toBe('Thinking');
  });

  it("an agent's report wins over the known levels; a model it lists none for gets none", () => {
    expect(ids(effortSteps('codex', 'gpt-5.5', lv('low', 'high')))).toEqual(['low', 'high']);
    expect(ids(effortSteps('claude-code', 'opus', lv('default')))).toEqual([]);
    // another model's list (an agent's latest chat) doesn't stand in for a model whose levels are known
    expect(ids(effortSteps('claude-code', 'claude-haiku-4-5', lv('low', 'medium', 'high'), false))).toEqual([]);
  });

  it("keeps Default as the first stop where the model's default level isn't known (OpenCode)", () => {
    const s = effortSteps('opencode', 'opencode/beam-free', lv('low', 'medium', 'high', 'default'));
    expect(ids(s)).toEqual(['default', 'low', 'medium', 'high']);
    expect(s.defaultId).toBe('default');
    expect(s.resetId).toBe('default');
    expect(ids(effortSteps('opencode', 'opencode/big-pickle', []))).toEqual([]);
  });

  it("shows a picked level the model lacks on the model's default, not on the first stop", () => {
    const s = effortSteps('codex', 'gpt-5.5', []);
    expect(shownEffort('ultra', s)).toBe('medium');
    expect(shownEffort('', s)).toBe('medium');
    expect(shownEffort('xhigh', s)).toBe('xhigh');
  });

  it('offers no made-up levels for an agent that has never reported any', () => {
    expect(agentChoices([], 'cursor').efforts).toEqual([]);
  });
});

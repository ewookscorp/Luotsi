import { describe, expect, it } from 'vitest';
import { agentModels, claudePickStart, fastModeSwitch, pickSelections, pickedDescriptors, withModelOption, type CatalogModel } from './index';

const { models } = agentModels({ providerId: 'claude-code', rows: [] });
const options = (id: string) => (models.find((m) => m.id === id) as CatalogModel).capabilities!.optionDescriptors;

describe("a pick over a model's options", () => {
  it('is the level, fast mode and the other options the model offers, and nothing it lacks', () => {
    expect(pickSelections(options('claude-opus-5-5'), { effort: 'high', fast: true, modelOptions: [{ id: 'ultracode', value: true }, { id: 'thinking', value: false }] }))
      .toEqual([{ id: 'effort', value: 'high' }, { id: 'fastMode', value: true }, { id: 'ultracode', value: true }]);
    // Haiku 4.5 has no levels and no fast mode: only its Thinking switch
    expect(pickSelections(options('claude-haiku-4-5'), { effort: 'high', fast: true, modelOptions: [{ id: 'thinking', value: false }] })).toEqual([{ id: 'thinking', value: false }]);
    // a level the model lacks (Opus 4.5 stops at Max without Extra High) is left to its default
    expect(pickSelections(options('claude-opus-4-5'), { effort: 'xhigh' })).toEqual([]);
    expect(pickSelections(null, { effort: 'high', fast: true })).toEqual([]);
  });

  it("shows each option on what was picked, else on the model's default", () => {
    const value = (id: string, pick: Parameters<typeof pickedDescriptors>[1], option: string) => pickedDescriptors(options(id), pick).find((d) => d.id === option)?.currentValue;
    expect(value('claude-opus-5-5', {}, 'effort')).toBe('medium');
    expect(value('claude-sonnet-5-5', {}, 'effort')).toBe('high');
    expect(value('claude-opus-4-7', {}, 'effort')).toBe('xhigh');
    expect(value('claude-opus-4-7', { effort: 'low' }, 'effort')).toBe('low');
    expect(value('claude-opus-4-5', { effort: 'xhigh' }, 'effort')).toBe('high');
    expect(value('claude-haiku-4-5', {}, 'thinking')).toBe(true);
    expect(value('claude-haiku-4-5', { modelOptions: [{ id: 'thinking', value: false }] }, 'thinking')).toBe(false);
  });

  it('keeps one value per option', () => {
    expect(withModelOption([{ id: 'thinking', value: true }, { id: 'ultracode', value: true }], 'thinking', false)).toEqual([{ id: 'ultracode', value: true }, { id: 'thinking', value: false }]);
    expect(fastModeSwitch(options('claude-opus-5-5'))?.id).toBe('fastMode');
    expect(fastModeSwitch(options('claude-sonnet-5-5'))).toBeUndefined();
  });
});

describe('what a Claude Code session starts with for a pick', () => {
  it('turns Thinking off in its settings only when it was switched off', () => {
    expect(claudePickStart('claude-haiku-4-5', options('claude-haiku-4-5'), {})).toEqual({ settings: {} });
    expect(claudePickStart('claude-haiku-4-5', options('claude-haiku-4-5'), { modelOptions: [{ id: 'thinking', value: false }] })).toEqual({ settings: { alwaysThinkingEnabled: false } });
  });

  it('sets Ultracode where the model has it, and never fast mode (the session switches that itself)', () => {
    expect(claudePickStart('claude-opus-5-5', options('claude-opus-5-5'), { fast: true, modelOptions: [{ id: 'ultracode', value: true }] })).toEqual({ settings: { ultracode: true } });
    expect(claudePickStart('claude-opus-4-7', options('claude-opus-4-7'), { fast: true, modelOptions: [{ id: 'ultracode', value: true }] })).toEqual({ settings: {} });
  });

  it('knows a model by the id a session lists it by', () => {
    expect(claudePickStart('opus', options('claude-opus-5-5'), { modelOptions: [{ id: 'ultracode', value: true }] })).toEqual({ settings: { ultracode: true } });
    expect(claudePickStart('claude-fable-5-2[1m]', options('claude-fable-5-2'), { modelOptions: [{ id: 'ultracode', value: true }] })).toEqual({ settings: { ultracode: true } });
  });
});

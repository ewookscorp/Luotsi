/** Each model's own options (modelPicks.ts): what is kept for a model, and what of it the model still offers. */
import { describe, expect, it } from 'vitest';
import { agentModels, catalogProviderModels } from '@appubot/protocol';
import { rememberPick, rememberedPick } from './modelPicks';

const CATALOG = agentModels({ providerId: 'claude-code', rows: [] });
const MODELS = catalogProviderModels('claude-code', CATALOG);
const model = (slug: string) => MODELS.find((m) => m.slug === slug)!;
const rows = (slug: string) => CATALOG.models.find((m) => m.id === slug)!.optionModelIds;

describe("each model's own options", () => {
  it('starts a model nothing was picked for on its defaults', () => {
    expect(rememberedPick('claude-code', model('claude-opus-5'), rows('claude-opus-5'))).toEqual({ effort: '', fast: false, options: [] });
    expect(rememberedPick('claude-code', undefined, undefined)).toEqual({ effort: '', fast: false, options: [] });
  });

  it('keeps a model its level, speed and switches, each model its own', () => {
    rememberPick('claude-code', 'claude-opus-5-5', { effort: 'high' });
    rememberPick('claude-code', 'claude-opus-5-5', { fast: true });
    rememberPick('claude-code', 'claude-opus-5-5', { options: [{ id: 'ultracode', value: true }] });
    expect(rememberedPick('claude-code', model('claude-opus-5-5'), rows('claude-opus-5-5'))).toEqual({ effort: 'high', fast: true, options: [{ id: 'ultracode', value: true }] });
    // another model, and the same model of another agent, have their own
    expect(rememberedPick('claude-code', model('claude-opus-4-8'), rows('claude-opus-4-8'))).toEqual({ effort: '', fast: false, options: [] });
    expect(rememberedPick('claude-code@work', model('claude-opus-5-5'), rows('claude-opus-5-5'))).toEqual({ effort: '', fast: false, options: [] });
    // a later pick replaces only what it names
    rememberPick('claude-code', 'claude-opus-5-5', { effort: '' });
    expect(rememberedPick('claude-code', model('claude-opus-5-5'), rows('claude-opus-5-5'))).toMatchObject({ effort: '', fast: true });
  });

  it('keeps the row a model runs by where it has a choice of context window', () => {
    rememberPick('claude-code', 'claude-opus-4-6', { row: 'claude-opus-4-6', effort: 'max' });
    expect(rememberedPick('claude-code', model('claude-opus-4-6'), rows('claude-opus-4-6'))).toEqual({ effort: 'max', fast: false, options: [], row: 'claude-opus-4-6' });
    // a row the model isn't listed by any more is left out
    expect(rememberedPick('claude-code', model('claude-opus-4-6'), undefined).row).toBeUndefined();
    rememberPick('claude-code', 'claude-sonnet-4-6', { row: 'claude-sonnet-9[1m]' });
    expect(rememberedPick('claude-code', model('claude-sonnet-4-6'), rows('claude-sonnet-4-6')).row).toBeUndefined();
  });

  it('leaves out what the model offers no more', () => {
    rememberPick('claude-code', 'claude-opus-4-5', { effort: 'xhigh', options: [{ id: 'ultracode', value: true }, { id: 'nothing', value: 'x' }] });
    // Opus 4.5 has no Extra High and no Ultracode
    expect(rememberedPick('claude-code', model('claude-opus-4-5'), rows('claude-opus-4-5'))).toEqual({ effort: '', fast: false, options: [] });
    rememberPick('claude-code', 'claude-haiku-4-5', { options: [{ id: 'thinking', value: false }] });
    expect(rememberedPick('claude-code', model('claude-haiku-4-5'), rows('claude-haiku-4-5')).options).toEqual([{ id: 'thinking', value: false }]);
  });
});

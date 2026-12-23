/**
 * A bot's or a chat's pick for its model (its reasoning level, fast mode and the model's other options) against the
 * options the model offers (`modelCatalog.ts`), and what of it Claude Code is given when its session starts.
 *
 * The level and fast mode keep their own fields (`effort`, `fast`: older apps read and set those); the model's other
 * options (Thinking, …) are `modelOptions`. Together they are one list of selections over the model's options.
 */
import { FAST_MODE_OPTION_IDS } from './agentModels';
import { reasoningSelect, type CatalogModel } from './modelCatalog';
import { compileClaudeModelSelection } from './model/claudeModelOptions';
import type { BooleanProviderOptionDescriptor, ProviderOptionDescriptor, ProviderOptionSelection } from './model/contracts';
import { createModelSelection, getProviderOptionDescriptors } from './model/options';

export interface ModelPickState {
  /** the reasoning level ('' or one the model lacks: its default) */
  effort?: string | undefined;
  fast?: boolean | undefined;
  modelOptions?: ReadonlyArray<ProviderOptionSelection> | undefined;
}

/** Fast mode's switch among a model's options, if it has one. */
export function fastModeSwitch(descriptors: ReadonlyArray<ProviderOptionDescriptor> | null | undefined): BooleanProviderOptionDescriptor | undefined {
  return (descriptors ?? []).find((d): d is BooleanProviderOptionDescriptor => d.type === 'boolean' && FAST_MODE_OPTION_IDS.includes(d.id));
}

/** The pick as selections over the model's options: its level, fast mode, then the rest. What the model doesn't offer is left out. */
export function pickSelections(descriptors: ReadonlyArray<ProviderOptionDescriptor> | null | undefined, pick: ModelPickState): ProviderOptionSelection[] {
  const all = descriptors ?? [];
  const out: ProviderOptionSelection[] = [];
  const reasoning = reasoningSelect(all);
  if (reasoning && pick.effort && reasoning.options.some((option) => option.id === pick.effort)) out.push({ id: reasoning.id, value: pick.effort });
  const fast = fastModeSwitch(all);
  if (fast && pick.fast !== undefined) out.push({ id: fast.id, value: pick.fast });
  for (const selection of pick.modelOptions ?? []) {
    if (selection.id === reasoning?.id || selection.id === fast?.id || out.some((s) => s.id === selection.id)) continue;
    const descriptor = all.find((d) => d.id === selection.id);
    if (!descriptor) continue;
    if (descriptor.type === 'boolean' ? typeof selection.value !== 'boolean' : !descriptor.options.some((option) => option.id === selection.value)) continue;
    out.push({ id: selection.id, value: selection.value });
  }
  return out;
}

/** The model's options as they stand with the pick applied: each one's current value is the picked one, else its default. */
export function pickedDescriptors(descriptors: ReadonlyArray<ProviderOptionDescriptor> | null | undefined, pick: ModelPickState): ReadonlyArray<ProviderOptionDescriptor> {
  return getProviderOptionDescriptors({ caps: { optionDescriptors: descriptors ?? [] }, selections: pickSelections(descriptors, pick) });
}

/** `modelOptions` with one option set: the level and fast mode are not kept there. */
export function withModelOption(modelOptions: ReadonlyArray<ProviderOptionSelection> | undefined, id: string, value: string | boolean): ProviderOptionSelection[] {
  return [...(modelOptions ?? []).filter((selection) => selection.id !== id), { id, value }];
}

/**
 * The row of its agent's session a model runs by at a choice of one of its options, where the option is such rows
 * (`CatalogModel.optionModelIds`: a context window); undefined for any other option.
 */
export function optionRowId(model: Pick<CatalogModel, 'optionModelIds'> | undefined, optionId: string, value: string): string | undefined {
  return model?.optionModelIds?.[optionId]?.[value];
}

/** What a model's row options stand at for the id a chat or bot is on: the choice whose row that is, else the one of the model's own id. */
export function rowSelections(model: Pick<CatalogModel, 'id' | 'optionModelIds'> | undefined, modelId: string | undefined): ProviderOptionSelection[] {
  const out: ProviderOptionSelection[] = [];
  for (const [optionId, rows] of Object.entries(model?.optionModelIds ?? {})) {
    const choiceOf = (id: string | undefined) => (id ? Object.keys(rows).find((choice) => rows[choice]!.toLowerCase() === id.toLowerCase()) : undefined);
    const value = choiceOf(modelId) ?? choiceOf(model!.id);
    if (value) out.push({ id: optionId, value });
  }
  return out;
}

/** The row a fresh pick of a model runs by: its row options at their defaults (Opus 4.6 at its 1M window), else the model's own id. */
export function startRowId(model: Pick<CatalogModel, 'id' | 'optionModelIds' | 'capabilities'>): string {
  for (const [optionId, rows] of Object.entries(model.optionModelIds ?? {})) {
    const descriptor = model.capabilities?.optionDescriptors?.find((candidate) => candidate.id === optionId);
    const value = descriptor?.type === 'select' ? descriptor.options.find((option) => option.isDefault)?.id : undefined;
    if (value && rows[value]) return rows[value];
  }
  return model.id;
}

export interface ClaudePickStart {
  /** the Claude Code settings the model's switches set (Thinking, Ultracode); a change of them starts its session again */
  settings: Record<string, boolean>;
}

/**
 * What a session of Claude Code starts with for a pick on a model of its catalog. Its level and fast mode aren't
 * among the settings: the session switches those while it runs.
 */
export function claudePickStart(modelId: string, descriptors: ReadonlyArray<ProviderOptionDescriptor> | null | undefined, pick: ModelPickState): ClaudePickStart {
  // the id a session lists a model by may carry its context window (`claude-fable-5-2[1m]`): the catalog knows it without
  const compiled = compileClaudeModelSelection(createModelSelection('claude-code', modelId.replace(/\[[^\]]*\]$/, ''), pickSelections(descriptors, pick)));
  const { fastMode: _fastMode, ...settings } = compiled.settings as Record<string, boolean>;
  return { settings };
}

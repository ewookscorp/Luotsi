/**
 * Each agent's model catalog: the models the agent offers, each with its options (its reasoning levels and their
 * default, and switches such as Thinking or Fast mode) as `capabilities`, the shape the pickers read (`model/`). The
 * computer builds it (desktop main `modelCatalog.ts`): Claude Code's and Codex's from the bundled manifest and what
 * their sessions list, any other agent's from what it reports. `efforts` and `defaultEffort` say the same about the
 * reasoning levels alone, for apps from before 2026-12-02; a catalog from a computer of before then has only those.
 */
import { z } from 'zod';
import { SessionModelSchema, type SessionModel } from './entities';
import { effortName, effortSteps, type EffortSteps } from './effortLevels';
import { providerBase } from './util';
import { ModelCapabilities, ProviderDriverKind, type ProviderOptionDescriptor, type SelectProviderOptionDescriptor, type ServerProviderModel } from './model/contracts';
import { resolveSelectableModel } from './model/options';

export const CatalogModelSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  /** the levels the agent offers for this model, as it sent them (its own `default` row too); absent: not told yet */
  efforts: z.array(SessionModelSchema).optional(),
  /** the level the model runs at when none is picked, where the agent said */
  defaultEffort: z.string().optional(),
  /** the model's options, each with its choices and default (`null`: not known yet); absent from a computer of before 2026-12-02 */
  capabilities: ModelCapabilities.nullable().optional(),
  shortName: z.string().optional(),
  subProvider: z.string().optional(),
  /** other ids the model answers to (`opus` for Opus 5.5, the id its agent's session lists) */
  aliases: z.array(z.string()).optional(),
  badge: z.literal('new').optional(),
  isCustom: z.boolean().optional(),
  /** the model a new chat starts on where none is picked */
  isDefault: z.boolean().optional(),
  /** an older model its agent still offers */
  isLegacy: z.boolean().optional(),
  /**
   * The model's options that are rows of its agent's session, each choice with the id the model runs by at it
   * (`contextWindow: { '200k': 'claude-opus-4-6', '1m': 'claude-opus-4-6[1m]' }`): a pick of one is a pick of that
   * row, and the row a chat is on says which choice stands (`modelPick.ts`).
   */
  optionModelIds: z.record(z.string(), z.record(z.string(), z.string())).optional(),
});
export type CatalogModel = z.infer<typeof CatalogModelSchema>;

export const AgentCatalogSchema = z.object({
  providerId: z.string(),
  models: z.array(CatalogModelSchema).default([]),
  /** the model a new session starts on (the agent's own default) */
  defaultModelId: z.string().optional(),
  modes: z.array(SessionModelSchema).default([]),
  /** when the agent last listed its models (0: never) */
  checkedAt: z.number().default(0),
  /** being read from the agent now */
  refreshing: z.boolean().default(false),
  /** why the last read failed (the agent didn't start, or needs a sign-in) */
  error: z.string().optional(),
});
export type AgentCatalog = z.infer<typeof AgentCatalogSchema>;

/** The models an agent is known to offer (Grok 1.0.97's), for when it hasn't listed any; their levels are the known ones. */
const KNOWN_MODELS: Record<string, SessionModel[]> = {
  grok: [{ id: 'grok-4.6', name: 'Grok 4.6' }, { id: 'grok-4.5', name: 'Grok 4.5' }],
};

/** An agent's known models (none for an agent without a list here). */
export function knownModels(providerId: string): SessionModel[] {
  return KNOWN_MODELS[providerBase(providerId)] ?? [];
}

/** How long a catalog is used before an open picker reads it again. */
export const CATALOG_STALE_MS = 5 * 60_000;

/**
 * A model among an agent's by its id, its name or any id it answers to (`opus`, the id a chat's session reports, with
 * or without a context-window suffix); '' is the model a chat starts on.
 */
export function findProviderModel<M extends Pick<ServerProviderModel, 'slug' | 'name' | 'aliases' | 'isDefault'>>(models: ReadonlyArray<M>, modelId: string | undefined): M | undefined {
  if (!modelId) return models.find((model) => model.isDefault);
  const slug = resolveSelectableModel(ProviderDriverKind.make(''), modelId, models);
  if (slug) return models.find((model) => model.slug === slug);
  const bare = modelId.replace(/\[[^\]]*\]$/, '');
  return bare !== modelId ? findProviderModel(models, bare) : undefined;
}

/** A catalog's model by its id or any id it answers to ('' is the model a chat starts on). */
export function findCatalogModel<M extends Pick<CatalogModel, 'id' | 'name' | 'aliases' | 'isDefault'>>(models: ReadonlyArray<M>, modelId: string | undefined): M | undefined {
  const found = findProviderModel(models.map((model) => ({ slug: model.id, name: model.name, ...(model.aliases ? { aliases: model.aliases } : {}), ...(model.isDefault ? { isDefault: true } : {}) })), modelId);
  return found && models.find((model) => model.id === found.slug);
}

/** A catalog's model, by its id or any id it answers to ('' is the agent's own default model). */
export function catalogModel(catalog: AgentCatalog | undefined, modelId: string | undefined): CatalogModel | undefined {
  const id = modelId || catalog?.defaultModelId;
  return id && catalog ? catalog.models.find((m) => m.id === id) ?? findCatalogModel(catalog.models, id) : undefined;
}

/**
 * The slider stops and default of a model as its agent's catalog has it: the levels the agent sent for that model
 * (none is an answer too), else the known ones.
 */
export function catalogEffortSteps(providerId: string, modelId: string | undefined, model: Pick<CatalogModel, 'efforts' | 'defaultEffort'> | undefined): EffortSteps {
  if (!model?.efforts) return effortSteps(providerId, modelId, []);
  if (!model.efforts.length) return { levels: [], defaultId: '', resetId: '' };
  return effortSteps(providerId, modelId, model.efforts, true, model.defaultEffort);
}

/** The option ids agents use for the reasoning level, besides a select marked `role: 'reasoning'`. */
export const REASONING_EFFORT_OPTION_IDS: ReadonlyArray<string> = ['reasoningEffort', 'effort', 'reasoning', 'variant', 'reasoning_effort', 'thinking_level', 'thought_level'];

/** A model's reasoning-level select among its options, if it has one. */
export function reasoningSelect(descriptors: ReadonlyArray<ProviderOptionDescriptor> | null | undefined): SelectProviderOptionDescriptor | undefined {
  const selects = (descriptors ?? []).filter((d): d is SelectProviderOptionDescriptor => d.type === 'select');
  return selects.find((d) => d.role === 'reasoning') ?? selects.find((d) => REASONING_EFFORT_OPTION_IDS.includes(d.id));
}

/**
 * The reasoning levels of a model's options as `efforts` and `defaultEffort` say them (for apps from before
 * 2026-12-02): the levels that can be picked, in order, and the one marked as the default. A model without a
 * reasoning select has none.
 */
export function effortsOfCapabilities(capabilities: ModelCapabilities | null | undefined): { efforts: SessionModel[]; defaultEffort?: string } | undefined {
  if (!capabilities) return undefined;
  const select = reasoningSelect(capabilities.optionDescriptors);
  if (!select) return { efforts: [] };
  const efforts = select.options.filter((o) => !select.promptInjectedValues?.includes(o.id)).map((o) => ({ id: o.id, name: o.label, ...(o.description ? { description: o.description } : {}) }));
  const defaultEffort = select.options.find((o) => o.isDefault)?.id ?? select.currentValue;
  return { efforts, ...(defaultEffort && efforts.some((e) => e.id === defaultEffort) ? { defaultEffort } : {}) };
}

/**
 * A catalog model's options. A computer of before 2026-12-02 sent only its reasoning levels: they become the one
 * select (their default marked), and a model it had no levels for yet gets the known ones.
 */
export function catalogCapabilities(providerId: string, model: CatalogModel): ModelCapabilities | null {
  if (model.capabilities !== undefined) return model.capabilities;
  const steps = catalogEffortSteps(providerId, model.id, model);
  if (!steps.levels.length) return model.efforts ? { optionDescriptors: [] } : null;
  return {
    optionDescriptors: [{
      id: 'effort', label: 'Reasoning', type: 'select', role: 'reasoning',
      options: steps.levels.map((l) => ({ id: l.id, label: effortName(l.id, l.name), ...(l.description ? { description: l.description } : {}), ...(l.id === steps.defaultId ? { isDefault: true } : {}) })),
    }],
  };
}

/** A catalog's models as the pickers read them. */
export function catalogProviderModels(providerId: string, catalog: Pick<AgentCatalog, 'models'> | undefined): ServerProviderModel[] {
  return (catalog?.models ?? []).map((m) => ({
    slug: m.id,
    name: m.name,
    ...(m.shortName ? { shortName: m.shortName } : {}),
    ...(m.subProvider ? { subProvider: m.subProvider } : {}),
    ...(m.aliases?.length ? { aliases: m.aliases } : {}),
    ...(m.badge ? { badge: m.badge } : {}),
    isCustom: m.isCustom ?? false,
    ...(m.isDefault ? { isDefault: true } : {}),
    ...(m.isLegacy ? { isLegacy: true } : {}),
    capabilities: catalogCapabilities(providerId, m),
  }));
}

/**
 * An agent's models for its catalog (`modelCatalog.ts`), from what its sessions list.
 *
 * Claude Code's (its profiles' and AppuBot AI's too) come from the bundled catalog, routed to the ids a session lists
 * (`model/claudeSessionModels.ts`): each model's reasoning levels, their default and its switches are the catalog's,
 * the same on every tab. Codex's are the models a session lists with the levels and default it reported for each
 * (`model/codexSessionModels.ts`), marked current or older by the bundled catalog. Any other agent's are what its
 * session lists, each with the levels read for it; a model not read yet gets the known ones (`effortLevels.ts`).
 * OpenCode's are named and given their levels by `openCodeModels.ts`, in the order of their names, a backend's
 * earlier releases marked as older.
 *
 * A model's id is the one its agent's session lists it by (`opus`): what a chat on it reports, and what bots, chats
 * and favourites kept before 2026-12-02. Before a session has been read it is the catalog's own (`claude-opus-5-5`);
 * `routes` says what to send the agent for that id (`opus`), and the model's `aliases` find it by either.
 *
 * A model of Claude Code's that runs at two context windows (Opus 4.6, Sonnet 4.6) is listed by its session once for
 * each (`claude-opus-4-6`, `claude-opus-4-6[1m]`). It is one model here, with a Context Window option whose choices
 * are those rows (`optionModelIds`): a chat on the `[1m]` row runs the model at the wider window.
 */
import { APPUBOT_AI_PROVIDER_ID, creditModelAllowed } from './cloud';
import { AGENT_DEFAULT_EFFORT, effortSteps } from './effortLevels';
import type { SessionModel } from './entities';
import { isFreeAgent, openCodeOwnName, withoutRetired } from './freeModels';
import { effortsOfCapabilities, findProviderModel, reasoningSelect, type CatalogModel } from './modelCatalog';
import { openCodeModelName, openCodeOlderModels, openCodeVariantDescriptors } from './openCodeModels';
import { providerBase } from './util';
import { classifyCatalogModels } from './model/catalog';
import { resolveClaudeCatalogModel } from './model/claudeModelCatalog';
import { CLAUDE_CODE_DEFAULT_MODEL, claudeDefaultRowModel, claudeSessionModels } from './model/claudeSessionModels';
import { mapCodexModelCapabilities } from './model/codexSessionModels';
import { ProviderDriverKind, type ModelCapabilities, type ProviderOptionDescriptor, type ServerProviderModel } from './model/contracts';
import { bundledProviderCatalog } from './model/manifest';
import { codexModelFamily } from './model/options';

const CODEX = ProviderDriverKind.make('codex');

/** A model as a session lists it, with what was read for it. */
export interface AgentSessionRow {
  id: string;
  name: string;
  description?: string;
  /** the levels the agent reported for this model (none is an answer too); absent: not read yet */
  efforts?: readonly SessionModel[];
  /** the level the model runs at when none is picked, where the agent said */
  defaultEffort?: string;
  /** what the agent states for this model beside its levels (its own choices and switches), where it said */
  options?: ReadonlyArray<ProviderOptionDescriptor>;
}

export interface AgentModels {
  models: CatalogModel[];
  /** what the agent is sent for a model, by the model's id, where that is another id */
  routes: Record<string, string>;
  /** the model a new chat starts on where none is picked */
  defaultModelId?: string;
}

/** Fast mode's switch among a model's options. */
export const FAST_MODE_OPTION_IDS: ReadonlyArray<string> = ['fastMode', 'fast'];

function withoutOptions(model: ServerProviderModel, drop: (id: string) => boolean): ServerProviderModel {
  const descriptors = model.capabilities?.optionDescriptors;
  if (!descriptors?.some((descriptor) => drop(descriptor.id))) return model;
  return { ...model, capabilities: { ...model.capabilities, optionDescriptors: descriptors.filter((descriptor) => !drop(descriptor.id)) } };
}

/**
 * `told` false: the model's levels are the known ones, not what its agent said (`efforts` stays absent: not told yet).
 * `levels`: what `efforts` and `defaultEffort` say where that isn't what the model's options do (OpenCode's).
 */
function toCatalogModel(model: ServerProviderModel, description: string | undefined, told = true, levels?: ReturnType<typeof effortsOfCapabilities>): CatalogModel {
  const capabilities = model.capabilities as ModelCapabilities | null;
  return {
    id: model.slug,
    name: model.name,
    ...(description ? { description } : {}),
    ...(told ? levels ?? effortsOfCapabilities(capabilities) : {}),
    capabilities: capabilities as CatalogModel['capabilities'],
    ...(model.shortName ? { shortName: model.shortName } : {}),
    ...(model.subProvider ? { subProvider: model.subProvider } : {}),
    ...(model.aliases?.length ? { aliases: [...model.aliases] } : {}),
    ...(model.badge ? { badge: model.badge } : {}),
    ...(model.isCustom ? { isCustom: true } : {}),
    ...(model.isDefault ? { isDefault: true } : {}),
    ...(model.isLegacy ? { isLegacy: true } : {}),
  };
}

/** One default among the models: `slug`'s, and no other. */
function withDefault(models: ReadonlyArray<ServerProviderModel>, slug: string | undefined): ServerProviderModel[] {
  return models.map((model) => {
    if (model.slug === slug) return model.isDefault ? model : { ...model, isDefault: true };
    if (!model.isDefault) return model;
    const { isDefault: _isDefault, ...rest } = model;
    return rest;
  });
}

const withoutWindowSuffix = (id: string): string => id.replace(/\[[^\]]*\]$/, '');

function claudeModels(input: AgentModelsInput): AgentModels {
  const appubotAi = input.providerId === APPUBOT_AI_PROVIDER_ID;
  const session = claudeSessionModels({ rows: input.rows, keep: appubotAi ? creditModelAllowed : undefined });
  const listedIds = new Set(input.rows.map((row) => row.id));
  /**
   * The rows of a model's options that are rows of the session (its context window), by option and choice. Only where
   * the session lists a row for every choice (all of them stand in before any session was read); the included credit
   * pays for the model's own window only.
   */
  const rowsOf = (model: ServerProviderModel): Record<string, Record<string, string>> => {
    const out: Record<string, Record<string, string>> = {};
    if (appubotAi) return out;
    const own = withoutWindowSuffix(session.routes[model.slug] ?? model.slug);
    for (const [optionId, suffixes] of Object.entries(resolveClaudeCatalogModel(session.catalog, model.slug)?.runtime.modelSuffixes ?? {})) {
      const descriptor = model.capabilities?.optionDescriptors?.find((candidate) => candidate.id === optionId);
      if (descriptor?.type !== 'select') continue;
      const rows = Object.fromEntries(descriptor.options.map((option) => [option.id, `${own}${suffixes[option.id] ?? ''}`]));
      if (!input.rows.length || Object.values(rows).every((id) => listedIds.has(id))) out[optionId] = rows;
    }
    return out;
  };
  const optionRows = new Map(session.models.map((model) => [model.slug, rowsOf(model)]));
  // the included credit pays for the standard speed only, and a context window is offered only as a row of the session
  const listed = session.models.map((model) => withoutOptions(model, (id) => (id === 'contextWindow' && !optionRows.get(model.slug)?.[id]) || (appubotAi && FAST_MODE_OPTION_IDS.includes(id))));
  const defaultRow = input.rows.find((row) => row.id === CLAUDE_CODE_DEFAULT_MODEL);
  // what a chat starts on: the model the session started on, else the one Claude Code's own Default row names
  const started = input.startModelId && input.startModelId !== CLAUDE_CODE_DEFAULT_MODEL ? findProviderModel(listed, input.startModelId)?.slug : undefined;
  const ownDefault = started ?? claudeDefaultRowModel(defaultRow, listed)?.slug ?? listed.find((model) => model.isDefault)?.slug ?? listed[0]?.slug;
  const models = withDefault(listed, ownDefault).map((model) =>
    // a chat on Claude Code's Default row runs this model
    model.isDefault && defaultRow && !model.aliases?.includes(CLAUDE_CODE_DEFAULT_MODEL) ? { ...model, aliases: [...(model.aliases ?? []), CLAUDE_CODE_DEFAULT_MODEL] } : model,
  );
  const descriptions = new Map(input.rows.map((row) => [row.id, row.description]));
  const routes: Record<string, string> = {};
  // a model goes by the id the session lists it by; the catalog's own id is routed to it and finds it too
  const named = models.map((model) => {
    const rows = optionRows.get(model.slug) ?? {};
    const route = session.routes[model.slug];
    if (!route || route === model.slug) return { model, rows };
    routes[model.slug] = route;
    return { model: { ...model, slug: route, aliases: [model.slug, ...(model.aliases ?? []).filter((alias) => alias !== route)] }, rows };
  });
  const startId = named.find(({ model }) => model.isDefault)?.model.slug;
  return {
    models: named.map(({ model, rows }) => ({ ...toCatalogModel(model, descriptions.get(model.slug)), ...(Object.keys(rows).length ? { optionModelIds: rows } : {}) })),
    routes,
    ...(startId ? { defaultModelId: startId } : {}),
  };
}

/** The levels read for a model as its one reasoning option; the agent's own Default row stands for the default where none is known. */
function reasoningDescriptors(efforts: readonly SessionModel[], defaultEffort: string | undefined): ProviderOptionDescriptor[] {
  const known = defaultEffort && defaultEffort !== AGENT_DEFAULT_EFFORT && efforts.some((effort) => effort.id === defaultEffort) ? defaultEffort : undefined;
  const levels = known ? efforts.filter((effort) => effort.id !== AGENT_DEFAULT_EFFORT) : efforts;
  if (!levels.length) return [];
  const marked = known ?? levels.find((effort) => effort.id === AGENT_DEFAULT_EFFORT)?.id;
  return [{
    id: 'effort',
    label: 'Reasoning',
    type: 'select',
    role: 'reasoning',
    options: levels.map((effort) => ({
      id: effort.id,
      label: effort.name,
      ...(effort.description ? { description: effort.description } : {}),
      ...(effort.id === marked ? { isDefault: true } : {}),
    })),
    ...(marked ? { currentValue: marked } : {}),
  }];
}

/** A model's levels before its agent has been read: the known ones, if any are. */
function knownCapabilities(providerId: string, modelId: string): ModelCapabilities | null {
  const steps = effortSteps(providerId, modelId, []);
  return steps.levels.length ? { optionDescriptors: reasoningDescriptors(steps.levels, steps.defaultId) } : null;
}

/**
 * A listed model's options: the levels read for it as its reasoning option, then what its agent states beside them
 * (the agent's own mode is the permission picker's). A model nothing was read for gets the known levels.
 */
function listedCapabilities(providerId: string, row: AgentSessionRow): ModelCapabilities | null {
  const stated = (row.options ?? []).filter((option) => option.role !== 'mode');
  if (!row.efforts) return stated.length ? { optionDescriptors: stated } : knownCapabilities(providerId, row.id);
  const reasoning = reasoningSelect(stated);
  return { optionDescriptors: [...reasoningDescriptors(row.efforts, row.defaultEffort), ...stated.filter((option) => option !== reasoning)] };
}

function codexModels(input: AgentModelsInput): AgentModels {
  const listed: ServerProviderModel[] = input.rows.map((row) => ({
    slug: row.id,
    name: row.name,
    isCustom: false,
    ...(row.id === input.startModelId ? { isDefault: true } : {}),
    capabilities: row.efforts
      ? mapCodexModelCapabilities({
          model: row.id,
          supportedReasoningEfforts: row.efforts.map((effort) => ({ reasoningEffort: effort.id })),
          defaultReasoningEffort: row.defaultEffort,
        })
      : knownCapabilities(input.providerId, row.id),
  }));
  const models = classifyCatalogModels(listed, bundledProviderCatalog(CODEX), { family: codexModelFamily });
  const rows = new Map(input.rows.map((row) => [row.id, row]));
  return {
    models: models.map((model) => toCatalogModel(model, rows.get(model.slug)?.description, !!rows.get(model.slug)?.efforts)),
    routes: {},
    ...(input.startModelId && models.some((model) => model.slug === input.startModelId) ? { defaultModelId: input.startModelId } : {}),
  };
}

/**
 * An OpenCode model's options: its levels as `openCodeModels.ts` gives them (from the levels read for it, else from
 * the reasoning option its session stated), then what else it states.
 */
function openCodeCapabilities(row: AgentSessionRow, said: ModelCapabilities | null): ModelCapabilities | null {
  const stated = said?.optionDescriptors ?? [];
  const reasoning = reasoningSelect(stated);
  const efforts = row.efforts ?? reasoning?.options.map((option) => ({ id: option.id, name: option.label }));
  if (!efforts) return said;
  return { optionDescriptors: [...openCodeVariantDescriptors(row.id, efforts), ...stated.filter((option) => option !== reasoning)] };
}

function listedModels(input: AgentModelsInput): AgentModels {
  const rows = withoutRetired([...input.rows]);
  const openCode = isFreeAgent(input.providerId);
  const older = openCode ? openCodeOlderModels(rows.map((row) => row.id)) : undefined;
  const models = rows.map((row) => {
    const said = listedCapabilities(input.providerId, row);
    return toCatalogModel({
      slug: row.id,
      ...(openCode ? openCodeModelName(row.id, row.name) : { name: row.name }),
      isCustom: false,
      ...(row.id === input.startModelId ? { isDefault: true } : {}),
      ...(older?.has(row.id) ? { isLegacy: true } : {}),
      capabilities: openCode ? openCodeCapabilities(row, said) : said,
      // apps from before 2026-12-03 read OpenCode's levels as its session lists them, its own `default` among them
    }, row.description, !!row.efforts || !!row.options?.length, openCode ? effortsOfCapabilities(said) : undefined);
  });
  // OpenCode's models go by name, as OpenCode itself names them
  const sortName = (model: CatalogModel) => openCodeOwnName(model.id, model.name);
  return {
    models: openCode ? [...models].sort((a, b) => sortName(a).localeCompare(sortName(b), 'en')) : models,
    routes: {},
    ...(input.startModelId && rows.some((row) => row.id === input.startModelId) ? { defaultModelId: input.startModelId } : {}),
  };
}

export interface AgentModelsInput {
  providerId: string;
  /** the models a session listed, each with what was read for it (none: no session has been read yet) */
  rows: readonly AgentSessionRow[];
  /** the model that session started on */
  startModelId?: string;
}

export function agentModels(input: AgentModelsInput): AgentModels {
  switch (providerBase(input.providerId)) {
    case 'claude-code': return claudeModels(input);
    case 'codex': return codexModels(input);
    default: return listedModels(input);
  }
}

/** The id to send an agent for a model: its route where the catalog has one for that id, else the id as it is (an id a session lists, the agent's own Default). */
export function modelRoute(routes: Readonly<Record<string, string>>, modelId: string): string {
  if (Object.prototype.hasOwnProperty.call(routes, modelId)) return routes[modelId]!;
  const wanted = modelId.toLowerCase();
  const id = Object.keys(routes).find((candidate) => candidate.toLowerCase() === wanted);
  return id ? routes[id]! : modelId;
}

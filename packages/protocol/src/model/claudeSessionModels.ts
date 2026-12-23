/**
 * Claude Code's models for the pickers, from the bundled catalog and the list a session of Claude Code reports.
 *
 * AppuBot drives Claude Code through its ACP adapter, which switches models by the ids its own session lists
 * (`opus`, `claude-fable-5-2[1m]`, `claude-opus-4-6` …). So every catalog model the session lists is routed to that id
 * (`routes`), a catalog model the session doesn't list is left out (this install or account can't run it), and a
 * model the session lists that the catalog doesn't know is added with the levels the session reported for it. Before
 * any session has listed anything the whole catalog stands in. A profile of Claude Code and AppuBot AI use the same
 * catalog (`keep` narrows AppuBot AI's to what its credit pays for).
 */
import { ProviderDriverKind, type ServerProviderModel } from './contracts';
import {
  BUNDLED_CLAUDE_MODEL_CATALOG,
  capClaudeCatalogEffort,
  claudeReportedModels,
  resolveClaudeCatalogModel,
  resolveClaudeModelCatalog,
  resolveClaudeReportedModelSlug,
  type ClaudeEffortCapSource,
  type ClaudeModelCatalog,
  type ClaudeModelInfo,
} from './claudeModelCatalog';
import { bundledProviderCatalog } from './manifest';

const CLAUDE = ProviderDriverKind.make('claudeAgent');
/** Claude Code's pointer at its own default model: no model of its own. */
export const CLAUDE_CODE_DEFAULT_MODEL = 'default';
const CLAUDE_CODE_FAMILY_ALIASES: ReadonlySet<string> = new Set(['opus', 'sonnet', 'haiku', 'fable']);
/** the session's own level for "whatever Claude Code would run": no level of the catalog's */
const SESSION_DEFAULT_EFFORT = 'default';

const stripClaudeContextWindowSuffix = (value: string): string => value.replace(/\[[^\]]*\]$/, '').trim();

/** Whether a model a session lists is one of the catalog's: its options are known without asking the session. */
export function claudeCatalogHasModel(id: string, catalog: ClaudeModelCatalog = BUNDLED_CLAUDE_MODEL_CATALOG): boolean {
  const value = stripClaudeContextWindowSuffix(id.trim());
  return value === CLAUDE_CODE_DEFAULT_MODEL || resolveClaudeCatalogModel(catalog, resolveClaudeReportedModelSlug(catalog, value)) !== undefined;
}

/** A model as a session lists it, with the levels it reported for it where they are known. */
export interface ClaudeSessionRow {
  readonly id: string;
  readonly name: string;
  readonly description?: string | undefined;
  readonly efforts?: ReadonlyArray<{ readonly id: string }> | undefined;
}

/**
 * The model id an alias row runs, from how Claude Code describes it: `sonnet` described "Sonnet 5.5 · Efficient for
 * routine tasks" runs `claude-sonnet-5-5`. Undefined when the description doesn't name that family's model.
 */
function describedModel(row: ClaudeSessionRow): string | undefined {
  const family = stripClaudeContextWindowSuffix(row.id).toLowerCase();
  if (!CLAUDE_CODE_FAMILY_ALIASES.has(family)) return undefined;
  for (const text of [row.name, (row.description ?? '').split(' · ')[0] ?? '']) {
    const named = new RegExp(`^(?:claude )?${family} (\\d+)(?:\\.(\\d+))?$`, 'i').exec(text.trim());
    if (named) return `claude-${family}-${named[1]}${named[2] ? `-${named[2]}` : ''}`;
  }
  return undefined;
}

/** The session's rows as Claude Code's own model list reads. */
export function claudeModelInfos(rows: ReadonlyArray<ClaudeSessionRow>): ReadonlyArray<ClaudeModelInfo> {
  return rows.map((row) => {
    const resolvedModel = describedModel(row);
    const levels = row.efforts?.map((effort) => effort.id).filter((id) => id !== SESSION_DEFAULT_EFFORT);
    return {
      value: row.id,
      displayName: row.name,
      ...(row.description ? { description: row.description } : {}),
      ...(resolvedModel ? { resolvedModel } : {}),
      ...(levels ? { supportsEffort: levels.length > 0, supportedEffortLevels: levels } : {}),
    };
  });
}

export interface ClaudeSessionModels {
  readonly models: ReadonlyArray<ServerProviderModel>;
  /** what to send Claude Code for a model: the id its session lists, by the model's slug */
  readonly routes: Readonly<Record<string, string>>;
  /** the catalog the models were resolved against (an alias that moved to a newer model is taken off its old one) */
  readonly catalog: ClaudeModelCatalog;
}

/** The catalog without an alias: Claude Code's own row of that name is another model now. */
function withoutAlias(catalog: ClaudeModelCatalog, alias: string): ClaudeModelCatalog {
  return {
    models: catalog.models.map((entry) =>
      entry.model.aliases?.some((candidate) => candidate.toLowerCase() === alias)
        ? { ...entry, model: { ...entry.model, aliases: entry.model.aliases.filter((candidate) => candidate.toLowerCase() !== alias) } }
        : entry,
    ),
  };
}

export function claudeSessionModels(input: {
  /** the models a session listed (none: no session has been read yet) */
  readonly rows: ReadonlyArray<ClaudeSessionRow>;
  /** which of them the agent may run (AppuBot AI: the ones its credit pays for) */
  readonly keep?: ((model: string) => boolean) | undefined;
  readonly effortCapSources?: ReadonlyArray<ClaudeEffortCapSource> | undefined;
  readonly catalog?: ClaudeModelCatalog | undefined;
  readonly nowMs?: number | undefined;
}): ClaudeSessionModels {
  let catalog = input.catalog ?? resolveClaudeModelCatalog(bundledProviderCatalog(CLAUDE, input.nowMs));
  const reported = claudeModelInfos(input.rows).filter((info) => info.value.trim() !== CLAUDE_CODE_DEFAULT_MODEL);

  // An alias follows its family's newest model. When Claude Code says it runs one the catalog has under another
  // entry, or doesn't have at all, the alias is no longer its catalog entry's.
  for (const info of reported) {
    const alias = stripClaudeContextWindowSuffix(info.value).toLowerCase();
    const entry = resolveClaudeCatalogModel(catalog, alias);
    if (!entry || !info.resolvedModel || entry.model.slug === alias) continue;
    if (resolveClaudeReportedModelSlug(catalog, info.resolvedModel) !== entry.model.slug) catalog = withoutAlias(catalog, alias);
  }

  const routes = new Map<string, string>();
  for (const info of reported) {
    const valueId = stripClaudeContextWindowSuffix(info.value);
    const entry =
      resolveClaudeCatalogModel(catalog, resolveClaudeReportedModelSlug(catalog, valueId)) ??
      (info.resolvedModel
        ? resolveClaudeCatalogModel(catalog, resolveClaudeReportedModelSlug(catalog, stripClaudeContextWindowSuffix(info.resolvedModel)))
        : undefined);
    if (!entry || routes.has(entry.model.slug)) continue;
    routes.set(entry.model.slug, info.value);
  }

  const builtIn = reported.length > 0 ? catalog.models.filter((entry) => routes.has(entry.model.slug)) : catalog.models;
  // a row that is the route of a catalog model is that model; the rest are models the catalog doesn't know
  const routed = new Set(routes.values());
  const { models: reportedModels } = claudeReportedModels(
    catalog,
    [],
    reported.filter((info) => !routed.has(info.value)),
  );
  for (const model of reportedModels) routes.set(model.slug, model.slug);

  const keep = input.keep;
  const models = capClaudeCatalogEffort(
    catalog,
    [...builtIn.map((entry) => entry.model), ...reportedModels],
    input.effortCapSources ?? [],
  )
    .filter((model) => !keep || keep(routes.get(model.slug) ?? model.slug) || keep(model.slug))
    .map((model): ServerProviderModel => {
      // the id the session lists finds the model too: it is what a chat that ran on it reports
      const route = routes.get(model.slug);
      if (!route || route === model.slug || model.aliases?.includes(route)) return model;
      return { ...model, aliases: [...(model.aliases ?? []), route] };
    });

  return { models, routes: Object.fromEntries(routes), catalog };
}

/** What Claude Code's own default row runs, where its description names a model the list has. */
export function claudeDefaultRowModel(
  row: ClaudeSessionRow | undefined,
  models: ReadonlyArray<ServerProviderModel>,
): ServerProviderModel | undefined {
  if (!row) return undefined;
  for (const text of [row.description ?? '', row.name]) {
    const lead = (text.split(' · ')[0] ?? '').replace(/^default\s*\(?/i, '').replace(/\)$/, '').trim().toLowerCase();
    if (!lead) continue;
    const found = models.find(
      (model) =>
        model.name.toLowerCase() === lead ||
        model.name.toLowerCase() === `claude ${lead}` ||
        model.aliases?.some((alias) => alias.toLowerCase() === lead),
    );
    if (found) return found;
  }
  return undefined;
}

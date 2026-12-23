/**
 * OpenCode's models for its catalog (`agentModels.ts`): how each is named, and its reasoning levels.
 *
 * A model's levels are the variants OpenCode offers for it. OpenCode's own `default` (no variant is sent, the model
 * runs as OpenCode set it up) is not one of them. Where the level a model runs at by itself can be told, that level is
 * marked as the default and none is picked until the person picks one: a model with one level runs at it, Anthropic's
 * and Google's run at High, OpenCode's own and OpenAI's at Medium, or High where they have no Medium. Where it can't
 * be told, a "Default" choice leads the levels and stands until one is picked. A model with no variants has no levels.
 *
 * OpenCode lists the models of every backend a person is signed in to. Its session names them with the backend in
 * front (`Anthropic / Claude Fable 5`; before OpenCode 2.4 `anthropic/Claude Fable 5`): the name loses it, and the
 * backend is kept beside the name for the ones that aren't OpenCode's own.
 *
 * A backend lists its earlier releases beside its latest (Claude Opus 4.6 to 5.5). The earlier ones are marked as
 * older (`openCodeOlderModels`), which the pickers fold away under the current ones.
 */
import { AGENT_DEFAULT_EFFORT } from './effortLevels';
import type { SessionModel } from './entities';
import type { ProviderOptionDescriptor } from './model/contracts';
import { DEFAULT_VARIANT_CHOICE_ID } from './model/options';

/** OpenCode's own backend: the free models, and its paid catalog. */
const OWN_BACKEND = 'opencode';

/** The backend a model is served by: `anthropic` for `anthropic/claude-fable-5`. */
function openCodeBackend(modelId: string): string {
  const slash = modelId.indexOf('/');
  return slash > 0 ? modelId.slice(0, slash) : '';
}

function titleCaseSlug(value: string): string {
  return value.split(/[-_/]+/).filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');
}

/** A level's name: "Extra High" for `xhigh`, else its id in title case ("None", "Thinking"). */
export function variantLabel(id: string): string {
  return id === 'xhigh' ? 'Extra High' : titleCaseSlug(id);
}

/** The level a model runs at when no variant is sent, where that can be told from its backend and its levels. */
export function inferDefaultVariant(backend: string, variants: ReadonlyArray<string>): string | undefined {
  if (variants.length === 1) return variants[0];
  if (backend === 'anthropic' || backend.startsWith('google')) return variants.includes('high') ? 'high' : undefined;
  if (backend === 'openai' || backend === OWN_BACKEND || backend === 'opencode-go') {
    return variants.includes('medium') ? 'medium' : variants.includes('high') ? 'high' : undefined;
  }
  return undefined;
}

/**
 * A model's levels as its one reasoning option. `efforts` are the levels its session reported, OpenCode's own
 * `default` among them; none, or only that one, is a model with no levels.
 */
export function openCodeVariantDescriptors(modelId: string, efforts: ReadonlyArray<SessionModel>): ProviderOptionDescriptor[] {
  const variants = efforts.filter((effort) => effort.id !== AGENT_DEFAULT_EFFORT).map((effort) => effort.id);
  if (!variants.length) return [];
  const inferred = inferDefaultVariant(openCodeBackend(modelId), variants);
  const options = variants.map((id) => ({ id, label: variantLabel(id), ...(id === inferred ? { isDefault: true } : {}) }));
  return [{
    id: 'variant',
    label: 'Reasoning',
    type: 'select',
    options: inferred === undefined ? [{ id: DEFAULT_VARIANT_CHOICE_ID, label: 'Default' }, ...options] : options,
    currentValue: inferred ?? DEFAULT_VARIANT_CHOICE_ID,
  }];
}

/**
 * A model's name without its backend, and the backend to show beside it (none for OpenCode's own models):
 * `Anthropic / Claude Fable 5` is "Claude Fable 5" of "Anthropic".
 */
export function openCodeModelName(modelId: string, name: string): { name: string; subProvider?: string } {
  const backend = openCodeBackend(modelId);
  const given = name.trim();
  const spaced = /^(.+?) \/ (.+)$/.exec(given);
  const plain = !spaced && backend && given.toLowerCase().startsWith(`${backend.toLowerCase()}/`) ? given.slice(backend.length + 1).trim() : undefined;
  const label = (spaced ? spaced[1]!.trim() : titleCaseSlug(backend)) || undefined;
  const bare = (spaced ? spaced[2]!.trim() : plain ?? given) || given || modelId;
  const own = !backend || backend === OWN_BACKEND || label?.toLowerCase() === OWN_BACKEND;
  return { name: bare, ...(own || !label ? {} : { subProvider: label }) };
}

/** A model's id without its backend: `claude-opus-5-5` for `anthropic/claude-opus-5-5`. */
const releaseId = (modelId: string): string => modelId.slice(modelId.indexOf('/') + 1).toLowerCase();
/** A parameter count (`8b`, `70b`, `1.5m`) names a model's size, not its version. */
const isSize = (token: string): boolean => /^\d+(\.\d+)?[bm]$/.test(token);
/** A day a release was cut (`20251001`): the same release as the id without it. */
const isDate = (token: string): boolean => /^(19|20)\d{6}$/.test(token);

/** A model's release line, its id without its version numbers: `claude-opus-5` and `claude-opus-5-5` are one line, `llama-3-8b` and `llama-3-70b` are two. */
function releaseLine(modelId: string): string {
  return releaseId(modelId).split(/[-_]/).map((token) => (isSize(token) ? token : token.replace(/[\d.]+/g, ''))).join('');
}

/** A model's version, the numbers of its id in order: `[5, 5]` for `claude-opus-5-5`, `[4, 1]` for `deepseek-v4.1-flash`. */
function releaseVersion(modelId: string): number[] {
  return releaseId(modelId).split(/[-_]/).filter((token) => !isSize(token) && !isDate(token)).flatMap((token) => (token.match(/\d+/g) ?? []).map(Number));
}

function laterVersion(a: readonly number[], b: readonly number[]): boolean {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

/**
 * The older ones among the models OpenCode lists: a model whose backend also lists a later version of the same release
 * line (Claude Opus 5 beside Claude Opus 5.5, Claude Opus 5 Fast beside Claude Opus 5.5 Fast). The latest of each line
 * is current, and so are a line's sizes and its one release under two ids (`claude-haiku-4-5` and its dated id).
 */
export function openCodeOlderModels(modelIds: ReadonlyArray<string>): Set<string> {
  const releases = modelIds.map((id) => ({ id, line: `${openCodeBackend(id)}/${releaseLine(id)}`, version: releaseVersion(id) }));
  return new Set(releases.filter((release) => releases.some((other) => other.line === release.line && laterVersion(other.version, release.version))).map((release) => release.id));
}

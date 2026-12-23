/**
 * What a model offers and what is picked for it. A model's `capabilities` are a list of option descriptors: a select
 * (its reasoning levels, a context window, an agent's own mode) or a switch (Thinking, Fast mode), each with its
 * choices and its default. A pick is a list of `{ id, value }` selections over those descriptors. The catalogs
 * (`manifest.ts`, `claudeModelCatalog.ts`), the agents' own reports (agent-runtime `sessionConfig.ts`) and the pickers
 * all speak this shape.
 */
import { z } from 'zod';

/** a string with something in it once trimmed */
export const TrimmedNonEmptyString = z.string().trim().min(1);

/** the read-only shape of a schema's value: what the catalogs and pickers pass around */
type DeepReadonly<T> = T extends ReadonlyArray<infer U> ? ReadonlyArray<DeepReadonly<U>> : T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;

/** An agent as the apps know it: an agent's id, or a profile of one (`claude-code@work`). */
export type ProviderInstanceId = string;
export const ProviderInstanceId = { make: (value: string): ProviderInstanceId => value };

/** The kind of agent a catalog is for (`claudeAgent`, `codex`, `opencode`, `acpRegistry` …). */
export type ProviderDriverKind = string;
export const ProviderDriverKind = { make: (value: string): ProviderDriverKind => value };

export const ProviderOptionDescriptorType = z.enum(['select', 'boolean']);
export type ProviderOptionDescriptorType = DeepReadonly<z.infer<typeof ProviderOptionDescriptorType>>;

export const ProviderOptionChoice = z.object({
  id: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  description: TrimmedNonEmptyString.optional(),
  isDefault: z.boolean().optional(),
});
export type ProviderOptionChoice = DeepReadonly<z.infer<typeof ProviderOptionChoice>>;

const ProviderOptionDescriptorBase = {
  id: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  description: TrimmedNonEmptyString.optional(),
} as const;

export const SelectProviderOptionDescriptor = z.object({
  ...ProviderOptionDescriptorBase,
  type: z.literal('select'),
  options: z.array(ProviderOptionChoice),
  currentValue: TrimmedNonEmptyString.optional(),
  promptInjectedValues: z.array(TrimmedNonEmptyString).optional(),
  /**
   * `reasoning` marks the reasoning control when its id is an agent's own, such as an ACP
   * `thought_level`. `mode` marks the agent's own session mode, which can skip approvals.
   */
  role: z.enum(['reasoning', 'mode']).optional(),
});
export type SelectProviderOptionDescriptor = DeepReadonly<z.infer<typeof SelectProviderOptionDescriptor>>;

export const BooleanProviderOptionDescriptor = z.object({
  ...ProviderOptionDescriptorBase,
  type: z.literal('boolean'),
  currentValue: z.boolean().optional(),
  role: z.literal('mode').optional(),
});
export type BooleanProviderOptionDescriptor = DeepReadonly<z.infer<typeof BooleanProviderOptionDescriptor>>;

export const ProviderOptionDescriptor = z.discriminatedUnion('type', [SelectProviderOptionDescriptor, BooleanProviderOptionDescriptor]);
export type ProviderOptionDescriptor = DeepReadonly<z.infer<typeof ProviderOptionDescriptor>>;

export const ProviderOptionSelectionValue = z.union([TrimmedNonEmptyString, z.boolean()]);
export type ProviderOptionSelectionValue = DeepReadonly<z.infer<typeof ProviderOptionSelectionValue>>;

export const ProviderOptionSelection = z.object({
  id: TrimmedNonEmptyString,
  value: ProviderOptionSelectionValue,
});
export type ProviderOptionSelection = DeepReadonly<z.infer<typeof ProviderOptionSelection>>;

export const ModelCapabilities = z.object({
  optionDescriptors: z.array(ProviderOptionDescriptor).optional(),
});
export type ModelCapabilities = DeepReadonly<z.infer<typeof ModelCapabilities>>;

export const CustomModelEntry = z.object({
  slug: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString.optional(),
  capabilities: ModelCapabilities.optional(),
});
export type CustomModelEntry = DeepReadonly<z.infer<typeof CustomModelEntry>>;

export const CustomModelSetting = z.union([z.string(), CustomModelEntry]);
export type CustomModelSetting = DeepReadonly<z.infer<typeof CustomModelSetting>>;

/** A pick: the agent, the model, and what is chosen of the model's options. */
export const ModelSelection = z.object({
  instanceId: TrimmedNonEmptyString,
  model: TrimmedNonEmptyString,
  options: z.array(ProviderOptionSelection).optional(),
});
export type ModelSelection = DeepReadonly<z.infer<typeof ModelSelection>>;

/** A model as an agent's catalog lists it. */
export const ServerProviderModel = z.object({
  slug: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  shortName: TrimmedNonEmptyString.optional(),
  subProvider: TrimmedNonEmptyString.optional(),
  aliases: z.array(TrimmedNonEmptyString).optional(),
  badge: z.literal('new').optional(),
  isCustom: z.boolean(),
  isDefault: z.boolean().optional(),
  isLegacy: z.boolean().optional(),
  /** the agent no longer lists it: it stays visible while it is the one picked */
  isUnavailable: z.boolean().optional(),
  capabilities: ModelCapabilities.nullable(),
});
export type ServerProviderModel = DeepReadonly<z.infer<typeof ServerProviderModel>>;

/** A model the catalog knows that the installed agent is too old to run. */
export const ServerProviderUpdateRequiredModel = z.object({
  slug: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  badge: z.literal('new').optional(),
  minVersion: TrimmedNonEmptyString,
});
export type ServerProviderUpdateRequiredModel = DeepReadonly<z.infer<typeof ServerProviderUpdateRequiredModel>>;

/** What a catalog is applied to: an agent's version and the models it listed. */
export interface ServerProviderDraft {
  readonly version: string | null;
  readonly models: ReadonlyArray<ServerProviderModel>;
  readonly updateRequiredModels?: ReadonlyArray<ServerProviderUpdateRequiredModel>;
  readonly [key: string]: unknown;
}

const CODEX_DRIVER_KIND = ProviderDriverKind.make('codex');
const CLAUDE_DRIVER_KIND = ProviderDriverKind.make('claudeAgent');
const CURSOR_DRIVER_KIND = ProviderDriverKind.make('cursor');
const OPENCODE_DRIVER_KIND = ProviderDriverKind.make('opencode');

export const MODEL_SLUG_ALIASES_BY_PROVIDER: Partial<Record<ProviderDriverKind, Record<string, string>>> = {
  [CODEX_DRIVER_KIND]: {
    'gpt-5-codex': 'gpt-5.4',
    '5.4': 'gpt-5.4',
    '5.3': 'gpt-5.3-codex',
    'gpt-5.3': 'gpt-5.3-codex',
    '5.3-spark': 'gpt-5.3-codex-spark',
    'gpt-5.3-spark': 'gpt-5.3-codex-spark',
  },
  [CLAUDE_DRIVER_KIND]: {},
  [CURSOR_DRIVER_KIND]: {
    composer: 'composer-2',
    'composer-1.5': 'composer-1.5',
    'composer-1': 'composer-1.5',
    'opus-4.6-thinking': 'claude-opus-4-6',
    'opus-4.6': 'claude-opus-4-6',
    'sonnet-4.6-thinking': 'claude-sonnet-4-6',
    'sonnet-4.6': 'claude-sonnet-4-6',
    'opus-4.5-thinking': 'claude-opus-4-5',
    'opus-4.5': 'claude-opus-4-5',
  },
  [OPENCODE_DRIVER_KIND]: {},
};

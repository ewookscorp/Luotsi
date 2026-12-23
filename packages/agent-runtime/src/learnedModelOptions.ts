import {
  ProviderOptionDescriptor,
  createModelCapabilities,
  type ProviderInstanceId,
  type ServerProviderModel,
} from "@appubot/protocol";
import { z } from "zod";

import type { AcpRegistryLiveConfiguration } from "./acpProbe";

/** The options an ACP agent reports for one model only (thought_level, model_config), by model. */
export type AcpRegistryLearnedModelOptions = ReadonlyMap<
  string,
  ReadonlyArray<ProviderOptionDescriptor>
>;

const Stored = z.object({
  binding: z.string(),
  version: z.string().nullable(),
  models: z.record(z.string(), z.array(ProviderOptionDescriptor)),
});

function decodeStored(json: string | undefined): z.infer<typeof Stored> | undefined {
  if (json === undefined) return undefined;
  try {
    const parsed = Stored.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** Whether two option lists say the same, whatever the order of their keys. */
function equals(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => equals(value, right[index]))
    );
  }
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(right, key) &&
        equals((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key]),
    )
  );
}

interface LearnedState {
  readonly version: string | null;
  readonly models: AcpRegistryLearnedModelOptions;
  readonly saved:
    | { readonly version: string | null; readonly models: AcpRegistryLearnedModelOptions }
    | undefined;
}

/** Where the learned options are kept between runs: one JSON text per agent. */
export interface AcpRegistryLearnedModelOptionsPersistence {
  readonly load: () => string | undefined;
  readonly save: (json: string) => void;
}

/**
 * What tells one way of launching an agent from another (its command, arguments and registry entry): options
 * stored under another binding are not this agent's.
 */
export function acpRegistryLearnedModelOptionsBinding(launch: {
  readonly command: string;
  readonly args?: ReadonlyArray<string>;
  readonly registry?: { readonly id: string } | null;
}): string {
  return JSON.stringify({
    agentId: launch.registry?.id ?? null,
    commandPath: launch.command,
    commandArgs: launch.args ?? [],
  });
}

/**
 * Per-model options kept on disk, trusted only for the agent version they were read from.
 * Live sessions replace an entry; discovery only fills models nothing has reported yet.
 */
export class AcpRegistryLearnedModelOptionsStore {
  private state: LearnedState;
  private readonly binding: string;
  private readonly persistence: AcpRegistryLearnedModelOptionsPersistence | undefined;

  constructor(input: {
    readonly binding: string;
    readonly persistence?: AcpRegistryLearnedModelOptionsPersistence;
  }) {
    this.binding = input.binding;
    this.persistence = input.persistence;
    let saved: ReturnType<typeof decodeStored>;
    try {
      saved = decodeStored(input.persistence?.load());
    } catch {
      saved = undefined;
    }
    this.state = {
      version: null,
      models: new Map(),
      saved:
        saved?.binding === this.binding
          ? { version: saved.version, models: new Map(Object.entries(saved.models)) }
          : undefined,
    };
  }

  private persist(current: LearnedState): void {
    try {
      this.persistence?.save(
        JSON.stringify({
          binding: this.binding,
          version: current.version,
          models: Object.fromEntries(current.models),
        }),
      );
    } catch {
      // Could not save ACP model options: they are learned again.
    }
  }

  private update(next: (current: LearnedState) => LearnedState): void {
    const current = this.state;
    const updated = next(current);
    if (updated === current) return;
    this.state = updated;
    this.persist(updated);
  }

  get(): AcpRegistryLearnedModelOptions {
    return this.state.models;
  }

  setVersion(version: string | null): void {
    this.update((current) => {
      if (version === null || version === current.version) return current;
      // Options learned before the version was known came from this same binary.
      const learnedThisRun = current.version === null ? current.models : new Map();
      const stored =
        current.saved?.version === version ? current.saved.models : new Map<string, never>();
      return { version, models: new Map([...stored, ...learnedThisRun]), saved: undefined };
    });
  }

  learn(
    modelId: string,
    options: ReadonlyArray<ProviderOptionDescriptor>,
    source: "live" | "discovered",
  ): void {
    this.update((current) => {
      const existing = current.models.get(modelId);
      if (existing !== undefined && (source === "discovered" || equals(existing, options))) {
        return current;
      }
      return { ...current, models: new Map(current.models).set(modelId, options) };
    });
  }

  clear(): void {
    this.update((current) => ({ ...current, models: new Map(), saved: undefined }));
  }
}

export function makeAcpRegistryLearnedModelOptionsStore(input: {
  readonly binding: string;
  readonly persistence?: AcpRegistryLearnedModelOptionsPersistence;
}): AcpRegistryLearnedModelOptionsStore {
  return new AcpRegistryLearnedModelOptionsStore(input);
}

/** The model-specific options a session reported for its current model. */
export function acpRegistryCurrentModelOptions(
  configuration: AcpRegistryLiveConfiguration,
):
  | { readonly modelId: string; readonly options: ReadonlyArray<ProviderOptionDescriptor> }
  | undefined {
  // An empty report without a model select is a placeholder, not a statement about the model.
  if (
    configuration.currentModelId === null ||
    (configuration.configOptions.length === 0 && configuration.modelsFromModelSelect !== true)
  ) {
    return undefined;
  }
  const modelOptionIds = new Set(configuration.modelOptionIds ?? []);
  return {
    modelId: configuration.currentModelId,
    options: configuration.configOptions.filter((option) => modelOptionIds.has(option.id)),
  };
}

/** Adds learned options to models that are not the session's own and lack them. */
export function withAcpRegistryLearnedModelOptions<
  Provider extends { readonly models: ReadonlyArray<ServerProviderModel> },
>(provider: Provider, learned: AcpRegistryLearnedModelOptions): Provider {
  if (learned.size === 0) return provider;
  let changed = false;
  const models = provider.models.map((model): ServerProviderModel => {
    const options = learned.get(model.slug);
    if (model.isCustom || model.isDefault === true || options === undefined) return model;
    const current = model.capabilities?.optionDescriptors ?? [];
    // Levels the model advertises itself (`_meta`) keep their place.
    const missing = options.filter((option) => !current.some(({ id }) => id === option.id));
    if (missing.length === 0) return model;
    changed = true;
    return {
      ...model,
      capabilities: createModelCapabilities({ optionDescriptors: [...current, ...missing] }),
    };
  });
  return changed ? { ...provider, models } : provider;
}

/** What the user set about an agent's models: the ones they marked, hid, and put in an order of their own. */
export interface AcpRegistryModelSettings {
  readonly favorites?: ReadonlyArray<{
    readonly provider: ProviderInstanceId;
    readonly model: string;
  }>;
  readonly providerModelPreferences?: Readonly<
    Record<
      ProviderInstanceId,
      {
        readonly hiddenModels?: ReadonlyArray<string>;
        readonly modelOrder?: ReadonlyArray<string>;
      }
    >
  >;
}

/**
 * Visible models whose options no session has reported yet: favorites first, then the
 * user's model order, then the agent's. Models that advertise their levels are skipped.
 */
export function acpRegistryModelsToDiscover(input: {
  readonly provider: {
    readonly instanceId: ProviderInstanceId;
    readonly models: ReadonlyArray<ServerProviderModel>;
  };
  readonly settings: AcpRegistryModelSettings;
  readonly learned: AcpRegistryLearnedModelOptions;
}): ReadonlyArray<string> {
  const { provider, settings, learned } = input;
  const preferences = settings.providerModelPreferences?.[provider.instanceId];
  const hidden = new Set(preferences?.hiddenModels ?? []);
  const rank = (slugs: ReadonlyArray<string>) =>
    new Map(slugs.map((slug, index) => [slug, index] as const));
  const favoriteRank = rank(
    (settings.favorites ?? [])
      .filter((favorite) => favorite.provider === provider.instanceId)
      .map((favorite) => favorite.model),
  );
  const orderRank = rank(preferences?.modelOrder ?? []);
  const catalogRank = rank(provider.models.map((model) => model.slug));
  const ranked = (ranks: ReadonlyMap<string, number>, slug: string) =>
    ranks.get(slug) ?? Number.POSITIVE_INFINITY;
  const slugs = provider.models
    .filter(
      (model) =>
        !model.isCustom &&
        model.isDefault !== true &&
        !hidden.has(model.slug) &&
        !learned.has(model.slug) &&
        !(model.capabilities?.optionDescriptors ?? []).some(
          (option) => option.type === "select" && option.role === "reasoning",
        ),
    )
    .map((model) => model.slug);
  return [...slugs].sort(
    (a, b) =>
      ranked(favoriteRank, a) - ranked(favoriteRank, b) ||
      ranked(orderRank, a) - ranked(orderRank, b) ||
      ranked(catalogRank, a) - ranked(catalogRank, b),
  );
}

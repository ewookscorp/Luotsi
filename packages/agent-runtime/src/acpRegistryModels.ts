// Modified for Luotsi on 2026-12-22: product name in agent tool descriptions and connection errors.
import {
  createModelCapabilities,
  readCustomModelEntries,
  type CustomModelSetting,
  type ModelCapabilities,
  type ProviderInstanceId,
  type ServerProviderModel,
} from "@appubot/protocol";

import type {
  AcpRegistryAvailableCommands,
  AcpRegistryConfigurationProbeResult,
  AcpRegistryLiveConfiguration,
  AcpRegistryOperationError,
  AcpRegistryProbeModel,
  AcpRegistryUrlAuthAction,
  ServerProviderSkill,
  ServerProviderSlashCommand,
} from "./acpProbe";

/** An agent as its model picker reads it: whether it runs, its models and what each of them offers. */
export interface AcpRegistryProvider {
  readonly instanceId: ProviderInstanceId;
  readonly enabled: boolean;
  readonly version: string | null;
  readonly status: "ready" | "warning" | "error" | "disabled";
  readonly auth: {
    readonly status: "unknown" | "unauthenticated";
    readonly canLogout: boolean;
    readonly type?: "agent" | "env_var" | "terminal";
    readonly label?: string;
    readonly action?: AcpRegistryUrlAuthAction;
  };
  readonly message?: string;
  readonly models: ReadonlyArray<ServerProviderModel>;
  readonly nativeSessions?: {
    readonly canList: boolean;
    readonly canLoad: boolean;
    readonly canResume: boolean;
    readonly canDelete: boolean;
  };
  readonly configurableProviders?: boolean;
  readonly slashCommands: ReadonlyArray<ServerProviderSlashCommand>;
  readonly skills: ReadonlyArray<ServerProviderSkill>;
}

/** What the user set for an agent, as far as its model list and sign-in go. */
export interface AcpRegistryProviderSettings {
  readonly enabled?: boolean;
  readonly customModels?: ReadonlyArray<CustomModelSetting>;
  readonly authMethodId?: string;
}

const EMPTY_CAPABILITIES = createModelCapabilities({ optionDescriptors: [] });

export function providerModelsFromSettings(
  builtInModels: ReadonlyArray<ServerProviderModel>,
  customModels: ReadonlyArray<CustomModelSetting>,
  customModelCapabilities: ModelCapabilities | null,
): ReadonlyArray<ServerProviderModel> {
  const entries = readCustomModelEntries(customModels);
  if (entries.length === 0) return builtInModels;

  const nameOverrides = new Map(
    entries.filter((entry) => entry.name !== entry.slug).map((entry) => [entry.slug, entry.name]),
  );
  const resolvedBuiltInModels = builtInModels.map((model) => {
    const name = nameOverrides.get(model.slug);
    if (!name) return model;
    const { shortName: _shortName, ...rest } = model;
    return { ...rest, name };
  });
  const seen = new Set(resolvedBuiltInModels.map((model) => model.slug));
  const customEntries: ServerProviderModel[] = [];

  for (const entry of entries) {
    if (seen.has(entry.slug)) {
      continue;
    }
    seen.add(entry.slug);
    customEntries.push({
      slug: entry.slug,
      name: entry.name,
      isCustom: true,
      capabilities: entry.capabilities ?? customModelCapabilities,
    });
  }

  return [...resolvedBuiltInModels, ...customEntries];
}

function modelsFromDiscovery(
  discovery:
    | Pick<
        AcpRegistryLiveConfiguration,
        "models" | "currentModelId" | "configOptions" | "modelOptionIds"
      >
    | undefined,
  customModels: ReadonlyArray<CustomModelSetting>,
  previousModels: ReadonlyArray<ServerProviderModel> = [],
): ReadonlyArray<ServerProviderModel> {
  const discovered = discovery?.models ?? [];
  const capabilities =
    discovery === undefined || discovery.configOptions.length === 0
      ? EMPTY_CAPABILITIES
      : createModelCapabilities({ optionDescriptors: discovery.configOptions });
  // Model-specific options describe only the session's current model; other
  // models keep the shared ones plus what an earlier session reported for them.
  const modelOptionIds = new Set(discovery?.modelOptionIds ?? []);
  const shared = (discovery?.configOptions ?? []).filter(
    (descriptor) => !modelOptionIds.has(descriptor.id),
  );
  const sharedIds = new Set(shared.map((descriptor) => descriptor.id));
  const capabilitiesFor = ({ id: slug, reasoningEffort }: AcpRegistryProbeModel) => {
    if (slug === discovery?.currentModelId) return capabilities;
    // The levels a model advertises replace the ones an earlier session reported.
    const own = (
      previousModels.find((model) => model.slug === slug)?.capabilities?.optionDescriptors ?? []
    ).filter(
      (descriptor) =>
        !sharedIds.has(descriptor.id) &&
        (reasoningEffort === undefined ||
          descriptor.type !== "select" ||
          descriptor.role !== "reasoning"),
    );
    const optionDescriptors = [...shared, ...own, ...(reasoningEffort ? [reasoningEffort] : [])];
    return optionDescriptors.length === 0
      ? EMPTY_CAPABILITIES
      : createModelCapabilities({ optionDescriptors });
  };
  const builtInModels: ReadonlyArray<ServerProviderModel> =
    discovered.length === 0
      ? [
          {
            slug: "default",
            name: "Default",
            isCustom: false,
            isDefault: true,
            capabilities,
          },
        ]
      : discovered.map((model) => ({
          slug: model.id,
          name: model.name,
          isCustom: false,
          ...(model.id === discovery?.currentModelId ? { isDefault: true } : {}),
          capabilities: capabilitiesFor(model),
        }));
  return providerModelsFromSettings(builtInModels, customModels, capabilities);
}

export function applyAcpRegistryAvailableCommands<Provider extends AcpRegistryProvider>(
  provider: Provider,
  commands: AcpRegistryAvailableCommands | undefined,
): Provider {
  if (commands === undefined) return provider;
  const { slashCommands, skills } = commands;
  return { ...provider, slashCommands, skills };
}

export function applyAcpRegistryLiveConfiguration<Provider extends AcpRegistryProvider>(
  provider: Provider,
  configuration: AcpRegistryLiveConfiguration,
  customModels: ReadonlyArray<CustomModelSetting>,
  previousModels: ReadonlyArray<ServerProviderModel> = provider.models,
): Provider {
  const { message: _staleProbeMessage, ...snapshot } = provider;
  // session/load may omit models (Kimi returns `{}`); keep the probed list
  // and apply any live option descriptors to it.
  const probedModels = provider.models.filter((model) => !model.isCustom);
  // A cold-start session can report one placeholder model before its catalog
  // settles, while the probe may already have observed the full catalog. A
  // single model enumerated by an explicit select is not that fallback but
  // the agent's deliberate statement, so it wins over the probe catalog.
  const liveCatalogIsProvisional =
    configuration.models.length === 1 &&
    !configuration.modelsFromModelSelect &&
    probedModels.length > 1;
  const useLiveCatalog =
    configuration.models.length > 1 ||
    (configuration.models.length === 1 && !liveCatalogIsProvisional);
  const selectedProbedModelId =
    configuration.currentModelId !== null &&
    probedModels.some((model) => model.slug === configuration.currentModelId)
      ? configuration.currentModelId
      : (probedModels.find((model) => model.isDefault)?.slug ?? null);
  const discovery = useLiveCatalog
    ? configuration
    : {
        ...configuration,
        models: probedModels.map((model) => ({
          id: model.slug,
          name: model.name,
          description: null,
        })),
        currentModelId: selectedProbedModelId,
      };
  return {
    ...snapshot,
    status: provider.enabled ? "ready" : provider.status,
    models:
      !useLiveCatalog && configuration.configOptions.length === 0
        ? withAcpRegistryDefaultModel(provider.models, selectedProbedModelId)
        : modelsFromDiscovery(
            discovery,
            customModels,
            previousModels.filter((model) => !model.isCustom),
          ),
  } as unknown as Provider;
}

function withAcpRegistryDefaultModel(
  models: ReadonlyArray<ServerProviderModel>,
  currentModelId: string | null,
): ReadonlyArray<ServerProviderModel> {
  if (currentModelId === null) return models;
  let changed = false;
  const next = models.map((model) => {
    if (model.isCustom) return model;
    const isDefault = model.slug === currentModelId;
    if ((model.isDefault ?? false) === isDefault) return model;
    changed = true;
    const { isDefault: _previous, ...rest } = model;
    return isDefault ? { ...rest, isDefault: true } : rest;
  });
  return changed ? next : models;
}

/**
 * An agent's snapshot from a probe of it (or the error that probe ended in): its models with what each
 * offers, and what its test session said of signing in and of the sessions it keeps. Whether the agent is
 * installed, and at which version, is the host's to say (`version`); a probe's own word on its version
 * stands in when the host has none.
 */
export function buildCheckedAcpRegistrySnapshot(input: {
  readonly instanceId: ProviderInstanceId;
  readonly settings: AcpRegistryProviderSettings;
  readonly version?: string | null;
  readonly probe?: AcpRegistryConfigurationProbeResult;
  readonly probeError?: AcpRegistryOperationError;
}): AcpRegistryProvider {
  const enabled = input.settings.enabled !== false;
  const probeFailed = input.probeError !== undefined;
  const advertisedAuthMethod =
    input.probeError?.reason === "authentication_failed"
      ? (input.probeError.authMethods?.find(
          (method) => method.id === input.settings.authMethodId,
        ) ?? input.probeError.authMethods?.[0])
      : undefined;
  const authenticationMessage = advertisedAuthMethod
    ? advertisedAuthMethod.type === "terminal" && advertisedAuthMethod.command
      ? `Sign in in the agent's settings using "${advertisedAuthMethod.name}". The login terminal runs on this computer.`
      : advertisedAuthMethod.type === "env_var" &&
          (advertisedAuthMethod.envVarNames?.length ?? 0) > 0
        ? `Set ${advertisedAuthMethod.envVarNames!.join(", ")} under this agent's environment variables in its settings. Luotsi will detect it on the next refresh.`
        : `Sign in in the agent's settings using "${advertisedAuthMethod.name}".`
    : undefined;
  const auth: AcpRegistryProvider["auth"] = input.probe
    ? {
        // Discovery sessions and an empty auth-method list do not prove sign-in.
        status: "unknown",
        canLogout: input.probe.probe.sessionManagement.canLogout,
      }
    : input.probeError?.reason === "authentication_failed"
      ? {
          status: "unauthenticated",
          canLogout: false,
          ...(advertisedAuthMethod
            ? { type: advertisedAuthMethod.type, label: advertisedAuthMethod.name }
            : {}),
          ...(input.probeError.authAction === undefined
            ? {}
            : { action: input.probeError.authAction }),
        }
      : { status: "unknown", canLogout: false };
  const message = input.probeError
    ? (authenticationMessage ?? input.probeError.message)
    : undefined;
  return {
    instanceId: input.instanceId,
    enabled,
    version:
      input.version !== undefined ? input.version : (input.probe?.probe.agentVersion ?? null),
    // Failed discovery is a warning: an installed agent may still run real turns.
    status: enabled ? (probeFailed ? "warning" : "ready") : "disabled",
    auth,
    ...(message ? { message } : {}),
    models: modelsFromDiscovery(input.probe?.probe, input.settings.customModels ?? []),
    ...(input.probe === undefined
      ? {}
      : {
          nativeSessions: {
            canList: input.probe.probe.sessionManagement.canList,
            canLoad: input.probe.probe.sessionManagement.canLoad,
            canResume: input.probe.probe.sessionManagement.canResume,
            canDelete: input.probe.probe.sessionManagement.canDelete,
          },
          configurableProviders: input.probe.probe.sessionManagement.canConfigureProviders,
        }),
    slashCommands: input.probe?.slashCommands ?? [],
    skills: input.probe?.skills ?? [],
  };
}

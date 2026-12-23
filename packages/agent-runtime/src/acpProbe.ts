import type { AvailableCommand, SessionConfigOption } from "@agentclientprotocol/sdk";
import { ProviderOptionDescriptor, TrimmedNonEmptyString, type ProviderInstanceId } from "@appubot/protocol";
import { z } from "zod";

import { AUTH_REQUIRED_CODE, errorMessage, rpcErrorCode } from "./errors";
import {
  findModelConfigOption,
  parseSessionModeState,
  type AcpAuthMethod,
  type AcpSessionModelState,
  type AcpSessionModeState,
  type AcpSessionRuntimeStartResult,
} from "./runtimeModel";
import {
  acpProviderOptionDescriptors,
  flattenSelectChoices,
  isAcpThoughtLevelOption,
} from "./sessionConfig";

const MAX_AUTH_METHODS = 32;
const MAX_MODELS = 256;
const MAX_ID_LENGTH = 128;
const MAX_NAME_LENGTH = 160;
const MAX_DESCRIPTION_LENGTH = 1_024;
const MAX_COMMAND_LINE_LENGTH = 2_048;
const PROBE_SESSION_DELETE_TIMEOUT_MS = 5_000;
const MODEL_DISCOVERY_BATCH_TIMEOUT_MS = 30_000;
// Large catalogs list well over a hundred models; batches let the picker fill in as they finish.
const MODEL_DISCOVERY_BATCH_SIZE = 24;

const AcpRegistryProbeText = TrimmedNonEmptyString.max(256);
const AcpRegistryProbeDescription = z.string().max(1_024).nullable();
const AcpRegistryUrl = z.string().max(2_048);

export const AcpRegistryProbeAuthMethod = z.object({
  id: AcpRegistryProbeText,
  name: AcpRegistryProbeText,
  description: AcpRegistryProbeDescription,
  type: z.enum(["agent", "env_var", "terminal"]),
  command: z.string().max(2_048).optional(),
  envVarNames: z.array(AcpRegistryProbeText).max(16).optional(),
  link: AcpRegistryUrl.optional(),
});
export type AcpRegistryProbeAuthMethod = Readonly<z.infer<typeof AcpRegistryProbeAuthMethod>>;

export const AcpRegistryUrlAuthAction = z.object({
  elicitationId: AcpRegistryProbeText,
  url: AcpRegistryUrl,
  message: z.string().max(1_024),
});
export type AcpRegistryUrlAuthAction = Readonly<z.infer<typeof AcpRegistryUrlAuthAction>>;

export const AcpRegistryProbeModel = z.object({
  id: AcpRegistryProbeText,
  name: AcpRegistryProbeText,
  description: AcpRegistryProbeDescription,
  // The reasoning control the agent advertises for this model; null when it has none.
  reasoningEffort: ProviderOptionDescriptor.nullable().optional(),
});
export interface AcpRegistryProbeModel {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly reasoningEffort?: ProviderOptionDescriptor | null;
}

const AcpRegistrySessionManagement = z.object({
  canList: z.boolean(),
  canLoad: z.boolean(),
  canResume: z.boolean(),
  canLogout: z.boolean(),
  canDelete: z.boolean(),
  canConfigureProviders: z.boolean(),
});

export const AcpRegistryProbeResult = z.object({
  instanceId: TrimmedNonEmptyString,
  // `ready` requires a disposable ACP session/new probe, not passive auth detection.
  ready: z.literal(true),
  icon: AcpRegistryUrl.nullable(),
  agentVersion: AcpRegistryProbeText.optional(),
  authMethods: z.array(AcpRegistryProbeAuthMethod).max(32),
  models: z.array(AcpRegistryProbeModel).max(256),
  currentModelId: AcpRegistryProbeText.nullable(),
  configOptions: z.array(ProviderOptionDescriptor).max(16),
  // configOptions ids that describe only the current model (ACP thought_level / model_config).
  modelOptionIds: z.array(AcpRegistryProbeText).max(16).optional(),
  sessionManagement: AcpRegistrySessionManagement.default({
    canList: false,
    canLoad: false,
    canResume: false,
    canLogout: false,
    canDelete: false,
    canConfigureProviders: false,
  }),
});
export interface AcpRegistryProbeResult {
  readonly instanceId: ProviderInstanceId;
  readonly ready: true;
  readonly icon: string | null;
  readonly agentVersion?: string;
  readonly authMethods: ReadonlyArray<AcpRegistryProbeAuthMethod>;
  readonly models: ReadonlyArray<AcpRegistryProbeModel>;
  readonly currentModelId: string | null;
  readonly configOptions: ReadonlyArray<ProviderOptionDescriptor>;
  readonly modelOptionIds?: ReadonlyArray<string>;
  readonly sessionManagement: Readonly<z.infer<typeof AcpRegistrySessionManagement>>;
}

export type AcpRegistryOperationErrorReason = "authentication_failed" | "probe_failed";

/** A probe that could not open its test session, and whether signing in is what it lacks. */
export class AcpRegistryOperationError extends Error {
  readonly reason: AcpRegistryOperationErrorReason;
  override readonly cause?: unknown;
  readonly authMethods?: ReadonlyArray<AcpRegistryProbeAuthMethod>;
  readonly authAction?: AcpRegistryUrlAuthAction;
  constructor(input: {
    readonly reason: AcpRegistryOperationErrorReason;
    readonly message: string;
    readonly cause?: unknown;
    readonly authMethods?: ReadonlyArray<AcpRegistryProbeAuthMethod>;
    readonly authAction?: AcpRegistryUrlAuthAction;
  }) {
    super(input.message);
    this.name = "AcpRegistryOperationError";
    this.reason = input.reason;
    if (input.cause !== undefined) this.cause = input.cause;
    if (input.authMethods !== undefined) this.authMethods = input.authMethods;
    if (input.authAction !== undefined) this.authAction = input.authAction;
  }
}

/** A slash command as an agent advertises it. */
export interface ServerProviderSlashCommand {
  readonly name: string;
  readonly description?: string;
  readonly input?: { readonly hint: string };
}

/** A skill an agent advertises (a `$name` command). */
export interface ServerProviderSkill {
  readonly name: string;
  readonly description?: string;
  readonly path: string;
  readonly scope?: string;
  readonly enabled: boolean;
}

const boundedText = (value: string, maximumLength: number): string =>
  value.trim().slice(0, maximumLength);

const boundedOpaqueValue = (value: string, maximumLength: number): string | undefined =>
  value.length > 0 && value === value.trim() && value.length <= maximumLength ? value : undefined;

/**
 * The session's reasoning option with the levels a model advertises in `_meta`, in the
 * shape Grok uses. Null when the model has none, undefined when it says nothing.
 */
function advertisedReasoningEffort(
  option: SessionConfigOption | undefined,
  meta: Readonly<Record<string, unknown>> | null | undefined,
): AcpRegistryProbeModel["reasoningEffort"] {
  if (option?.type !== "select" || meta == null) return undefined;
  if (meta.supportsReasoningEffort === false) return null;
  if (!Array.isArray(meta.reasoningEfforts)) return undefined;
  const options = meta.reasoningEfforts.flatMap((level: unknown) =>
    typeof level === "object" &&
    level !== null &&
    "value" in level &&
    typeof level.value === "string"
      ? [
          {
            value: level.value,
            name: "label" in level && typeof level.label === "string" ? level.label : level.value,
          },
        ]
      : [],
  );
  const currentValue = typeof meta.reasoningEffort === "string" ? meta.reasoningEffort : "";
  return (
    acpProviderOptionDescriptors({
      configOptions: [{ ...option, options, currentValue }],
      modeState: undefined,
    })[0] ?? null
  );
}

export function normalizeAcpRegistryWebUrl(value: string): string | undefined {
  if (value.length > 2_048) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
}

function normalizedModel(id: string, candidate: AcpRegistryProbeModel): AcpRegistryProbeModel {
  return {
    id,
    name: boundedText(candidate.name, MAX_NAME_LENGTH) || id,
    description:
      candidate.description === null
        ? null
        : boundedText(candidate.description, MAX_DESCRIPTION_LENGTH) || null,
  };
}

function normalizeModels(
  candidates: ReadonlyArray<AcpRegistryProbeModel>,
  currentModelId: string | null,
): ReadonlyArray<AcpRegistryProbeModel> {
  const seen = new Set<string>();
  const models: Array<AcpRegistryProbeModel> = [];
  for (const candidate of candidates) {
    if (models.length === MAX_MODELS) break;
    const id = boundedOpaqueValue(candidate.id, MAX_ID_LENGTH);
    if (id === undefined || seen.has(id)) continue;
    seen.add(id);
    models.push(normalizedModel(id, candidate));
  }
  // Keep the running model visible even when its advertised position exceeds the cap.
  if (currentModelId !== null && models.length === MAX_MODELS && !seen.has(currentModelId)) {
    const current = candidates.find((candidate) => candidate.id === currentModelId);
    if (current !== undefined) {
      models[MAX_MODELS - 1] = normalizedModel(currentModelId, current);
    }
  }
  return models;
}

export interface AcpRegistryAuthSpawnContext {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
}

const SHELL_SAFE_TOKEN = /^[A-Za-z0-9_@%+=:,./-]+$/u;

function shellDisplayToken(token: string): string {
  return SHELL_SAFE_TOKEN.test(token) ? token : `'${token.split("'").join(`'\\''`)}'`;
}

function terminalAuthCommand(
  method: AcpAuthMethod,
  spawn: AcpRegistryAuthSpawnContext,
): string | undefined {
  const environmentPrefix = Object.entries(method.env ?? {}).map(
    ([name, value]) => `${name}=${shellDisplayToken(value)}`,
  );
  const command = [spawn.command, ...spawn.args, ...(method.args ?? [])].map(shellDisplayToken);
  const displayCommand = [...environmentPrefix, ...command].join(" ");
  return displayCommand.length <= MAX_COMMAND_LINE_LENGTH ? displayCommand : undefined;
}

export function normalizeAcpRegistryAuthMethods(
  methods: ReadonlyArray<AcpAuthMethod> | undefined,
  spawn?: AcpRegistryAuthSpawnContext,
): ReadonlyArray<AcpRegistryProbeAuthMethod> {
  const normalized: Array<AcpRegistryProbeAuthMethod> = [];
  for (const method of methods ?? []) {
    const id = boundedOpaqueValue(method.id, MAX_ID_LENGTH);
    if (id === undefined) continue;
    const type = method.type ?? "agent";
    const envVarNames =
      type === "env_var" && method.vars !== undefined
        ? method.vars
            .flatMap((variable) => {
              const name = boundedOpaqueValue(variable.name, MAX_ID_LENGTH);
              return name === undefined ? [] : [name];
            })
            .slice(0, 16)
        : [];
    const command =
      spawn !== undefined && method.type === "terminal"
        ? terminalAuthCommand(method, spawn)
        : undefined;
    const link =
      type === "env_var" && method.link ? normalizeAcpRegistryWebUrl(method.link) : undefined;
    normalized.push({
      id,
      name: boundedText(method.name, MAX_NAME_LENGTH) || id,
      description:
        method.description == null
          ? null
          : boundedText(method.description, MAX_DESCRIPTION_LENGTH) || null,
      type,
      ...(command === undefined ? {} : { command }),
      ...(envVarNames.length > 0 ? { envVarNames } : {}),
      ...(link === undefined ? {} : { link }),
    });
    if (normalized.length === MAX_AUTH_METHODS) break;
  }
  return normalized;
}

export interface AcpRegistryAvailableCommands {
  readonly slashCommands: ReadonlyArray<ServerProviderSlashCommand>;
  readonly skills: ReadonlyArray<ServerProviderSkill>;
}

export interface AcpRegistryLiveConfiguration {
  readonly models: ReadonlyArray<AcpRegistryProbeModel>;
  readonly currentModelId: string | null;
  readonly configOptions: AcpRegistryProbeResult["configOptions"];
  readonly modelOptionIds?: NonNullable<AcpRegistryProbeResult["modelOptionIds"]>;
  // A single model from an explicit select is the agent's deliberate catalog
  // (e.g. an entitlement change), not a cold-start placeholder.
  readonly modelsFromModelSelect?: boolean;
}

export function acpRegistryLiveCatalogKey(
  configuration: Pick<AcpRegistryLiveConfiguration, "models" | "modelsFromModelSelect">,
): string {
  if (configuration.models.length === 0) return "";
  return `${configuration.modelsFromModelSelect ? "select" : "list"}:${configuration.models
    .map((model) => `${model.id}\0${model.name}`)
    .join("\u001f")}`;
}

export function normalizeAcpRegistryLiveConfiguration(
  configOptions: ReadonlyArray<SessionConfigOption>,
  modeState?: AcpSessionModeState,
  modelState?: AcpSessionModelState | null,
  options?: { readonly includeCatalog?: boolean },
): AcpRegistryLiveConfiguration {
  const modelOption = findModelConfigOption(configOptions);
  const currentModelId =
    modelOption?.type === "select" ? modelOption.currentValue : modelState?.currentModelId;
  const candidates =
    modelOption === undefined
      ? (modelState?.availableModels ?? []).map((model) => ({
          id: model.modelId,
          name: model.name,
          description: model.description ?? null,
        }))
      : flattenSelectChoices(modelOption.options).map((model) => ({
          id: model.value,
          name: model.name,
          description: model.description ?? null,
        }));
  const boundedCurrentModelId =
    currentModelId === undefined
      ? null
      : (boundedOpaqueValue(currentModelId, MAX_ID_LENGTH) ?? null);
  const effortOption =
    configOptions.find((option) => option.category === "thought_level") ??
    configOptions.find(isAcpThoughtLevelOption);
  const models = normalizeModels(candidates, boundedCurrentModelId).map((model) => {
    const reasoningEffort = advertisedReasoningEffort(
      effortOption,
      modelState?.availableModels.find((info) => info.modelId === model.id)?._meta,
    );
    return reasoningEffort === undefined ? model : { ...model, reasoningEffort };
  });
  const descriptors = acpProviderOptionDescriptors({ configOptions, modeState });
  const modelOptionIds = new Set(
    configOptions
      .filter((option) => isAcpThoughtLevelOption(option) || option.category === "model_config")
      .map((option) => option.id),
  );
  const includeCatalog = options?.includeCatalog !== false;
  return {
    models: includeCatalog ? models : [],
    currentModelId: models.some((model) => model.id === boundedCurrentModelId)
      ? boundedCurrentModelId
      : null,
    configOptions: descriptors,
    modelOptionIds: descriptors
      .filter((descriptor) => modelOptionIds.has(descriptor.id))
      .map((descriptor) => descriptor.id),
    modelsFromModelSelect: includeCatalog && modelOption !== undefined,
  };
}

export function acpRegistryAdvertisesModelCatalog(
  configOptions: ReadonlyArray<SessionConfigOption> | null | undefined,
  modelState?: AcpSessionModelState | null,
): boolean {
  const modelOption = findModelConfigOption(configOptions);
  return (
    (modelOption !== undefined && flattenSelectChoices(modelOption.options).length > 1) ||
    (modelState?.availableModels?.length ?? 0) > 1
  );
}

export function normalizeAcpRegistryCommands(
  commands: ReadonlyArray<AvailableCommand>,
): AcpRegistryAvailableCommands {
  const seen = new Set<string>();
  const slashCommands: Array<ServerProviderSlashCommand> = [];
  const skills: Array<ServerProviderSkill> = [];
  for (const command of commands) {
    const name = boundedOpaqueValue(command.name, MAX_ID_LENGTH);
    if (name === undefined) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const description = boundedText(command.description, MAX_DESCRIPTION_LENGTH);
    const hint = command.input ? boundedText(command.input.hint, MAX_DESCRIPTION_LENGTH) : "";
    if (name.startsWith("$")) {
      const skillName = boundedOpaqueValue(name.slice(1), MAX_ID_LENGTH);
      if (skillName === undefined) continue;
      skills.push({
        name: skillName,
        ...(description ? { description } : {}),
        path: `acp://skill/${encodeURIComponent(skillName)}`,
        scope: "agent",
        enabled: true,
      });
    } else {
      slashCommands.push({
        name,
        ...(description ? { description } : {}),
        ...(hint ? { input: { hint } } : {}),
      });
    }
  }
  return { slashCommands, skills };
}

export function acpRegistryProbeResult(
  instanceId: ProviderInstanceId,
  started: AcpSessionRuntimeStartResult,
  icon: string | null = null,
  spawn?: AcpRegistryAuthSpawnContext,
  liveConfiguration?: AcpRegistryLiveConfiguration,
): AcpRegistryProbeResult {
  const configuration =
    liveConfiguration ??
    normalizeAcpRegistryLiveConfiguration(
      started.sessionSetupResult.configOptions ?? [],
      parseSessionModeState(started.sessionSetupResult),
      started.sessionSetupResult.models,
    );
  // capabilities newer than the SDK's own type are read as the agent sent them
  const capabilities = started.initializeResult.agentCapabilities as
    | {
        readonly loadSession?: boolean;
        readonly auth?: { readonly logout?: unknown } | null;
        readonly providers?: unknown;
        readonly sessionCapabilities?: {
          readonly list?: unknown;
          readonly resume?: unknown;
          readonly delete?: unknown;
        } | null;
      }
    | null
    | undefined;
  return AcpRegistryProbeResult.parse({
    instanceId,
    ready: true,
    icon,
    ...(started.initializeResult.agentInfo?.version?.trim()
      ? { agentVersion: boundedText(started.initializeResult.agentInfo.version, MAX_ID_LENGTH) }
      : {}),
    authMethods: normalizeAcpRegistryAuthMethods(started.initializeResult.authMethods, spawn),
    sessionManagement: {
      canList: capabilities?.sessionCapabilities?.list != null,
      canLoad: capabilities?.loadSession === true,
      canResume: capabilities?.sessionCapabilities?.resume != null,
      canLogout: capabilities?.auth?.logout != null,
      canDelete: capabilities?.sessionCapabilities?.delete != null,
      canConfigureProviders: capabilities?.providers != null,
    },
    ...configuration,
  }) as AcpRegistryProbeResult;
}

export function acpRegistryProbeFailure(
  error: unknown,
  authMethods: ReadonlyArray<AcpRegistryProbeAuthMethod> = [],
  authAction?: AcpRegistryUrlAuthAction,
): AcpRegistryOperationError {
  const detail = errorMessage(error);
  const authenticationFailed =
    rpcErrorCode(error) === AUTH_REQUIRED_CODE ||
    /\b(?:authenticat(?:e|ed|es|ing|ion)|credentials?|log(?:[\s-]+)?in)\b/iu.test(detail);
  return new AcpRegistryOperationError({
    reason: authenticationFailed ? "authentication_failed" : "probe_failed",
    message: authenticationFailed
      ? "The ACP agent could not complete authentication."
      : "The ACP agent could not create a test session.",
    cause: error,
    ...(authMethods.length > 0 ? { authMethods } : {}),
    ...(authAction === undefined ? {} : { authAction }),
  });
}

export interface AcpRegistryConfigurationProbeResult {
  readonly probe: AcpRegistryProbeResult;
  readonly slashCommands: ReadonlyArray<ServerProviderSlashCommand>;
  readonly skills: ReadonlyArray<ServerProviderSkill>;
  readonly modelsFromModelSelect?: boolean;
}

/**
 * Agents report model-specific options only for the session's current model, so the
 * probe opens each requested model once in its session to read them.
 */
export interface AcpRegistryModelDiscovery {
  /**
   * Publishes the probe result with what discovery has learned so far and answers the models
   * still to open, in priority order; asked again after each batch until none are left.
   */
  readonly onProbed: (
    result: AcpRegistryConfigurationProbeResult,
  ) => ReadonlyArray<string> | Promise<ReadonlyArray<string>>;
  readonly onDiscovered: (configuration: AcpRegistryLiveConfiguration) => void | Promise<void>;
}

/** The part of a running session model discovery works through. */
export interface AcpRegistryDiscoveryRuntime {
  readonly getConfigOptions: () => ReadonlyArray<SessionConfigOption>;
  readonly getModeState: () => AcpSessionModeState | undefined;
  readonly setConfigOption: (
    configId: string,
    value: string | boolean,
    options?: { readonly allowUnlistedValue?: boolean; readonly resendCurrentValue?: boolean },
  ) => Promise<unknown>;
}

const timeoutOption = <T>(work: Promise<T>, ms: number): Promise<{ readonly value: T } | undefined> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve({ value });
      },
      (cause) => {
        clearTimeout(timer);
        reject(cause);
      },
    );
  });

export async function discoverAcpRegistryModelOptions(
  runtime: AcpRegistryDiscoveryRuntime,
  originalModelId: string | null,
  result: AcpRegistryConfigurationProbeResult,
  discovery: AcpRegistryModelDiscovery,
  timeouts: { readonly batchMs?: number; readonly restoreMs?: number } = {},
): Promise<void> {
  const modelOption = findModelConfigOption(runtime.getConfigOptions());
  if (modelOption === undefined || originalModelId === null) return;
  const offered = new Set(flattenSelectChoices(modelOption.options).map(({ value }) => value));
  const attempted = new Set([originalModelId]);
  let timedOut = false;
  const discoverBatches = async () => {
    // Each answer is a bounded batch; asking again after it publishes progress and
    // continues, and every model is tried at most once per probe.
    while (true) {
      const modelIds = (await discovery.onProbed(result))
        .filter((modelId) => !attempted.has(modelId) && offered.has(modelId))
        .slice(0, MODEL_DISCOVERY_BATCH_SIZE);
      if (modelIds.length === 0) return;
      for (const modelId of modelIds) attempted.add(modelId);
      const batch = async () => {
        for (const modelId of modelIds) {
          if (timedOut) return;
          try {
            await runtime.setConfigOption(modelOption.id, modelId);
            const configuration = normalizeAcpRegistryLiveConfiguration(
              runtime.getConfigOptions(),
              runtime.getModeState(),
            );
            if (!timedOut && configuration.currentModelId === modelId) {
              await discovery.onDiscovered(configuration);
            }
          } catch {
            // A model the agent refuses keeps no options; the rest still count.
          }
        }
      };
      const finished = await timeoutOption(
        batch(),
        timeouts.batchMs ?? MODEL_DISCOVERY_BATCH_TIMEOUT_MS,
      );
      // An agent too slow for one batch is left for a later probe.
      if (finished === undefined) {
        timedOut = true;
        return;
      }
    }
  };
  try {
    await discoverBatches();
  } finally {
    // Some agents save the selected model as the user's default. A switch that timed out
    // may still have landed while the runtime reports the original, so always resend.
    if (attempted.size !== 1) {
      await timeoutOption(
        runtime.setConfigOption(modelOption.id, originalModelId, { resendCurrentValue: true }),
        timeouts.restoreMs ?? PROBE_SESSION_DELETE_TIMEOUT_MS,
      ).catch(() => undefined);
    }
  }
}

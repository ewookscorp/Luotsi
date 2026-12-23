import type {
  InitializeResponse,
  SessionConfigOption,
  SessionModeState,
  SessionNotification,
  SetSessionConfigOptionRequest,
} from "@agentclientprotocol/sdk";
import type { ModelSelection, ProviderOptionSelection } from "@appubot/protocol";

import { ACP_EMPTY_OPTION_VALUE, ACP_SESSION_MODE_OPTION_ID, flattenSelectChoices } from "./sessionConfig";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const isOptionalMeta = (value: unknown): boolean =>
  value === undefined || value === null || isRecord(value);

const isOptionalText = (value: unknown): boolean =>
  value === undefined || value === null || typeof value === "string";

/** A model as a session lists it in `models` (and Grok in `initialize`), with what it advertises in `_meta`. */
export interface AcpModelInfo {
  readonly modelId: string;
  readonly name: string;
  readonly description?: string | null;
  readonly _meta?: Readonly<Record<string, unknown>> | null;
}

/** A session's own model list: what an agent without a model config option answers in `models`. */
export interface AcpSessionModelState {
  readonly currentModelId: string;
  readonly availableModels: ReadonlyArray<AcpModelInfo>;
  readonly _meta?: Readonly<Record<string, unknown>> | null;
}

function isSessionModelState(value: unknown): value is AcpSessionModelState {
  return (
    isRecord(value) &&
    typeof value.currentModelId === "string" &&
    Array.isArray(value.availableModels) &&
    value.availableModels.every(
      (model) =>
        isRecord(model) &&
        typeof model.modelId === "string" &&
        typeof model.name === "string" &&
        isOptionalText(model.description) &&
        isOptionalMeta(model._meta),
    ) &&
    isOptionalMeta(value._meta)
  );
}

// Modes were removed from ACP v2, so the v1 wire shape is the source of truth.
function isSessionModeState(value: unknown): value is SessionModeState {
  return (
    isRecord(value) &&
    typeof value.currentModeId === "string" &&
    Array.isArray(value.availableModes) &&
    value.availableModes.every(
      (mode) =>
        isRecord(mode) &&
        typeof mode.id === "string" &&
        typeof mode.name === "string" &&
        isOptionalText(mode.description) &&
        isOptionalMeta(mode._meta),
    ) &&
    isOptionalMeta(value._meta)
  );
}

/** The session `models` an agent answered, when it is a well-formed model state. */
export function parseSessionModelState(value: unknown): AcpSessionModelState | undefined {
  return isSessionModelState(value) ? value : undefined;
}

export interface AcpSessionMode {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
}

export interface AcpSessionModeState {
  readonly currentModeId: string;
  readonly availableModes: ReadonlyArray<AcpSessionMode>;
}

export type AcpParsedSessionEvent =
  | {
      readonly _tag: "ModeChanged";
      readonly modeId: string;
    }
  | {
      readonly _tag: "ConfigOptionsUpdated";
      readonly configOptions: ReadonlyArray<SessionConfigOption>;
      readonly rawPayload: unknown;
    };

/** What session/new, session/load and session/resume answer, as far as models, modes and options go. */
export interface AcpSessionSetupResponse {
  readonly sessionId?: string;
  readonly modes?: SessionModeState | null;
  readonly configOptions?: ReadonlyArray<SessionConfigOption> | null;
  readonly models?: AcpSessionModelState | null;
  readonly _meta?: Readonly<Record<string, unknown>> | null;
}

/** A login as an agent advertises it; `env_var` logins are newer than the SDK's own type. */
export interface AcpAuthMethod {
  readonly id: string;
  readonly name: string;
  readonly description?: string | null;
  readonly type?: "agent" | "env_var" | "terminal";
  readonly vars?: ReadonlyArray<{ readonly name: string; readonly label?: string | null }>;
  readonly link?: string | null;
  readonly args?: ReadonlyArray<string>;
  readonly env?: Readonly<Record<string, string>> | null;
}

export type AcpInitializeResult = Omit<InitializeResponse, "authMethods"> & {
  readonly authMethods?: ReadonlyArray<AcpAuthMethod>;
};

/** What starting a session answered: the handshake, the session's setup, and its model option's id. */
export interface AcpSessionRuntimeStartResult {
  readonly sessionId: string;
  readonly initializeResult: AcpInitializeResult;
  readonly sessionSetupResult: AcpSessionSetupResponse;
  readonly modelConfigId: string | undefined;
}

type AcpSelectConfigOption = Extract<SessionConfigOption, { readonly type: "select" }>;

// ACP resolves options in the same category by array order.
export function findModelConfigOption(
  configOptions: ReadonlyArray<SessionConfigOption> | null | undefined,
): AcpSelectConfigOption | undefined {
  return configOptions?.find(
    (option): option is AcpSelectConfigOption =>
      option.category === "model" && option.type === "select" && option.id.trim().length > 0,
  );
}

export function extractModelConfigId(sessionResponse: AcpSessionSetupResponse): string | undefined {
  return findModelConfigOption(sessionResponse.configOptions)?.id.trim();
}

export function findSessionConfigOption(
  configOptions: ReadonlyArray<SessionConfigOption> | null | undefined,
  configId: string,
): SessionConfigOption | undefined {
  if (!configOptions) {
    return undefined;
  }
  const normalizedConfigId = configId.trim();
  if (!normalizedConfigId) {
    return undefined;
  }
  return configOptions.find((option) => option.id.trim() === normalizedConfigId);
}

export function collectSessionConfigOptionValues(
  configOption: SessionConfigOption,
): ReadonlyArray<string> {
  if (configOption.type !== "select") {
    return [];
  }
  return configOption.options.flatMap((entry) =>
    "value" in entry ? [entry.value] : entry.options.map((option) => option.value),
  );
}

export function parseSessionModeState(
  sessionResponse: AcpSessionSetupResponse,
): AcpSessionModeState | undefined {
  const modeConfig = sessionResponse.configOptions?.find(
    (option) => option.category === "mode" && option.type === "select",
  );
  const modes =
    sessionResponse.modes ??
    (modeConfig?.type === "select"
      ? {
          currentModeId: modeConfig.currentValue,
          availableModes: modeConfig.options
            .flatMap((option) => ("options" in option ? option.options : [option]))
            .map((option) => ({
              id: option.value,
              name: option.name,
              description: option.description,
            })),
        }
      : undefined);
  if (!modes) return undefined;
  const currentModeId = modes.currentModeId.trim();
  if (!currentModeId) {
    return undefined;
  }
  const availableModes: Array<AcpSessionMode> = [];
  for (const mode of modes.availableModes) {
    const id = mode.id.trim();
    const name = mode.name.trim();
    if (!id || !name) {
      continue;
    }
    const description = mode.description?.trim() || undefined;
    availableModes.push(
      description !== undefined
        ? ({ id, name, description } satisfies AcpSessionMode)
        : ({ id, name } satisfies AcpSessionMode),
    );
  }
  if (availableModes.length === 0) {
    return undefined;
  }
  return {
    currentModeId,
    availableModes,
  };
}

export function sessionModelStateFromInitialize(
  initializeResult: AcpInitializeResult,
): AcpSessionModelState | undefined {
  const meta = initializeResult._meta;
  const modelState = isRecord(meta) ? meta.modelState : undefined;
  return isSessionModelState(modelState) ? modelState : undefined;
}

export function syntheticLoadSessionResponseFromInitialize(
  initializeResult: AcpInitializeResult,
): AcpSessionSetupResponse {
  const meta = initializeResult._meta;
  const modeState = isRecord(meta) ? meta.modeState : undefined;

  const modes = isSessionModeState(modeState) ? modeState : undefined;

  return {
    ...(modes ? { modes } : {}),
    _meta: {
      appubotSessionLoadReady: "replay_idle",
    },
  };
}

/** The mode and option changes a session update carries (the turn's own updates are read in normalize.ts). */
export function parseSessionUpdateEvent(params: SessionNotification): {
  readonly modeId?: string;
  readonly events: ReadonlyArray<AcpParsedSessionEvent>;
} {
  const upd = params.update;
  const events: Array<AcpParsedSessionEvent> = [];
  let modeId: string | undefined;

  switch (upd.sessionUpdate) {
    case "config_option_update": {
      const modes = parseSessionModeState({ configOptions: upd.configOptions });
      if (modes !== undefined) {
        modeId = modes.currentModeId;
        events.push({ _tag: "ModeChanged", modeId });
      }
      events.push({
        _tag: "ConfigOptionsUpdated",
        configOptions: upd.configOptions,
        rawPayload: params,
      });
      break;
    }
    case "current_mode_update": {
      modeId = upd.currentModeId.trim();
      if (modeId) {
        events.push({
          _tag: "ModeChanged",
          modeId,
        });
      }
      break;
    }
    default:
      break;
  }

  return { ...(modeId !== undefined ? { modeId } : {}), events };
}

/* ---------------- a session's models, options and modes as they change ---------------- */

/** What a session's models, options and mode are right now, as its setup answered and its updates changed them. */
export interface AcpSessionConfigurationState {
  readonly configOptions: ReadonlyArray<SessionConfigOption>;
  readonly modeState: AcpSessionModeState | undefined;
  readonly modelConfigId: string | undefined;
  /** The session's own model list (`models`), for an agent without a model config option. */
  readonly modelState: AcpSessionModelState | null | undefined;
  /** Counts applied `config_option_update`s; see `applyConfigOptionWriteResult`. */
  readonly configOptionUpdates: number;
}

export const emptyAcpSessionConfigurationState: AcpSessionConfigurationState = {
  configOptions: [],
  modeState: undefined,
  modelConfigId: undefined,
  modelState: undefined,
  configOptionUpdates: 0,
};

function sessionConfigOptionsFromSetup(
  response:
    | {
        readonly configOptions?: ReadonlyArray<SessionConfigOption> | null;
      }
    | undefined,
): ReadonlyArray<SessionConfigOption> {
  return response?.configOptions ?? [];
}

function configOptionCurrentValueMatches(
  configOption: SessionConfigOption,
  value: string | boolean,
): boolean {
  const currentValue = configOption.currentValue;
  if (configOption.type === "boolean") {
    return currentValue === value;
  }
  if (typeof currentValue !== "string") {
    return false;
  }
  return currentValue.trim() === String(value).trim();
}

function updateModeState(modeState: AcpSessionModeState, nextModeId: string): AcpSessionModeState {
  const normalized = nextModeId.trim();
  if (!normalized) {
    return modeState;
  }
  return modeState.availableModes.some((mode) => mode.id === normalized)
    ? {
        ...modeState,
        currentModeId: normalized,
      }
    : modeState;
}

/** A session's state from what its setup answered (session/new, load, resume). */
export function adoptSessionSetup(
  current: AcpSessionConfigurationState,
  sessionSetupResult: AcpSessionSetupResponse,
): AcpSessionConfigurationState {
  const meta = sessionSetupResult._meta;
  const syntheticReplayIdle =
    meta !== null &&
    typeof meta === "object" &&
    !Array.isArray(meta) &&
    (meta as { readonly appubotSessionLoadReady?: unknown }).appubotSessionLoadReady ===
      "replay_idle";
  const extractedModelConfigId = extractModelConfigId(sessionSetupResult);
  const nextModelConfigId =
    extractedModelConfigId ?? (syntheticReplayIdle ? current.modelConfigId : undefined);
  const nextModeState = parseSessionModeState(sessionSetupResult);
  // Synthetic replay-idle load responses only carry initialize model/mode
  // meta; preserve live configOptions so a later write still validates.
  const keepLive =
    syntheticReplayIdle &&
    (sessionSetupResult.configOptions === undefined || sessionSetupResult.configOptions === null);
  return {
    configOptions: keepLive ? current.configOptions : sessionConfigOptionsFromSetup(sessionSetupResult),
    modeState: nextModeState !== undefined ? nextModeState : syntheticReplayIdle ? current.modeState : undefined,
    modelConfigId: nextModelConfigId,
    modelState: sessionSetupResult.models ?? (syntheticReplayIdle ? current.modelState : undefined),
    configOptionUpdates: current.configOptionUpdates,
  };
}

/** A session's state after one of its updates: a new set of options, or a mode change. */
export function applySessionConfigurationUpdate(
  current: AcpSessionConfigurationState,
  params: SessionNotification,
): AcpSessionConfigurationState {
  let next = current;
  if (params.update.sessionUpdate === "config_option_update") {
    const configOptions = params.update.configOptions;
    next = {
      ...next,
      configOptions,
      modeState: parseSessionModeState({ configOptions }) ?? next.modeState,
      modelConfigId: findModelConfigOption(configOptions)?.id.trim() ?? next.modelConfigId,
      configOptionUpdates: next.configOptionUpdates + 1,
    };
  }
  const parsed = parseSessionUpdateEvent(params);
  const modeId = parsed.modeId;
  if (modeId) {
    next = {
      ...next,
      modeState: next.modeState === undefined ? next.modeState : updateModeState(next.modeState, modeId),
    };
    // A mode-only update would otherwise leave the mode option showing the old mode.
    const configOptions = next.configOptions;
    const isStaleMode = (option: (typeof configOptions)[number]) =>
      option.category === "mode" && option.type === "select" && option.currentValue !== modeId;
    if (configOptions.some(isStaleMode)) {
      next = {
        ...next,
        configOptions: configOptions.map((option) =>
          option.category === "mode" && option.type === "select"
            ? { ...option, currentValue: modeId }
            : option,
        ),
      };
    }
  }
  return next;
}

/** A session's state with the options a `session/set_config_option` answered. */
export function applyConfigOptionsResponse(
  current: AcpSessionConfigurationState,
  response: { readonly configOptions?: ReadonlyArray<SessionConfigOption> | null } | undefined,
): AcpSessionConfigurationState {
  return { ...current, configOptions: sessionConfigOptionsFromSetup(response) };
}

export function applyCurrentModeId(
  current: AcpSessionConfigurationState,
  modeId: string,
): AcpSessionConfigurationState {
  return current.modeState
    ? { ...current, modeState: { ...current.modeState, currentModeId: modeId } }
    : current;
}

/** A session's state once `model` runs: its own model list names it as the current one. */
export function applyCurrentModelId(
  current: AcpSessionConfigurationState,
  model: string,
): AcpSessionConfigurationState {
  const models = current.modelState;
  if (models == null || models.currentModelId === model) {
    return current;
  }
  return { ...current, modelState: { ...models, currentModelId: model } };
}

/* ---------------- applying a selection ---------------- */

function formatConfigOptionValue(value: string | boolean): string {
  return JSON.stringify(value);
}

/** A value a session's option cannot take (JSON-RPC invalid params), refused before anything is sent. */
export class AcpConfigOptionValueError extends Error {
  readonly code = -32602;
  constructor(
    message: string,
    readonly data: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.name = "AcpConfigOptionValueError";
  }
}

/**
 * Checks a value against the session's option. A select value the option does
 * not list is refused unless `allowUnlistedValue` is set, for agents that
 * take any value and judge it themselves (a custom model id the agent
 * does not list).
 */
export function validateConfigOptionValue(
  configOptions: ReadonlyArray<SessionConfigOption>,
  configId: string,
  value: string | boolean,
  allowUnlistedValue: boolean,
  customModels?: ReadonlyArray<string>,
): AcpConfigOptionValueError | undefined {
  const configOption = findSessionConfigOption(configOptions, configId);
  if (!configOption) {
    return undefined;
  }
  if (configOption.type === "boolean") {
    if (typeof value === "boolean") {
      return undefined;
    }
    return new AcpConfigOptionValueError(
      `Invalid value ${formatConfigOptionValue(value)} for session config option "${configOption.id}": expected boolean`,
      {
        configId: configOption.id,
        expectedType: "boolean",
        receivedValue: value,
      },
    );
  }
  if (typeof value !== "string") {
    return new AcpConfigOptionValueError(
      `Invalid value ${formatConfigOptionValue(value)} for session config option "${configOption.id}": expected string`,
      {
        configId: configOption.id,
        expectedType: "string",
        receivedValue: value,
      },
    );
  }
  const allowedValues = collectSessionConfigOptionValues(configOption);
  if (allowUnlistedValue || allowedValues.includes(value)) {
    return undefined;
  }
  if (configOption === findModelConfigOption(configOptions) && customModels?.includes(value)) {
    return undefined;
  }
  return new AcpConfigOptionValueError(
    `Invalid value ${formatConfigOptionValue(value)} for session config option "${configOption.id}": expected one of ${allowedValues.join(", ")}`,
    {
      configId: configOption.id,
      allowedValues,
      receivedValue: value,
    },
  );
}

export type AcpConfigOptionWrite =
  /** The option already has the value: nothing is sent, and the session's options stand as the answer. */
  | { readonly _tag: "Unchanged"; readonly configOptions: ReadonlyArray<SessionConfigOption> }
  | { readonly _tag: "Request"; readonly payload: SetSessionConfigOptionRequest };

/**
 * The `session/set_config_option` request that writes a session configuration option, or that none is
 * needed. Throws `AcpConfigOptionValueError` for a value the option cannot take.
 */
export function configOptionWrite(input: {
  readonly state: AcpSessionConfigurationState;
  readonly sessionId: string;
  readonly configId: string;
  readonly value: string | boolean;
  readonly options?: {
    readonly allowUnlistedValue?: boolean;
    /** Sends the write even when the cached value already matches it. */
    readonly resendCurrentValue?: boolean;
  };
  readonly customModels?: ReadonlyArray<string>;
}): AcpConfigOptionWrite {
  const { state, sessionId, configId, value, options } = input;
  const invalid = validateConfigOptionValue(
    state.configOptions,
    configId,
    value,
    options?.allowUnlistedValue === true,
    input.customModels,
  );
  if (invalid) throw invalid;
  const configOptions = state.configOptions;
  const existing = findSessionConfigOption(configOptions, configId);
  if (
    existing &&
    options?.resendCurrentValue !== true &&
    configOptionCurrentValueMatches(existing, value)
  ) {
    return { _tag: "Unchanged", configOptions };
  }
  const requestPayload =
    typeof value === "boolean"
      ? ({
          sessionId,
          configId,
          type: "boolean",
          value,
        } satisfies SetSessionConfigOptionRequest)
      : ({
          sessionId,
          configId,
          value: String(value),
        } satisfies SetSessionConfigOptionRequest);
  return { _tag: "Request", payload: requestPayload };
}

/**
 * A session's state once a write is answered. An update the agent pushed while the write was in
 * flight is newer than its result: Kiro 2.32 answers a `model` write without `model`, then
 * advertises it, and that update can be handled before the answer is. The result then stays out.
 */
export function applyConfigOptionWriteResult(
  current: AcpSessionConfigurationState,
  updatesBefore: number,
  response: { readonly configOptions?: ReadonlyArray<SessionConfigOption> | null } | undefined,
): AcpSessionConfigurationState {
  return current.configOptionUpdates === updatesBefore
    ? applyConfigOptionsResponse(current, response)
    : current;
}

export type AcpModeWrite =
  | { readonly _tag: "Unchanged" }
  | { readonly _tag: "SetSessionMode"; readonly modeId: string }
  | { readonly _tag: "SetConfigOption"; readonly configId: string; readonly value: string };

// A session's mode is its `category: "mode"` config option. ACP v1 agents
// that only advertise `modes` (gemini-cli) take `session/set_mode`
// instead, which ACP v2 removed.
export function modeWrite(state: AcpSessionConfigurationState, modeId: string): AcpModeWrite {
  const modeState = state.modeState;
  if (modeState?.currentModeId === modeId) {
    return { _tag: "Unchanged" };
  }
  const modeConfigOption = state.configOptions.find(
    (option) => option.category === "mode" && option.type === "select",
  );
  if (modeConfigOption === undefined && modeState !== undefined) {
    return { _tag: "SetSessionMode", modeId };
  }
  return { _tag: "SetConfigOption", configId: modeConfigOption?.id ?? "mode", value: modeId };
}

/** A session's state once a mode write is answered: the mode the answer reports, else the one asked for. */
export function applyModeWriteResult(
  current: AcpSessionConfigurationState,
  modeId: string,
  response?: { readonly configOptions?: ReadonlyArray<SessionConfigOption> | null },
): AcpSessionConfigurationState {
  const reported =
    response === undefined
      ? undefined
      : parseSessionModeState({ configOptions: response.configOptions });
  return applyCurrentModeId(current, reported === undefined ? modeId : reported.currentModeId);
}

/** Whether `model` can run in this session: one its model option or its own model list offers. */
export function modelSelectionAvailable(input: {
  readonly state: AcpSessionConfigurationState;
  readonly model: string;
  readonly customModels?: ReadonlyArray<string>;
}): boolean {
  const { state, model } = input;
  if (
    model.length === 0 ||
    model === "default" ||
    model === "auto" ||
    input.customModels?.includes(model) === true
  )
    return true;
  const option = findModelConfigOption(state.configOptions);
  const models = state.modelState;
  const available =
    option?.type === "select"
      ? flattenSelectChoices(option.options).some((choice) => choice.value === model)
      : models?.availableModels.some((choice) => choice.modelId === model);
  return available !== false;
}

export type AcpModelWrite =
  /** The session offers no way to set this model: nothing is sent. */
  | { readonly _tag: "None" }
  /** The session's own model list already names it: nothing is sent, and it counts as applied. */
  | { readonly _tag: "Unchanged"; readonly model: string }
  | {
      readonly _tag: "SetConfigOption";
      readonly configId: string;
      readonly value: string;
      readonly resendCurrentValue: boolean;
    }
  | { readonly _tag: "SetSessionModel"; readonly modelId: string };

/**
 * How a session is put on a model: through its model option when it has one, else with
 * `session/set_model` over the models it lists itself.
 */
export function modelWrite(input: {
  readonly state: AcpSessionConfigurationState;
  readonly requestedModel: string;
  readonly customModels?: ReadonlyArray<string>;
  /** The agent may run another model than session/new reports, so the model is always written. */
  readonly alwaysSetModel?: boolean;
}): AcpModelWrite {
  const { state, requestedModel } = input;
  if (requestedModel.length === 0) return { _tag: "None" };
  // Stored catalog choices can expire; explicitly configured custom IDs
  // are validated by the agent instead.
  const isCustomModel = input.customModels?.includes(requestedModel) === true;
  const modelOption = findModelConfigOption(state.configOptions);
  const modelState = state.modelState;
  if (modelOption?.type === "select") {
    if (
      isCustomModel ||
      flattenSelectChoices(modelOption.options).some((choice) => choice.value === requestedModel)
    ) {
      return {
        _tag: "SetConfigOption",
        configId: modelOption.id,
        value: requestedModel,
        resendCurrentValue: input.alwaysSetModel === true,
      };
    }
  } else if (
    modelState != null &&
    (isCustomModel || modelState.availableModels.some((model) => model.modelId === requestedModel))
  ) {
    if (modelState.currentModelId !== requestedModel) {
      return { _tag: "SetSessionModel", modelId: requestedModel };
    }
    return { _tag: "Unchanged", model: requestedModel };
  }
  return { _tag: "None" };
}

export type AcpOptionSelectionWrite =
  /** The live session does not expose the option, or not this value of it: the agent's own value stands. */
  | { readonly _tag: "Skipped"; readonly reason: "unsupported-option" | "unadvertised-value" | "unavailable-mode" }
  | { readonly _tag: "Unchanged" }
  | { readonly _tag: "SetMode"; readonly modeId: string }
  | { readonly _tag: "SetConfigOption"; readonly configId: string; readonly value: string | boolean };

/**
 * How one picked option is applied to a session. The session-mode option (`ACP_SESSION_MODE_OPTION_ID`)
 * stands for the agent's `modes` and goes through the mode write, unless the agent has an option of its own
 * under that id; an empty choice (`ACP_EMPTY_OPTION_VALUE`) is sent as the empty value it stands for.
 */
export function optionSelectionWrite(
  state: AcpSessionConfigurationState,
  picked: ProviderOptionSelection,
): AcpOptionSelectionWrite {
  const configOptions = state.configOptions;
  const selection = picked.value === ACP_EMPTY_OPTION_VALUE ? { ...picked, value: "" } : picked;
  const availableConfigIds = new Set(configOptions.map((option) => option.id));
  const hasNativeConfigWithSyntheticModeId = availableConfigIds.has(ACP_SESSION_MODE_OPTION_ID);
  if (!hasNativeConfigWithSyntheticModeId && selection.id === ACP_SESSION_MODE_OPTION_ID) {
    const modeState = state.modeState;
    if (
      typeof selection.value !== "string" ||
      modeState?.availableModes.some((mode) => mode.id === selection.value) !== true
    ) {
      return { _tag: "Skipped", reason: "unavailable-mode" };
    }
    return modeState.currentModeId !== selection.value
      ? { _tag: "SetMode", modeId: selection.value }
      : { _tag: "Unchanged" };
  }
  // Descriptors union models; skip options absent from the live session and use agent defaults.
  if (!availableConfigIds.has(selection.id)) {
    return { _tag: "Skipped", reason: "unsupported-option" };
  }
  // Advertised values union models; skip per-model rejections instead of failing.
  const option = configOptions.find((candidate) => candidate.id === selection.id);
  if (option !== undefined && option.type === "select" && typeof selection.value === "string") {
    const advertisedValues = option.options.flatMap((entry) =>
      "value" in entry ? [entry.value] : entry.options.map((choice) => choice.value),
    );
    if (!advertisedValues.includes(selection.value)) {
      return { _tag: "Skipped", reason: "unadvertised-value" };
    }
  }
  return { _tag: "SetConfigOption", configId: selection.id, value: selection.value };
}

/**
 * The options of a model selection in the order they are applied: the picked ones, then the values shown for the
 * ones a new session's selection leaves unset. Options the agent's own model code sets under a native id
 * (`ownedModelOptionIds`) are left to it.
 */
export function modelSelectionOptionSelections(input: {
  readonly modelSelection: Pick<ModelSelection, "options">;
  readonly unsetOptionDefaults?: ReadonlyArray<ProviderOptionSelection>;
  readonly ownedModelOptionIds?: ReadonlyArray<string>;
}): ReadonlyArray<ProviderOptionSelection> {
  const explicitSelections = input.modelSelection.options ?? [];
  const implicitSelections = (input.unsetOptionDefaults ?? []).filter(
    (implicit) => !explicitSelections.some((selection) => selection.id === implicit.id),
  );
  return [...explicitSelections, ...implicitSelections].flatMap((selection) => {
    if (input.ownedModelOptionIds?.includes(selection.id) === true) return [];
    return [selection];
  });
}

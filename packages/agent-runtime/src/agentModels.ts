/**
 * What single agents need for their models and options beyond plain ACP: GitHub Copilot is told its model at every
 * start, Kiro's model option arrives after the session opens and its effort only once the model is advertised.
 */
import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import {
  createModelCapabilities,
  providerBase,
  type ModelCapabilities,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
} from "@appubot/protocol";

import type { ProviderSpec } from "./types";

type AgentLaunch = Pick<ProviderSpec, "id" | "command"> & Pick<Partial<ProviderSpec>, "registry">;

const commandName = (command: string): string => {
  const parts = command.split(/[\\/]/);
  return parts[parts.length - 1] ?? "";
};

// Local installs launch the `copilot` binary directly with no registry id.
export const isCopilotAgent = (spec: AgentLaunch): boolean =>
  spec.registry?.id === "github-copilot-cli" ||
  providerBase(spec.id) === "copilot" ||
  /^copilot(\.exe|\.cmd)?$/i.test(commandName(spec.command));

export const isMistralVibeAgent = (spec: AgentLaunch): boolean =>
  spec.registry?.id === "mistral-vibe" ||
  /^(?:mistral-)?vibe(?:-acp)?(\.exe|\.cmd)?$/i.test(commandName(spec.command));

export const isKiroAgent = (spec: AgentLaunch): boolean =>
  spec.registry?.id === "kiro" || /^kiro(?:-cli)?(\.exe|\.cmd)?$/i.test(commandName(spec.command));

/** How one agent's models and options are applied where it differs from plain ACP. */
export interface AcpModelFlavor {
  /** The agent may run another model than session/new reports, so the model is always written. */
  readonly alwaysSetModel?: boolean;
  /**
   * The agent advertises its model option only after `session/new` returns
   * (Kiro sends it in a `config_option_update`), so in-session model switching
   * is not inferred from the setup result.
   */
  readonly modelOptionArrivesLate?: boolean;
  /**
   * Model-selection option ids the agent's own model code sets under a
   * native id, which the generic option loop then skips (Kiro's
   * `reasoningEffort` is its `effortLevel`).
   */
  readonly ownedModelOptionIds?: ReadonlyArray<string>;
  /** Kiro's own order of writes: its agent, its model, then the effort once the model is advertised. */
  readonly kiro?: true;
}

export function acpModelFlavor(spec: AgentLaunch): AcpModelFlavor {
  if (isKiroAgent(spec)) {
    return {
      // See kiroModelWrite: `model` arrives after session/new.
      modelOptionArrivesLate: true,
      ownedModelOptionIds: ["reasoningEffort", KIRO_AGENT_CONFIG_ID],
      kiro: true,
    };
  }
  // session/new reports a built-in default, not the model Copilot runs (github/copilot-cli#5363).
  if (isCopilotAgent(spec)) return { alwaysSetModel: true };
  return {};
}

/**
 * The values shown for the options a new session's selection leaves unset. A new Copilot session starts at
 * its own effort, not the one the composer shows.
 */
export function acpUnsetOptionDefaults(
  configOptions: ReadonlyArray<ProviderOptionDescriptor>,
): ReadonlyArray<ProviderOptionSelection> {
  return configOptions.flatMap((descriptor) =>
    descriptor.type === "select" &&
    descriptor.role === "reasoning" &&
    descriptor.currentValue !== undefined
      ? [{ id: descriptor.id, value: descriptor.currentValue }]
      : [],
  );
}

/* ---------------- Kiro ---------------- */

/** Kiro's model session option (`configId: "model"` in the V3 migration guide). */
export const KIRO_MODEL_CONFIG_ID = "model";

/**
 * Kiro's reasoning effort session option (`configId: "effortLevel"` in the V3
 * migration guide). Kiro advertises it only while a model with effort runs.
 */
export const KIRO_EFFORT_CONFIG_ID = "effortLevel";

/**
 * Kiro's agent session option. Kiro V3 offers its agents (the bundled ones,
 * `~/.kiro/agents`, and the workspace's `.kiro/agents`) as the choices of its
 * `mode` select, and the thread's choice is stored under the same id.
 */
export const KIRO_AGENT_CONFIG_ID = "mode";

/** "Kiro default": Kiro's own default model. */
export const KIRO_DEFAULT_MODEL = "default";

/** Kiro's id for its default model when nothing names another. */
export const KIRO_AUTO_MODEL = "auto";

/**
 * Bound on waiting for Kiro to advertise the model just written. Kiro 2.27.0
 * sent it 40-90 ms after the write's result.
 */
export const KIRO_MODEL_ADVERT_BOUND_MS = 2_000;

type SelectConfigOption = Extract<SessionConfigOption, { readonly type: "select" }>;

function selectValues(option: SelectConfigOption): ReadonlyArray<string> {
  return option.options.flatMap((entry) =>
    "value" in entry ? [entry.value] : entry.options.map((choice) => choice.value),
  );
}

/** Kiro's `model` option once it advertises one. */
export const findKiroModelOption = (
  configOptions: ReadonlyArray<SessionConfigOption>,
): SessionConfigOption | undefined =>
  configOptions.find((option) => option.id === KIRO_MODEL_CONFIG_ID || option.category === "model");

export type KiroModelWrite =
  /** Nothing is sent: the session already runs `model` (its own default, before it advertises one). */
  | { readonly _tag: "Unchanged"; readonly model: string | undefined }
  | {
      readonly _tag: "SetConfigOption";
      readonly configId: string;
      readonly value: string;
      readonly allowUnlistedValue: true;
    };

/**
 * Kiro selects models only through its `model` config option; "default" is
 * Kiro's own default. The write goes to `model` even before Kiro advertises it,
 * and for unlisted ids: Kiro fails the next prompt on a model it can't use.
 */
export function kiroModelWrite(input: {
  readonly configOptions: ReadonlyArray<SessionConfigOption>;
  readonly model: string;
  /** Kiro's id for "Kiro default" (its `--list-models` default). Absent, it is `auto`. */
  readonly defaultModel?: string;
  /** An agent switch just moved the session to the agent's own model. */
  readonly agentSwitched?: boolean;
}): KiroModelWrite {
  const modelOption = findKiroModelOption(input.configOptions);
  const current = modelOption?.type === "select" ? modelOption.currentValue : undefined;
  const selected = input.model.trim();
  const isDefault = selected.length === 0 || selected === KIRO_DEFAULT_MODEL;
  // Before Kiro advertises `model` the session is new, so it already runs
  // Kiro's default, unless an agent switch just moved it to the agent's model.
  if (isDefault && modelOption?.type !== "select" && input.agentSwitched !== true) {
    return { _tag: "Unchanged", model: current };
  }
  const requested = isDefault ? (input.defaultModel ?? KIRO_AUTO_MODEL) : selected;
  if (requested === current) {
    return { _tag: "Unchanged", model: current };
  }
  return {
    _tag: "SetConfigOption",
    configId: modelOption?.id ?? KIRO_MODEL_CONFIG_ID,
    value: requested,
    allowUnlistedValue: true,
  };
}

/** Whether these options are Kiro's word on the model just written (any options, when none was written). */
export function kiroAdvertisesModel(
  configOptions: ReadonlyArray<SessionConfigOption>,
  appliedModel: string | undefined,
): boolean {
  const modelOption = findKiroModelOption(configOptions);
  return (
    appliedModel === undefined ||
    (modelOption?.type === "select" && modelOption.currentValue === appliedModel)
  );
}

export type KiroOptionWrite =
  | { readonly _tag: "None" }
  | { readonly _tag: "SetConfigOption"; readonly configId: string; readonly value: string };

/**
 * Writes the thread's effort to Kiro's `effortLevel` once Kiro advertises the
 * written model, since Kiro ignores the option before then and resets it on a
 * model change. Levels the model doesn't offer are not sent. `advertised` is what Kiro advertised
 * for the written model (`kiroAdvertisesModel`); with no advert within the bound Kiro keeps its level.
 */
export function kiroEffortWrite(
  advertised: ReadonlyArray<SessionConfigOption> | undefined,
  requested: string | undefined,
): KiroOptionWrite {
  if (requested === undefined || advertised === undefined) return { _tag: "None" };
  const effortOption = advertised.find((option) => option.id === KIRO_EFFORT_CONFIG_ID);
  if (effortOption?.type !== "select" || !selectValues(effortOption).includes(requested)) {
    return { _tag: "None" };
  }
  return { _tag: "SetConfigOption", configId: KIRO_EFFORT_CONFIG_ID, value: requested };
}

/**
 * Selects the thread's Kiro agent. It runs before the model write, because switching applies the
 * agent's own model. An agent the session doesn't list is skipped: Kiro would accept it and not switch.
 */
export function kiroAgentWrite(
  configOptions: ReadonlyArray<SessionConfigOption>,
  requested: string | undefined,
): KiroOptionWrite {
  if (requested === undefined) return { _tag: "None" };
  const agentOption = configOptions.find((option) => option.id === KIRO_AGENT_CONFIG_ID);
  if (agentOption?.type !== "select" || agentOption.currentValue === requested) {
    return { _tag: "None" };
  }
  if (!selectValues(agentOption).includes(requested)) {
    return { _tag: "None" };
  }
  return { _tag: "SetConfigOption", configId: KIRO_AGENT_CONFIG_ID, value: requested };
}

const CLAUDE_EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"];
const CLAUDE_4_6_EFFORT_LEVELS = ["low", "medium", "high", "max"];
const GPT_5_6_EFFORT_LEVELS = ["none", ...CLAUDE_EFFORT_LEVELS];
const KIMI_K3_EFFORT_LEVELS = ["low", "high", "max"];

/**
 * Reasoning levels per Kiro model id and its default level, as
 * Kiro 2.32.0 advertises them, since `--list-models` names none. Unlisted models take
 * no effort; only a level the live session offers is sent.
 */
const KIRO_MODEL_EFFORT: Readonly<
  Record<string, { readonly levels: ReadonlyArray<string>; readonly defaultLevel: string }>
> = {
  "claude-fable-5.1": { levels: CLAUDE_EFFORT_LEVELS, defaultLevel: "high" },
  "claude-opus-5.5": { levels: CLAUDE_EFFORT_LEVELS, defaultLevel: "medium" },
  "claude-opus-5": { levels: CLAUDE_EFFORT_LEVELS, defaultLevel: "high" },
  "claude-opus-4.8": { levels: CLAUDE_EFFORT_LEVELS, defaultLevel: "high" },
  "claude-opus-4.7": { levels: CLAUDE_EFFORT_LEVELS, defaultLevel: "xhigh" },
  "claude-opus-4.6": { levels: CLAUDE_4_6_EFFORT_LEVELS, defaultLevel: "high" },
  "claude-sonnet-5.5": { levels: CLAUDE_EFFORT_LEVELS, defaultLevel: "high" },
  "claude-sonnet-5": { levels: CLAUDE_EFFORT_LEVELS, defaultLevel: "high" },
  "claude-sonnet-4.6": { levels: CLAUDE_4_6_EFFORT_LEVELS, defaultLevel: "high" },
  "gpt-5.6-sol": { levels: GPT_5_6_EFFORT_LEVELS, defaultLevel: "high" },
  "gpt-5.6-terra": { levels: GPT_5_6_EFFORT_LEVELS, defaultLevel: "high" },
  "gpt-5.6-luna": { levels: GPT_5_6_EFFORT_LEVELS, defaultLevel: "high" },
  "kimi-k3": { levels: KIMI_K3_EFFORT_LEVELS, defaultLevel: "max" },
};
const KIRO_EFFORT_LABELS: Readonly<Record<string, string>> = {
  none: "None",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
};

const EMPTY_CAPABILITIES = createModelCapabilities({ optionDescriptors: [] });

function buildSelectOptionDescriptor(input: {
  readonly id: string;
  readonly label: string;
  readonly options: ReadonlyArray<{
    readonly value: string;
    readonly label: string;
    readonly isDefault?: boolean;
  }>;
}): ProviderOptionDescriptor {
  const options = input.options.map((option) => ({
    id: option.value,
    label: option.label,
    ...(option.isDefault ? { isDefault: true } : {}),
  }));
  const currentValue = options.find((option) => option.isDefault)?.id;
  return {
    id: input.id,
    label: input.label,
    type: "select" as const,
    options,
    ...(currentValue ? { currentValue } : {}),
  };
}

/** What a Kiro model offers before any session has run it: its reasoning levels, with its default one. */
export function kiroModelCapabilities(modelId: string): ModelCapabilities {
  const effort = KIRO_MODEL_EFFORT[modelId];
  if (effort === undefined) return EMPTY_CAPABILITIES;
  return createModelCapabilities({
    optionDescriptors: [
      buildSelectOptionDescriptor({
        id: "reasoningEffort",
        label: "Reasoning",
        options: effort.levels.map((level) => ({
          value: level,
          label: KIRO_EFFORT_LABELS[level] ?? level,
          isDefault: level === effort.defaultLevel,
        })),
      }),
    ],
  });
}

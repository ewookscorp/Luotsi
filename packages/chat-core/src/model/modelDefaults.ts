/**
 * What a kind of agent falls back to when nothing is picked or listed: its default model, the model the app's own
 * text generation uses, its plain name, and which instance is the kind's own (the built-in agent, as opposed to a
 * profile of it).
 */
import { ProviderDriverKind, ProviderInstanceId } from "@appubot/protocol";

const CODEX_DRIVER_KIND = ProviderDriverKind.make("codex");
const CLAUDE_DRIVER_KIND = ProviderDriverKind.make("claudeAgent");
const CURSOR_DRIVER_KIND = ProviderDriverKind.make("cursor");
const GROK_DRIVER_KIND = ProviderDriverKind.make("grok");
const COPILOT_DRIVER_KIND = ProviderDriverKind.make("copilot");
const FX_DRIVER_KIND = ProviderDriverKind.make("fx");
const KIRO_DRIVER_KIND = ProviderDriverKind.make("kiro");
const MUSE_DRIVER_KIND = ProviderDriverKind.make("muse");
const PI_DRIVER_KIND = ProviderDriverKind.make("pi");
const ACP_REGISTRY_DRIVER_KIND = ProviderDriverKind.make("acpRegistry");
const OPENCODE_DRIVER_KIND = ProviderDriverKind.make("opencode");

export const DEFAULT_MODEL = "gpt-6-astra";

export const DEFAULT_TEXT_GENERATION_MODEL = "gpt-6-luna";
/** Keep the official Antigravity session's current model. Never send this ID to ACP. */
export const ANTIGRAVITY_DEFAULT_MODEL = "antigravity-default";

/** Let Muse pick the account's default model. Never send this ID to Muse. */
export const MUSE_DEFAULT_MODEL = "default";

export const DEFAULT_MODEL_BY_PROVIDER: Partial<Record<ProviderDriverKind, string>> = {
  [CODEX_DRIVER_KIND]: DEFAULT_MODEL,
  [CLAUDE_DRIVER_KIND]: "claude-opus-5-5",
  [CURSOR_DRIVER_KIND]: "auto",
  [FX_DRIVER_KIND]: "default",
  // Keeps the Kiro session's current model; real models come from its `model` config option.
  [KIRO_DRIVER_KIND]: "default",
  [MUSE_DRIVER_KIND]: MUSE_DEFAULT_MODEL,
  [ACP_REGISTRY_DRIVER_KIND]: "default",
  // "default" defers to the user's own Pi settings.json model selection.
  [PI_DRIVER_KIND]: "default",
  [OPENCODE_DRIVER_KIND]: "openai/gpt-5",
  [ProviderDriverKind.make("antigravity")]: ANTIGRAVITY_DEFAULT_MODEL,
};

export const DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER: Partial<
  Record<ProviderDriverKind, string>
> = {
  [CODEX_DRIVER_KIND]: DEFAULT_TEXT_GENERATION_MODEL,
  [ProviderDriverKind.make("antigravity")]: ANTIGRAVITY_DEFAULT_MODEL,
  [CLAUDE_DRIVER_KIND]: "claude-haiku-5-5",
  [CURSOR_DRIVER_KIND]: "composer-2",
  [OPENCODE_DRIVER_KIND]: "opencode/big-pickle",
};

export const PROVIDER_DISPLAY_NAMES: Partial<Record<ProviderDriverKind, string>> = {
  [ProviderDriverKind.make("antigravity")]: "Antigravity",
  [CODEX_DRIVER_KIND]: "Codex",
  [CLAUDE_DRIVER_KIND]: "Claude",
  [CURSOR_DRIVER_KIND]: "Cursor",
  [GROK_DRIVER_KIND]: "Grok",
  [COPILOT_DRIVER_KIND]: "GitHub Copilot",
  [FX_DRIVER_KIND]: "fx",
  [KIRO_DRIVER_KIND]: "Kiro",
  [MUSE_DRIVER_KIND]: "Muse Code",
  [ACP_REGISTRY_DRIVER_KIND]: "ACP Registry",
  [PI_DRIVER_KIND]: "Pi",
  [OPENCODE_DRIVER_KIND]: "OpenCode",
};

/** The built-in agents whose id is not their kind's. */
const DEFAULT_INSTANCE_ID_BY_DRIVER: Partial<Record<ProviderDriverKind, ProviderInstanceId>> = {
  [CLAUDE_DRIVER_KIND]: ProviderInstanceId.make("claude-code"),
};

/**
 * A kind's own instance: the built-in agent, whose id is the kind's except for Claude Code. Every other instance of
 * the kind is a profile of it.
 */
export const defaultInstanceIdForDriver = (driver: ProviderDriverKind): ProviderInstanceId =>
  DEFAULT_INSTANCE_ID_BY_DRIVER[driver] ?? ProviderInstanceId.make(driver);

/** The model picker's ⌘1…⌘9: how many rows a jump key reaches. */
export const MODEL_PICKER_JUMP_COUNT = 9;

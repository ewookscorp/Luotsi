import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vitest";

import {
  KIRO_AGENT_CONFIG_ID,
  KIRO_EFFORT_CONFIG_ID,
  acpModelFlavor,
  acpUnsetOptionDefaults,
  isCopilotAgent,
  isKiroAgent,
  isMistralVibeAgent,
  kiroAdvertisesModel,
  kiroAgentWrite,
  kiroEffortWrite,
  kiroModelCapabilities,
  kiroModelWrite,
} from "./agentModels";

const option = (value: string, name = value) => ({ value, name });
const modeOption: SessionConfigOption = {
  type: "select",
  id: "mode",
  name: "Mode",
  category: "mode",
  currentValue: "vibe",
  options: [option("vibe", "Default"), option("spec", "Spec"), option("plan", "Plan")],
};
const modelOption = (currentValue: string): SessionConfigOption => ({
  type: "select",
  id: "model",
  name: "Model",
  category: "model",
  currentValue,
  options: [option("auto", "Auto"), option("claude-sonnet", "Claude Sonnet")],
});
const CLAUDE_EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"];
const CLAUDE_4_6_EFFORT_LEVELS = ["low", "medium", "high", "max"];
const kiroModelOption = (currentValue: string): SessionConfigOption => ({
  type: "select",
  id: "model",
  name: "Model",
  category: "model",
  currentValue,
  options: [
    option("auto", "Auto"),
    option("claude-opus-5.5", "Claude Opus 5.5"),
    option("claude-opus-4.6", "Claude Opus 4.6"),
    option("claude-sonnet-4.5", "Claude Sonnet 4.5"),
  ],
});
const effortOption = (currentValue: string, levels: ReadonlyArray<string>): SessionConfigOption => ({
  type: "select",
  id: "effortLevel",
  name: "Effort",
  category: "thought_level",
  currentValue,
  options: levels.map((level) => option(level)),
});

describe("acpModelFlavor", () => {
  it("knows the agents by their registry entry, their built-in id, or the command they run", () => {
    expect(isCopilotAgent({ id: "copilot", command: "copilot" })).toBe(true);
    expect(isCopilotAgent({ id: "copilot@work", command: "/opt/bin/copilot" })).toBe(true);
    expect(isCopilotAgent({ id: "custom-1", command: "npx", registry: { id: "github-copilot-cli", version: "1.0.117" } })).toBe(true);
    expect(isCopilotAgent({ id: "custom-2", command: "C:\\Tools\\copilot.cmd" })).toBe(true);
    expect(isCopilotAgent({ id: "codex", command: "codex" })).toBe(false);
    expect(isMistralVibeAgent({ id: "custom-3", command: "uvx", registry: { id: "mistral-vibe", version: "3.2.0" } })).toBe(true);
    expect(isMistralVibeAgent({ id: "custom-4", command: "/usr/local/bin/vibe-acp" })).toBe(true);
    expect(isMistralVibeAgent({ id: "custom-5", command: "vibes" })).toBe(false);
    expect(isKiroAgent({ id: "custom-6", command: "npx", registry: { id: "kiro", version: "3.8.0" } })).toBe(true);
    expect(isKiroAgent({ id: "custom-7", command: "kiro-cli" })).toBe(true);
    expect(isKiroAgent({ id: "custom-8", command: "kiroshi" })).toBe(false);
  });

  it("always writes Copilot's model, and leaves Kiro's own options to its own order of writes", () => {
    expect(acpModelFlavor({ id: "copilot", command: "copilot" })).toEqual({ alwaysSetModel: true });
    expect(acpModelFlavor({ id: "custom-7", command: "kiro-cli" })).toEqual({
      modelOptionArrivesLate: true,
      ownedModelOptionIds: ["reasoningEffort", KIRO_AGENT_CONFIG_ID],
      kiro: true,
    });
    expect(acpModelFlavor({ id: "claude-code", command: "$node" })).toEqual({});
  });

  it("shows a new Copilot session's effort as the composer has it, not Copilot's own", () => {
    expect(
      acpUnsetOptionDefaults([
        { id: "effort", label: "Effort", type: "select", options: [{ id: "low", label: "Low" }, { id: "high", label: "High" }], currentValue: "high", role: "reasoning" },
        { id: "thinking", label: "Thinking", type: "select", options: [{ id: "on", label: "On" }], role: "reasoning" },
        { id: "mode", label: "Mode", type: "select", options: [{ id: "ask", label: "Ask" }], currentValue: "ask", role: "mode" },
        { id: "fast", label: "Fast mode", type: "boolean", currentValue: true },
      ]),
    ).toEqual([{ id: "effort", value: "high" }]);
  });
});

describe("Kiro models", () => {
  it("switches back to Kiro's default model after a named one", () => {
    // The session already runs `auto`, so the first default turn sends no write.
    expect(kiroModelWrite({ configOptions: [modeOption, modelOption("auto")], model: "default" })).toEqual({
      _tag: "Unchanged",
      model: "auto",
    });
    expect(kiroModelWrite({ configOptions: [modeOption, modelOption("auto")], model: "claude-sonnet" })).toEqual({
      _tag: "SetConfigOption",
      configId: "model",
      value: "claude-sonnet",
      allowUnlistedValue: true,
    });
    // "Kiro default" is Kiro's `auto`, so the session leaves the named model.
    expect(kiroModelWrite({ configOptions: [modeOption, modelOption("claude-sonnet")], model: "default" })).toEqual({
      _tag: "SetConfigOption",
      configId: "model",
      value: "auto",
      allowUnlistedValue: true,
    });
    expect(
      kiroModelWrite({ configOptions: [modeOption, modelOption("claude-sonnet")], model: "", defaultModel: "claude-opus-5.5" }),
    ).toMatchObject({ value: "claude-opus-5.5" });
  });

  it("writes the model before Kiro advertises its model option, except for its default", () => {
    expect(kiroModelWrite({ configOptions: [modeOption], model: "claude-opus-5.5" })).toEqual({
      _tag: "SetConfigOption",
      configId: "model",
      value: "claude-opus-5.5",
      allowUnlistedValue: true,
    });
    // Before Kiro advertises `model` the session is new, so it already runs Kiro's default
    expect(kiroModelWrite({ configOptions: [modeOption], model: "default" })).toEqual({
      _tag: "Unchanged",
      model: undefined,
    });
  });

  it("puts Kiro default back after an agent switch moved the session off it", () => {
    expect(kiroModelWrite({ configOptions: [modeOption], model: "default", agentSwitched: true })).toEqual({
      _tag: "SetConfigOption",
      configId: "model",
      value: "auto",
      allowUnlistedValue: true,
    });
  });

  it("sends a model Kiro does not list", () => {
    expect(kiroModelWrite({ configOptions: [kiroModelOption("auto")], model: "claude-retired" })).toEqual({
      _tag: "SetConfigOption",
      configId: "model",
      value: "claude-retired",
      allowUnlistedValue: true,
    });
  });

  it("sets the thread's effort once the model write advertises it, and after a switch", () => {
    // the model write's result is the first to advertise effort, at the model's default
    const onOpus = [modeOption, kiroModelOption("claude-opus-5.5"), effortOption("medium", CLAUDE_EFFORT_LEVELS)];
    expect(kiroAdvertisesModel(onOpus, "claude-opus-5.5")).toBe(true);
    expect(kiroEffortWrite(onOpus, "high")).toEqual({
      _tag: "SetConfigOption",
      configId: KIRO_EFFORT_CONFIG_ID,
      value: "high",
    });
    // a model without effort drops the option; no effort write
    const onSonnet = [modeOption, kiroModelOption("claude-sonnet-4.5")];
    expect(kiroAdvertisesModel(onSonnet, "claude-sonnet-4.5")).toBe(true);
    expect(kiroEffortWrite(onSonnet, "high")).toEqual({ _tag: "None" });
    expect(kiroEffortWrite(onOpus, undefined)).toEqual({ _tag: "None" });
  });

  it("waits for Kiro to advertise the model before setting its effort", () => {
    // the write is answered with the options of the model before it
    const stale = [modeOption, kiroModelOption("auto")];
    expect(kiroAdvertisesModel(stale, "claude-opus-5.5")).toBe(false);
    expect(kiroAdvertisesModel([modeOption], "claude-opus-5.5")).toBe(false);
    // with no model written the session's options as they are count
    expect(kiroAdvertisesModel(stale, undefined)).toBe(true);
    // no advert within the bound keeps Kiro's level
    expect(kiroEffortWrite(undefined, "high")).toEqual({ _tag: "None" });
  });

  it("never sends an effort level the model does not offer", () => {
    const onOpus46 = [modeOption, kiroModelOption("claude-opus-4.6"), effortOption("high", CLAUDE_4_6_EFFORT_LEVELS)];
    expect(kiroEffortWrite(onOpus46, "xhigh")).toEqual({ _tag: "None" });
    expect(kiroEffortWrite(onOpus46, "max")).toEqual({
      _tag: "SetConfigOption",
      configId: KIRO_EFFORT_CONFIG_ID,
      value: "max",
    });
  });

  it("selects the thread's agent before its model, which the agent would replace", () => {
    expect(kiroAgentWrite([modeOption, modelOption("auto")], "spec")).toEqual({
      _tag: "SetConfigOption",
      configId: KIRO_AGENT_CONFIG_ID,
      value: "spec",
    });
    expect(kiroAgentWrite([modeOption], "vibe")).toEqual({ _tag: "None" });
    expect(kiroAgentWrite([modeOption], undefined)).toEqual({ _tag: "None" });
  });

  it("keeps the session's agent when the thread's agent no longer exists", () => {
    expect(kiroAgentWrite([modeOption], "retired-agent")).toEqual({ _tag: "None" });
    expect(kiroAgentWrite([], "spec")).toEqual({ _tag: "None" });
  });

  it("names each model's reasoning levels and its default before any session runs it", () => {
    expect(kiroModelCapabilities("claude-opus-4.6")).toEqual({
      optionDescriptors: [
        {
          id: "reasoningEffort",
          label: "Reasoning",
          type: "select",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium" },
            { id: "high", label: "High", isDefault: true },
            { id: "max", label: "Max" },
          ],
          currentValue: "high",
        },
      ],
    });
    const kimi = kiroModelCapabilities("kimi-k3").optionDescriptors?.[0];
    expect(kimi?.type === "select" ? kimi.currentValue : undefined).toBe("max");
    expect(kiroModelCapabilities("claude-sonnet-4.5")).toEqual({ optionDescriptors: [] });
  });
});

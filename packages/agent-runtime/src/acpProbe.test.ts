import { RequestError, type SessionConfigOption } from "@agentclientprotocol/sdk";
import { ProviderInstanceId } from "@appubot/protocol";
import { describe, expect, it } from "vitest";

import {
  acpRegistryAdvertisesModelCatalog,
  acpRegistryLiveCatalogKey,
  acpRegistryProbeFailure,
  acpRegistryProbeResult,
  discoverAcpRegistryModelOptions,
  normalizeAcpRegistryAuthMethods,
  normalizeAcpRegistryCommands,
  normalizeAcpRegistryLiveConfiguration,
  type AcpRegistryConfigurationProbeResult,
  type AcpRegistryDiscoveryRuntime,
  type AcpRegistryLiveConfiguration,
} from "./acpProbe";
import { AgentProcessError } from "./errors";
import type { AcpSessionRuntimeStartResult } from "./runtimeModel";

const instanceId = ProviderInstanceId.make("acpRegistry_codex");

describe("ACP Registry probe", () => {
  it("returns advertised auth methods and de-duplicated models", () => {
    const result = acpRegistryProbeResult(instanceId, {
      sessionId: "probe-session",
      initializeResult: {
        protocolVersion: 1,
        agentCapabilities: {
          loadSession: true,
          auth: { logout: {} },
          sessionCapabilities: { list: {}, resume: {} },
        },
        authMethods: [
          { id: "chatgpt", name: "ChatGPT" },
          {
            id: "api-key",
            name: "API key",
            type: "env_var",
            vars: [{ name: "OPENAI_API_KEY", label: "OpenAI API key" }],
          },
          { id: "login", name: "Terminal login", type: "terminal" },
        ],
      },
      sessionSetupResult: {
        sessionId: "probe-session",
        configOptions: [
          {
            id: "model",
            name: "Model",
            category: "model",
            type: "select",
            currentValue: "gpt-5.4",
            options: [
              { value: "gpt-5.4", name: "GPT-5.4" },
              { value: "gpt-5.4", name: "Duplicate" },
            ],
          },
          {
            id: "effort",
            name: "Effort",
            category: "thought_level",
            type: "select",
            currentValue: "high",
            options: [{ value: "high", name: "High" }],
          },
          {
            id: "mode",
            name: "Mode",
            category: "mode",
            type: "select",
            currentValue: "ask",
            options: [{ value: "ask", name: "Ask" }],
          },
        ],
      },
      modelConfigId: "model",
    } satisfies AcpSessionRuntimeStartResult);

    expect(result).toEqual({
      instanceId,
      ready: true,
      icon: null,
      authMethods: [
        { id: "chatgpt", name: "ChatGPT", description: null, type: "agent" },
        {
          id: "api-key",
          name: "API key",
          description: null,
          type: "env_var",
          envVarNames: ["OPENAI_API_KEY"],
        },
        { id: "login", name: "Terminal login", description: null, type: "terminal" },
      ],
      models: [{ id: "gpt-5.4", name: "GPT-5.4", description: null }],
      currentModelId: "gpt-5.4",
      configOptions: [
        {
          id: "effort",
          label: "Effort",
          type: "select",
          options: [{ id: "high", label: "High" }],
          currentValue: "high",
          role: "reasoning",
        },
        {
          id: "mode",
          label: "Mode",
          type: "select",
          options: [{ id: "ask", label: "Ask" }],
          currentValue: "ask",
          role: "mode",
        },
      ],
      modelOptionIds: ["effort"],
      sessionManagement: {
        canList: true,
        canLoad: true,
        canResume: true,
        canLogout: true,
        canDelete: false,
        canConfigureProviders: false,
      },
    });
  });

  it("composes runnable terminal auth commands from the resolved spawn recipe", () => {
    const methods = normalizeAcpRegistryAuthMethods(
      [
        {
          id: "login",
          name: "Terminal login",
          type: "terminal",
          args: ["auth", "log in"],
          env: { FORCE_TTY: "1" },
        },
      ],
      { command: "/opt/agents/devin", args: ["--acp"] },
    );

    expect(methods).toEqual([
      {
        id: "login",
        name: "Terminal login",
        description: null,
        type: "terminal",
        command: "FORCE_TTY=1 /opt/agents/devin --acp auth 'log in'",
      },
    ]);
  });

  it("omits unsafe truncated auth commands instead of publishing broken shell", () => {
    const methods = normalizeAcpRegistryAuthMethods(
      [
        {
          id: "login",
          name: "Terminal login",
          type: "terminal",
          args: ["x".repeat(2_048)],
        },
      ],
      { command: "/opt/agents/devin", args: ["--acp"] },
    );

    expect(methods[0]).not.toHaveProperty("command");
  });

  it("omits overlong opaque model ids instead of publishing mutated ids", () => {
    const result = acpRegistryProbeResult(instanceId, {
      sessionId: "probe-session",
      initializeResult: { protocolVersion: 1 },
      sessionSetupResult: {
        sessionId: "probe-session",
        configOptions: [
          {
            id: "model",
            name: "Model",
            category: "model",
            type: "select",
            currentValue: "x".repeat(129),
            options: [
              { value: "x".repeat(129), name: "Too long" },
              { value: "valid", name: "Valid" },
            ],
          },
        ],
      },
      modelConfigId: "model",
    } satisfies AcpSessionRuntimeStartResult);

    expect(result.models).toEqual([{ id: "valid", name: "Valid", description: null }]);
    expect(result.currentModelId).toBeNull();
  });

  it("preserves grouped model values and advertises reasoning choices", () => {
    const codexModel = '["codex","gpt-6.1-sol"]';
    const goModel = '["opencode-go","deepseek-v4.1-flash"]';
    const result = acpRegistryProbeResult(instanceId, {
      sessionId: "probe-session",
      initializeResult: { protocolVersion: 1 },
      sessionSetupResult: {
        sessionId: "probe-session",
        configOptions: [
          {
            id: "model",
            name: "Model",
            category: "model",
            type: "select",
            currentValue: goModel,
            options: [
              {
                group: "codex",
                name: "Codex",
                options: [{ value: codexModel, name: "GPT-6.1 Sol" }],
              },
              {
                group: "opencode-go",
                name: "OpenCode Go",
                options: [{ value: goModel, name: "DeepSeek V4.1 Flash" }],
              },
            ],
          },
          {
            id: "reasoning",
            name: "Reasoning",
            category: "thought_level",
            type: "select",
            currentValue: "high",
            options: [
              {
                group: "effort",
                name: "Effort",
                options: [
                  { value: "medium", name: "Medium" },
                  { value: "high", name: "High" },
                ],
              },
            ],
          },
        ],
      },
      modelConfigId: "model",
    } satisfies AcpSessionRuntimeStartResult);

    expect(result.models).toEqual([
      { id: codexModel, name: "GPT-6.1 Sol", description: null },
      { id: goModel, name: "DeepSeek V4.1 Flash", description: null },
    ]);
    expect(result.currentModelId).toBe(goModel);
    expect(result.configOptions).toEqual([
      {
        id: "reasoning",
        label: "Reasoning",
        type: "select",
        currentValue: "high",
        options: [
          { id: "medium", label: "Medium" },
          { id: "high", label: "High" },
        ],
        role: "reasoning",
      },
    ]);
  });

  it.each(["config option", "session model state"] as const)(
    "retains the current model beyond the catalog cap from %s",
    (source) => {
      const models = Array.from({ length: 257 }, (_, index) => ({
        modelId: `model-${index}`,
        name: `Model ${index}`,
      }));
      const result = acpRegistryProbeResult(instanceId, {
        sessionId: "probe-session",
        initializeResult: { protocolVersion: 1 },
        sessionSetupResult: {
          sessionId: "probe-session",
          ...(source === "config option"
            ? {
                configOptions: [
                  {
                    id: "model",
                    name: "Model",
                    category: "model",
                    type: "select",
                    currentValue: "model-256",
                    options: models.map(({ modelId, name }) => ({ value: modelId, name })),
                  },
                ],
              }
            : { models: { currentModelId: "model-256", availableModels: models } }),
        },
        modelConfigId: source === "config option" ? "model" : undefined,
      } satisfies AcpSessionRuntimeStartResult);

      expect(result.models).toHaveLength(256);
      expect(result.models[0]?.id).toBe("model-0");
      expect(result.models[result.models.length - 1]?.id).toBe("model-256");
      expect(result.currentModelId).toBe("model-256");
    },
  );

  it("keeps every distinct advertised command and de-duplicates the rest", () => {
    const commands = normalizeAcpRegistryCommands([
      {
        name: "create_plan",
        description: " Create a plan ",
        input: { hint: " topic " },
      },
      { name: "CREATE_PLAN", description: "duplicate" },
      ...Array.from({ length: 140 }, (_, index) => ({
        name: `command_${index}`,
        description: "",
      })),
      { name: "$late-skill", description: "Advertised after 128 commands" },
    ]);

    expect(commands.slashCommands).toHaveLength(141);
    expect(commands.slashCommands[commands.slashCommands.length - 1]).toEqual({ name: "command_139" });
    expect(commands.slashCommands[0]).toEqual({
      name: "create_plan",
      description: "Create a plan",
      input: { hint: "topic" },
    });
    expect(
      commands.slashCommands.filter((command) => command.name.toLowerCase() === "create_plan"),
    ).toHaveLength(1);
    expect(commands.skills.map((skill) => skill.name)).toEqual(["late-skill"]);
  });

  it("routes dollar-prefixed ACP commands to the provider skill menu", () => {
    expect(
      normalizeAcpRegistryCommands([
        { name: "$workspace-skill", description: "Run the workspace skill" },
        { name: "$WORKSPACE-SKILL", description: "duplicate" },
        { name: "$", description: "empty" },
        { name: "review", description: "Review changes" },
      ]),
    ).toEqual({
      slashCommands: [{ name: "review", description: "Review changes" }],
      skills: [
        {
          name: "workspace-skill",
          description: "Run the workspace skill",
          path: "acp://skill/workspace-skill",
          scope: "agent",
          enabled: true,
        },
      ],
    });
  });

  it("distinguishes authentication failures from generic probe failures", () => {
    const advertised = normalizeAcpRegistryAuthMethods([
      { id: "grok-login", name: "Log in with Grok" },
    ]);
    const cause = new RequestError(-32000, "login required");
    const authFailure = acpRegistryProbeFailure(cause, advertised);
    expect(authFailure.reason).toBe("authentication_failed");
    expect(authFailure.message).toBe("The ACP agent could not complete authentication.");
    expect(authFailure.cause).toBe(cause);
    expect(authFailure.authMethods).toEqual([
      {
        id: "grok-login",
        name: "Log in with Grok",
        description: null,
        type: "agent",
      },
    ]);
    expect(acpRegistryProbeFailure(new AgentProcessError("Authentication required")).reason).toBe(
      "authentication_failed",
    );
    const genericCause = new AgentProcessError("connection closed");
    const genericFailure = acpRegistryProbeFailure(genericCause);
    expect(genericFailure.reason).toBe("probe_failed");
    expect(genericFailure.message).toBe("The ACP agent could not create a test session.");
    expect(genericFailure.cause).toBe(genericCause);
    expect(acpRegistryProbeFailure(new AgentProcessError("Failed while logging request")).reason).toBe(
      "probe_failed",
    );
  });
});

describe("acpRegistryAdvertisesModelCatalog", () => {
  it("counts choices inside option groups and available model state", () => {
    expect(
      acpRegistryAdvertisesModelCatalog([
        {
          id: "model",
          name: "Model",
          type: "select" as const,
          category: "model" as const,
          currentValue: "auto",
          options: [
            {
              group: "qwen",
              name: "Qwen",
              options: [
                { value: "auto", name: "Auto" },
                { value: "qmodel", name: "Qwen3.8-Max" },
              ],
            },
          ],
        },
      ]),
    ).toBe(true);
    expect(
      acpRegistryAdvertisesModelCatalog([
        {
          id: "model",
          name: "Model",
          type: "select" as const,
          category: "model" as const,
          currentValue: "smodel",
          options: [{ value: "smodel", name: "Sonus" }],
        },
      ]),
    ).toBe(false);
    expect(acpRegistryAdvertisesModelCatalog(undefined)).toBe(false);
    expect(
      acpRegistryAdvertisesModelCatalog(undefined, {
        availableModels: [
          { modelId: "auto", name: "Auto", description: null },
          { modelId: "qmodel", name: "Qwen", description: null },
        ],
        currentModelId: "auto",
      }),
    ).toBe(true);
  });
});

const modelSelect = (currentValue: string, values: ReadonlyArray<string>): SessionConfigOption => ({
  id: "model",
  name: "Model",
  category: "model",
  type: "select",
  currentValue,
  options: values.map((value) => ({ value, name: value.toUpperCase() })),
});
const effortSelect = (levels: ReadonlyArray<string>, currentValue = levels[0]!): SessionConfigOption => ({
  id: "effort",
  name: "Effort",
  category: "thought_level",
  type: "select",
  currentValue,
  options: levels.map((value) => ({ value, name: value })),
});

describe("normalizeAcpRegistryLiveConfiguration", () => {
  it("reads the models from a model select over the session's own list, and says so", () => {
    const configuration = normalizeAcpRegistryLiveConfiguration(
      [modelSelect("b", ["a", "b"]), effortSelect(["low", "high"])],
      undefined,
      { currentModelId: "listed", availableModels: [{ modelId: "listed", name: "Listed" }] },
    );
    expect(configuration.models).toEqual([
      { id: "a", name: "A", description: null },
      { id: "b", name: "B", description: null },
    ]);
    expect(configuration.currentModelId).toBe("b");
    expect(configuration.modelsFromModelSelect).toBe(true);
    expect(configuration.modelOptionIds).toEqual(["effort"]);
  });

  it("reads the session's own model list when it has no model select", () => {
    const configuration = normalizeAcpRegistryLiveConfiguration([effortSelect(["low", "high"])], undefined, {
      currentModelId: "b",
      availableModels: [
        { modelId: "a", name: "A", description: "first" },
        { modelId: "b", name: " B " },
        { modelId: "a", name: "again" },
      ],
    });
    expect(configuration.models).toEqual([
      { id: "a", name: "A", description: "first" },
      { id: "b", name: "B", description: null },
    ]);
    expect(configuration.currentModelId).toBe("b");
    expect(configuration.modelsFromModelSelect).toBe(false);
  });

  it("counts thought_level, thinking and model_config options as the current model's own", () => {
    const configuration = normalizeAcpRegistryLiveConfiguration([
      modelSelect("a", ["a", "b"]),
      { id: "thinking", name: "Thinking", category: "thinking", type: "select", currentValue: "high", options: [{ value: "high", name: "High" }] },
      { id: "fast", name: "Fast mode", category: "model_config", type: "boolean", currentValue: false },
      { id: "theme", name: "Theme", type: "select", currentValue: "dark", options: [{ value: "dark", name: "Dark" }] },
    ]);
    expect(configuration.configOptions.map((descriptor) => descriptor.id)).toEqual(["thinking", "fast", "theme"]);
    expect(configuration.modelOptionIds).toEqual(["thinking", "fast"]);
  });

  it("leaves the catalog out when asked for the options alone", () => {
    const configuration = normalizeAcpRegistryLiveConfiguration(
      [modelSelect("a", ["a", "b"]), effortSelect(["low"])],
      undefined,
      undefined,
      { includeCatalog: false },
    );
    expect(configuration.models).toEqual([]);
    expect(configuration.currentModelId).toBe("a");
    expect(configuration.modelsFromModelSelect).toBe(false);
    expect(configuration.configOptions.map((descriptor) => descriptor.id)).toEqual(["effort"]);
  });

  it("keys a catalog by where it came from and what it lists", () => {
    const fromSelect = normalizeAcpRegistryLiveConfiguration([modelSelect("a", ["a", "b"])]);
    const listed = normalizeAcpRegistryLiveConfiguration([], undefined, {
      currentModelId: "a",
      availableModels: [{ modelId: "a", name: "A" }, { modelId: "b", name: "B" }],
    });
    expect(acpRegistryLiveCatalogKey(fromSelect)).toBe("select:a\0A\u001fb\0B");
    expect(acpRegistryLiveCatalogKey(listed)).toBe("list:a\0A\u001fb\0B");
    expect(acpRegistryLiveCatalogKey({ models: [], modelsFromModelSelect: true })).toBe("");
  });
});

/** A session whose effort levels depend on its model; `refuses` models answer an error, `slow` ones never answer. */
function discoverySession(input: {
  readonly models: ReadonlyArray<string>;
  readonly levels: Readonly<Record<string, ReadonlyArray<string>>>;
  readonly refuses?: ReadonlyArray<string>;
  readonly slow?: ReadonlyArray<string>;
}) {
  let current = input.models[0]!;
  const writes: Array<{ value: string | boolean; resend: boolean }> = [];
  const runtime: AcpRegistryDiscoveryRuntime = {
    getConfigOptions: () => {
      const levels = input.levels[current] ?? [];
      return [modelSelect(current, input.models), ...(levels.length > 0 ? [effortSelect(levels)] : [])];
    },
    getModeState: () => undefined,
    setConfigOption: async (configId, value, options) => {
      expect(configId).toBe("model");
      writes.push({ value, resend: options?.resendCurrentValue === true });
      if (input.slow?.includes(String(value))) return new Promise(() => {});
      if (input.refuses?.includes(String(value))) throw new RequestError(-32602, "no such model");
      current = String(value);
      return {};
    },
  };
  return { runtime, writes };
}
const probeResult = (configuration: AcpRegistryLiveConfiguration): AcpRegistryConfigurationProbeResult => ({
  probe: {
    instanceId,
    ready: true,
    icon: null,
    authMethods: [],
    sessionManagement: { canList: false, canLoad: false, canResume: false, canLogout: false, canDelete: false, canConfigureProviders: false },
    ...configuration,
  },
  slashCommands: [],
  skills: [],
});

describe("discoverAcpRegistryModelOptions", () => {
  it("reads each visible model's own reasoning levels before its first session", async () => {
    const { runtime, writes } = discoverySession({
      models: ["a", "b", "c"],
      levels: { a: ["low", "high"], b: ["off", "max"], c: [] },
    });
    const first = normalizeAcpRegistryLiveConfiguration(runtime.getConfigOptions());
    const discovered = new Map<string, ReadonlyArray<string>>();
    await discoverAcpRegistryModelOptions(runtime, first.currentModelId, probeResult(first), {
      onProbed: () => ["b", "c", "unlisted", "a"].filter((model) => !discovered.has(model)),
      onDiscovered: (configuration) => {
        const effort = configuration.configOptions.find((descriptor) => descriptor.id === "effort");
        discovered.set(
          configuration.currentModelId!,
          effort?.type === "select" ? effort.options.map((choice) => choice.id) : [],
        );
      },
    });
    expect([...discovered]).toEqual([
      ["b", ["off", "max"]],
      ["c", []],
    ]);
    // every model is opened once, and the session goes back to the model it started on
    expect(writes).toEqual([
      { value: "b", resend: false },
      { value: "c", resend: false },
      { value: "a", resend: true },
    ]);
  });

  it("reads every model of a catalog larger than one discovery batch in one refresh", async () => {
    const models = Array.from({ length: 60 }, (_, index) => `model-${index}`);
    const { runtime, writes } = discoverySession({ models, levels: {} });
    const first = normalizeAcpRegistryLiveConfiguration(runtime.getConfigOptions());
    const discovered: Array<string> = [];
    const asked: Array<number> = [];
    await discoverAcpRegistryModelOptions(runtime, first.currentModelId, probeResult(first), {
      onProbed: () => {
        const remaining = models.filter((model) => model !== "model-0" && !discovered.includes(model));
        asked.push(remaining.length);
        return remaining;
      },
      onDiscovered: (configuration) => {
        discovered.push(configuration.currentModelId!);
      },
    });
    expect(discovered).toHaveLength(59);
    expect(asked).toEqual([59, 35, 11, 0]);
    expect(writes[writes.length - 1]).toEqual({ value: "model-0", resend: true });
  });

  it("keeps going past a model the agent refuses, and tries it once", async () => {
    const { runtime, writes } = discoverySession({
      models: ["a", "b", "c"],
      levels: { c: ["high"] },
      refuses: ["b"],
    });
    const first = normalizeAcpRegistryLiveConfiguration(runtime.getConfigOptions());
    const discovered: Array<string> = [];
    await discoverAcpRegistryModelOptions(runtime, first.currentModelId, probeResult(first), {
      onProbed: () => ["b", "c"].filter((model) => !discovered.includes(model)),
      onDiscovered: (configuration) => {
        discovered.push(configuration.currentModelId!);
      },
    });
    expect(discovered).toEqual(["c"]);
    expect(writes.map((write) => write.value)).toEqual(["b", "c", "a"]);
  });

  it("leaves an agent too slow for one batch for a later probe, and still puts its model back", async () => {
    const { runtime, writes } = discoverySession({ models: ["a", "b", "c"], levels: {}, slow: ["b"] });
    const first = normalizeAcpRegistryLiveConfiguration(runtime.getConfigOptions());
    const discovered: Array<string> = [];
    await discoverAcpRegistryModelOptions(
      runtime,
      first.currentModelId,
      probeResult(first),
      {
        onProbed: () => ["b", "c"],
        onDiscovered: (configuration) => {
          discovered.push(configuration.currentModelId!);
        },
      },
      { batchMs: 20, restoreMs: 20 },
    );
    expect(discovered).toEqual([]);
    expect(writes).toEqual([
      { value: "b", resend: false },
      { value: "a", resend: true },
    ]);
  });

  it("opens nothing for a session without a model select, or when nothing is asked for", async () => {
    const { runtime, writes } = discoverySession({ models: ["a", "b"], levels: {} });
    const first = normalizeAcpRegistryLiveConfiguration(runtime.getConfigOptions());
    await discoverAcpRegistryModelOptions(runtime, first.currentModelId, probeResult(first), {
      onProbed: () => [],
      onDiscovered: () => undefined,
    });
    await discoverAcpRegistryModelOptions(
      { ...runtime, getConfigOptions: () => [] },
      "a",
      probeResult(first),
      { onProbed: () => ["b"], onDiscovered: () => undefined },
    );
    await discoverAcpRegistryModelOptions(runtime, null, probeResult(first), {
      onProbed: () => ["b"],
      onDiscovered: () => undefined,
    });
    expect(writes).toEqual([]);
  });
});

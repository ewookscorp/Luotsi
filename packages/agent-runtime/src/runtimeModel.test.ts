import type { SessionConfigOption, SessionNotification } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vitest";

import {
  AcpConfigOptionValueError,
  adoptSessionSetup,
  applyConfigOptionWriteResult,
  applyCurrentModelId,
  applyModeWriteResult,
  applySessionConfigurationUpdate,
  collectSessionConfigOptionValues,
  configOptionWrite,
  emptyAcpSessionConfigurationState,
  extractModelConfigId,
  findModelConfigOption,
  findSessionConfigOption,
  modelSelectionAvailable,
  modelSelectionOptionSelections,
  modelWrite,
  modeWrite,
  optionSelectionWrite,
  parseSessionModelState,
  parseSessionModeState,
  parseSessionUpdateEvent,
  sessionModelStateFromInitialize,
  syntheticLoadSessionResponseFromInitialize,
  type AcpInitializeResult,
  type AcpSessionSetupResponse,
} from "./runtimeModel";
import { ACP_EMPTY_OPTION_VALUE, ACP_SESSION_MODE_OPTION_ID } from "./sessionConfig";

describe("AcpRuntimeModel", () => {
  it("parses session mode state from typed ACP session setup responses", () => {
    const modeState = parseSessionModeState({
      sessionId: "session-1",
      modes: {
        currentModeId: " code ",
        availableModes: [
          { id: " ask ", name: " Ask ", description: " Request approval " },
          { id: " code ", name: " Code " },
        ],
      },
      configOptions: [],
    } satisfies AcpSessionSetupResponse);

    expect(modeState).toEqual({
      currentModeId: "code",
      availableModes: [
        { id: "ask", name: "Ask", description: "Request approval" },
        { id: "code", name: "Code" },
      ],
    });
  });

  it("ignores malformed initialize mode state in synthetic load responses", () => {
    const response = syntheticLoadSessionResponseFromInitialize({
      protocolVersion: 1,
      _meta: {
        modeState: {
          currentModeId: "code",
          availableModes: [{ id: "code", name: 12 }],
        },
      },
    } as AcpInitializeResult);

    expect(response.modes).toBeUndefined();
    expect(response._meta).toMatchObject({ appubotSessionLoadReady: "replay_idle" });
  });

  it("keeps initialize mode state whose modes have null descriptions", () => {
    const response = syntheticLoadSessionResponseFromInitialize({
      protocolVersion: 1,
      _meta: {
        modeState: {
          currentModeId: "code",
          availableModes: [
            { id: "ask", name: "Ask", description: null },
            { id: "code", name: "Code", description: "Edit files", _meta: null },
          ],
          _meta: null,
        },
      },
    } satisfies AcpInitializeResult);

    expect(parseSessionModeState(response)).toEqual({
      currentModeId: "code",
      availableModes: [
        { id: "ask", name: "Ask" },
        { id: "code", name: "Code", description: "Edit files" },
      ],
    });
  });

  it("reads initialize model state and ignores malformed model state", () => {
    const modelState = {
      currentModelId: "grok-4.7",
      availableModels: [
        {
          modelId: "grok-4.7",
          name: "Grok 4.7",
          description: null,
          _meta: { reasoningEfforts: [{ id: "high", default: true }] },
        },
        { modelId: "grok-4.6", name: "Grok 4.6" },
      ],
    };

    expect(sessionModelStateFromInitialize({ protocolVersion: 1, _meta: { modelState } })).toEqual(
      modelState,
    );
    expect(
      sessionModelStateFromInitialize({
        protocolVersion: 1,
        _meta: {
          modelState: { currentModelId: "grok-4.7", availableModels: [{ modelId: "grok-4.7" }] },
        },
      }),
    ).toBeUndefined();
    expect(
      sessionModelStateFromInitialize({
        protocolVersion: 1,
        _meta: { modelState: { ...modelState, _meta: "not an object" } },
      }),
    ).toBeUndefined();
  });

  it("reads a session's own model list only when it is well formed", () => {
    const models = { currentModelId: "a", availableModels: [{ modelId: "a", name: "A" }] };
    expect(parseSessionModelState(models)).toBe(models);
    expect(parseSessionModelState({ currentModelId: "a", availableModels: [{ modelId: "a" }] })).toBeUndefined();
    expect(parseSessionModelState(null)).toBeUndefined();
  });
});

const modelOption = (currentValue: string, values: ReadonlyArray<string> = ["fast", "smart"]): SessionConfigOption => ({
  id: "model",
  name: "Model",
  category: "model",
  type: "select",
  currentValue,
  options: values.map((value) => ({ value, name: value })),
});
const effortOption = (currentValue: string): SessionConfigOption => ({
  id: "effort",
  name: "Effort",
  category: "thought_level",
  type: "select",
  currentValue,
  options: [
    { group: "levels", name: "Levels", options: [{ value: "low", name: "Low" }, { value: "high", name: "High" }] },
  ],
});
const modeOption = (currentValue: string): SessionConfigOption => ({
  id: "mode",
  name: "Mode",
  category: "mode",
  type: "select",
  currentValue,
  options: [
    { value: "ask", name: "Ask" },
    { value: "architect", name: "Architect" },
  ],
});
const fastOption = (currentValue: boolean): SessionConfigOption => ({
  id: "fast",
  name: "Fast mode",
  category: "model_config",
  type: "boolean",
  currentValue,
});
const update = (sessionUpdate: SessionNotification["update"]): SessionNotification => ({
  sessionId: "session-1",
  update: sessionUpdate,
});
const setup = (response: AcpSessionSetupResponse) => adoptSessionSetup(emptyAcpSessionConfigurationState, response);

describe("session config options", () => {
  it("resolves the model option by category in array order and ignores blank ids", () => {
    const options = [
      { ...modelOption("fast"), id: " " },
      { ...modelOption("smart"), id: " model " },
      modelOption("fast"),
    ];
    expect(findModelConfigOption(options)?.currentValue).toBe("smart");
    expect(extractModelConfigId({ configOptions: options })).toBe("model");
    expect(findModelConfigOption(undefined)).toBeUndefined();
    expect(extractModelConfigId({ configOptions: [effortOption("low")] })).toBeUndefined();
  });

  it("finds an option by trimmed id and lists a select's values through its groups", () => {
    const options = [modelOption("fast"), effortOption("low"), fastOption(false)];
    expect(findSessionConfigOption(options, " effort ")?.id).toBe("effort");
    expect(findSessionConfigOption(options, " ")).toBeUndefined();
    expect(findSessionConfigOption(null, "effort")).toBeUndefined();
    expect(collectSessionConfigOptionValues(options[1]!)).toEqual(["low", "high"]);
    expect(collectSessionConfigOptionValues(options[2]!)).toEqual([]);
  });

  it("reads modes from a mode config option when the session lists none", () => {
    expect(parseSessionModeState({ configOptions: [modeOption("ask")] })).toEqual({
      currentModeId: "ask",
      availableModes: [
        { id: "ask", name: "Ask" },
        { id: "architect", name: "Architect" },
      ],
    });
    expect(parseSessionModeState({ configOptions: [modelOption("fast")] })).toBeUndefined();
  });

  it("parses option and mode updates into events", () => {
    const options = [modeOption("architect"), modelOption("fast")];
    const notification = update({ sessionUpdate: "config_option_update", configOptions: options });
    expect(parseSessionUpdateEvent(notification)).toEqual({
      modeId: "architect",
      events: [
        { _tag: "ModeChanged", modeId: "architect" },
        { _tag: "ConfigOptionsUpdated", configOptions: options, rawPayload: notification },
      ],
    });
    expect(
      parseSessionUpdateEvent(update({ sessionUpdate: "current_mode_update", currentModeId: " ask " })),
    ).toEqual({ modeId: "ask", events: [{ _tag: "ModeChanged", modeId: "ask" }] });
    expect(
      parseSessionUpdateEvent(
        update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hi" } }),
      ),
    ).toEqual({ events: [] });
  });
});

describe("session configuration state", () => {
  it("adopts a session's setup: its options, its mode and its own model list", () => {
    const models = { currentModelId: "fast", availableModels: [{ modelId: "fast", name: "Fast" }] };
    const state = setup({
      modes: { currentModeId: "ask", availableModes: [{ id: "ask", name: "Ask" }] },
      configOptions: [modelOption("fast"), effortOption("low")],
      models,
    });
    expect(state.modelConfigId).toBe("model");
    expect(state.modeState).toEqual({ currentModeId: "ask", availableModes: [{ id: "ask", name: "Ask" }] });
    expect(state.modelState).toBe(models);
    expect(state.configOptions.map((option) => option.id)).toEqual(["model", "effort"]);
  });

  it("keeps the live options when a replayed load answers only what initialize named", () => {
    const live = setup({ configOptions: [modelOption("smart"), modeOption("ask")] });
    const reloaded = adoptSessionSetup(
      live,
      syntheticLoadSessionResponseFromInitialize({ protocolVersion: 1 }),
    );
    expect(reloaded.configOptions).toBe(live.configOptions);
    expect(reloaded.modelConfigId).toBe("model");
    expect(reloaded.modeState).toEqual(live.modeState);
    // a real setup answer without options replaces them
    expect(adoptSessionSetup(live, {}).configOptions).toEqual([]);
    expect(adoptSessionSetup(live, {}).modelConfigId).toBeUndefined();
  });

  it("replaces the options with each update and counts it", () => {
    const state = applySessionConfigurationUpdate(
      setup({ configOptions: [modelOption("fast")] }),
      update({ sessionUpdate: "config_option_update", configOptions: [modelOption("smart"), effortOption("high")] }),
    );
    expect(state.configOptions.map((option) => option.currentValue)).toEqual(["smart", "high"]);
    expect(state.configOptionUpdates).toBe(1);
    // an update without a model option keeps the id the session's model is written under
    const cleared = applySessionConfigurationUpdate(
      state,
      update({ sessionUpdate: "config_option_update", configOptions: [] }),
    );
    expect(cleared.configOptions).toEqual([]);
    expect(cleared.modelConfigId).toBe("model");
    expect(cleared.configOptionUpdates).toBe(2);
  });

  it("reports a mode the agent left itself so picking it again is sent", () => {
    const sessionState = setup({ configOptions: [modeOption("ask")] });
    const architect = applyConfigOptionWriteResult(sessionState, 0, { configOptions: [modeOption("architect")] });
    // the agent goes back to Ask on its own, saying so only as a mode change
    const left = applySessionConfigurationUpdate(
      { ...architect, modeState: parseSessionModeState({ configOptions: architect.configOptions }) },
      update({ sessionUpdate: "current_mode_update", currentModeId: "ask" }),
    );
    expect(left.modeState?.currentModeId).toBe("ask");
    expect(findSessionConfigOption(left.configOptions, "mode")?.currentValue).toBe("ask");
    expect(configOptionWrite({ state: left, sessionId: "s", configId: "mode", value: "architect" })).toEqual({
      _tag: "Request",
      payload: { sessionId: "s", configId: "mode", value: "architect" },
    });
  });

  it("ignores a mode change to a mode the session does not list", () => {
    const state = setup({ modes: { currentModeId: "ask", availableModes: [{ id: "ask", name: "Ask" }] } });
    expect(
      applySessionConfigurationUpdate(state, update({ sessionUpdate: "current_mode_update", currentModeId: "yolo" }))
        .modeState?.currentModeId,
    ).toBe("ask");
  });

  it("keeps an update that arrived while a write was in flight over the write's own answer", () => {
    // the write is answered without `model`; the agent then advertises it, and that update is handled first
    const before = setup({ configOptions: [] });
    const updatesBefore = before.configOptionUpdates;
    const advertised = applySessionConfigurationUpdate(
      before,
      update({ sessionUpdate: "config_option_update", configOptions: [modelOption("smart"), effortOption("high")] }),
    );
    expect(applyConfigOptionWriteResult(advertised, updatesBefore, { configOptions: [] })).toBe(advertised);
    // with no update in between the answer is the session's options
    expect(applyConfigOptionWriteResult(before, updatesBefore, { configOptions: [modelOption("smart")] }).configOptions).toEqual([
      modelOption("smart"),
    ]);
  });

  it("names the model a session runs in its own model list once it is switched", () => {
    const state = setup({ models: { currentModelId: "fast", availableModels: [{ modelId: "fast", name: "Fast" }, { modelId: "smart", name: "Smart" }] } });
    expect(applyCurrentModelId(state, "smart").modelState?.currentModelId).toBe("smart");
    expect(applyCurrentModelId(state, "fast")).toBe(state);
    expect(applyCurrentModelId(emptyAcpSessionConfigurationState, "smart")).toBe(emptyAcpSessionConfigurationState);
  });
});

describe("configOptionWrite", () => {
  const state = setup({ configOptions: [modelOption("fast"), effortOption("low"), fastOption(false)] });
  const write = (configId: string, value: string | boolean, options?: { allowUnlistedValue?: boolean; resendCurrentValue?: boolean }) =>
    configOptionWrite({ state, sessionId: "session-1", configId, value, ...(options ? { options } : {}) });

  it("sends a select value as a string and a boolean value with its type", () => {
    expect(write("effort", "high")).toEqual({
      _tag: "Request",
      payload: { sessionId: "session-1", configId: "effort", value: "high" },
    });
    expect(write("fast", true)).toEqual({
      _tag: "Request",
      payload: { sessionId: "session-1", configId: "fast", type: "boolean", value: true },
    });
  });

  it("sends nothing for the value an option already has, unless it is to be resent", () => {
    expect(write("model", "fast")).toEqual({ _tag: "Unchanged", configOptions: state.configOptions });
    expect(write("fast", false)).toEqual({ _tag: "Unchanged", configOptions: state.configOptions });
    expect(write("model", "fast", { resendCurrentValue: true })).toEqual({
      _tag: "Request",
      payload: { sessionId: "session-1", configId: "model", value: "fast" },
    });
  });

  it("refuses a value of the wrong type or one the option does not list", () => {
    expect(() => write("fast", "on")).toThrowError(
      'Invalid value "on" for session config option "fast": expected boolean',
    );
    expect(() => write("effort", true)).toThrowError(
      'Invalid value true for session config option "effort": expected string',
    );
    let error: unknown;
    try {
      write("effort", "max");
    } catch (cause) {
      error = cause;
    }
    expect(error).toBeInstanceOf(AcpConfigOptionValueError);
    expect((error as AcpConfigOptionValueError).code).toBe(-32602);
    expect((error as AcpConfigOptionValueError).message).toBe(
      'Invalid value "max" for session config option "effort": expected one of low, high',
    );
    expect((error as AcpConfigOptionValueError).data).toEqual({
      configId: "effort",
      allowedValues: ["low", "high"],
      receivedValue: "max",
    });
  });

  it("lets the agent judge an unlisted value when asked to, and a custom model always", () => {
    expect(write("model", "gateway/custom", { allowUnlistedValue: true })).toEqual({
      _tag: "Request",
      payload: { sessionId: "session-1", configId: "model", value: "gateway/custom" },
    });
    expect(
      configOptionWrite({ state, sessionId: "session-1", configId: "model", value: "gateway/custom", customModels: ["gateway/custom"] }),
    ).toMatchObject({ _tag: "Request" });
    expect(() =>
      configOptionWrite({ state, sessionId: "session-1", configId: "effort", value: "gateway/custom", customModels: ["gateway/custom"] }),
    ).toThrowError(AcpConfigOptionValueError);
  });

  it("writes an option the session has not advertised as it is", () => {
    expect(write("model_late", "smart")).toEqual({
      _tag: "Request",
      payload: { sessionId: "session-1", configId: "model_late", value: "smart" },
    });
  });
});

describe("modeWrite", () => {
  it("writes the mode option when the session has one", () => {
    const state = setup({ configOptions: [modeOption("ask")] });
    expect(modeWrite(state, "architect")).toEqual({ _tag: "SetConfigOption", configId: "mode", value: "architect" });
    expect(modeWrite(state, "ask")).toEqual({ _tag: "Unchanged" });
  });

  it("uses session/set_mode for an agent that only lists modes", () => {
    const state = setup({
      modes: { currentModeId: "ask", availableModes: [{ id: "ask", name: "Ask" }, { id: "code", name: "Code" }] },
    });
    expect(modeWrite(state, "code")).toEqual({ _tag: "SetSessionMode", modeId: "code" });
  });

  it("takes the mode the answer reports, else the one asked for", () => {
    const state = setup({ configOptions: [modeOption("ask")] });
    expect(applyModeWriteResult(state, "architect").modeState?.currentModeId).toBe("architect");
    expect(
      applyModeWriteResult(state, "architect", { configOptions: [modeOption("ask")] }).modeState?.currentModeId,
    ).toBe("ask");
  });
});

describe("modelWrite", () => {
  const withOption = setup({ configOptions: [modelOption("fast")] });
  const listed = setup({
    models: {
      currentModelId: "fast",
      availableModels: [{ modelId: "fast", name: "Fast" }, { modelId: "smart", name: "Smart" }],
    },
  });

  it("writes the model option for a model it offers", () => {
    expect(modelWrite({ state: withOption, requestedModel: "smart" })).toEqual({
      _tag: "SetConfigOption",
      configId: "model",
      value: "smart",
      resendCurrentValue: false,
    });
    expect(modelWrite({ state: withOption, requestedModel: "other" })).toEqual({ _tag: "None" });
    expect(modelWrite({ state: withOption, requestedModel: "" })).toEqual({ _tag: "None" });
  });

  it("always writes the model for an agent that may run another than it reports", () => {
    expect(modelWrite({ state: withOption, requestedModel: "fast", alwaysSetModel: true })).toEqual({
      _tag: "SetConfigOption",
      configId: "model",
      value: "fast",
      resendCurrentValue: true,
    });
  });

  it("leaves a custom model id to the agent to judge", () => {
    expect(modelWrite({ state: withOption, requestedModel: "gateway/custom", customModels: ["gateway/custom"] })).toMatchObject({
      _tag: "SetConfigOption",
      value: "gateway/custom",
    });
    expect(modelWrite({ state: listed, requestedModel: "gateway/custom", customModels: ["gateway/custom"] })).toEqual({
      _tag: "SetSessionModel",
      modelId: "gateway/custom",
    });
  });

  it("uses session/set_model over the models a session lists itself", () => {
    expect(modelWrite({ state: listed, requestedModel: "smart" })).toEqual({ _tag: "SetSessionModel", modelId: "smart" });
    expect(modelWrite({ state: listed, requestedModel: "fast" })).toEqual({ _tag: "Unchanged", model: "fast" });
    expect(modelWrite({ state: listed, requestedModel: "other" })).toEqual({ _tag: "None" });
    expect(modelWrite({ state: emptyAcpSessionConfigurationState, requestedModel: "smart" })).toEqual({ _tag: "None" });
  });

  it("knows which models a session can run", () => {
    expect(modelSelectionAvailable({ state: withOption, model: "smart" })).toBe(true);
    expect(modelSelectionAvailable({ state: withOption, model: "other" })).toBe(false);
    expect(modelSelectionAvailable({ state: listed, model: "other" })).toBe(false);
    expect(modelSelectionAvailable({ state: withOption, model: "default" })).toBe(true);
    expect(modelSelectionAvailable({ state: withOption, model: "auto" })).toBe(true);
    expect(modelSelectionAvailable({ state: withOption, model: "other", customModels: ["other"] })).toBe(true);
    // a session that says nothing of its models is not a refusal
    expect(modelSelectionAvailable({ state: emptyAcpSessionConfigurationState, model: "other" })).toBe(true);
  });
});

describe("optionSelectionWrite", () => {
  const modes = { currentModeId: "ask", availableModes: [{ id: "ask", name: "Ask" }, { id: "code", name: "Code" }] };
  const agentOption: SessionConfigOption = {
    id: "agent",
    name: "Agent",
    type: "select",
    currentValue: "example",
    options: [
      { value: "", name: "Copilot" },
      { value: "example", name: "example" },
    ],
  };
  const state = setup({ modes, configOptions: [effortOption("low"), fastOption(false), agentOption] });

  it("applies the session-mode option through the agent's modes", () => {
    expect(optionSelectionWrite(state, { id: ACP_SESSION_MODE_OPTION_ID, value: "code" })).toEqual({
      _tag: "SetMode",
      modeId: "code",
    });
    expect(optionSelectionWrite(state, { id: ACP_SESSION_MODE_OPTION_ID, value: "ask" })).toEqual({ _tag: "Unchanged" });
    expect(optionSelectionWrite(state, { id: ACP_SESSION_MODE_OPTION_ID, value: "yolo" })).toEqual({
      _tag: "Skipped",
      reason: "unavailable-mode",
    });
    expect(optionSelectionWrite(state, { id: ACP_SESSION_MODE_OPTION_ID, value: true })).toEqual({
      _tag: "Skipped",
      reason: "unavailable-mode",
    });
  });

  it("writes an option of the agent's own that carries the session-mode id as a config option", () => {
    const native = setup({
      modes,
      configOptions: [{ ...modeOption("ask"), id: ACP_SESSION_MODE_OPTION_ID, category: null }],
    });
    expect(optionSelectionWrite(native, { id: ACP_SESSION_MODE_OPTION_ID, value: "architect" })).toEqual({
      _tag: "SetConfigOption",
      configId: ACP_SESSION_MODE_OPTION_ID,
      value: "architect",
    });
  });

  it("writes string and boolean values to the option they belong to", () => {
    expect(optionSelectionWrite(state, { id: "effort", value: "high" })).toEqual({
      _tag: "SetConfigOption",
      configId: "effort",
      value: "high",
    });
    expect(optionSelectionWrite(state, { id: "fast", value: true })).toEqual({
      _tag: "SetConfigOption",
      configId: "fast",
      value: true,
    });
  });

  it("skips an option the live session does not expose, and a value it does not advertise", () => {
    expect(optionSelectionWrite(state, { id: "thinking", value: "high" })).toEqual({
      _tag: "Skipped",
      reason: "unsupported-option",
    });
    expect(optionSelectionWrite(state, { id: "effort", value: "max" })).toEqual({
      _tag: "Skipped",
      reason: "unadvertised-value",
    });
  });

  it("keeps an agent's empty-valued default choice selectable", () => {
    expect(optionSelectionWrite(state, { id: "agent", value: ACP_EMPTY_OPTION_VALUE })).toEqual({
      _tag: "SetConfigOption",
      configId: "agent",
      value: "",
    });
    expect(configOptionWrite({ state, sessionId: "s", configId: "agent", value: "" })).toEqual({
      _tag: "Request",
      payload: { sessionId: "s", configId: "agent", value: "" },
    });
  });
});

describe("modelSelectionOptionSelections", () => {
  it("applies the picked options, then the shown values of the ones left unset", () => {
    expect(
      modelSelectionOptionSelections({
        modelSelection: { options: [{ id: "effort", value: "high" }] },
        unsetOptionDefaults: [
          { id: "effort", value: "low" },
          { id: "thinking", value: "medium" },
        ],
      }),
    ).toEqual([
      { id: "effort", value: "high" },
      { id: "thinking", value: "medium" },
    ]);
    expect(modelSelectionOptionSelections({ modelSelection: {} })).toEqual([]);
  });

  it("leaves the options an agent's own model code sets to it", () => {
    expect(
      modelSelectionOptionSelections({
        modelSelection: { options: [{ id: "reasoningEffort", value: "high" }, { id: "fast", value: true }] },
        ownedModelOptionIds: ["reasoningEffort", "mode"],
      }),
    ).toEqual([{ id: "fast", value: true }]);
  });
});

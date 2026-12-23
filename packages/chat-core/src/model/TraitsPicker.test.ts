import {
  ProviderDriverKind,
  ProviderInstanceId,
  createModelCapabilities,
  type ProviderOptionSelection,
  type ServerProviderModel,
} from "@appubot/protocol";
import { describe, expect, it } from "vitest";

import {
  buildUnavailableModelOptionDescriptors,
  getSelectedTraits,
  getTraitsSectionVisibility,
  getTraitsSelection,
  type PromptUltrathink,
  type TraitsSelectionInput,
} from "./TraitsPicker";

const CLAUDE = ProviderDriverKind.make("claudeAgent");
const CODEX = ProviderDriverKind.make("codex");
const CLAUDE_INSTANCE = ProviderInstanceId.make("claude-code");

const models: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "opus",
    name: "Opus",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "effort",
          label: "Effort",
          type: "select",
          options: [
            { id: "low", label: "Low" },
            { id: "high", label: "High", isDefault: true },
            { id: "max", label: "Max" },
            { id: "ultrathink", label: "Ultrathink" },
          ],
          promptInjectedValues: ["ultrathink"],
        },
        { id: "thinking", label: "Thinking", type: "boolean", currentValue: true },
        { id: "fastMode", label: "Fast mode", type: "boolean" },
        {
          id: "contextWindow",
          label: "Context window",
          type: "select",
          options: [
            { id: "200k", label: "200k", isDefault: true },
            { id: "1m", label: "1M" },
          ],
        },
        {
          id: "agent",
          label: "Agent",
          type: "select",
          options: [
            { id: "build", label: "Build", isDefault: true },
            { id: "plan", label: "Plan" },
          ],
        },
      ],
    }),
  },
  // Its first select takes no level from the prompt.
  {
    slug: "haiku",
    name: "Haiku",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "effort",
          label: "Effort",
          type: "select",
          options: [
            { id: "low", label: "Low", isDefault: true },
            { id: "high", label: "High" },
          ],
        },
      ],
    }),
  },
  { slug: "plain", name: "Plain", isCustom: false, capabilities: null },
];

// Codex reads its models while it runs, so a refresh can leave out the one in use.
const codexModels: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "gpt-listed",
    name: "GPT Listed",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "reasoningEffort",
          label: "Reasoning",
          type: "select",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium", isDefault: true },
          ],
        },
      ],
    }),
  },
];

function selections(
  ...entries: Array<[string, string | boolean]>
): ReadonlyArray<ProviderOptionSelection> {
  return entries.map(([id, value]) => ({ id, value }));
}

function opus(input: Partial<TraitsSelectionInput> = {}): TraitsSelectionInput {
  return { provider: CLAUDE, models, model: "opus", ...input };
}

function selectOf(traits: ReturnType<typeof getTraitsSelection>, id: string) {
  const descriptor = traits.selectDescriptors.find((candidate) => candidate.id === id);
  if (!descriptor) throw new Error("no select " + id);
  return descriptor;
}

describe("buildUnavailableModelOptionDescriptors", () => {
  it("shows each saved option as a control holding its one stored value, named from its id", () => {
    expect(
      buildUnavailableModelOptionDescriptors(
        selections(
          ["reasoningEffort", "xhigh"],
          ["fastMode", true],
          ["variant", "deep"],
          ["agent", "build"],
          ["effort", "high"],
        ),
      ),
    ).toEqual([
      {
        id: "reasoningEffort",
        label: "Reasoning effort",
        type: "select",
        options: [{ id: "xhigh", label: "xhigh" }],
        currentValue: "xhigh",
      },
      { id: "fastMode", label: "Fast Mode", type: "boolean", currentValue: true },
      {
        id: "variant",
        label: "Reasoning",
        type: "select",
        options: [{ id: "deep", label: "deep" }],
        currentValue: "deep",
      },
      {
        id: "agent",
        label: "Agent",
        type: "select",
        options: [{ id: "build", label: "build" }],
        currentValue: "build",
      },
      {
        id: "effort",
        label: "Effort",
        type: "select",
        options: [{ id: "high", label: "high" }],
        currentValue: "high",
      },
    ]);
    expect(buildUnavailableModelOptionDescriptors(null)).toEqual([]);
    expect(buildUnavailableModelOptionDescriptors(undefined)).toEqual([]);
  });

  it("translates the names it knows and spells the others out from the id", () => {
    const resolve = (message: string) => "<" + message + ">";
    expect(
      buildUnavailableModelOptionDescriptors(
        selections(["effort", "high"], ["thought_level", "high"], ["constructor", "x"]),
        resolve,
      ).map((descriptor) => descriptor.label),
    ).toEqual(["<Effort>", "Thought_level", "Constructor"]);
  });
});

describe("getTraitsSectionVisibility", () => {
  it("reads the model's controls with the saved options over the catalog's own values", () => {
    const selected = getTraitsSectionVisibility(
      opus({ modelOptions: selections(["effort", "low"], ["fastMode", true]) }),
    );

    expect(selected.descriptors.map((descriptor) => descriptor.id)).toEqual([
      "effort",
      "thinking",
      "fastMode",
      "contextWindow",
      "agent",
    ]);
    expect(selected.primarySelectDescriptor?.id).toBe("effort");
    expect(selected.fastModeDescriptor?.currentValue).toBe(true);
    expect(selected).toMatchObject({
      effort: "low",
      thinkingEnabled: true,
      contextWindow: "200k",
      selectedAgent: "build",
      selectedAgentLabel: "Build",
      modelIsUnavailable: false,
      ultrathinkPromptControlled: false,
      ultrathinkInBodyText: false,
      showEffort: true,
      showThinking: true,
      showFastMode: true,
      showContextWindow: true,
      showAgent: true,
      hasAnyControls: true,
    });
  });

  it("has no controls for a model that declares none, and for no model", () => {
    for (const model of ["plain", null, undefined]) {
      const selected = getTraitsSectionVisibility(opus({ model }));
      expect(selected.descriptors).toEqual([]);
      expect(selected).toMatchObject({
        effort: null,
        thinkingEnabled: null,
        contextWindow: null,
        selectedAgent: null,
        showEffort: false,
        hasAnyControls: false,
      });
    }
  });

  it("offers the plan agent only where the caller includes it", () => {
    const saved = selections(["agent", "plan"]);
    const without = getSelectedTraits(CLAUDE, models, "opus", "none", saved, true, false);
    expect(without.agentDescriptor?.options.map((option) => option.id)).toEqual(["build"]);
    expect(without.selectedAgent).toBe("build");

    const included = getSelectedTraits(CLAUDE, models, "opus", "none", saved, true, true);
    expect(included.agentDescriptor?.options.map((option) => option.id)).toEqual([
      "build",
      "plan",
    ]);
    expect(included).toMatchObject({ selectedAgent: "plan", selectedAgentLabel: "Plan" });
  });

  it("hands the first select to an Ultrathink prompt only where the model takes that level from the prompt", () => {
    const read = (promptUltrathink: PromptUltrathink, allow = true, model = "opus") =>
      getSelectedTraits(CLAUDE, models, model, promptUltrathink, undefined, allow, undefined);

    expect(read("none")).toMatchObject({
      effort: "high",
      ultrathinkPromptControlled: false,
      ultrathinkInBodyText: false,
    });
    expect(read("prefix")).toMatchObject({
      effort: "ultrathink",
      ultrathinkPromptControlled: true,
      ultrathinkInBodyText: false,
    });
    expect(read("body")).toMatchObject({
      effort: "ultrathink",
      ultrathinkPromptControlled: true,
      ultrathinkInBodyText: true,
    });
    expect(read("body", false)).toMatchObject({
      effort: "high",
      ultrathinkPromptControlled: false,
      ultrathinkInBodyText: false,
    });
    expect(read("body", true, "haiku")).toMatchObject({
      effort: "low",
      ultrathinkPromptControlled: false,
      ultrathinkInBodyText: false,
    });
  });

  it("keeps the saved options of a model that an agent reading its models at run time no longer lists", () => {
    const selected = getTraitsSectionVisibility({
      provider: CODEX,
      models: codexModels,
      model: "gone",
      modelOptions: selections(["reasoningEffort", "xhigh"], ["fastMode", true]),
    });

    expect(selected.modelIsUnavailable).toBe(true);
    expect(selected.descriptors).toEqual([
      {
        id: "reasoningEffort",
        label: "Reasoning effort",
        type: "select",
        options: [{ id: "xhigh", label: "xhigh" }],
        currentValue: "xhigh",
      },
      { id: "fastMode", label: "Fast Mode", type: "boolean", currentValue: true },
    ]);
    expect(selected).toMatchObject({
      effort: "xhigh",
      showEffort: true,
      showFastMode: true,
      hasAnyControls: true,
    });
  });

  it("has nothing to show for a missing model with no saved options", () => {
    const selected = getTraitsSectionVisibility({
      provider: CODEX,
      models: codexModels,
      model: "gone",
    });
    expect(selected).toMatchObject({ modelIsUnavailable: true, hasAnyControls: false });
    expect(selected.descriptors).toEqual([]);
  });

  it("drops a missing model's saved plan agent unless the caller includes it", () => {
    const saved = selections(["agent", "plan"], ["effort", "high"]);
    const ids = (includePlanAgent: boolean) =>
      getSelectedTraits(CODEX, codexModels, "gone", "none", saved, true, includePlanAgent)
        .descriptors.map((descriptor) => descriptor.id);

    expect(ids(false)).toEqual(["effort"]);
    expect(ids(true)).toEqual(["agent", "effort"]);
    expect(
      getSelectedTraits(
        CODEX,
        codexModels,
        "gone",
        "none",
        selections(["agent", "build"]),
        true,
        false,
      ).selectedAgent,
    ).toBe("build");
  });

  it("reads a model missing from a fixed catalog as one with no options, not as unavailable", () => {
    const selected = getTraitsSectionVisibility(
      opus({ model: "gone", modelOptions: selections(["effort", "high"]) }),
    );
    expect(selected).toMatchObject({ modelIsUnavailable: false, hasAnyControls: false });
    expect(selected.descriptors).toEqual([]);
  });

  it("never reads the marker for an agent's own default model as unavailable", () => {
    for (const [provider, model] of [
      ["acpRegistry", "default"],
      ["antigravity", "antigravity-default"],
      ["antigravity", "gone"],
    ] as const) {
      expect(
        getTraitsSectionVisibility({
          provider: ProviderDriverKind.make(provider),
          models: [],
          model,
          modelOptions: selections(["effort", "high"]),
        }).modelIsUnavailable,
      ).toBe(false);
    }
    expect(
      getTraitsSectionVisibility({
        provider: ProviderDriverKind.make("acpRegistry"),
        models: [],
        model: "gone",
      }).modelIsUnavailable,
    ).toBe(true);
  });
});

describe("getTraitsSelection", () => {
  it("a picked level writes every control's value with that one replaced", () => {
    const traits = getTraitsSelection(opus());
    const write = traits.changeSelect(selectOf(traits, "effort"), "low");

    expect(write?.modelOptions).toEqual(
      selections(["effort", "low"], ["thinking", true], ["contextWindow", "200k"], ["agent", "build"]),
    );
    expect(write?.editPrompt("Fix the build")).toBe("Fix the build");
    expect(traits.changeSelect(selectOf(traits, "contextWindow"), "1m")?.modelOptions).toEqual(
      selections(["effort", "high"], ["thinking", true], ["contextWindow", "1m"], ["agent", "build"]),
    );
  });

  it("a flipped switch writes every control's value with that one replaced", () => {
    const traits = getTraitsSelection(opus());

    expect(traits.changeBoolean("fastMode", true)).toEqual(
      selections(
        ["effort", "high"],
        ["thinking", true],
        ["fastMode", true],
        ["contextWindow", "200k"],
        ["agent", "build"],
      ),
    );
    expect(traits.changeBoolean("thinking", false)).toEqual(
      selections(["effort", "high"], ["thinking", false], ["contextWindow", "200k"], ["agent", "build"]),
    );
  });

  it("does not apply a pick of a level that only the prompt can ask for, or of nothing", () => {
    const traits = getTraitsSelection(opus());
    expect(traits.changeSelect(selectOf(traits, "effort"), "ultrathink")).toBeNull();
    expect(traits.changeSelect(selectOf(traits, "effort"), "")).toBeNull();
  });

  it("shows Ultrathink on the first select while the prompt asks for it, and a pick there takes the typed prefix away", () => {
    const traits = getTraitsSelection(opus({ promptUltrathink: "prefix" }));
    const effort = selectOf(traits, "effort");
    const contextWindow = selectOf(traits, "contextWindow");

    expect(traits.selectValue(effort)).toBe("ultrathink");
    expect(traits.selectValue(contextWindow)).toBe("200k");

    const write = traits.changeSelect(effort, "max");
    expect(write?.modelOptions).toEqual(
      selections(["effort", "max"], ["thinking", true], ["contextWindow", "200k"], ["agent", "build"]),
    );
    expect(write?.editPrompt("Ultrathink: fix the build")).toBe("fix the build");
    expect(write?.editPrompt("ultrathink:fix the build")).toBe("fix the build");
    expect(write?.editPrompt("Fix the build")).toBe("Fix the build");

    // Another select leaves the prompt as typed.
    expect(traits.changeSelect(contextWindow, "1m")?.editPrompt("Ultrathink: fix")).toBe(
      "Ultrathink: fix",
    );
  });

  it("locks the first select while the prompt's own text says ultrathink, and no other control", () => {
    const traits = getTraitsSelection(opus({ promptUltrathink: "body" }));

    expect(traits.ultrathinkInBodyText).toBe(true);
    expect(traits.changeSelect(selectOf(traits, "effort"), "low")).toBeNull();
    expect(traits.changeSelect(selectOf(traits, "contextWindow"), "1m")).not.toBeNull();
    expect(traits.changeBoolean("fastMode", true)).toContainEqual({ id: "fastMode", value: true });
  });

  it("shows what the running session reports for an option until the person sets it", () => {
    const reportedModelSelection = {
      instanceId: CLAUDE_INSTANCE,
      model: "opus",
      options: selections(["effort", "max"]),
    };
    const reported = getTraitsSelection(
      opus({ instanceId: CLAUDE_INSTANCE, reportedModelSelection }),
    );
    expect(reported.selectValue(selectOf(reported, "effort"))).toBe("max");
    expect(reported.currentLabel(selectOf(reported, "effort"))).toBe("Max");

    const picked = getTraitsSelection(
      opus({
        instanceId: CLAUDE_INSTANCE,
        reportedModelSelection,
        modelOptions: selections(["effort", "low"]),
      }),
    );
    expect(picked.selectValue(selectOf(picked, "effort"))).toBe("low");
    expect(picked.currentLabel(selectOf(picked, "effort"))).toBe("Low");

    // A report for another model, or with no instance to compare, is not this model's.
    const other = getTraitsSelection(
      opus({
        instanceId: CLAUDE_INSTANCE,
        reportedModelSelection: { ...reportedModelSelection, model: "haiku" },
      }),
    );
    expect(other.selectValue(selectOf(other, "effort"))).toBe("high");
    const unplaced = getTraitsSelection(opus({ reportedModelSelection }));
    expect(unplaced.selectValue(selectOf(unplaced, "effort"))).toBe("high");
  });

  it("a change to a missing model's saved option keeps its other saved options", () => {
    const traits = getTraitsSelection({
      provider: CODEX,
      models: codexModels,
      model: "gone",
      modelOptions: selections(["reasoningEffort", "xhigh"], ["fastMode", true]),
    });

    expect(traits.changeBoolean("fastMode", false)).toEqual(
      selections(["reasoningEffort", "xhigh"], ["fastMode", false]),
    );
  });
});

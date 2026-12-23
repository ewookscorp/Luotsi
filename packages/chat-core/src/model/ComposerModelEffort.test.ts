import {
  ProviderDriverKind,
  ProviderInstanceId,
  createModelCapabilities,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
  type ServerProviderModel,
} from "@appubot/protocol";
import { describe, expect, it } from "vitest";

import { columnControls, describeComposerEffort, splitSpeed } from "./ComposerModelEffort";
import {
  getTraitsSectionVisibility,
  getTraitsSelection,
  type TraitsSelectionInput,
} from "./TraitsPicker";

type SelectDescriptor = Extract<ProviderOptionDescriptor, { type: "select" }>;
type BooleanDescriptor = Extract<ProviderOptionDescriptor, { type: "boolean" }>;

const select = (
  id: string,
  options: ReadonlyArray<{ id: string; label: string; isDefault?: boolean }>,
  extra: Partial<SelectDescriptor> = {},
): SelectDescriptor => ({ id, label: id, type: "select", options, ...extra });
const toggle = (id: string, label: string, currentValue?: boolean): BooleanDescriptor => ({
  id,
  label,
  type: "boolean",
  ...(currentValue === undefined ? {} : { currentValue }),
});
const model = (
  slug: string,
  optionDescriptors: ReadonlyArray<ProviderOptionDescriptor>,
): ServerProviderModel => ({
  slug,
  name: slug,
  isCustom: false,
  capabilities: createModelCapabilities({ optionDescriptors }),
});

// Shaped like Devin over ACP: its session mode comes first, and its reasoning id is its own.
const models: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "fusion",
    name: "Fusion (Claude Opus 5.5 Medium + SWE-2 High)",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "mode",
          label: "Session Mode",
          type: "select",
          currentValue: "bypass",
          options: [
            { id: "code", label: "Code" },
            { id: "plan", label: "Plan" },
            { id: "bypass", label: "Bypass Permissions" },
          ],
        },
        {
          id: "thought_level",
          label: "Thinking",
          type: "select",
          role: "reasoning",
          currentValue: "medium",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium" },
            { id: "high", label: "High" },
          ],
        },
        {
          id: "speed",
          label: "Speed",
          type: "select",
          currentValue: "standard",
          options: [
            { id: "standard", label: "Standard" },
            { id: "fast", label: "Fast" },
          ],
        },
        { id: "auto_approve", label: "Auto-approve tools", type: "boolean", currentValue: false },
      ],
    }),
  },
];

const DEVIN = ProviderInstanceId.make("devin");

function traitsInput(
  modelOptions: ReadonlyArray<ProviderOptionSelection> = [],
): TraitsSelectionInput {
  return {
    provider: ProviderDriverKind.make("acpRegistry"),
    instanceId: DEVIN,
    models,
    model: "fusion",
    modelOptions,
  };
}

const EFFORT_LEVELS = [
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium", isDefault: true },
  { id: "high", label: "High" },
];

// A service tier is the speed of a model that has one.
const codexModels = [
  model("gpt", [
    select("reasoningEffort", EFFORT_LEVELS),
    select("serviceTier", [
      { id: "default", label: "Standard", isDefault: true },
      { id: "priority", label: "Fast" },
      { id: "ultra", label: "Ultrafast" },
    ]),
  ]),
];
function codexTraits(
  modelName: string,
  modelOptions: ReadonlyArray<ProviderOptionSelection> = [],
): TraitsSelectionInput {
  return { provider: ProviderDriverKind.make("codex"), models: codexModels, model: modelName, modelOptions };
}

const claudeModels = [
  model("opus", [
    select("effort", [...EFFORT_LEVELS, { id: "max", label: "Max" }, { id: "ultrathink", label: "Ultrathink" }], {
      promptInjectedValues: ["ultrathink"],
    }),
    toggle("fastMode", "Fast mode"),
    toggle("ultracode", "Ultracode"),
    select("contextWindow", [
      { id: "200k", label: "200k", isDefault: true },
      { id: "1m", label: "1M" },
    ]),
  ]),
  model("thinker", [toggle("thinking", "Thinking", true)]),
  model("moded", [select("mode", [{ id: "code", label: "Code", isDefault: true }, { id: "plan", label: "Plan" }])]),
  model("plain", []),
];
function claudeTraits(
  modelName: string,
  input: Partial<TraitsSelectionInput> = {},
): TraitsSelectionInput {
  return {
    provider: ProviderDriverKind.make("claudeAgent"),
    models: claudeModels,
    model: modelName,
    ...input,
  };
}

const NO_MARKS = { fast: false, ultrafast: false, ultracode: false, contextWindow: null };

describe("splitSpeed", () => {
  it("keeps the service tier, Fast mode and Ultracode out of the column", () => {
    const reasoningEffort = select("reasoningEffort", EFFORT_LEVELS);
    const serviceTier = select("serviceTier", [{ id: "default", label: "Standard" }]);
    const fastMode = toggle("fastMode", "Fast mode");
    const ultracode = toggle("ultracode", "Ultracode");
    const thinking = toggle("thinking", "Thinking");

    expect(splitSpeed([reasoningEffort, serviceTier], [fastMode, thinking, ultracode])).toEqual({
      speedSelect: serviceTier,
      fastToggle: fastMode,
      ultracodeToggle: ultracode,
      columnSelects: [reasoningEffort],
      columnToggles: [thinking],
    });
    expect(splitSpeed([reasoningEffort], [thinking])).toEqual({
      speedSelect: null,
      fastToggle: null,
      ultracodeToggle: null,
      columnSelects: [reasoningEffort],
      columnToggles: [thinking],
    });
  });
});

describe("columnControls", () => {
  it("heads the column with the reasoning control wherever the agent lists it, and rows the rest in order", () => {
    const visibility = getTraitsSectionVisibility(traitsInput());
    const { effort, others } = columnControls(
      visibility.selectDescriptors,
      visibility.booleanDescriptors,
    );

    expect(effort?.descriptor.id).toBe("thought_level");
    expect(others.map((control) => [control.kind, control.descriptor.id])).toEqual([
      ["select", "mode"],
      ["select", "speed"],
      ["boolean", "auto_approve"],
    ]);
  });

  it("takes a thinking switch as the reasoning control of a model that has no levels, and the levels where it has both", () => {
    const thinking = toggle("thinking", "Thinking", true);
    const effortSelect = select("effort", EFFORT_LEVELS);

    expect(columnControls([], [thinking])).toEqual({
      effort: { kind: "boolean", descriptor: thinking },
      others: [],
    });
    expect(columnControls([effortSelect], [thinking])).toEqual({
      effort: { kind: "select", descriptor: effortSelect },
      others: [{ kind: "boolean", descriptor: thinking }],
    });
  });

  it("has no reasoning control for a model whose options are all of another kind", () => {
    const mode = select("mode", [{ id: "code", label: "Code" }]);
    expect(columnControls([mode], [toggle("fastMode", "Fast mode")])).toEqual({
      effort: null,
      others: [{ kind: "select", descriptor: mode }],
    });
  });
});

describe("describeComposerEffort", () => {
  it("draws an agent's reasoning as bars and keeps its mode out of the levels", () => {
    expect(describeComposerEffort(traitsInput(), "bars")).toEqual({
      suffix: { word: null, glyph: { count: 3, filled: 2 }, ...NO_MARKS },
      detail: "Bypass Permissions · Medium · Standard · Auto-approve tools Off",
    });

    const visibility = getTraitsSectionVisibility(traitsInput());
    const { effort } = columnControls(visibility.selectDescriptors, visibility.booleanDescriptors);
    expect(effort?.descriptor.label).toBe("Thinking");
    expect(
      effort?.kind === "select" ? effort.descriptor.options.map((option) => option.label) : null,
    ).toEqual(["Low", "Medium", "High"]);
  });

  it("a switch row and a menu row each write their own option and leave the others as they were", () => {
    const traits = getTraitsSelection(traitsInput());
    const mode = traits.selectDescriptors.find((descriptor) => descriptor.id === "mode")!;
    expect(traits.currentLabel(mode)).toBe("Bypass Permissions");

    expect(traits.changeBoolean("auto_approve", true)).toEqual([
      { id: "mode", value: "bypass" },
      { id: "thought_level", value: "medium" },
      { id: "speed", value: "standard" },
      { id: "auto_approve", value: true },
    ]);

    const planned = traits.changeSelect(mode, "plan")?.modelOptions;
    expect(planned).toEqual([
      { id: "mode", value: "plan" },
      { id: "thought_level", value: "medium" },
      { id: "speed", value: "standard" },
      { id: "auto_approve", value: false },
    ]);
    const next = getTraitsSelection(traitsInput(planned));
    expect(next.currentLabel(next.selectDescriptors[0]!)).toBe("Plan");
  });

  it("names the level instead of drawing it when the setting asks for names", () => {
    expect(describeComposerEffort(traitsInput(), "label").suffix).toEqual({
      word: "Medium",
      glyph: null,
      ...NO_MARKS,
    });
  });

  it("fills the bars up to the picked level, and up to the level a running session reports until one is picked", () => {
    const filled = (traits: TraitsSelectionInput) =>
      describeComposerEffort(traits, "bars").suffix?.glyph?.filled;
    const reportedModelSelection = {
      instanceId: DEVIN,
      model: "fusion",
      options: [{ id: "thought_level", value: "high" }],
    };

    expect(filled(traitsInput([{ id: "thought_level", value: "low" }]))).toBe(1);
    expect(filled({ ...traitsInput(), reportedModelSelection })).toBe(3);
    expect(
      filled({ ...traitsInput([{ id: "thought_level", value: "low" }]), reportedModelSelection }),
    ).toBe(1);
  });

  it("keeps the name of a level above the bar scale whatever the setting", () => {
    const traits = claudeTraits("opus", { modelOptions: [{ id: "effort", value: "max" }] });
    for (const display of ["bars", "label"] as const) {
      expect(describeComposerEffort(traits, display).suffix).toEqual({
        word: "Max",
        glyph: null,
        fast: false,
        ultrafast: false,
        ultracode: false,
        contextWindow: "200k",
      });
    }
  });

  it("names Ultrathink while the prompt asks for it", () => {
    const described = describeComposerEffort(
      claudeTraits("opus", { promptUltrathink: "prefix" }),
      "bars",
    );
    expect(described.suffix).toMatchObject({ word: "Ultrathink", glyph: null });
    expect(described.detail).toBe("Ultrathink · 200k");
  });

  it("marks a fast service tier with the bolt, the fastest with the doubled one, and the standard tier with neither", () => {
    expect(describeComposerEffort(codexTraits("gpt"), "bars")).toEqual({
      suffix: { word: null, glyph: { count: 3, filled: 2 }, ...NO_MARKS },
      detail: "Medium",
    });
    expect(
      describeComposerEffort(codexTraits("gpt", [{ id: "serviceTier", value: "priority" }]), "bars"),
    ).toEqual({
      suffix: { word: null, glyph: { count: 3, filled: 2 }, ...NO_MARKS, fast: true },
      detail: "Medium Fast",
    });
    expect(
      describeComposerEffort(codexTraits("gpt", [{ id: "serviceTier", value: "ultra" }]), "bars"),
    ).toEqual({
      suffix: {
        word: null,
        glyph: { count: 3, filled: 2 },
        ...NO_MARKS,
        fast: true,
        ultrafast: true,
      },
      detail: "Medium Ultrafast",
    });
  });

  it("adds the bolt for Fast mode, the workflow mark for Ultracode, and the context window's label", () => {
    expect(
      describeComposerEffort(
        claudeTraits("opus", {
          modelOptions: [
            { id: "effort", value: "high" },
            { id: "fastMode", value: true },
            { id: "ultracode", value: true },
            { id: "contextWindow", value: "1m" },
          ],
        }),
        "bars",
      ),
    ).toEqual({
      suffix: {
        word: null,
        glyph: { count: 3, filled: 3 },
        fast: true,
        ultrafast: false,
        ultracode: true,
        contextWindow: "1M",
      },
      detail: "High Fast · Ultracode · 1M",
    });
  });

  it("says a thinking switch in words, through the app's translator", () => {
    expect(describeComposerEffort(claudeTraits("thinker"), "bars")).toEqual({
      suffix: { word: "Thinking On", glyph: null, ...NO_MARKS },
      detail: "Thinking On",
    });
    expect(
      describeComposerEffort(
        claudeTraits("thinker", { modelOptions: [{ id: "thinking", value: false }] }),
        "bars",
      ).suffix?.word,
    ).toBe("Thinking Off");

    const translated: Record<string, string> = {
      "{option} On": "{option} an",
      "{label} On": "{label} an",
    };
    expect(
      describeComposerEffort(claudeTraits("thinker"), "bars", (message) =>
        Object.prototype.hasOwnProperty.call(translated, message) ? translated[message]! : message,
      ),
    ).toEqual({
      suffix: { word: "Thinking an", glyph: null, ...NO_MARKS },
      detail: "Thinking an",
    });
  });

  it("adds nothing to the trigger for options it does not show, and still describes them", () => {
    expect(describeComposerEffort(claudeTraits("moded"), "label")).toEqual({
      suffix: null,
      detail: "Code",
    });
  });

  it("says nothing without traits, or for a model without controls", () => {
    expect(describeComposerEffort(null, "bars")).toEqual({ suffix: null, detail: null });
    expect(describeComposerEffort(claudeTraits("plain"), "bars")).toEqual({
      suffix: null,
      detail: null,
    });
  });

  it("shows a missing model's saved level by its stored name", () => {
    expect(
      describeComposerEffort(
        codexTraits("gone", [{ id: "reasoningEffort", value: "xhigh" }]),
        "bars",
      ),
    ).toEqual({
      suffix: { word: "xhigh", glyph: null, ...NO_MARKS },
      detail: "xhigh",
    });
  });
});

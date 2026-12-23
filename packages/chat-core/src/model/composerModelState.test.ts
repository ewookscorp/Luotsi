import {
  ProviderDriverKind,
  ProviderInstanceId,
  createModelSelection,
  type ModelSelection,
} from "@appubot/protocol";
import { describe, expect, it } from "vitest";

import {
  deriveEffectiveComposerModelState,
  draftModelSelectionApplies,
  isSameModel,
  type ComposerDraftModelState,
} from "./composerModelState";
import { DEFAULT_MODEL_PICKER_SETTINGS } from "./modelSelection";
import type { ServerProvider } from "./serverProvider";

const CODEX_INSTANCE = ProviderInstanceId.make("codex");
const CODEX_DRIVER = ProviderDriverKind.make("codex");

function selection(model: string, options: Record<string, string> = {}): ModelSelection {
  return createModelSelection(
    CODEX_INSTANCE,
    model,
    Object.entries(options).map(([id, value]) => ({ id, value })),
  );
}

/** A draft as the composer keeps it after a pick: seeded by the app, or made by the person. */
function draftOf(pick: ModelSelection, explicit = false): ComposerDraftModelState {
  return {
    modelSelectionByProvider: { [pick.instanceId]: pick },
    activeProvider: pick.instanceId,
    ...(explicit ? { modelSelectionExplicit: true } : {}),
  };
}

describe("draftModelSelectionApplies", () => {
  it("lets any draft pick stand before the chat starts, and only the person's own after", () => {
    expect(draftModelSelectionApplies(null, false)).toBe(true);
    expect(draftModelSelectionApplies({}, false)).toBe(true);
    expect(draftModelSelectionApplies({}, true)).toBe(false);
    expect(draftModelSelectionApplies({ modelSelectionExplicit: false }, true)).toBe(false);
    expect(draftModelSelectionApplies({ modelSelectionExplicit: true }, true)).toBe(true);
    expect(draftModelSelectionApplies(undefined, true)).toBe(false);
  });
});

describe("seeded draft model on a started thread", () => {
  const providers: ReadonlyArray<ServerProvider> = [
    {
      instanceId: CODEX_INSTANCE,
      driver: CODEX_DRIVER,
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      models: ["gpt-5.4", "gpt-5.3-codex"].map((slug) => ({
        slug,
        name: slug,
        isCustom: false,
        capabilities: {},
      })),
    },
  ];
  const threadSelection = selection("gpt-5.3-codex", { reasoningEffort: "low" });
  const effective = (
    draft: ComposerDraftModelState | null,
    threadStarted: boolean,
    baseSelection = threadSelection,
  ) => {
    const state = deriveEffectiveComposerModelState({
      draft,
      threadStarted,
      providers,
      selectedProvider: CODEX_DRIVER,
      selectedInstanceId: CODEX_INSTANCE,
      threadModelSelection: baseSelection,
      projectModelSelection: null,
      settings: DEFAULT_MODEL_PICKER_SETTINGS,
    });
    return {
      model: state.selectedModel,
      options: state.modelOptions?.[CODEX_INSTANCE] ?? [],
    };
  };

  it("applies the seed only until the thread starts, then only an explicit pick wins", () => {
    const seed = draftOf(selection("gpt-5.4", { reasoningEffort: "high" }));

    expect(effective(seed, false)).toEqual({
      model: "gpt-5.4",
      options: [{ id: "reasoningEffort", value: "high" }],
    });
    expect(effective(seed, true)).toEqual({
      model: "gpt-5.3-codex",
      options: [{ id: "reasoningEffort", value: "low" }],
    });

    const picked = draftOf(selection("gpt-5.4", { reasoningEffort: "high" }), true);
    expect(effective(picked, true)).toEqual({
      model: "gpt-5.4",
      options: [{ id: "reasoningEffort", value: "high" }],
    });
  });

  it.each([false, true])(
    "an explicit optionless pick overrides base traits when threadStarted=%s",
    (threadStarted) => {
      expect(effective(draftOf(selection("gpt-5.4"), true), threadStarted)).toEqual({
        model: "gpt-5.4",
        options: [],
      });
    },
  );

  it("restores saved traits when the base model uses an alias", () => {
    expect(
      effective(
        draftOf(selection("gpt-5.4"), true),
        true,
        selection("5.4", { reasoningEffort: "low" }),
      ),
    ).toEqual({ model: "gpt-5.4", options: [{ id: "reasoningEffort", value: "low" }] });
  });

  it("shows the chat's own model and options when there is no draft", () => {
    expect(effective(null, true)).toEqual({
      model: "gpt-5.3-codex",
      options: [{ id: "reasoningEffort", value: "low" }],
    });
  });

  it("reads two ids of one model as the same model, and a model the person added only by its exact id", () => {
    const input = {
      providers,
      selectedProvider: CODEX_DRIVER,
      settings: DEFAULT_MODEL_PICKER_SETTINGS,
    };
    const of = (model: string | undefined) => ({ instanceId: CODEX_INSTANCE, model });

    expect(isSameModel(input, of("5.4"), of("gpt-5.4"))).toBe(true);
    expect(isSameModel(input, of("gpt-5.4"), of("gpt-5.3-codex"))).toBe(false);
    expect(isSameModel(input, of(undefined), of(undefined))).toBe(true);

    // An added model named like an alias is itself, not the model the alias stands for.
    const withCustom = {
      ...input,
      settings: {
        ...DEFAULT_MODEL_PICKER_SETTINGS,
        providerInstances: { [CODEX_INSTANCE]: { config: { customModels: ["5.4"] } } },
      },
    };
    expect(isSameModel(withCustom, of("5.4"), of("gpt-5.4"))).toBe(false);
  });
});

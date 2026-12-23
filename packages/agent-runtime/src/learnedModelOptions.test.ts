import { ProviderInstanceId, type ProviderOptionDescriptor, type ServerProviderModel } from "@appubot/protocol";
import { describe, expect, it } from "vitest";

import { normalizeAcpRegistryLiveConfiguration, type AcpRegistryLiveConfiguration } from "./acpProbe";
import { applyAcpRegistryLiveConfiguration, buildCheckedAcpRegistrySnapshot, type AcpRegistryProvider } from "./acpRegistryModels";
import {
  acpRegistryCurrentModelOptions,
  acpRegistryLearnedModelOptionsBinding,
  acpRegistryModelsToDiscover,
  makeAcpRegistryLearnedModelOptionsStore,
  withAcpRegistryLearnedModelOptions,
  type AcpRegistryLearnedModelOptionsStore,
} from "./learnedModelOptions";

const instanceId = ProviderInstanceId.make("acpRegistry_test");
const binding = acpRegistryLearnedModelOptionsBinding({ command: "agent", args: ["acp"], registry: { id: "test-agent" } });

/** One file's worth of storage, as a host keeps it between runs. */
function disk(initial?: string) {
  const file = { json: initial, saves: 0 };
  return {
    file,
    persistence: {
      load: () => file.json,
      save: (json: string) => {
        file.json = json;
        file.saves += 1;
      },
    },
  };
}

const effort = (levels: ReadonlyArray<string>): ProviderOptionDescriptor => ({
  id: "effort",
  label: "Effort",
  type: "select",
  options: levels.map((id) => ({ id, label: id })),
  currentValue: levels[0]!,
  role: "reasoning",
});

// A session's report: the model select plus the current model's own effort levels.
const liveSession = (models: ReadonlyArray<string>, model: string, levels: ReadonlyArray<string>) =>
  normalizeAcpRegistryLiveConfiguration([
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: model,
      options: models.map((value) => ({ value, name: value })),
    },
    {
      id: "effort",
      name: "Effort",
      category: "thought_level",
      type: "select",
      currentValue: levels[0]!,
      options: levels.map((value) => ({ value, name: value })),
    },
  ]);

const probed = (models: ReadonlyArray<string>, currentModelId: string | null = models[0] ?? null) =>
  buildCheckedAcpRegistrySnapshot({
    instanceId,
    settings: {},
    version: "1.0.0",
    probe: {
      probe: {
        instanceId,
        ready: true,
        icon: null,
        authMethods: [],
        models: models.map((id) => ({ id, name: id, description: null })),
        currentModelId,
        configOptions: [],
        sessionManagement: { canList: false, canLoad: false, canResume: false, canLogout: false, canDelete: false, canConfigureProviders: false },
      },
      slashCommands: [],
      skills: [],
    },
  });

/** A live session's report applied to an agent's snapshot, the options it names learned on the way. */
function applyLiveConfiguration(store: AcpRegistryLearnedModelOptionsStore, provider: AcpRegistryProvider, configuration: AcpRegistryLiveConfiguration) {
  const reported = acpRegistryCurrentModelOptions(configuration);
  if (reported !== undefined) store.learn(reported.modelId, reported.options, "live");
  return withAcpRegistryLearnedModelOptions(applyAcpRegistryLiveConfiguration(provider, configuration, []), store.get());
}

const effortLevels = (snapshot: { readonly models: ReadonlyArray<ServerProviderModel> }) =>
  snapshot.models
    .map((model) => {
      const option = model.capabilities?.optionDescriptors?.find((candidate) => candidate.id === "effort");
      const levels = option?.type === "select" ? option.options.map((choice) => choice.id) : [];
      return `${model.slug}:${levels.join("+")}`;
    })
    .join();

describe("AcpRegistryLearnedModelOptionsStore", () => {
  it("keeps options learned for each model across a refresh", () => {
    const store = makeAcpRegistryLearnedModelOptionsStore({ binding });
    store.setVersion("1.0.0");
    const session = (currentModelId: string) =>
      normalizeAcpRegistryLiveConfiguration(
        [
          {
            id: "effort",
            name: "Effort",
            category: "thought_level",
            type: "select",
            currentValue: "high",
            options: [
              { value: "low", name: "Low" },
              { value: "high", name: "High" },
            ],
          },
        ],
        undefined,
        {
          currentModelId,
          availableModels: [
            { modelId: "model-a", name: "model-a" },
            { modelId: "model-b", name: "model-b" },
          ],
        },
      );
    const effortBySlug = (snapshot: { readonly models: ReadonlyArray<ServerProviderModel> }) =>
      snapshot.models
        .map(
          (model) =>
            `${model.slug}:${(model.capabilities?.optionDescriptors ?? []).map((option) => option.id).join("+")}`,
        )
        .join();

    const refreshed = () => withAcpRegistryLearnedModelOptions(probed(["model-a", "model-b"]), store.get());
    expect(effortBySlug(refreshed())).toBe("model-a:,model-b:");
    const onB = applyLiveConfiguration(store, refreshed(), session("model-b"));
    const onA = applyLiveConfiguration(store, onB, session("model-a"));
    expect(effortBySlug(onA)).toBe("model-a:effort,model-b:effort");

    // a refresh rebuilds the snapshot from the probe; the session's own model takes its options from the session
    expect(effortBySlug(refreshed())).toBe("model-a:,model-b:effort");
    expect(effortBySlug(applyLiveConfiguration(store, refreshed(), session("model-a")))).toBe(
      "model-a:effort,model-b:effort",
    );
  });

  it("keeps discovered reasoning levels across restarts until the agent updates", () => {
    const { file, persistence } = disk();
    const models = ["default", "other"];
    const run = (version: string) => {
      const store = makeAcpRegistryLearnedModelOptionsStore({ binding, persistence });
      store.setVersion(version);
      return store;
    };
    // discovery fills what nothing has reported yet
    const first = run("1.0.0");
    first.learn("default", [effort(["medium", "high"])], "discovered");
    first.learn("other", [effort(["low", "high"])], "discovered");
    expect([...first.get().keys()]).toEqual(["default", "other"]);

    // Reused after a restart; a live session then replaces the stored levels.
    const second = run("1.0.0");
    expect(effortLevels(withAcpRegistryLearnedModelOptions(probed(models, null), second.get()))).toBe(
      "default:medium+high,other:low+high",
    );
    second.learn("other", [effort(["mid"])], "discovered");
    expect(second.get().get("other")).toEqual([effort(["low", "high"])]);
    const onOther = applyLiveConfiguration(second, probed(models), liveSession(models, "other", ["xhigh"]));
    expect(effortLevels(applyLiveConfiguration(second, onOther, liveSession(models, "default", ["high"])))).toBe(
      "default:high,other:xhigh",
    );

    const third = run("1.0.0");
    expect(third.get().get("other")).toEqual([effort(["xhigh"])]);

    // An agent update makes every stored level stale.
    const updated = run("2.0.0");
    expect(updated.get().size).toBe(0);
    expect(JSON.parse(file.json!)).toEqual({ binding, version: "2.0.0", models: {} });
  });

  it("counts what it learned before the version was known as this version's", () => {
    const { file, persistence } = disk();
    const stored = makeAcpRegistryLearnedModelOptionsStore({ binding, persistence });
    stored.setVersion("1.0.0");
    stored.learn("old", [effort(["low"])], "live");

    const store = makeAcpRegistryLearnedModelOptionsStore({ binding, persistence });
    // nothing is trusted until the version is known
    expect(store.get().size).toBe(0);
    store.learn("new", [effort(["high"])], "live");
    store.setVersion(null);
    expect([...store.get().keys()]).toEqual(["new"]);
    store.setVersion("1.0.0");
    expect([...store.get().keys()]).toEqual(["old", "new"]);
    expect(JSON.parse(file.json!).version).toBe("1.0.0");
  });

  it("saves only when something changed", () => {
    const { file, persistence } = disk();
    const store = makeAcpRegistryLearnedModelOptionsStore({ binding, persistence });
    store.setVersion("1.0.0");
    expect(file.saves).toBe(1);
    store.setVersion("1.0.0");
    store.learn("a", [effort(["low"])], "live");
    expect(file.saves).toBe(2);
    // the same report again, with its keys in another order
    store.learn("a", [{ role: "reasoning", currentValue: "low", options: [{ label: "low", id: "low" }], type: "select", label: "Effort", id: "effort" }], "live");
    store.learn("a", [effort(["high"])], "discovered");
    expect(file.saves).toBe(2);
    store.learn("a", [effort(["high"])], "live");
    expect(file.saves).toBe(3);
    store.clear();
    expect(store.get().size).toBe(0);
    expect(JSON.parse(file.json!)).toEqual({ binding, version: "1.0.0", models: {} });
  });

  it("ignores options stored for another way of launching the agent, and a file it cannot read", () => {
    const other = disk();
    const elsewhere = makeAcpRegistryLearnedModelOptionsStore({
      binding: acpRegistryLearnedModelOptionsBinding({ command: "other-agent" }),
      persistence: other.persistence,
    });
    elsewhere.setVersion("1.0.0");
    elsewhere.learn("a", [effort(["low"])], "live");
    const store = makeAcpRegistryLearnedModelOptionsStore({ binding, persistence: other.persistence });
    store.setVersion("1.0.0");
    expect(store.get().size).toBe(0);

    for (const json of ["not json", JSON.stringify({ binding, version: "1.0.0", models: { a: [{ id: "" }] } })]) {
      const broken = makeAcpRegistryLearnedModelOptionsStore({ binding, persistence: disk(json).persistence });
      broken.setVersion("1.0.0");
      expect(broken.get().size).toBe(0);
    }
    const unreadable = makeAcpRegistryLearnedModelOptionsStore({
      binding,
      persistence: { load: () => { throw new Error("EACCES"); }, save: () => { throw new Error("EACCES"); } },
    });
    unreadable.setVersion("1.0.0");
    unreadable.learn("a", [effort(["low"])], "live");
    expect([...unreadable.get().keys()]).toEqual(["a"]);
  });
});

describe("acpRegistryCurrentModelOptions", () => {
  it("names the options that belong to the session's current model", () => {
    const configuration = normalizeAcpRegistryLiveConfiguration([
      { id: "model", name: "Model", category: "model", type: "select", currentValue: "b", options: [{ value: "a", name: "A" }, { value: "b", name: "B" }] },
      { id: "effort", name: "Effort", category: "thought_level", type: "select", currentValue: "high", options: [{ value: "high", name: "High" }] },
      { id: "theme", name: "Theme", type: "select", currentValue: "dark", options: [{ value: "dark", name: "Dark" }] },
    ]);
    expect(acpRegistryCurrentModelOptions(configuration)).toEqual({
      modelId: "b",
      options: [{ id: "effort", label: "Effort", type: "select", options: [{ id: "high", label: "High" }], currentValue: "high", role: "reasoning" }],
    });
  });

  it("takes a model select with no other option as a model without options, and an empty report as nothing", () => {
    expect(
      acpRegistryCurrentModelOptions(
        normalizeAcpRegistryLiveConfiguration([
          { id: "model", name: "Model", category: "model", type: "select", currentValue: "a", options: [{ value: "a", name: "A" }] },
        ]),
      ),
    ).toEqual({ modelId: "a", options: [] });
    expect(
      acpRegistryCurrentModelOptions(
        normalizeAcpRegistryLiveConfiguration([], undefined, { currentModelId: "a", availableModels: [{ modelId: "a", name: "A" }] }),
      ),
    ).toBeUndefined();
    expect(acpRegistryCurrentModelOptions(normalizeAcpRegistryLiveConfiguration([]))).toBeUndefined();
  });
});

const model = (slug: string, extra: Partial<ServerProviderModel> = {}): ServerProviderModel => ({
  slug,
  name: slug,
  isCustom: false,
  capabilities: { optionDescriptors: [] },
  ...extra,
});

describe("withAcpRegistryLearnedModelOptions", () => {
  it("adds learned options to models that lack them, leaving the session's own and custom ones", () => {
    const theme: ProviderOptionDescriptor = { id: "theme", label: "Theme", type: "boolean" };
    const provider = {
      models: [
        model("current", { isDefault: true }),
        model("other", { capabilities: { optionDescriptors: [theme] } }),
        model("advertises", { capabilities: { optionDescriptors: [effort(["own"])] } }),
        model("custom", { isCustom: true }),
        model("unknown"),
      ],
    };
    const learned = new Map([
      ["current", [effort(["a"])]],
      ["other", [effort(["b"])]],
      ["advertises", [effort(["c"])]],
      ["custom", [effort(["d"])]],
    ]);
    const next = withAcpRegistryLearnedModelOptions(provider, learned);
    expect(next.models.map((entry) => entry.capabilities?.optionDescriptors)).toEqual([
      [],
      [theme, effort(["b"])],
      // Levels the model advertises itself keep their place.
      [effort(["own"])],
      [],
      [],
    ]);
    expect(withAcpRegistryLearnedModelOptions(provider, new Map())).toBe(provider);
    expect(withAcpRegistryLearnedModelOptions(provider, new Map([["advertises", [effort(["c"])]]]))).toBe(provider);
  });
});

describe("acpRegistryModelsToDiscover", () => {
  const provider = {
    instanceId,
    models: [
      model("default", { isDefault: true }),
      model("a"),
      model("b"),
      model("c"),
      model("d"),
      model("hidden"),
      model("learned"),
      model("advertises", { capabilities: { optionDescriptors: [effort(["high"])] } }),
      model("custom", { isCustom: true }),
    ],
  };
  const learned = new Map([["learned", [effort(["low"])]]]);

  it("opens the visible models nothing has reported yet, in the agent's order", () => {
    expect(acpRegistryModelsToDiscover({ provider, settings: {}, learned })).toEqual(["a", "b", "c", "d", "hidden"]);
  });

  it("puts favorites first, then the user's model order, and skips hidden models", () => {
    expect(
      acpRegistryModelsToDiscover({
        provider,
        settings: {
          favorites: [
            { provider: ProviderInstanceId.make("another"), model: "a" },
            { provider: instanceId, model: "d" },
            { provider: instanceId, model: "learned" },
          ],
          providerModelPreferences: { [instanceId]: { hiddenModels: ["hidden"], modelOrder: ["c", "b"] } },
        },
        learned,
      }),
    ).toEqual(["d", "c", "b", "a"]);
  });
});

import { ProviderInstanceId } from "@appubot/protocol";
import { describe, expect, it } from "vitest";

import {
  providerModelKey,
  sortModelsForProviderInstance,
  sortProviderModelItems,
} from "./modelOrdering";

const slugs = (items: ReadonlyArray<{ slug: string }>) => items.map((item) => item.slug);

describe("sortModelsForProviderInstance", () => {
  const models = [{ slug: "a" }, { slug: "b" }, { slug: "c" }, { slug: "d" }];

  it("puts the saved order first and keeps the catalog order for models it does not name", () => {
    expect(slugs(sortModelsForProviderInstance(models, { modelOrder: ["c", "a"] }))).toEqual([
      "c",
      "a",
      "b",
      "d",
    ]);
    expect(slugs(sortModelsForProviderInstance(models))).toEqual(["a", "b", "c", "d"]);
  });

  it("groups favorites first only when asked, each group in the saved then catalog order", () => {
    const options = { modelOrder: ["d"], favoriteModels: ["c", "b"] };
    expect(slugs(sortModelsForProviderInstance(models, options))).toEqual(["d", "a", "b", "c"]);
    expect(
      slugs(sortModelsForProviderInstance(models, { ...options, groupFavorites: true })),
    ).toEqual(["b", "c", "d", "a"]);
    expect(
      slugs(
        sortModelsForProviderInstance(models, {
          favoriteModels: new Set(["d"]),
          groupFavorites: true,
        }),
      ),
    ).toEqual(["d", "a", "b", "c"]);
  });

  it("returns a new list and leaves the given one as it was", () => {
    const sorted = sortModelsForProviderInstance(models, { modelOrder: ["d"] });
    expect(sorted).not.toBe(models);
    expect(slugs(models)).toEqual(["a", "b", "c", "d"]);
  });
});

describe("sortProviderModelItems", () => {
  const claude = ProviderInstanceId.make("claude-code");
  const codex = ProviderInstanceId.make("codex");
  const items = [
    { instanceId: codex, slug: "gpt" },
    { instanceId: claude, slug: "opus" },
    { instanceId: codex, slug: "mini" },
    { instanceId: claude, slug: "haiku" },
  ];
  const keys = (sorted: typeof items) =>
    sorted.map((item) => providerModelKey(item.instanceId, item.slug));

  it("orders by the given instance order, then by where each item stood", () => {
    expect(keys(sortProviderModelItems(items, { instanceOrder: [claude, codex] }))).toEqual([
      "claude-code:opus",
      "claude-code:haiku",
      "codex:gpt",
      "codex:mini",
    ]);
    expect(keys(sortProviderModelItems(items, { instanceOrder: [claude] }))).toEqual([
      "claude-code:opus",
      "claude-code:haiku",
      "codex:gpt",
      "codex:mini",
    ]);
    expect(keys(sortProviderModelItems(items))).toEqual(keys(items));
  });

  it("groups favorites ahead of the rest across instances when asked", () => {
    expect(
      keys(
        sortProviderModelItems(items, {
          favoriteModelKeys: [providerModelKey(claude, "haiku"), providerModelKey(codex, "mini")],
          groupFavorites: true,
        }),
      ),
    ).toEqual(["codex:mini", "claude-code:haiku", "codex:gpt", "claude-code:opus"]);
  });
});

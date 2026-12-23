import { ProviderDriverKind } from "@appubot/protocol";
import { describe, expect, it } from "vitest";

import { getDisplayModelName, getTriggerDisplayModelName } from "./providerIconUtils";

describe("getDisplayModelName", () => {
  it("drops a leading backend name the row already shows", () => {
    expect(
      getDisplayModelName({ slug: "or/kimi", name: "OpenRouter: Kimi K3", subProvider: "OpenRouter" }),
    ).toBe("Kimi K3");
    expect(
      getDisplayModelName({ slug: "kimi", name: "moonshot / Kimi K3", subProvider: "Moonshot" }),
    ).toBe("Kimi K3");
    expect(getDisplayModelName({ slug: "kimi", name: "Moonshot", subProvider: "Moonshot" })).toBe(
      "Moonshot",
    );
    expect(getDisplayModelName({ slug: "kimi", name: "Kimi K3" })).toBe("Kimi K3");
  });

  it("uses the short name only when asked", () => {
    const model = { slug: "claude-opus-5-5", name: "Claude Opus 5.5", shortName: "Opus 5.5" };
    expect(getDisplayModelName(model)).toBe("Claude Opus 5.5");
    expect(getDisplayModelName(model, { preferShortName: true })).toBe("Opus 5.5");
  });
});

describe("getTriggerDisplayModelName", () => {
  const model = (name: string) => ({ slug: name.toLowerCase().replace(/\s+/g, "-"), name });

  it("drops a model family's name under the agent that is its home", () => {
    expect(
      getTriggerDisplayModelName(model("Claude Opus 5.5"), ProviderDriverKind.make("claudeAgent")),
    ).toBe("Opus 5.5");
    expect(getTriggerDisplayModelName(model("Grok 4 Fast"), ProviderDriverKind.make("grok"))).toBe(
      "4 Fast",
    );
  });

  it("keeps a family's name where only a variant word would be left, and off its home agent", () => {
    expect(getTriggerDisplayModelName(model("GPT-5.5"), ProviderDriverKind.make("codex"))).toBe(
      "GPT-5.5",
    );
    expect(
      getTriggerDisplayModelName(model("Grok 4 Fast"), ProviderDriverKind.make("cursor")),
    ).toBe("Grok 4 Fast");
    expect(getTriggerDisplayModelName(model("Grok 4 Fast"), null)).toBe("Grok 4 Fast");
  });

  it("prefers the catalog's own short name", () => {
    expect(
      getTriggerDisplayModelName(
        { ...model("Claude Opus 5.5"), shortName: "Opus" },
        ProviderDriverKind.make("opencode"),
      ),
    ).toBe("Opus");
  });
});

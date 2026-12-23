import { describe, expect, it } from "vitest";

import { fillMessage, identityMessage } from "./messages";

describe("fillMessage", () => {
  it("fills named placeholders and leaves unknown ones as written", () => {
    expect(fillMessage("{label}: Limited. {message}", { label: "Codex", message: "Slow" })).toBe(
      "Codex: Limited. Slow",
    );
    expect(fillMessage("{label} {missing}", { label: "Codex" })).toBe("Codex {missing}");
    expect(fillMessage("{count} models", { count: 3 })).toBe("3 models");
  });

  it("does not read placeholders named like Object.prototype members", () => {
    expect(fillMessage("{constructor}", {})).toBe("{constructor}");
  });
});

describe("identityMessage", () => {
  it("shows the English string when no translator is given", () => {
    expect(identityMessage("No models found")).toBe("No models found");
  });
});

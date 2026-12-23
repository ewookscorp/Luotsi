import { ProviderDriverKind, ProviderInstanceId } from "@appubot/protocol";
import { describe, expect, it } from "vitest";

import { resolveComposerProviderSelection } from "./composerProviderSelection";
import { deriveProviderInstanceEntries } from "./providerInstances";
import type { ServerProvider } from "./serverProvider";

describe("resolveComposerProviderSelection", () => {
  const catalogModels: ServerProvider["models"] = [
    { slug: "gemini-pro", name: "Gemini Pro", isCustom: false, capabilities: null },
  ];

  function entry(driver: string, instanceId = driver, overrides: Partial<ServerProvider> = {}) {
    return deriveProviderInstanceEntries([
      {
        driver: ProviderDriverKind.make(driver),
        instanceId: ProviderInstanceId.make(instanceId),
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        version: null,
        models: [],
        ...overrides,
      },
    ])[0]!;
  }

  it.each([
    ["claudeAgent", "claude_work"],
    ["codex", "codex_work"],
    ["ollama", "local_models"],
  ])("keeps imported %s history selectable through its custom instance", (driver, instanceId) => {
    const importedEntry = entry(driver, instanceId);
    const entries = [entry(driver === "codex" ? "claudeAgent" : "codex"), importedEntry];

    expect(
      resolveComposerProviderSelection({
        entries,
        candidateInstanceIds: [importedEntry.instanceId],
        lockedProvider: importedEntry.driverKind,
        lockedInstanceId: importedEntry.instanceId,
      }).selectedProviderEntry?.instanceId,
    ).toBe(importedEntry.instanceId);
  });

  it.each(["missing", "disabled"] as const)(
    "does not move imported history to another driver when its instance is %s",
    (state) => {
      const imported = entry("claudeAgent", "claude_work", { enabled: false });
      const other = entry("codex");
      const entries = state === "missing" ? [other] : [other, imported];

      expect(
        resolveComposerProviderSelection({
          entries,
          candidateInstanceIds: [other.instanceId, imported.instanceId],
          lockedProvider: imported.driverKind,
          lockedInstanceId: imported.instanceId,
        }).selectedProviderEntry,
      ).toBeUndefined();
    },
  );

  it("keeps a signed-out selection instead of silently switching providers", () => {
    const signedOutEntry = entry("antigravity", "google_work", {
      status: "error",
      auth: { status: "unauthenticated" },
      models: catalogModels,
    });
    const selection = resolveComposerProviderSelection({
      entries: [entry("codex"), signedOutEntry],
      candidateInstanceIds: [signedOutEntry.instanceId],
      lockedProvider: null,
      lockedInstanceId: null,
    });

    expect(selection.selectedProviderEntry?.instanceId).toBe(signedOutEntry.instanceId);
  });

  it("does not continue an existing Antigravity thread in another profile after deletion", () => {
    const missingInstanceId = ProviderInstanceId.make("google_work");
    const selection = resolveComposerProviderSelection({
      entries: [entry("antigravity")],
      candidateInstanceIds: [missingInstanceId],
      lockedProvider: ProviderDriverKind.make("antigravity"),
      lockedInstanceId: missingInstanceId,
    });

    expect(selection.selectedProviderEntry).toBeUndefined();
    expect(selection.unavailableProviderInstanceId).toBe(missingInstanceId);
  });

  it("keeps the session's continuation group when another instance was selected", () => {
    const sessionEntry = entry("antigravity", "google_work", {
      enabled: false,
      continuation: { groupKey: "work-profile" },
    });
    const anotherEntry = entry("antigravity", "google_personal", {
      continuation: { groupKey: "personal-profile" },
    });
    const selection = resolveComposerProviderSelection({
      entries: [sessionEntry, anotherEntry],
      candidateInstanceIds: [anotherEntry.instanceId, sessionEntry.instanceId],
      lockedProvider: ProviderDriverKind.make("antigravity"),
      lockedInstanceId: sessionEntry.instanceId,
    });

    expect(selection.selectedProviderEntry).toBeUndefined();
  });
});

describe("resolveComposerProviderSelection for an unlocked composer", () => {
  const entryFor = (driver: string, instanceId = driver, overrides: Partial<ServerProvider> = {}) =>
    deriveProviderInstanceEntries([
      {
        driver: ProviderDriverKind.make(driver),
        instanceId: ProviderInstanceId.make(instanceId),
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        version: null,
        models: [],
        ...overrides,
      },
    ])[0]!;

  it("takes the first asked-for instance that is switched on, passing over the placeholder for no agent", () => {
    const codex = entryFor("codex");
    const work = entryFor("claudeAgent", "claude-code@work");
    const selection = resolveComposerProviderSelection({
      entries: [codex, work],
      candidateInstanceIds: [null, ProviderInstanceId.make("appubot_no_provider"), work.instanceId],
      lockedProvider: null,
      lockedInstanceId: undefined,
    });

    expect(selection).toMatchObject({
      requestedInstanceId: work.instanceId,
      requestedDriverKind: "claudeAgent",
      lockedContinuationGroupKey: null,
      unavailableProviderInstanceId: undefined,
    });
    expect(selection.selectedProviderEntry?.instanceId).toBe(work.instanceId);
  });

  it("falls back to another instance of the same kind before any other agent when the asked-for one is switched off", () => {
    const codex = entryFor("codex");
    const main = entryFor("claudeAgent", "claude-code", { enabled: false });
    const work = entryFor("claudeAgent", "claude-code@work");
    const selection = resolveComposerProviderSelection({
      entries: [codex, main, work],
      candidateInstanceIds: [main.instanceId],
      lockedProvider: null,
      lockedInstanceId: undefined,
    });

    expect(selection.requestedInstanceId).toBe(main.instanceId);
    expect(selection.selectedProviderEntry?.instanceId).toBe(work.instanceId);
  });

  it("names the asked-for instance as unavailable when no agent at all can be picked", () => {
    const off = entryFor("codex", "codex", { enabled: false });
    const selection = resolveComposerProviderSelection({
      entries: [off],
      candidateInstanceIds: [off.instanceId],
      lockedProvider: null,
      lockedInstanceId: undefined,
    });

    expect(selection.selectedProviderEntry).toBeUndefined();
    expect(selection.unavailableProviderInstanceId).toBe(off.instanceId);
    expect(
      resolveComposerProviderSelection({
        entries: [],
        candidateInstanceIds: [],
        lockedProvider: null,
        lockedInstanceId: undefined,
      }).requestedDriverKind,
    ).toBe("unconfigured");
  });
});

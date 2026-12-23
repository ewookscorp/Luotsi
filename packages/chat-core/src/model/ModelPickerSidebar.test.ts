import { ProviderDriverKind, ProviderInstanceId } from "@appubot/protocol";
import { describe, expect, it } from "vitest";

import { lockedModelPickerInstanceTooltip } from "./ModelPickerContent";
import { describeModelPickerSidebarItem, describeUnavailableInstance } from "./ModelPickerSidebar";
import { deriveProviderInstanceEntries, type ProviderInstanceEntry } from "./providerInstances";
import type { ServerProvider } from "./serverProvider";

function provider(
  input: Partial<ServerProvider> & { instanceId: string; driver: string },
): ServerProvider {
  return {
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    models: [],
    ...input,
    instanceId: ProviderInstanceId.make(input.instanceId),
    driver: ProviderDriverKind.make(input.driver),
  };
}

function entry(input: Partial<ServerProvider> = {}): ProviderInstanceEntry {
  return deriveProviderInstanceEntries([provider({ instanceId: "codex", driver: "codex", ...input })])[0]!;
}

const CODEX = ProviderInstanceId.make("codex");
const CURSOR = ProviderInstanceId.make("cursor");

describe("describeUnavailableInstance", () => {
  it("names an agent that can run and says nothing more", () => {
    expect(describeUnavailableInstance(entry())).toBe("Codex");
  });

  it("says an agent is switched off, whatever else its last check found", () => {
    expect(describeUnavailableInstance(entry({ enabled: false, message: "Token expired" }))).toBe(
      "Codex: Disabled in settings.",
    );
    expect(describeUnavailableInstance(entry({ status: "disabled" }))).toBe(
      "Codex: Disabled in settings.",
    );
  });

  it("says how far an agent is from running, with its own message when it has one", () => {
    expect(describeUnavailableInstance(entry({ status: "error", message: " Token expired " }))).toBe(
      "Codex: Unavailable. Token expired",
    );
    expect(describeUnavailableInstance(entry({ status: "error" }))).toBe("Codex: Unavailable.");
    expect(describeUnavailableInstance(entry({ status: "warning", message: "Slow" }))).toBe(
      "Codex: Limited. Slow",
    );
    expect(describeUnavailableInstance(entry({ status: "warning", message: "  " }))).toBe(
      "Codex: Limited.",
    );
  });

  it("says an agent this build cannot run is not ready rather than switched off", () => {
    const missing = { availability: "unavailable", enabled: false, installed: false } as const;
    expect(describeUnavailableInstance(entry({ ...missing, message: "Not in this build" }))).toBe(
      "Codex: Not ready. Not in this build",
    );
    expect(describeUnavailableInstance(entry(missing))).toBe("Codex: Not ready.");
  });

  it("words the sentence through the app's translator and fills in the agent's own name and message", () => {
    const translated: Record<string, string> = {
      "{label}: Unavailable. {message}": "{label} geht nicht: {message}",
      "{label}: Disabled in settings.": "{label} ist aus.",
    };
    const resolve = (message: string) =>
      Object.prototype.hasOwnProperty.call(translated, message) ? translated[message]! : message;

    expect(
      describeUnavailableInstance(entry({ status: "error", message: "Token expired" }), resolve),
    ).toBe("Codex geht nicht: Token expired");
    expect(describeUnavailableInstance(entry({ enabled: false }), resolve)).toBe("Codex ist aus.");
  });
});

describe("describeModelPickerSidebarItem", () => {
  const instanceEntries = deriveProviderInstanceEntries([
    provider({ instanceId: "codex", driver: "codex" }),
    provider({
      instanceId: "cursor",
      driver: "cursor",
      status: "error",
      auth: { status: "unauthenticated" },
      message: "Sign in to Cursor",
    }),
    provider({ instanceId: "claude-code", driver: "claudeAgent", displayName: "Claude Code" }),
    provider({
      instanceId: "claude-code@work",
      driver: "claudeAgent",
      displayName: "Claude Code · work",
    }),
  ]);
  const byId = (instanceId: string) =>
    instanceEntries.find((candidate) => candidate.instanceId === instanceId)!;

  it("an agent that can run is a button named for it", () => {
    expect(describeModelPickerSidebarItem({ entry: byId("codex"), instanceEntries })).toEqual({
      isUnavailable: false,
      isContextDisabled: false,
      isDisabled: false,
      showInstanceBadge: false,
      tooltip: "Codex",
      ariaLabel: "Codex",
    });
  });

  it("an agent that cannot run is disabled and says why, to the pointer and to a screen reader", () => {
    expect(describeModelPickerSidebarItem({ entry: byId("cursor"), instanceEntries })).toEqual({
      isUnavailable: true,
      isContextDisabled: false,
      isDisabled: true,
      showInstanceBadge: false,
      tooltip: "Cursor: Unavailable. Sign in to Cursor",
      ariaLabel: "Cursor: Unavailable. Sign in to Cursor",
    });
  });

  it("an agent that cannot run stays pressable while its tab has something to show", () => {
    expect(
      describeModelPickerSidebarItem({
        entry: byId("cursor"),
        instanceEntries,
        selectableUnavailableInstanceIds: new Set([CURSOR]),
      }),
    ).toMatchObject({
      isUnavailable: true,
      isDisabled: false,
      tooltip: "Cursor: Unavailable. Sign in to Cursor",
    });
  });

  it("an agent a started chat cannot move to is disabled with the caller's reason, else its name", () => {
    const props = { entry: byId("codex"), instanceEntries, disabledInstanceIds: new Set([CODEX]) };

    expect(
      describeModelPickerSidebarItem({
        ...props,
        getDisabledInstanceTooltip: (disabled) => lockedModelPickerInstanceTooltip(disabled),
      }),
    ).toEqual({
      isUnavailable: false,
      isContextDisabled: true,
      isDisabled: true,
      showInstanceBadge: false,
      tooltip: "Codex is unavailable in this thread. Start a new thread to switch providers.",
      ariaLabel: "Codex is unavailable in this thread. Start a new thread to switch providers.",
    });
    expect(describeModelPickerSidebarItem(props)).toMatchObject({
      isDisabled: true,
      tooltip: "Codex",
      ariaLabel: "Codex",
    });
  });

  it("says why an agent cannot run even where a started chat would disable it anyway", () => {
    expect(
      describeModelPickerSidebarItem({
        entry: byId("cursor"),
        instanceEntries,
        disabledInstanceIds: new Set([CURSOR]),
        selectableUnavailableInstanceIds: new Set([CURSOR]),
        getDisabledInstanceTooltip: () => "Locked",
      }),
    ).toMatchObject({
      isUnavailable: true,
      isContextDisabled: true,
      isDisabled: true,
      tooltip: "Cursor: Unavailable. Sign in to Cursor",
    });
  });

  it("badges instances of one kind of agent so they can be told apart", () => {
    expect(
      ["claude-code", "claude-code@work", "codex"].map(
        (instanceId) =>
          describeModelPickerSidebarItem({ entry: byId(instanceId), instanceEntries })
            .showInstanceBadge,
      ),
    ).toEqual([true, true, false]);
  });
});

import { ProviderSchema, type Provider } from "@appubot/protocol";
import { describe, expect, it } from "vitest";

import { agentDisplayName, providerLogin } from "../providers";
import { agentDriverKind, agentInstanceEntries, serverProviderFromAgent } from "./agentInstances";
import {
  isProviderInstancePickerReady,
  shouldShowInstanceBadge,
} from "./providerInstances";
import { hasRuntimeModelCatalog } from "./providerModels";

function agent(input: Partial<Provider> & Pick<Provider, "id" | "name">): Provider {
  return ProviderSchema.parse({
    command: input.id,
    builtin: true,
    installed: true,
    authStatus: "authenticated",
    ...input,
  });
}

const claude = agent({ id: "claude-code", name: "Claude Code" });
const claudeWork = agent({
  id: "claude-code@work",
  name: "Claude Code · work",
  profile: { of: "claude-code", name: "work", home: "/profiles/work", source: "appubot" },
});
const codex = agent({ id: "codex", name: "Codex" });
const registryAgent = (id: string) =>
  agent({ id, name: id, builtin: false, registry: { id, version: "1.0.0" } });

describe("agentDriverKind", () => {
  it("gives a built-in its catalog kind, and a profile the kind of its built-in", () => {
    expect(agentDriverKind(claude)).toBe("claudeAgent");
    expect(agentDriverKind(claudeWork)).toBe("claudeAgent");
    expect(agentDriverKind(codex)).toBe("codex");
    expect(agentDriverKind(agent({ id: "copilot", name: "GitHub Copilot" }))).toBe("copilot");
  });

  it("gives every agent added from the registry or by hand the registry kind", () => {
    expect(agentDriverKind(registryAgent("mistral-vibe"))).toBe("acpRegistry");
    expect(agentDriverKind(agent({ id: "my-agent", name: "Mine", builtin: false }))).toBe(
      "acpRegistry",
    );
  });
});

describe("hasRuntimeModelCatalog for our agents", () => {
  it("counts every agent whose models are what its session lists as reading them at run time, and Claude Code's catalog as fixed", () => {
    const readsAtRunTime = (id: string, builtin = true) =>
      hasRuntimeModelCatalog(agentDriverKind(agent({ id, name: id, builtin })));

    expect(
      ["codex", "cursor", "grok", "copilot", "opencode"].map((id) => [id, readsAtRunTime(id)]),
    ).toEqual([
      ["codex", true],
      ["cursor", true],
      ["grok", true],
      ["copilot", true],
      ["opencode", true],
    ]);
    expect(readsAtRunTime("mistral-vibe", false)).toBe(true);
    expect(readsAtRunTime("claude-code")).toBe(false);
    expect(hasRuntimeModelCatalog(agentDriverKind(claudeWork))).toBe(false);
  });
});

describe("serverProviderFromAgent", () => {
  it("reads a signed-in agent as ready and names a profile with its built-in", () => {
    const all = [claude, claudeWork];
    const snapshot = serverProviderFromAgent(claudeWork, [], all);

    expect(snapshot).toMatchObject({
      instanceId: "claude-code@work",
      driver: "claudeAgent",
      displayName: agentDisplayName(claudeWork, all),
      enabled: true,
      installed: true,
      status: "ready",
      auth: { status: "authenticated" },
    });
    expect(snapshot.message).toBeUndefined();
  });

  it("reads a signed-out or missing agent as one that cannot run, with what the app can do about it", () => {
    const signedOut = agent({ id: "codex", name: "Codex", authStatus: "needs_auth" });
    expect(serverProviderFromAgent(signedOut, [])).toMatchObject({
      status: "error",
      installed: true,
      auth: { status: "unauthenticated" },
      setup: { canAuthenticate: true, canInstall: false },
      message: providerLogin(signedOut).label,
    });

    const missing = agent({ id: "codex", name: "Codex", installed: false });
    expect(serverProviderFromAgent(missing, [])).toMatchObject({
      status: "error",
      installed: false,
      auth: { status: "unknown" },
      setup: { canAuthenticate: false, canInstall: true },
    });
  });

  it("reads a switched-off agent as disabled and one whose sign-in is unknown as ready", () => {
    expect(serverProviderFromAgent(agent({ ...codex, enabled: false }), []).status).toBe(
      "disabled",
    );
    expect(serverProviderFromAgent(agent({ ...codex, authStatus: "unknown" }), [])).toMatchObject({
      status: "ready",
      auth: { status: "unknown" },
    });
  });

  it("prefers the agent's own last error as the message", () => {
    const failed = agent({ ...codex, authStatus: "needs_auth", lastError: " Token expired " });
    expect(serverProviderFromAgent(failed, []).message).toBe("Token expired");
  });
});

describe("agentInstanceEntries", () => {
  const models = [{ slug: "m", name: "M", isCustom: false, capabilities: null }];

  it("lists each built-in ahead of its profiles and marks instances that share a kind", () => {
    const entries = agentInstanceEntries([codex, claudeWork, claude], () => models);

    expect(entries.map((entry) => entry.instanceId)).toEqual([
      "codex",
      "claude-code",
      "claude-code@work",
    ]);
    expect(entries.map((entry) => entry.isDefault)).toEqual([true, true, false]);
    expect(entries.map((entry) => shouldShowInstanceBadge(entry, entries))).toEqual([
      false,
      true,
      true,
    ]);
    expect(entries.every(isProviderInstancePickerReady)).toBe(true);
    expect(entries[2]?.models).toBe(models);
  });

  it("tells registry agents apart by the agent they run, so different ones need no badge", () => {
    const entries = agentInstanceEntries(
      [registryAgent("mistral-vibe"), registryAgent("devin")],
      () => [],
    );

    expect(entries.map((entry) => entry.driverKind)).toEqual(["acpRegistry", "acpRegistry"]);
    expect(entries.map((entry) => entry.acpRegistryAgentId)).toEqual(["mistral-vibe", "devin"]);
    expect(entries.some((entry) => shouldShowInstanceBadge(entry, entries))).toBe(false);
  });
});

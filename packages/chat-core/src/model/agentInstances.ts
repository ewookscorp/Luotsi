/**
 * Our agents as picker instances. An instance is an agent or a profile of one (protocol `Provider`): Claude Code and
 * each profile of it are instances of one kind, so they sort together and a mark's badge tells them apart.
 */
import {
  ProviderDriverKind,
  ProviderInstanceId,
  providerBase,
  type Provider,
} from "@appubot/protocol";

import { agentDisplayName, providerLogin } from "../providers";
import { providerInstanceEntriesFor, type ProviderInstanceEntry } from "./providerInstances";
import type { ServerProvider, ServerProviderInstanceModel } from "./serverProvider";

type Agent = Pick<
  Provider,
  "id" | "name" | "builtin" | "enabled" | "installed" | "authStatus" | "auth"
> &
  Partial<Pick<Provider, "version" | "lastError" | "registry" | "profile" | "profileName">>;

/** The built-in agents whose kind is not their id. */
const DRIVER_KIND_BY_AGENT: Readonly<Record<string, ProviderDriverKind>> = {
  "claude-code": ProviderDriverKind.make("claudeAgent"),
};
const ACP_REGISTRY_DRIVER_KIND = ProviderDriverKind.make("acpRegistry");

/**
 * The kind of agent an instance runs, which names its model catalog and its model-name habits: a built-in's own
 * (a profile's is its built-in's), and the registry kind for every agent added from the ACP registry or by hand.
 */
export function agentDriverKind(agent: Pick<Provider, "id" | "builtin">): ProviderDriverKind {
  const base = providerBase(agent.id);
  const known = DRIVER_KIND_BY_AGENT[base];
  if (known) return known;
  return agent.builtin || base !== agent.id ? ProviderDriverKind.make(base) : ACP_REGISTRY_DRIVER_KIND;
}

/**
 * An agent as the pickers read it. It can be picked from while it is switched on, installed and not signed out; an
 * agent whose sign-in could not be checked counts as ready. `all` names profiles ("Claude Code · work").
 */
export function serverProviderFromAgent(
  agent: Agent,
  models: ReadonlyArray<ServerProviderInstanceModel>,
  all: ReadonlyArray<Agent> = [agent],
): ServerProvider {
  const login = providerLogin(agent);
  const base = all.find((candidate) => candidate.id === providerBase(agent.id)) ?? agent;
  const driver = agentDriverKind(base);
  const blocked = login.kind === "not_installed" || login.kind === "logged_out";
  const message = agent.lastError?.trim() || (blocked ? login.label : "");
  return {
    instanceId: ProviderInstanceId.make(agent.id),
    driver,
    displayName: agentDisplayName(agent, all),
    ...(driver === ACP_REGISTRY_DRIVER_KIND
      ? { acpRegistryAgentId: base.registry?.id ?? providerBase(agent.id) }
      : {}),
    setup: { canAuthenticate: login.login !== undefined, canInstall: login.kind === "not_installed" },
    enabled: agent.enabled,
    installed: login.kind !== "not_installed",
    version: agent.version ?? null,
    status: !agent.enabled ? "disabled" : blocked ? "error" : "ready",
    auth: {
      status:
        login.kind === "logged_in"
          ? "authenticated"
          : login.kind === "logged_out"
            ? "unauthenticated"
            : "unknown",
    },
    ...(message ? { message } : {}),
    models,
  };
}

/** Every agent as a picker instance, each built-in ahead of its profiles. */
export function agentInstanceEntries(
  agents: ReadonlyArray<Agent>,
  modelsOf: (agentId: string) => ReadonlyArray<ServerProviderInstanceModel>,
): ReadonlyArray<ProviderInstanceEntry> {
  return providerInstanceEntriesFor(
    agents.map((agent) => serverProviderFromAgent(agent, modelsOf(agent.id), agents)),
  );
}

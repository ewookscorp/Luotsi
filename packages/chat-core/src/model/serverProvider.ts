/**
 * An agent as the model pickers read it: one instance (an agent, or a profile of one) with what its last check found
 * and the models it offers. The apps build it from protocol's `Provider` (`agentInstances.ts`); it never travels
 * over the wire.
 */
import type {
  ProviderDriverKind,
  ProviderInstanceId,
  ServerProviderModel as CatalogProviderModel,
} from "@appubot/protocol";

export type ServerProviderState = "ready" | "warning" | "error" | "disabled";

export type ServerProviderAuthStatus = "authenticated" | "unauthenticated" | "unknown";

export interface ServerProviderAuth {
  readonly status: ServerProviderAuthStatus;
}

/** A catalog model, plus whether the agent can run it for the app's own text generation. Absent means it can. */
export type ServerProviderInstanceModel = CatalogProviderModel & {
  readonly supportsTextGeneration?: boolean;
};

/** A backend an agent's models run on. */
export interface ServerProviderSubProvider {
  readonly name: string;
  /** Why none of its models can run now, such as a signed-out backend. */
  readonly unavailableReason?: string;
}

/** Unavailable snapshots must set installed and enabled false. */
export type ServerProviderAvailability = "available" | "unavailable";

export interface ServerProvider {
  // Only instanceId is stable enough for provider routing.
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly displayName?: string;
  readonly accentColor?: string;
  readonly iconUrl?: string;
  /** The registry agent a registry instance runs: instances of different agents need no badge to tell them apart. */
  readonly acpRegistryAgentId?: string;
  readonly continuation?: { readonly groupKey: string };
  readonly supportsTextGeneration?: boolean;
  readonly setup?: { readonly canAuthenticate: boolean; readonly canInstall: boolean };
  readonly enabled: boolean;
  readonly installed: boolean;
  readonly version: string | null;
  readonly status: ServerProviderState;
  readonly auth: ServerProviderAuth;
  readonly message?: string;
  readonly availability?: ServerProviderAvailability;
  readonly models: ReadonlyArray<ServerProviderInstanceModel>;
  // Pickers group `models` under these, in order, by `subProvider`.
  readonly subProviders?: ReadonlyArray<ServerProviderSubProvider>;
  // Set for the one failed check that follows a ready one: pickers keep offering `models`.
  readonly modelsRetained?: boolean;
}

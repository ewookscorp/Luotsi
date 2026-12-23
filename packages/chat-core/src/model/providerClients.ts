import { modelShortName, ProviderDriverKind } from "@appubot/protocol";

/** The model families each kind of agent is the home of: under its own mark a model drops its family's name. */
const MODEL_FAMILIES_BY_DRIVER: Partial<Record<ProviderDriverKind, ReadonlyArray<string>>> = {
  [ProviderDriverKind.make("codex")]: ["GPT-", "GPT "],
  [ProviderDriverKind.make("claudeAgent")]: ["Claude "],
  [ProviderDriverKind.make("grok")]: ["Grok "],
  [ProviderDriverKind.make("antigravity")]: ["Gemini "],
  [ProviderDriverKind.make("muse")]: ["Muse "],
};

export function resolveModelShortName(
  model: { readonly name: string; readonly shortName?: string | undefined },
  driverKind: ProviderDriverKind | null | undefined,
): string | undefined {
  if (model.shortName) return model.shortName;
  const families = driverKind ? MODEL_FAMILIES_BY_DRIVER[driverKind] : undefined;
  return modelShortName(model.name, families ?? []);
}

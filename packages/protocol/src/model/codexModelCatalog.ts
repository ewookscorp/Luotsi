import type { ServerProviderUpdateRequiredModel } from "./contracts";
import * as ModelCatalog from "./catalog";
import type { ServerProviderDraft } from "./contracts";
import { codexModelFamily } from "./options";
import { compareSemverVersions, parseSemver } from "./semver";
import { z } from "zod";
import { TrimmedNonEmptyString } from "./contracts";

const CODEX_MATCHING: ModelCatalog.CatalogMatching = { family: codexModelFamily };

const CodexModelAdapter = z.object({
  codex: z.object({ minVersion: TrimmedNonEmptyString.optional() }).optional(),
});
const decodeCodexModelAdapter = (value: unknown) => {
  const parsed = CodexModelAdapter.safeParse(value);
  return parsed.success ? parsed.data : undefined;
};

/** Codex catalogs omit models released after the installed CLI. */
function codexUpdateRequiredModels(
  catalog: ModelCatalog.ProviderCatalog | undefined,
  draft: ServerProviderDraft,
): ReadonlyArray<ServerProviderUpdateRequiredModel> {
  const version = draft.version?.replace(/^v/, "");
  if (!catalog || !version || parseSemver(version) === null) return [];
  const discovered = new Set(draft.models.map((model) => codexModelFamily(model.slug)));
  return catalog.models.flatMap((entry) => {
    if (entry.status !== "current" || discovered.has(codexModelFamily(entry.slug))) return [];
    const minVersion = decodeCodexModelAdapter(entry.adapter ?? {})?.codex?.minVersion;
    if (!minVersion || parseSemver(minVersion) === null) return [];
    if (compareSemverVersions(version, minVersion) >= 0) return [];
    return [
      {
        slug: entry.slug,
        name: entry.name,
        ...(entry.badge ? { badge: entry.badge } : {}),
        minVersion,
      },
    ];
  });
}

export function applyCodexModelCatalog(
  draft: ServerProviderDraft,
  catalog: ModelCatalog.ProviderCatalog | undefined,
): ServerProviderDraft {
  const updateRequiredModels = codexUpdateRequiredModels(catalog, draft);
  return {
    ...ModelCatalog.applyModelCatalog(draft, catalog, CODEX_MATCHING),
    ...(updateRequiredModels.length > 0 ? { updateRequiredModels } : {}),
  };
}

/**
 * The bundled model manifest: for the agents with a catalog of their own (Claude Code, Codex) the models they offer,
 * current and legacy, and for each model its options (reasoning levels and their default, Thinking, Fast mode, a
 * context window). `resolveProviderCatalog` turns one agent's part of it into the catalog the rest of the code reads.
 */
import { z } from "zod";

import { ModelCapabilities, TrimmedNonEmptyString, type ProviderDriverKind } from "./contracts";
import { hasValidClaudeManifestAdapters } from "./claudeModelManifest";
import bundledManifestJson from "./model-manifest.json";
import * as ModelCatalog from "./catalog";

const MODEL_NEW_BADGE_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

const ManifestModelStatus = z.enum(["current", "legacy"]);

const ManifestModelProfile = z.object({
  capabilities: ModelCapabilities.optional(),
  adapter: z.unknown().optional(),
});

const ManifestProviderModel = z.object({
  slug: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  shortName: TrimmedNonEmptyString.optional(),
  subProvider: TrimmedNonEmptyString.optional(),
  aliases: z.array(TrimmedNonEmptyString).optional(),
  status: ManifestModelStatus,
  /** ISO date or timestamp of the model's public release, as published by its provider. */
  releasedAt: z.string().optional(),
  profile: TrimmedNonEmptyString.optional(),
  adapter: z.unknown().optional(),
});

const ManifestProviderCatalog = z.object({
  defaults: z
    .object({
      chat: TrimmedNonEmptyString.optional(),
    })
    .optional(),
  profiles: z.record(z.string(), ManifestModelProfile),
  models: z.array(ManifestProviderModel),
});

const ModelManifestEnvelopeSchema = z.object({
  version: z.literal(1),
  /** When the manifest was last edited. */
  updatedAt: z.string().optional(),
  currentModels: z.record(z.string(), z.array(z.string())),
  providers: z.record(z.string(), ManifestProviderCatalog).optional(),
});

const hasValidProviderCatalogReferences = (
  manifest: z.infer<typeof ModelManifestEnvelopeSchema>,
): boolean =>
  Object.values(manifest.providers ?? {}).every((catalog) => {
    const slugs = new Set<string>();
    const modelsAreValid = catalog.models.every((model) => {
      if (slugs.has(model.slug)) return false;
      slugs.add(model.slug);
      return model.profile === undefined || catalog.profiles[model.profile] !== undefined;
    });
    return (
      modelsAreValid && (catalog.defaults?.chat === undefined || slugs.has(catalog.defaults.chat))
    );
  });

export const ModelManifestSchema = ModelManifestEnvelopeSchema.refine(hasValidProviderCatalogReferences, {
  message: "unique model slugs and existing model and profile references",
}).refine(hasValidClaudeManifestAdapters, {
  message: "valid Claude adapter metadata",
});
export type ModelManifestData = z.infer<typeof ModelManifestSchema>;

export const BUNDLED_MODEL_MANIFEST: ModelManifestData = ModelManifestSchema.parse(bundledManifestJson);

export function resolveProviderCatalog(
  manifest: ModelManifestData,
  driverKind: ProviderDriverKind,
  nowMs = Date.now(),
): ModelCatalog.ProviderCatalog | null {
  const catalog = manifest.providers?.[driverKind];
  if (!catalog) return null;

  const seen = new Set<string>();
  const models: Array<ModelCatalog.ProviderCatalogModel> = [];
  for (const entry of catalog.models) {
    if (seen.has(entry.slug)) return null;
    seen.add(entry.slug);

    const profile = entry.profile ? catalog.profiles[entry.profile] : undefined;
    if (entry.profile && !profile) return null;

    const releasedAtMs = entry.releasedAt === undefined ? NaN : Date.parse(entry.releasedAt);
    const showNewBadge =
      entry.status === "current" &&
      nowMs >= releasedAtMs &&
      nowMs - releasedAtMs < MODEL_NEW_BADGE_DURATION_MS;

    models.push({
      slug: entry.slug,
      name: entry.name,
      ...(entry.shortName ? { shortName: entry.shortName } : {}),
      ...(entry.subProvider ? { subProvider: entry.subProvider } : {}),
      ...(entry.aliases ? { aliases: entry.aliases } : {}),
      ...(showNewBadge ? { badge: "new" as const } : {}),
      status: entry.status,
      capabilities: profile?.capabilities ?? null,
      adapter: entry.adapter,
      profileAdapter: profile?.adapter,
    });
  }

  if (catalog.defaults?.chat !== undefined && !seen.has(catalog.defaults.chat)) return null;

  return { models, defaultChatModel: catalog.defaults?.chat };
}

/** One agent's catalog from the bundled manifest. */
export const bundledProviderCatalog = (driverKind: ProviderDriverKind, nowMs?: number): ModelCatalog.ProviderCatalog | undefined =>
  resolveProviderCatalog(BUNDLED_MODEL_MANIFEST, driverKind, nowMs) ?? undefined;

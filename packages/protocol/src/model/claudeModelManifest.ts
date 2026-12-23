import { z } from "zod";

import { TrimmedNonEmptyString } from "./contracts";
import { compareSemverVersions, parseSemver } from "./semver";

export const ClaudeCodeProfileSchema = z.object({
  effortMap: z.record(TrimmedNonEmptyString, TrimmedNonEmptyString.nullable()).optional(),
  modelSuffixes: z.record(TrimmedNonEmptyString, z.record(TrimmedNonEmptyString, TrimmedNonEmptyString)).optional(),
  contextWindowTokens: z.record(TrimmedNonEmptyString, z.number()).optional(),
  fixedContextWindowTokens: z.number().optional(),
});

export const ClaudeProfileAdapterSchema = z.object({
  claudeCode: ClaudeCodeProfileSchema.optional(),
});

const ClaudeVersionSchema = TrimmedNonEmptyString.refine((version) => parseSemver(version) !== null, {
  message: "a supported semantic version",
});

const ClaudeCodeCompatibilitySchema = z
  .object({
    minVersion: ClaudeVersionSchema.optional(),
    maxVersionExclusive: ClaudeVersionSchema.optional(),
  })
  .refine(
    ({ minVersion, maxVersionExclusive }) =>
      minVersion === undefined ||
      maxVersionExclusive === undefined ||
      compareSemverVersions(minVersion, maxVersionExclusive) < 0,
    { message: "a minimum version below the exclusive maximum version" },
  );

export const ClaudeModelAdapterSchema = z.object({
  claudeCode: ClaudeCodeCompatibilitySchema.optional(),
});

export type ClaudeCodeProfile = z.infer<typeof ClaudeCodeProfileSchema>;
export type ClaudeCodeCompatibility = NonNullable<z.infer<typeof ClaudeModelAdapterSchema>["claudeCode"]>;

/** The adapter when it is well formed, else undefined. */
export const decodeClaudeProfileAdapter = (value: unknown) => {
  const parsed = ClaudeProfileAdapterSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
};
export const decodeClaudeModelAdapter = (value: unknown) => {
  const parsed = ClaudeModelAdapterSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
};

interface ClaudeManifestAdapterInput {
  readonly providers?:
    | Readonly<
        Record<
          string,
          | {
              readonly profiles: Readonly<Record<string, { readonly adapter?: unknown }>>;
              readonly models: ReadonlyArray<{ readonly adapter?: unknown }>;
            }
          | undefined
        >
      >
    | undefined;
}

export function hasValidClaudeManifestAdapters(manifest: ClaudeManifestAdapterInput): boolean {
  const catalog = manifest.providers?.claudeAgent;
  if (!catalog) return true;

  return (
    Object.values(catalog.profiles).every((profile) =>
      decodeClaudeProfileAdapter(profile.adapter ?? {}) !== undefined,
    ) &&
    catalog.models.every((model) => decodeClaudeModelAdapter(model.adapter ?? {}) !== undefined)
  );
}

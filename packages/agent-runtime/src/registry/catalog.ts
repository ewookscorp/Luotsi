/**
 * The ACP registry (agentclientprotocol.com/registry): a public catalog of ACP agents and how to run each one. This
 * file reads it: the entry shape, this machine's platform the registry's way, and whether and how an entry runs here.
 * It has no UI and no app state, so the desktop, a cloud computer and a server runner read the registry the same way.
 */
import { z } from 'zod';

export const REGISTRY_URL = 'https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json';

const Launch = z.object({ args: z.array(z.string()).optional(), env: z.record(z.string(), z.string()).optional() });
export const RegistryPackageSchema = Launch.extend({ package: z.string().min(1) });
export const RegistryBinarySchema = Launch.extend({ archive: z.string().url().startsWith('https://'), cmd: z.string().min(1), sha256: z.string().regex(/^[0-9a-f]{64}$/i).optional() });
export const RegistryEntrySchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,40}$/i),
  name: z.string().min(1),
  version: z.string().min(1).regex(/^[\w.+-]+$/),
  description: z.string().optional(),
  website: z.string().optional(),
  repository: z.string().optional(),
  icon: z.string().optional(),
  distribution: z.object({ binary: z.record(z.string(), RegistryBinarySchema).optional(), npx: RegistryPackageSchema.optional(), uvx: RegistryPackageSchema.optional() }),
});
export type RegistryEntry = z.infer<typeof RegistryEntrySchema>;
export type RegistryBinary = z.infer<typeof RegistryBinarySchema>;
export type RegistryPackage = z.infer<typeof RegistryPackageSchema>;

/** The registry as it was read: its entries (the ones that parse) and their icons by URL. */
export interface RegistrySnapshot { fetchedAt: number; entries: RegistryEntry[]; icons: Record<string, string> }

/** Registry entries that are AppuBot's built-in agents (they run through the built-in, nothing to add). */
export const REGISTRY_BUILTIN_OF: Readonly<Record<string, string>> = {
  'claude-acp': 'claude-code',
  'codex-acp': 'codex',
  cursor: 'cursor',
  'github-copilot-cli': 'copilot',
  'grok-build': 'grok',
  opencode: 'opencode',
};

/** Entries that are another entry under an old id: listed once, under the current one. */
export const REGISTRY_ALIAS_OF: Readonly<Record<string, string>> = {
  'opencode-v2': 'opencode',
};

/** The registry's name for a platform (`darwin-aarch64`, `windows-x86_64`…). */
export function platformTarget(platform: string = process.platform, arch: string = process.arch): string {
  const os = platform === 'win32' ? 'windows' : platform;
  return `${os}-${arch === 'arm64' ? 'aarch64' : arch === 'x64' ? 'x86_64' : arch}`;
}

export type RegistryInstall =
  | { kind: 'binary'; binary: RegistryBinary }
  | { kind: 'npx' | 'uvx'; pkg: RegistryPackage };

/** How an entry runs on `target`: its build for it, else its npm package, else its Python package; undefined when none applies. */
export function chooseInstall(e: RegistryEntry, target = platformTarget()): RegistryInstall | undefined {
  const binary = e.distribution.binary?.[target];
  if (binary) return { kind: 'binary', binary };
  if (e.distribution.npx) return { kind: 'npx', pkg: e.distribution.npx };
  if (e.distribution.uvx) return { kind: 'uvx', pkg: e.distribution.uvx };
  return undefined;
}

/** Why an entry is listed but can't be added here: no build for this platform, or it's another entry's old id. */
export type RegistryUnavailable = 'platform' | 'alias';

/** Whether an entry can be added on `target`, and how; else why not. */
export function registryAvailability(e: RegistryEntry, target = platformTarget()):
  | { ok: true; install: RegistryInstall; builtinId?: string }
  | { ok: false; reason: RegistryUnavailable; aliasOf?: string } {
  const alias = REGISTRY_ALIAS_OF[e.id];
  if (alias) return { ok: false, reason: 'alias', aliasOf: alias };
  const install = chooseInstall(e, target);
  if (!install) return { ok: false, reason: 'platform' };
  const builtinId = REGISTRY_BUILTIN_OF[e.id];
  return builtinId ? { ok: true, install, builtinId } : { ok: true, install };
}

/** The platforms an entry has a way to run on: its builds' targets, or every platform for an npm or Python package. */
export function registryPlatforms(e: RegistryEntry): string[] | 'any' {
  if (e.distribution.npx || e.distribution.uvx) return 'any';
  return Object.keys(e.distribution.binary ?? {}).sort();
}

/** The entries in a registry file that parse; `skipped` gets the id of each one that doesn't. */
export function parseRegistry(body: unknown, skipped?: (id: string) => void): RegistryEntry[] {
  const agents = (body as { agents?: unknown })?.agents;
  if (!Array.isArray(agents)) throw new Error('The ACP registry has no agent list');
  const entries: RegistryEntry[] = [];
  for (const raw of agents) {
    const r = RegistryEntrySchema.safeParse(raw);
    if (r.success) entries.push(r.data);
    else skipped?.(String((raw as { id?: unknown })?.id ?? '?'));
  }
  return entries;
}

const MAX_ICON_BYTES = 16 * 1024;

/** A monochrome SVG as the registry requires; anything else is dropped (it is only ever drawn as a CSS mask). */
export function cleanRegistryIcon(text: string): string | undefined {
  const t = text.trim();
  return t.length <= MAX_ICON_BYTES && /^(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(t) && /<\/svg>$/i.test(t) ? t : undefined;
}

/**
 * Read the registry and the icons `known` doesn't have yet. `fetchFn` is any fetch (a Worker's, Node's, a test's).
 */
export async function fetchRegistry(fetchFn: typeof fetch, known: Record<string, string> = {}, skipped?: (id: string) => void): Promise<RegistrySnapshot> {
  const res = await fetchFn(REGISTRY_URL, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`The ACP registry answered ${res.status}`);
  const entries = parseRegistry(await res.json(), skipped);
  const icons: Record<string, string> = {};
  await Promise.all(entries.map(async (e) => {
    if (!e.icon?.startsWith('https://')) return;
    if (known[e.icon]) { icons[e.icon] = known[e.icon]!; return; }
    try {
      const r = await fetchFn(e.icon, { signal: AbortSignal.timeout(10_000) });
      const svg = r.ok ? cleanRegistryIcon(await r.text()) : undefined;
      if (svg) icons[e.icon] = svg;
    } catch { /* drawn with initials */ }
  }));
  return { fetchedAt: Date.now(), entries, icons };
}

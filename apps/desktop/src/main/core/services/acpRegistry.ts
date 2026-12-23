/**
 * The ACP registry (agentclientprotocol.com/registry) on this computer: Settings › Agents › Add lists its agents (the
 * ones that can't run here too, each with why), and adding one makes it an agent of its own (a custom provider with
 * `registry` set) that bots can run on, signed in with the user's own account for it. Reading the registry and
 * installing an agent are agent-runtime's (`registry/`), shared with any other host; this keeps the cache, the
 * saved agents and the wording. The registry and its icons are cached in `<dataDir>/acp-registry.json`; with no copy
 * at all and no network, the snapshot that ships with the app stands in.
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Provider, RegistryAgent, RegistryUnavailableAgent } from '@appubot/protocol';
import {
  REGISTRY_SNAPSHOT, RegistryEntrySchema, RegistryInstallError, RegistryInstaller, fetchRegistry, registryAvailability, registryPlatforms,
  type ProviderSpec, type RegistryEntry, type RegistrySnapshot,
} from '@appubot/agent-runtime';
import type { CoreCtx } from '../context';
import { errMsg, notFound, RpcError } from '../util';
import { machineParams, t } from '../i18n';

export {
  REGISTRY_URL, chooseInstall, npmBin, packageName, platformTarget, runnerInstallHint, unpack, unpackCommands, uvBin, uvSpec, type PackageRunner,
} from '@appubot/agent-runtime';

/** A cached registry this young is used as is. */
const FRESH_MS = 6 * 60 * 60_000;

/** An installer's error in this app's words (the codes it has words for), else as the installer put it. */
function installError(e: unknown): unknown {
  if (!(e instanceof RegistryInstallError)) return e;
  const known: Record<string, string> = {
    cantUnpack: 'main.acpRegistry.cantUnpack', needsTool: 'main.acpRegistry.needsTool', needsToolHint: 'main.acpRegistry.needsToolHint',
    noCommand: 'main.acpRegistry.noCommand', installFailed: 'main.acpRegistry.installFailed', installFailedWhy: 'main.acpRegistry.installFailedWhy',
    downloadFailed: 'main.acpRegistry.downloadFailed', checksum: 'main.acpRegistry.checksum',
  };
  const key = known[e.code];
  const code = e.code === 'needsTool' || e.code === 'needsToolHint' ? 'invalid_params' : 'internal';
  return new RpcError(code, key ? t(key as Parameters<typeof t>[0], e.params) : e.message);
}

export class AcpRegistryService {
  private cache: RegistrySnapshot | undefined;
  private loading: Promise<RegistrySnapshot> | undefined;
  /** installs under way, by registry id */
  private adding = new Map<string, Promise<Provider>>();

  constructor(private ctx: CoreCtx) {}

  private get file(): string { return join(this.ctx.paths.dataDir, 'acp-registry.json'); }
  private get installer(): RegistryInstaller {
    return new RegistryInstaller({
      agentsDir: join(this.ctx.paths.dataDir, 'agents'),
      runtimesDir: join(this.ctx.paths.dataDir, 'runtimes'),
      ...(this.ctx.deps.fetch ? { fetch: this.ctx.deps.fetch } : {}),
      ...(this.ctx.deps.packageRunner ? { runner: this.ctx.deps.packageRunner } : {}),
      log: { info: (m) => this.ctx.log.info(m), warn: (m, d) => this.ctx.log.warn(m, d) },
    });
  }

  private readCache(): RegistrySnapshot | undefined {
    if (this.cache) return this.cache;
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<RegistrySnapshot>;
      const entries = (raw.entries ?? []).flatMap((e) => { const r = RegistryEntrySchema.safeParse(e); return r.success ? [r.data] : []; });
      this.cache = { fetchedAt: raw.fetchedAt ?? 0, entries, icons: raw.icons ?? {} };
    } catch { /* none yet */ }
    return this.cache;
  }

  /** Fetch the registry (and the icons not cached yet); entries that don't parse are skipped. */
  private async fetchRegistry(): Promise<RegistrySnapshot> {
    const known = { ...REGISTRY_SNAPSHOT.icons, ...this.readCache()?.icons };
    const cache = await fetchRegistry(this.ctx.deps.fetch ?? fetch, known, (id) => this.ctx.log.debug(`acp registry: skipped an entry (${id})`));
    this.cache = cache;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(this.file, JSON.stringify(cache));
    } catch (e) {
      this.ctx.log.warn('acp registry: could not save the cache', errMsg(e));
    }
    return cache;
  }

  private async load(refresh: boolean): Promise<RegistrySnapshot> {
    const cached = this.readCache();
    if (!refresh && cached && Date.now() - cached.fetchedAt < FRESH_MS) return cached;
    this.loading ??= this.fetchRegistry().finally(() => { this.loading = undefined; });
    return this.loading;
  }

  /** The cached copy, else the one that ships with the app. */
  private fallback(): RegistrySnapshot {
    return this.readCache() ?? REGISTRY_SNAPSHOT;
  }

  /**
   * The catalog: the registry's agents that can run here, each with what it is to this computer (built in, added), and
   * the ones that can't, each with why.
   */
  async list(refresh = false): Promise<{ agents: RegistryAgent[]; unavailable: RegistryUnavailableAgent[]; fetchedAt?: number; error?: string }> {
    let cache: RegistrySnapshot;
    let error: string | undefined;
    try {
      cache = await this.load(refresh);
    } catch (e) {
      this.ctx.log.warn('acp registry: fetch failed', errMsg(e));
      const had = this.readCache();
      // the copy that ships with the app needs no warning: it lists the same agents
      if (had || refresh) error = t('main.acpRegistry.unreachable', { error: errMsg(e) });
      cache = this.fallback();
    }
    const saved = this.ctx.store.providers.get();
    const agents: RegistryAgent[] = [];
    const unavailable: RegistryUnavailableAgent[] = [];
    for (const e of cache.entries) {
      const iconSvg = e.icon ? cache.icons[e.icon] ?? REGISTRY_SNAPSHOT.icons[e.icon] : undefined;
      const about = {
        id: e.id, name: e.name, version: e.version, description: e.description ?? '',
        ...(e.website ? { website: e.website } : {}), ...(e.repository ? { repository: e.repository } : {}),
        ...(iconSvg ? { iconSvg } : {}),
      };
      const how = registryAvailability(e);
      if (!how.ok) {
        const platforms = registryPlatforms(e);
        unavailable.push({ ...about, reason: how.reason, ...(how.aliasOf ? { aliasOf: how.aliasOf } : {}), ...(platforms !== 'any' ? { platforms } : {}) });
        continue;
      }
      const added = saved.find((p) => p.registry?.id === e.id);
      agents.push({
        ...about,
        install: how.install.kind,
        ...(how.builtinId ? { builtinId: how.builtinId } : {}),
        ...(added ? { providerId: added.id, installedVersion: added.registry!.version } : {}),
      });
    }
    return { agents, unavailable, ...(cache.fetchedAt ? { fetchedAt: cache.fetchedAt } : {}), ...(error ? { error } : {}) };
  }

  /** Each entry's version in the registry (the cached copy unless `refresh`); throws when there is no copy at all. */
  async latestVersions(refresh = false): Promise<Map<string, string>> {
    let cache: RegistrySnapshot | undefined;
    try {
      cache = await this.load(refresh);
    } catch (e) {
      cache = this.readCache();
      if (!cache) throw e;
    }
    return new Map(cache.entries.map((e) => [e.id, e.version]));
  }

  /**
   * Add a registry agent (or bring an added one to the registry's version): install it, save it as a custom agent
   * (keeping its on/off switch), then start it once in the background to learn its logins.
   */
  add(id: string): Promise<Provider> {
    let p = this.adding.get(id);
    if (!p) {
      p = this.doAdd(id).finally(() => this.adding.delete(id));
      this.adding.set(id, p);
    }
    return p;
  }

  private async doAdd(id: string): Promise<Provider> {
    const cache = await this.load(false).catch(() => this.fallback());
    const entry: RegistryEntry | undefined = cache.entries.find((e) => e.id === id);
    if (!entry) throw notFound('Registry agent', id);
    const how = registryAvailability(entry);
    if (how.ok && how.builtinId) throw new RpcError('invalid_params', t('main.acpRegistry.builtinTurnOn', { name: entry.name }));
    if (!how.ok) throw new RpcError('invalid_params', t('main.acpRegistry.noBuild', { name: entry.name, ...machineParams() }));
    const saved = this.ctx.store.providers.get();
    const prev = saved.find((p) => p.id === entry.id);
    if (prev && prev.registry?.id !== entry.id) throw new RpcError('invalid_params', t('main.acpRegistry.idTaken', { id: entry.id }));
    if (this.ctx.runtime.getProviders().some((s) => s.id === entry.id && s.builtin)) throw new RpcError('invalid_params', t('main.acpRegistry.builtin', { name: entry.name }));

    let launch: Pick<ProviderSpec, 'command' | 'args' | 'env'>;
    try {
      const got = await this.installer.install(entry, how.install);
      launch = { command: got.command, args: got.args, env: got.env };
    } catch (e) {
      throw installError(e);
    }
    const iconSvg = entry.icon ? cache.icons[entry.icon] ?? REGISTRY_SNAPSHOT.icons[entry.icon] : undefined;
    const spec: ProviderSpec = {
      id: entry.id, name: entry.name, description: entry.description ?? '', ...launch, icon: 'bot',
      enabled: prev?.enabled ?? true, registry: { id: entry.id, version: entry.version }, ...(iconSvg ? { iconSvg } : {}),
    };
    this.ctx.log.info(`acp registry: ${prev ? 'updated' : 'added'} ${entry.id} ${entry.version} (${how.install.kind})`);
    return this.ctx.s.providers.saveRegistryAgent(spec);
  }
}

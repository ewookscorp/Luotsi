// Modified for Luotsi on 2026-12-22: product name in agent tool descriptions and connection errors.
/**
 * Installing an ACP registry agent into a folder of its own, with no app state: the desktop, a cloud computer and a
 * server runner container all install the same way. In this order of preference: the agent's own build for this
 * platform (downloaded, checked against the registry's sha256 when it gives one, unpacked under
 * `<agentsDir>/<id>/<version>`), else its npm package (`npx` entries) or Python package (`uvx` entries) at the
 * registry's exact version, installed once into `<agentsDir>/<id>/<version>/npm|uv` and run from there, so it starts
 * without fetching anything. When the machine has no npm or uv, a pinned Node.js or uv is downloaded once into
 * `<runtimesDir>` and checked against its pinned sha256 (`runtimes.ts`).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, chmodSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { getPathString, resolveExecutable } from '../path';
import { killTree, spawnCommand, withPath } from '../spawn';
import type { RegistryBinary, RegistryEntry, RegistryInstall } from './catalog';
import { RegistryInstallError, downloadChecked, isArchive, unpack } from './files';
import { ensureRuntime, type RuntimeKind, type RuntimeRelease } from './runtimes';

const PACKAGE_INSTALL_MS = 20 * 60_000;
/** a package install that finished (its folder is only reused with it) */
const INSTALLED_MARK = '.installed';

/** How npm and uv run for a package install (swapped in tests). */
export interface PackageRunner {
  /** where `name` is on the login-shell PATH */
  which(name: string): Promise<string | undefined>;
  /** run to the end with `env` added (login-shell PATH, with `pathFirst` before it; no stdin) */
  run(command: string, args: string[], env: Record<string, string>, timeoutMs: number, pathFirst?: string[]): Promise<{ ok: boolean; output: string }>;
}

export const defaultPackageRunner: PackageRunner = {
  which: (name) => resolveExecutable(name),
  async run(command, args, env, timeoutMs, pathFirst) {
    const loginPath = await getPathString();
    const PATH = [...(pathFirst ?? []), loginPath].filter(Boolean).join(process.platform === 'win32' ? ';' : ':');
    return new Promise((resolve) => {
      let out = '';
      const keep = (d: Buffer) => { out = (out + d.toString()).slice(-16_384); };
      let child: ReturnType<typeof spawnCommand>;
      try {
        child = spawnCommand(command, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...withPath(process.env, PATH), CI: '1', ...env } });
      } catch (e) { resolve({ ok: false, output: e instanceof Error ? e.message : String(e) }); return; }
      const timer = setTimeout(() => killTree(child, 'SIGTERM'), timeoutMs);
      child.stdout?.on('data', keep);
      child.stderr?.on('data', keep);
      child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, output: out || e.message }); });
      child.on('close', (code) => { clearTimeout(timer); resolve({ ok: code === 0, output: out.trim() }); });
    });
  },
};

/** A pinned package spec's name: `@scope/pkg@1.2.3` → `@scope/pkg`, `pkg==1.2` → `pkg`. */
export function packageName(spec: string): string {
  const at = spec.indexOf('@', 1);
  const name = at > 0 ? spec.slice(0, at) : spec;
  return name.split(/[=<>!~[;\s]/)[0]!;
}

/** `uv tool install` takes `pkg==1.2.3`; the registry also writes uvx's `pkg@1.2.3`. */
export const uvSpec = (spec: string): string => (spec.startsWith('@') || spec.includes('==') ? spec : spec.replace('@', '=='));

const npmModules = (prefix: string, platform: string) => (platform === 'win32' ? join(prefix, 'node_modules') : join(prefix, 'lib', 'node_modules'));

/** The bin an npm package names for itself: its only one, else the one named like the package or the agent. */
function npmBinEntry(prefix: string, name: string, id: string, platform: string): { key: string; file: string } | undefined {
  let bin: unknown;
  try { bin = (JSON.parse(readFileSync(join(npmModules(prefix, platform), name, 'package.json'), 'utf8')) as { bin?: unknown }).bin; } catch { return undefined; }
  const short = name.replace(/^@[^/]+\//, '');
  const map: Record<string, string> = typeof bin === 'string' ? { [short]: bin } : bin && typeof bin === 'object' ? (bin as Record<string, string>) : {};
  const keys = Object.keys(map);
  const key = keys.length === 1 ? keys[0] : [short, id, short.replace(/-acp$/, '')].find((k) => keys.includes(k)) ?? keys[0];
  return key ? { key, file: map[key]! } : undefined;
}

/**
 * The command an npm package installed under `prefix` (`npm install --global --prefix`) puts on its PATH. Windows has
 * `<prefix>\<bin>.cmd` shims, the others `<prefix>/bin/<bin>`.
 */
export function npmBin(prefix: string, name: string, id: string, platform: string = process.platform): string | undefined {
  const entry = npmBinEntry(prefix, name, id, platform);
  if (!entry) return undefined;
  const file = platform === 'win32' ? join(prefix, `${entry.key}.cmd`) : join(prefix, 'bin', entry.key);
  return existsSync(file) ? file : undefined;
}

/** The script behind that command, for running it with a Node of Luotsi's own (no shim, no Node on PATH needed). */
export function npmBinScript(prefix: string, name: string, id: string, platform: string = process.platform): string | undefined {
  const entry = npmBinEntry(prefix, name, id, platform);
  if (!entry) return undefined;
  const file = join(npmModules(prefix, platform), name, entry.file);
  return existsSync(file) ? file : undefined;
}

/** The command a Python package installed with `uv tool install` put in `binDir`: named like it (or the agent), else the only one. */
export function uvBin(binDir: string, name: string, id: string, platform: string = process.platform): string | undefined {
  const ext = platform === 'win32' ? '.exe' : '';
  for (const c of [name, name.replace(/-acp$/, ''), id]) if (existsSync(join(binDir, `${c}${ext}`))) return join(binDir, `${c}${ext}`);
  let files: string[] = [];
  try { files = readdirSync(binDir).filter((f) => !f.startsWith('.')); } catch { /* none */ }
  return files.length === 1 ? join(binDir, files[0]!) : undefined;
}

/** How to get `npx` or `uvx` on this platform, as a command for a terminal window (undefined: none known). */
export function runnerInstallHint(runner: 'npx' | 'uvx', platform: string = process.platform): string | undefined {
  if (platform === 'darwin') return runner === 'npx' ? 'brew install node' : 'brew install uv';
  if (platform === 'win32') return runner === 'npx' ? 'winget install -e --id OpenJS.NodeJS.LTS' : 'winget install -e --id astral-sh.uv';
  return runner === 'uvx' ? 'curl -LsSf https://astral.sh/uv/install.sh | sh' : undefined;
}

export interface InstallerOptions {
  /** where agents go: `<agentsDir>/<id>/<version>` */
  agentsDir: string;
  /** where a Node.js or uv of its own goes when the machine has none */
  runtimesDir: string;
  fetch?: typeof fetch;
  runner?: Partial<PackageRunner>;
  log?: { info(msg: string): void; warn(msg: string, detail?: string): void };
  platform?: NodeJS.Platform;
  arch?: string;
  /** where each runtime comes from, instead of the pinned release (tests) */
  runtimes?: Partial<Record<RuntimeKind, RuntimeRelease>>;
}

/** How an installed agent starts: its command, arguments and environment. */
export interface InstalledAgent { command: string; args: string[]; env: Record<string, string>; kind: RegistryInstall['kind'] }

export class RegistryInstaller {
  constructor(private o: InstallerOptions) {}

  private get fetchFn(): typeof fetch { return this.o.fetch ?? fetch; }
  private get runner(): PackageRunner { return { ...defaultPackageRunner, ...this.o.runner }; }
  private get platform(): NodeJS.Platform { return this.o.platform ?? process.platform; }

  /** Install `entry` the way `how` says (`chooseInstall`); returns how it starts. Older versions are removed. */
  async install(entry: RegistryEntry, how: RegistryInstall): Promise<InstalledAgent> {
    if (how.kind === 'binary') {
      const command = await this.installBinary(entry, how.binary);
      return { command, args: how.binary.args ?? [], env: how.binary.env ?? {}, kind: 'binary' };
    }
    const run = await this.installPackage(entry, how.kind, how.pkg.package);
    return { command: run.command, args: [...run.args, ...(how.pkg.args ?? [])], env: how.pkg.env ?? {}, kind: how.kind };
  }

  /** Remove every version of an agent (best effort). */
  remove(id: string): void {
    rmSync(join(this.o.agentsDir, id), { recursive: true, force: true });
  }

  /** Download, check and unpack an agent's build; returns its command's absolute path. */
  private async installBinary(entry: RegistryEntry, b: RegistryBinary): Promise<string> {
    const root = join(this.o.agentsDir, entry.id);
    const dir = join(root, entry.version);
    const inside = (base: string) => {
      const p = resolve(base, b.cmd);
      if (!p.startsWith(base + sep)) throw new RegistryInstallError('outside', { name: entry.name }, `${entry.name}'s command is outside its folder.`);
      return p;
    };
    const command = inside(dir);
    if (!existsSync(command)) {
      const partial = `${dir}.partial`;
      rmSync(partial, { recursive: true, force: true });
      mkdirSync(partial, { recursive: true });
      try {
        const file = join(partial, '.download');
        await downloadChecked(this.fetchFn, b.archive, file, b.sha256, entry.name);
        const cmd = inside(partial);
        if (isArchive(b.archive)) {
          await unpack(b.archive, file, partial, entry.name);
          rmSync(file, { force: true });
        } else {
          mkdirSync(dirname(cmd), { recursive: true });
          renameSync(file, cmd);
        }
        if (!existsSync(cmd)) throw new RegistryInstallError('missingCmd', { name: entry.name, cmd: b.cmd }, `${entry.name}'s download has no ${b.cmd}.`);
        chmodSync(cmd, 0o755);
        rmSync(dir, { recursive: true, force: true });
        renameSync(partial, dir);
      } catch (e) {
        rmSync(partial, { recursive: true, force: true });
        if (!readdirSync(root).length) rmSync(root, { recursive: true, force: true });
        throw e;
      }
    }
    this.dropOldVersions(entry);
    return command;
  }

  /**
   * The npm or uv to install with: the machine's own, else Luotsi's own Node.js or uv (downloaded once). Throws
   * `needsTool` when there is neither.
   */
  private async tool(entry: RegistryEntry, kind: 'npx' | 'uvx'): Promise<{ command: string; argsFirst: string[]; pathFirst: string[]; node?: string }> {
    const name = kind === 'npx' ? 'npm' : 'uv';
    const own = await this.runner.which(name);
    if (own) return { command: own, argsFirst: [], pathFirst: [] };
    const runtime: RuntimeKind = kind === 'npx' ? 'node' : 'uv';
    try {
      const r = await ensureRuntime(runtime, { dir: this.o.runtimesDir, fetch: this.fetchFn, platform: this.platform, ...(this.o.arch ? { arch: this.o.arch } : {}), ...(this.o.runtimes?.[runtime] ? { release: this.o.runtimes[runtime] } : {}) });
      this.o.log?.info(`acp registry: using Luotsi's own ${runtime} ${r.version} for ${entry.id}`);
      return kind === 'npx'
        ? { command: r.node!, argsFirst: [r.npmCli!], pathFirst: [r.binDir], node: r.node! }
        : { command: r.uv!, argsFirst: [], pathFirst: [r.binDir] };
    } catch (e) {
      this.o.log?.warn(`acp registry: could not set up ${runtime} for ${entry.id}`, e instanceof Error ? e.message : String(e));
      const hint = runnerInstallHint(kind, this.platform);
      const what = kind === 'npx' ? 'npm, which comes with Node.js' : "uv, Python's package manager";
      const tool = kind === 'npx' ? 'Node.js' : 'uv';
      throw hint
        ? new RegistryInstallError('needsToolHint', { name: entry.name, what, tool, hint }, `${entry.name} installs with ${what}. Install ${tool} (${hint}), then add it again.`)
        : new RegistryInstallError('needsTool', { name: entry.name, what, tool }, `${entry.name} installs with ${what}. Install ${tool}, then add it again.`);
    }
  }

  /**
   * Install an `npx` entry's npm package or a `uvx` entry's Python package at its pinned version into the agent's own
   * folder (`npm install --global --prefix …`, `uv tool install` with its tool and bin folders there), once; returns
   * how it starts. Installed in place (a venv's scripts name their own absolute path), its folder removed when the
   * install fails, and reused only once it finished. With Luotsi's own Node.js, the agent's script runs on it.
   */
  private async installPackage(entry: RegistryEntry, kind: 'npx' | 'uvx', spec: string): Promise<{ command: string; args: string[] }> {
    const dir = join(this.o.agentsDir, entry.id, entry.version);
    const name = packageName(spec);
    const nodeMark = join(dir, '.node');
    const find = (): { command: string; args: string[] } | undefined => {
      if (kind === 'uvx') { const c = uvBin(join(dir, 'uv', 'bin'), name, entry.id, this.platform); return c ? { command: c, args: [] } : undefined; }
      let node: string | undefined;
      try { node = readFileSync(nodeMark, 'utf8').trim() || undefined; } catch { /* the machine's own */ }
      if (node && existsSync(node)) {
        const script = npmBinScript(join(dir, 'npm'), name, entry.id, this.platform);
        return script ? { command: node, args: [script] } : undefined;
      }
      const c = npmBin(join(dir, 'npm'), name, entry.id, this.platform);
      return c ? { command: c, args: [] } : undefined;
    };
    const ready = existsSync(join(dir, INSTALLED_MARK)) ? find() : undefined;
    if (ready) {
      this.dropOldVersions(entry);
      return ready;
    }
    const tool = await this.tool(entry, kind);
    const toolName = kind === 'npx' ? 'npm' : 'uv';
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    if (tool.node) writeFileSync(nodeMark, tool.node);
    const res = kind === 'npx'
      ? await this.runner.run(tool.command, [...tool.argsFirst, 'install', '--global', '--prefix', join(dir, 'npm'), '--no-audit', '--no-fund', '--loglevel=error', spec], { npm_config_update_notifier: 'false' }, PACKAGE_INSTALL_MS, tool.pathFirst)
      : await this.runner.run(tool.command, [...tool.argsFirst, 'tool', 'install', '--force', uvSpec(spec)], { UV_TOOL_DIR: join(dir, 'uv', 'tools'), UV_TOOL_BIN_DIR: join(dir, 'uv', 'bin'), UV_NO_PROGRESS: '1', ...(tool.pathFirst.length ? { UV_PYTHON_INSTALL_DIR: join(this.o.runtimesDir, 'python') } : {}) }, PACKAGE_INSTALL_MS, tool.pathFirst);
    const run = res.ok ? find() : undefined;
    if (!run) {
      rmSync(dir, { recursive: true, force: true });
      const root = dirname(dir);
      if (existsSync(root) && !readdirSync(root).length) rmSync(root, { recursive: true, force: true });
      const why = res.output.split('\n').filter((l) => l.trim()).slice(-3).join(' ').slice(0, 400);
      if (res.ok) throw new RegistryInstallError('noCommand', { name: entry.name }, `${entry.name}'s package has no command to run.`);
      throw why
        ? new RegistryInstallError('installFailedWhy', { name: entry.name, tool: toolName, error: why }, `Could not install ${entry.name} with ${toolName}: ${why}`)
        : new RegistryInstallError('installFailed', { name: entry.name, tool: toolName }, `Could not install ${entry.name} with ${toolName}.`);
    }
    writeFileSync(join(dir, INSTALLED_MARK), `${spec}\n`);
    this.dropOldVersions(entry);
    return run;
  }

  /** Remove the agent's other versions (best effort: a running one may hold its files on Windows). */
  private dropOldVersions(entry: RegistryEntry): void {
    const root = join(this.o.agentsDir, entry.id);
    let versions: string[] = [];
    try { versions = readdirSync(root); } catch { return; }
    for (const v of versions) {
      if (v === entry.version) continue;
      try { rmSync(join(root, v), { recursive: true, force: true }); } catch (e) { this.o.log?.warn(`acp registry: could not remove ${entry.id} ${v}`, e instanceof Error ? e.message : String(e)); }
    }
  }
}

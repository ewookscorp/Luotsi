/**
 * The ACP registry outside any app: the snapshot that ships, which entries run where and why not, and installing a
 * package agent on a machine with no npm or uv (AppuBot's own Node.js or uv, checked and unpacked once).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  REGISTRY_BUILTIN_OF, REGISTRY_SNAPSHOT, RegistryEntrySchema, RegistryInstaller, chooseInstall, cleanRegistryIcon, registryAvailability,
  registryPlatforms, runtimeRelease, type PackageRunner, type RegistryEntry,
} from './index';

const entry = (over: Partial<RegistryEntry> & Pick<RegistryEntry, 'id'>): RegistryEntry => ({ name: over.id, version: '1.0.0', distribution: {}, ...over });

describe('the registry snapshot', () => {
  it('parses whole, with clean icons, the built-ins and every distribution kind in it', () => {
    expect(REGISTRY_SNAPSHOT.entries.length).toBeGreaterThan(30);
    for (const e of REGISTRY_SNAPSHOT.entries) expect(RegistryEntrySchema.safeParse(e).success, e.id).toBe(true);
    for (const svg of Object.values(REGISTRY_SNAPSHOT.icons)) expect(cleanRegistryIcon(svg)).toBe(svg.trim());
    const ids = new Set(REGISTRY_SNAPSHOT.entries.map((e) => e.id));
    for (const id of Object.keys(REGISTRY_BUILTIN_OF)) expect(ids.has(id), id).toBe(true);
    const kinds = new Set(REGISTRY_SNAPSHOT.entries.map((e) => chooseInstall(e, 'linux-x86_64')?.kind));
    expect([...kinds].sort()).toEqual(['binary', 'npx', 'uvx']);
  });
});

describe('availability', () => {
  it('adds what has a way to run here, names built-ins, and says why not for the rest', () => {
    const bin = entry({ id: 'zap', distribution: { binary: { 'darwin-aarch64': { archive: 'https://x.test/z.tgz', cmd: './z' } } } });
    expect(registryAvailability(bin, 'darwin-aarch64')).toMatchObject({ ok: true, install: { kind: 'binary' } });
    expect(registryAvailability(bin, 'windows-x86_64')).toEqual({ ok: false, reason: 'platform' });
    expect(registryPlatforms(bin)).toEqual(['darwin-aarch64']);
    const npx = entry({ id: 'gem', distribution: { npx: { package: 'gem@1.0.0' } } });
    expect(registryAvailability(npx, 'windows-aarch64')).toMatchObject({ ok: true, install: { kind: 'npx' } });
    expect(registryPlatforms(npx)).toBe('any');
    expect(registryAvailability(entry({ id: 'claude-acp', distribution: { npx: { package: 'c@1' } } }))).toMatchObject({ ok: true, builtinId: 'claude-code' });
    expect(registryAvailability(entry({ id: 'opencode-v2', distribution: { npx: { package: 'o@1' } } }))).toEqual({ ok: false, reason: 'alias', aliasOf: 'opencode' });
  });

  it('knows a pinned Node.js and uv for every desktop platform', () => {
    for (const platform of ['darwin', 'linux', 'win32']) {
      for (const arch of ['arm64', 'x64']) {
        for (const kind of ['node', 'uv'] as const) {
          const r = runtimeRelease(kind, platform, arch);
          expect(r?.url, `${kind} ${platform}-${arch}`).toMatch(/^https:\/\/(nodejs\.org|github\.com)\//);
          expect(r?.sha256).toMatch(/^[0-9a-f]{64}$/);
        }
      }
    }
    expect(runtimeRelease('uv', 'linux', 'riscv64')).toBeUndefined();
  });
});

describe('installing without npm or uv on the machine', () => {
  let root: string;
  const TAR = process.platform === 'win32' ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : '/usr/bin/tar';
  const served = new Map<string, Buffer>();
  const fetchFn = (async (input: string | URL | Request) => {
    const body = served.get(String(input instanceof Request ? input.url : input));
    return body ? new Response(new Uint8Array(body)) : new Response('missing', { status: 404 });
  }) as typeof fetch;
  const runs: { command: string; args: string[]; env: Record<string, string>; pathFirst?: string[] }[] = [];

  /** A tarball of `files` (relative path → text), served at `url`; returns its sha256. */
  function serveTar(url: string, files: Record<string, string>): string {
    const dir = mkdtempSync(join(root, 'tar-'));
    for (const [rel, text] of Object.entries(files)) { mkdirSync(join(dir, rel, '..'), { recursive: true }); writeFileSync(join(dir, rel), text); }
    const file = join(root, `${createHash('sha1').update(url).digest('hex')}.tar.gz`);
    execFileSync(TAR, ['-czf', file, '-C', dir, Object.keys(files)[0]!.split('/')[0]!]);
    const buf = readFileSync(file);
    served.set(url, buf);
    return createHash('sha256').update(buf).digest('hex');
  }

  /** npm and uv aren't on this machine; installs lay out what they would. */
  const runner: PackageRunner = {
    which: async () => undefined,
    async run(command, args, env, _ms, pathFirst) {
      runs.push({ command, args, env, ...(pathFirst ? { pathFirst } : {}) });
      if (args.includes('--prefix')) {
        const pkg = join(args[args.indexOf('--prefix') + 1]!, 'lib', 'node_modules', 'gem');
        mkdirSync(join(pkg, 'dist'), { recursive: true });
        writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'gem', bin: { gem: 'dist/cli.js' } }));
        writeFileSync(join(pkg, 'dist', 'cli.js'), '');
        return { ok: true, output: '' };
      }
      mkdirSync(env.UV_TOOL_BIN_DIR!, { recursive: true });
      writeFileSync(join(env.UV_TOOL_BIN_DIR!, 'snake'), '');
      return { ok: true, output: '' };
    },
  };

  beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'appubot-reg-')); });
  afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  it("installs an npm agent with AppuBot's own Node.js and runs its script on it", async () => {
    const url = 'https://nodejs.test/node.tar.gz';
    const sha256 = serveTar(url, { 'node-v9/bin/node': '', 'node-v9/lib/node_modules/npm/bin/npm-cli.js': '' });
    const installer = new RegistryInstaller({ agentsDir: join(root, 'agents'), runtimesDir: join(root, 'runtimes'), fetch: fetchFn, runner, platform: 'linux', runtimes: { node: { url, sha256, version: '9.0.0' } } });
    const e = entry({ id: 'gem', distribution: { npx: { package: 'gem@1.0.0', args: ['--acp'] } } });
    const got = await installer.install(e, chooseInstall(e)!);
    const base = join(root, 'runtimes', 'node-9.0.0', 'node-v9');
    expect(runs.at(-1)).toMatchObject({ command: join(base, 'bin', 'node'), args: [join(base, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'), 'install', '--global', '--prefix', join(root, 'agents', 'gem', '1.0.0', 'npm'), '--no-audit', '--no-fund', '--loglevel=error', 'gem@1.0.0'], pathFirst: [join(base, 'bin')] });
    expect(got).toEqual({ command: join(base, 'bin', 'node'), args: [join(root, 'agents', 'gem', '1.0.0', 'npm', 'lib', 'node_modules', 'gem', 'dist', 'cli.js'), '--acp'], env: {}, kind: 'npx' });
    // a second add reuses both the runtime and the install
    const n = runs.length;
    expect(await installer.install(e, chooseInstall(e)!)).toEqual(got);
    expect(runs.length).toBe(n);
  });

  it("installs a Python agent with AppuBot's own uv, its Python kept beside it", async () => {
    const url = 'https://uv.test/uv.tar.gz';
    const sha256 = serveTar(url, { 'uv-x/uv': '' });
    const installer = new RegistryInstaller({ agentsDir: join(root, 'agents'), runtimesDir: join(root, 'runtimes'), fetch: fetchFn, runner, platform: 'linux', runtimes: { uv: { url, sha256, version: '0.0.1' } } });
    const e = entry({ id: 'snake', distribution: { uvx: { package: 'snake==1.0.0' } } });
    const got = await installer.install(e, chooseInstall(e)!);
    expect(runs.at(-1)).toMatchObject({ command: join(root, 'runtimes', 'uv-0.0.1', 'uv-x', 'uv'), args: ['tool', 'install', '--force', 'snake==1.0.0'], env: { UV_PYTHON_INSTALL_DIR: join(root, 'runtimes', 'python') } });
    expect(got.command).toBe(join(root, 'agents', 'snake', '1.0.0', 'uv', 'bin', 'snake'));
  });

  it('says what to install when the runtime download fails its checksum, and leaves nothing behind', async () => {
    const url = 'https://uv.test/bad.tar.gz';
    serveTar(url, { 'uv-y/uv': '' });
    const installer = new RegistryInstaller({ agentsDir: join(root, 'agents'), runtimesDir: join(root, 'runtimes'), fetch: fetchFn, runner, platform: 'darwin', runtimes: { uv: { url, sha256: '0'.repeat(64), version: '0.0.2' } } });
    const e = entry({ id: 'snake2', distribution: { uvx: { package: 'snake2==1.0.0' } } });
    await expect(installer.install(e, chooseInstall(e)!)).rejects.toMatchObject({ code: 'needsToolHint', params: { hint: 'brew install uv' } });
    expect(existsSync(join(root, 'runtimes', 'uv-0.0.2'))).toBe(false);
    expect(existsSync(join(root, 'agents', 'snake2'))).toBe(false);
  });
});

/**
 * A Node.js or uv of AppuBot's own, for installing a registry agent's npm or Python package on a machine that has
 * neither (a Mac without Node.js, a cloud computer without uv). Each is a pinned release from its maker
 * (nodejs.org, astral-sh/uv on GitHub), checked against the sha256 pinned here, unpacked once into
 * `<dir>/<kind>-<version>` and reused. uv brings its own Python when the agent needs one.
 */
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { downloadChecked, unpack } from './files';

export type RuntimeKind = 'node' | 'uv';

export const NODE_RUNTIME_VERSION = '24.22.2';
export const UV_RUNTIME_VERSION = '0.13.4';

/** `<platform>-<arch>` → the release file and its sha256 (from nodejs.org's SHASUMS256.txt and uv's .sha256 files). */
const NODE_BUILDS: Record<string, { file: string; sha256: string }> = {
  'darwin-arm64': { file: `node-v${NODE_RUNTIME_VERSION}-darwin-arm64.tar.gz`, sha256: 'aa9549349e47dffaa42dcf95d6e06ade8c4bdafc980979883b88767670df385a' },
  'darwin-x64': { file: `node-v${NODE_RUNTIME_VERSION}-darwin-x64.tar.gz`, sha256: 'd5e336d588c45be0c37dbd52cc29895593009ca4997a77a1fd02815131ed0e52' },
  'linux-arm64': { file: `node-v${NODE_RUNTIME_VERSION}-linux-arm64.tar.gz`, sha256: '95c264150aceb7f3437a29fd6984924f5f8d1511ea3cbd6c508b83f6c555dae2' },
  'linux-x64': { file: `node-v${NODE_RUNTIME_VERSION}-linux-x64.tar.gz`, sha256: '361718c444e49af2ca5a110c83ba6a8901143f23ab285ebbef0341f391f482a9' },
  'win32-arm64': { file: `node-v${NODE_RUNTIME_VERSION}-win-arm64.zip`, sha256: 'f47968c213105077f64c6510f007632c0ca2574802a0b5067c327c49abe1c468' },
  'win32-x64': { file: `node-v${NODE_RUNTIME_VERSION}-win-x64.zip`, sha256: 'ca1bff5d8ead13c9f2ea404a176db46bd430704d5b5113734049fa365e7799e2' },
};
const UV_BUILDS: Record<string, { file: string; sha256: string }> = {
  'darwin-arm64': { file: 'uv-aarch64-apple-darwin.tar.gz', sha256: 'e0b1d4743ce64c55d9f0f4a444afa6b81125680070ee04e853fcd0f6c1ebf8f1' },
  'darwin-x64': { file: 'uv-x86_64-apple-darwin.tar.gz', sha256: '7be2dcd316122f4b3e5a0a7889f6248266c14425374e105ff7dc9779184603a6' },
  'linux-arm64': { file: 'uv-aarch64-unknown-linux-gnu.tar.gz', sha256: '1ae72b4718729e2ccc4f1ae2c6d1e531ca8467800e0546e9130b3886023a60ab' },
  'linux-x64': { file: 'uv-x86_64-unknown-linux-gnu.tar.gz', sha256: '2b428396f12572d4429cf210ca234dd599a33b3af0958a4d5ed569d63e3f344f' },
  'win32-arm64': { file: 'uv-aarch64-pc-windows-msvc.zip', sha256: 'c4bc5a9534b2bb6a12fe29ea748445e1a6f9cb7bb275211c4fb74c52ecf317a5' },
  'win32-x64': { file: 'uv-x86_64-pc-windows-msvc.zip', sha256: 'ccec7508a07d9933d7cb1261880633efcf1f30d6e6eddab21823f1dae6f23225' },
};

/** Where a runtime's release is, and its pinned sha256; undefined on a platform it has no build for. */
export interface RuntimeRelease { url: string; sha256: string; version: string }

export function runtimeRelease(kind: RuntimeKind, platform: string, arch: string): RuntimeRelease | undefined {
  const b = (kind === 'node' ? NODE_BUILDS : UV_BUILDS)[`${platform}-${arch}`];
  if (!b) return undefined;
  return kind === 'node'
    ? { url: `https://nodejs.org/dist/v${NODE_RUNTIME_VERSION}/${b.file}`, sha256: b.sha256, version: NODE_RUNTIME_VERSION }
    : { url: `https://github.com/astral-sh/uv/releases/download/${UV_RUNTIME_VERSION}/${b.file}`, sha256: b.sha256, version: UV_RUNTIME_VERSION };
}

export interface Runtime {
  version: string;
  /** the folder to put first on PATH while it runs */
  binDir: string;
  node?: string;
  /** npm's own script, run with `node` (no shim, so it works the same on every platform) */
  npmCli?: string;
  uv?: string;
}

/** The programs inside an unpacked runtime folder, when they are all there. */
export function runtimeIn(kind: RuntimeKind, dir: string, platform: string, version: string): Runtime | undefined {
  const win = platform === 'win32';
  let top: string | undefined;
  try { top = readdirSync(dir).find((f) => !f.startsWith('.')); } catch { return undefined; }
  if (!top) return undefined;
  const base = join(dir, top);
  if (kind === 'node') {
    const binDir = win ? base : join(base, 'bin');
    const node = join(binDir, win ? 'node.exe' : 'node');
    const npmCli = win ? join(base, 'node_modules', 'npm', 'bin', 'npm-cli.js') : join(base, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
    return existsSync(node) && existsSync(npmCli) ? { version, binDir, node, npmCli } : undefined;
  }
  // uv's tarballs hold `uv-<triple>/uv`, its zips `uv.exe` at the top
  const uv = win ? join(dir, 'uv.exe') : join(base, 'uv');
  return existsSync(uv) ? { version, binDir: win ? dir : base, uv } : undefined;
}

/** AppuBot's own `kind`, downloaded and unpacked into `<dir>/<kind>-<version>` the first time. */
export async function ensureRuntime(kind: RuntimeKind, o: { dir: string; fetch: typeof fetch; platform?: string; arch?: string; release?: RuntimeRelease }): Promise<Runtime> {
  const platform = o.platform ?? process.platform;
  const arch = o.arch ?? process.arch;
  const rel = o.release ?? runtimeRelease(kind, platform, arch);
  if (!rel) throw new Error(`No ${kind} build for ${platform}-${arch}`);
  const dir = join(o.dir, `${kind}-${rel.version}`);
  const have = runtimeIn(kind, dir, platform, rel.version);
  if (have) return have;
  const partial = `${dir}.partial`;
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true });
  const file = join(o.dir, `.${kind}-${rel.version}.download`);
  try {
    await downloadChecked(o.fetch, rel.url, file, rel.sha256, kind === 'node' ? 'Node.js' : 'uv');
    await unpack(rel.url, file, partial, kind === 'node' ? 'Node.js' : 'uv');
    rmSync(file, { force: true });
    rmSync(dir, { recursive: true, force: true });
    renameSync(partial, dir);
  } catch (e) {
    rmSync(partial, { recursive: true, force: true });
    rmSync(file, { force: true });
    throw e;
  }
  const got = runtimeIn(kind, dir, platform, rel.version);
  if (!got) throw new Error(`The ${kind} download has no program in it`);
  return got;
}

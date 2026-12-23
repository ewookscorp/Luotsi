/**
 * Downloading and unpacking a registry agent's build or a runtime: a checked download and the machine's own unpacker.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { win32 } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

const MAX_DOWNLOAD_BYTES = 1024 * 1024 * 1024;
/** a whole download (Antigravity's Linux build is ~340 MB) */
const DOWNLOAD_MS = 30 * 60_000;

/** What went wrong, as a code and its values, so each app words it in its own language. `message` is the English. */
export type RegistryInstallErrorCode =
  | 'cantUnpack' | 'needsTool' | 'needsToolHint' | 'noCommand' | 'installFailed' | 'installFailedWhy'
  | 'downloadFailed' | 'checksum' | 'outside' | 'missingCmd';

export class RegistryInstallError extends Error {
  constructor(readonly code: RegistryInstallErrorCode, readonly params: Record<string, string | number>, message: string) {
    super(message);
    this.name = 'RegistryInstallError';
  }
}

export const isArchive = (url: string) => /\.(zip|tar|tgz|tar\.gz|tbz2?|tar\.bz2|txz|tar\.xz)$/i.test(new URL(url).pathname);

/**
 * The programs that can unpack `file` (the archive at `url`) into `dir` here, in the order to try them (the next one
 * only when one isn't installed). macOS: its bsdtar, which reads zip and tar (gz/bz2/xz) alike and refuses absolute and
 * `..` paths. Windows (10 1803+): its own bsdtar, System32's tar.exe. Linux: GNU tar for tarballs, which can't read
 * zip; zips go to unzip, else bsdtar, else Python's zipfile (all three drop `..` and absolute paths too).
 */
export function unpackCommands(url: string, file: string, dir: string, platform: string = process.platform, env: NodeJS.ProcessEnv = process.env): { command: string; args: string[] }[] {
  const tar = (command: string) => ({ command, args: ['-xf', file, '-C', dir] });
  if (platform === 'darwin') return [tar('/usr/bin/tar')];
  if (platform === 'win32') return [tar(win32.join(env.SystemRoot || env.SYSTEMROOT || 'C:\\Windows', 'System32', 'tar.exe'))];
  if (/\.zip$/i.test(new URL(url).pathname)) {
    return [
      { command: 'unzip', args: ['-q', '-o', file, '-d', dir] },
      tar('bsdtar'),
      { command: 'python3', args: ['-I', '-m', 'zipfile', '-e', file, dir] },
    ];
  }
  return existsSync('/usr/bin/tar') ? [tar('/usr/bin/tar'), tar('tar')] : [tar('tar')];
}

/** Unpack with the first of `unpackCommands` that is installed. */
export async function unpack(url: string, file: string, dir: string, name: string): Promise<void> {
  const tried: string[] = [];
  for (const c of unpackCommands(url, file, dir)) {
    try {
      await promisify(execFile)(c.command, c.args, { timeout: 5 * 60_000, windowsHide: true });
      return;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      tried.push(c.command);
    }
  }
  throw new RegistryInstallError('cantUnpack', { name, tools: tried.join(', ') }, `Could not unpack ${name}: none of ${tried.join(', ')} is installed.`);
}

/** A download into `file`, checked against `sha256` when given; at most `MAX_DOWNLOAD_BYTES`. */
export async function downloadChecked(fetchFn: typeof fetch, url: string, file: string, sha256: string | undefined, name: string): Promise<void> {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(DOWNLOAD_MS) });
  if (!res.ok || !res.body) throw new RegistryInstallError('downloadFailed', { name, status: res.status }, `Could not download ${name} (${res.status}).`);
  const hash = createHash('sha256');
  let size = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _enc, done) {
      size += chunk.length;
      if (size > MAX_DOWNLOAD_BYTES) return done(new Error('download too large'));
      hash.update(chunk);
      done(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), meter, createWriteStream(file));
  const got = hash.digest('hex');
  if (sha256 && got.toLowerCase() !== sha256.toLowerCase()) {
    throw new RegistryInstallError('checksum', { name }, `${name}'s download doesn't match the registry's checksum, so it was not installed.`);
  }
}

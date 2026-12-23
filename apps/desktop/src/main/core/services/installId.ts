/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
/**
 * This computer's install id for the Luotsi account: the machine's own id (macOS IOPlatformUUID, Windows MachineGuid,
 * Linux /etc/machine-id), hashed with an Luotsi prefix, so it stays the same across reinstalls and never reveals the
 * machine id itself. It goes only with a sign-in (`POST /v1/auth/token`), where the backend hashes it again and counts
 * the free hour and the trial once per device; it is never shown. Where the machine id can't be read, a random id kept
 * in `<dataDir>/install-id.json` stands in.
 */
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from '../store';

const run = (file: string, args: string[]): Promise<string> =>
  new Promise((resolve) => execFile(file, args, { timeout: 3000, windowsHide: true }, (err, out) => resolve(err ? '' : String(out))));

const readText = (path: string): string => { try { return readFileSync(path, 'utf8'); } catch { return ''; } };

/** the operating system's id for this machine, or null */
export async function machineId(platform: NodeJS.Platform = process.platform): Promise<string | null> {
  let id = '';
  if (platform === 'darwin') id = /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(await run('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice']))?.[1] ?? '';
  else if (platform === 'win32') id = /MachineGuid\s+REG_SZ\s+(\S+)/i.exec(await run(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe'), ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64']))?.[1] ?? '';
  else id = readText('/etc/machine-id').trim() || readText('/var/lib/dbus/machine-id').trim();
  return /^[\w-]{8,}$/.test(id) ? id : null;
}

/** the hashed install id (43 base64url characters); `readMachineId` is swapped in tests */
export async function installIdFor(dataDir: string, readMachineId: () => Promise<string | null> = () => machineId()): Promise<string> {
  let source = await readMachineId().catch(() => null);
  if (!source) {
    const file = join(dataDir, 'install-id.json');
    try { const raw = JSON.parse(readText(file)) as { id?: unknown }; if (typeof raw.id === 'string' && /^[\w-]{16,80}$/.test(raw.id)) source = raw.id; } catch { /* none yet */ }
    if (!source) {
      source = randomBytes(24).toString('base64url');
      try { writeFileAtomic(file, JSON.stringify({ id: source }), 0o600); } catch { /* a new one next time */ }
    }
  }
  return createHash('sha256').update(`appubot-install:v1:${source}`).digest('base64url');
}

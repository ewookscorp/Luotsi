// Luotsi: avoid expensive installed-app enumeration for standard Windows browsers.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { win32 } from 'node:path';

export function browserCommand(name: string, urls: string[], env = process.env, exists = existsSync) {
  const key = name.trim().toLowerCase().replace(/\.exe$/, '');
  const relative = ['chrome', 'google chrome'].includes(key) ? 'Google/Chrome/Application/chrome.exe'
    : ['edge', 'msedge', 'microsoft edge'].includes(key) ? 'Microsoft/Edge/Application/msedge.exe'
    : undefined;
  if (!relative || urls.length > 1 || urls.some(url => !/^https?:\/\//i.test(url) || !URL.canParse(url))) return;
  for (const root of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA]) {
    if (!root || !win32.isAbsolute(root)) continue;
    const file = win32.join(root, relative);
    if (exists(file)) return { file, image: win32.basename(file) };
  }
}

export async function launchWindowsBrowser({ name, urls = [] }: { name?: string; urls?: string[] }) {
  const cmd = name && browserCommand(name, urls);
  if (!cmd) return;
  const child = spawn(cmd.file, ['--new-window', ...urls], { shell: false, stdio: 'ignore', detached: true });
  await new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('spawn', resolve);
  });
  child.unref();
  return { pid: child.pid!, image: cmd.image };
}

import type { LuotsiRelease } from '../../preload/api';

type Asset = { name: string; state: string; size: number };
type Release = { tag_name: string; draft: boolean; prerelease: boolean; assets: Asset[] };

function parts(version: string) {
  if (!/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.test(version)) throw Error('Invalid version');
  return version.split('.').map(Number);
}

function newer(a: string, b: string) {
  const x = parts(a), y = parts(b);
  return (x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!) > 0;
}

// Only accept expected installer names. Remote URLs, markup and release bodies never enter the UI.
export function findRelease(data: unknown, current: string, previews: boolean, platform: string, arch: string, appImage: boolean): LuotsiRelease | null {
  parts(current);
  if (!Array.isArray(data)) throw Error('Unexpected release response');
  let best: LuotsiRelease | null = null;
  let pending = false;
  for (const release of data as Release[]) {
    if (release?.draft === true) continue;
    if (release?.draft !== false || typeof release.prerelease !== 'boolean' || !Array.isArray(release.assets)) throw Error('Malformed release');
    if ((release.prerelease && !previews) || !/^v\d+\.\d+\.\d+$/.test(release.tag_name)) continue;
    const version = release.tag_name.slice(1);
    if (!newer(version, best?.version ?? current)) continue;
    const files: Record<string, string> = {
      'win32-x64': 'Luotsi-Setup-' + version + '-x64.exe',
      'win32-arm64': 'Luotsi-Setup-' + version + '-arm64.exe',
      'darwin-arm64': 'Luotsi-' + version + '-arm64.dmg',
      'darwin-x64': 'Luotsi-' + version + '-x64.dmg',
      'linux-x64': appImage ? 'Luotsi-' + version + '-x86_64.AppImage' : 'luotsi_' + version + '_amd64.deb',
      'linux-arm64': appImage ? 'Luotsi-' + version + '-arm64.AppImage' : 'luotsi_' + version + '_arm64.deb',
    };
    const file = files[platform + '-' + arch];
    const ready = (name: string) => release.assets.some(a => a.name === name && a.state === 'uploaded' && a.size > 0);
    if (!file || !ready(file) || !ready('SHA256SUMS.txt')) { pending = true; continue; }
    best = { version, file, preview: release.prerelease };
  }
  return best ?? (pending ? { pending: true } : null);
}

export async function checkLuotsi(current: string, previews: boolean) {
  const response = await fetch('https://api.github.com/repos/ewookscorp/Luotsi/releases?per_page=100', {
    redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(12000),
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Luotsi-Update-Check' },
  });
  if (!response.ok) throw Error('Release check failed');
  return findRelease(await response.json(), current, previews, process.platform, process.arch, !!process.env.APPIMAGE);
}

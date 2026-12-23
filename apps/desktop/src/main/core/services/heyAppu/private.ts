/**
 * Private mode's one app: `settings.heyAppu.privateApp` (a bundle id, or the path of the app) found among the apps
 * running now, fresh for every run (the app may have quit or restarted since). A run binds the frame stream to what
 * this finds (`HeyAppuHelper.startStream({ private })`), and from then on the helper crops frames to that app's windows
 * and sends nothing to any other app. Nothing is guessed: when the app isn't running, more than one copy of it is, or
 * it shows no window, the answer says which and the run stops.
 */
import type { HeyAppuAppRef } from '@appubot/protocol';

/** A running app with its path and how many windows it shows now. */
export type RunningApp = HeyAppuAppRef & { path?: string; windows: number };

/** The running apps (macOS: `MacHeyAppuHelper`). */
export interface RunningApps {
  runningApps(): Promise<RunningApp[]>;
}

export type PrivateMiss = 'not-running' | 'ambiguous' | 'no-window';
export type PrivateApp = { ok: true; app: HeyAppuAppRef } | { ok: false; reason: PrivateMiss };

const isPath = (setting: string): boolean => setting.includes('/');
const trimPath = (p: string): string => p.replace(/\/+$/, '').toLowerCase();

/** The app's name as the person knows it: the path's last part without `.app`, else the bundle id. */
export function privateAppName(setting: string): string {
  const s = setting.trim();
  if (!isPath(s)) return s;
  const last = s.replace(/\/+$/, '').split('/').pop() ?? s;
  return last.replace(/\.app$/i, '') || s;
}

/** The one running app the setting names: by path when it has a slash, else by bundle id (both in any case). */
export function matchPrivateApp(setting: string, apps: readonly RunningApp[]): PrivateApp {
  const want = setting.trim();
  const matches = apps.filter((a) => (isPath(want) ? !!a.path && trimPath(a.path) === trimPath(want) : a.bundleId?.toLowerCase() === want.toLowerCase()));
  if (matches.length === 0) return { ok: false, reason: 'not-running' };
  if (matches.length > 1) return { ok: false, reason: 'ambiguous' };
  const { path: _path, windows, ...app } = matches[0]!;
  return windows > 0 ? { ok: true, app } : { ok: false, reason: 'no-window' };
}

export async function resolvePrivateApp(apps: RunningApps, setting: string): Promise<PrivateApp> {
  return matchPrivateApp(setting, await apps.runningApps());
}

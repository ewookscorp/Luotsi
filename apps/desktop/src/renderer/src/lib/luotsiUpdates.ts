import { create } from 'zustand';
import type { LuotsiRelease } from '../../../preload/api';
import { native } from './native';

const key = 'luotsi.release.preferences.v1';
export const day = 86400000;
type Preferences = { auto: boolean; previews: boolean; last: number; dismissed: string; until: number };
type State = Preferences & { busy: boolean; failed: boolean; checked: boolean; offer: LuotsiRelease | null; notify: boolean };

function read(): Preferences {
  let prefs: Partial<Preferences> = {};
  try { prefs = JSON.parse(localStorage.getItem(key) || '{}') ?? {}; } catch { /* use defaults */ }
  return {
    auto: prefs.auto !== false, previews: prefs.previews !== false,
    last: Number.isFinite(prefs.last) ? prefs.last! : 0,
    dismissed: typeof prefs.dismissed === 'string' ? prefs.dismissed : '',
    until: Number.isFinite(prefs.until) ? prefs.until! : 0,
  };
}

export const useUpdates = create<State>(() => ({ ...read(), busy: false, failed: false, checked: false, offer: null, notify: false }));
const { getState, setState } = useUpdates;
function save() {
  const { auto, previews, last, dismissed, until } = getState();
  try { localStorage.setItem(key, JSON.stringify({ auto, previews, last, dismissed, until })); } catch { /* session only */ }
}

let generation = 0;
export function configureUpdates(change: Partial<Pick<Preferences, 'auto' | 'previews'>>) {
  generation++;
  setState({ ...change, busy: false, notify: false, failed: false,
    ...(change.previews !== undefined ? { offer: null, checked: false, last: 0 } : {}) });
  save();
  if (getState().auto) void checkUpdates(false);
}

export function remindLater() {
  const offer = getState().offer;
  if (!offer || offer.pending) return;
  setState({ dismissed: offer.version, until: Date.now() + day, notify: false });
  save();
}

export async function checkUpdates(manual: boolean) {
  const { busy, previews, auto } = getState();
  const check = native().checkLuotsi;
  if (!check || busy || (!manual && !auto)) return;
  const request = ++generation;
  setState({ busy: true, failed: false });
  try {
    const offer = await check(previews);
    if (request !== generation) return;
    const { dismissed, until } = getState();
    const last = Date.now();
    const notify = !!offer && !offer.pending && !manual && (offer.version !== dismissed || last >= until);
    setState({ offer, last, busy: false, checked: true, notify });
    save();
  } catch {
    if (request === generation) setState({ busy: false, failed: true });
  }
}

export function watchUpdates() {
  let daily: ReturnType<typeof setInterval> | undefined;
  const first = setTimeout(() => {
    void checkUpdates(false);
    daily = setInterval(() => void checkUpdates(false), day);
  }, 15000);
  return () => { clearTimeout(first); clearInterval(daily); };
}

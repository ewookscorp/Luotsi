import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { DockIconHost } from './appIcon';

vi.mock('electron', () => ({ app: {}, nativeTheme: {}, systemPreferences: {} }));
const { darkIconStyle, dockIcon, drawsDockIcon, followDockIcon } = await import('./appIcon');

const RES = '/res';
const LIGHT = join(RES, 'dock-icon.png');
const DARK = join(RES, 'dock-icon-dark.png');

function host(over: Partial<DockIconHost> & { dark?: boolean; style?: string } = {}): DockIconHost {
  const { dark = false, style, ...rest } = over;
  return { platform: 'darwin', packaged: true, macOS: 15, resources: RES, darkMode: () => dark, iconStyle: () => style, setDock: () => undefined, ...rest };
}

describe('darkIconStyle', () => {
  it('reads the icon style: Default (no value) and the light sides are light, Auto follows dark mode', () => {
    expect(darkIconStyle(undefined, true)).toBe(false);
    expect(darkIconStyle('RegularDark', false)).toBe(true);
    expect(darkIconStyle('RegularAutomatic', true)).toBe(true);
    expect(darkIconStyle('RegularAutomatic', false)).toBe(false);
    expect(darkIconStyle('ClearDark', false)).toBe(true);
    expect(darkIconStyle('ClearLight', true)).toBe(false);
    expect(darkIconStyle('TintedAutomatic', true)).toBe(true);
    expect(darkIconStyle('TintedLight', true)).toBe(false);
  });
});

describe('drawsDockIcon', () => {
  it('leaves macOS 26+ to the bundle’s own icon, and Windows and Linux to theirs', () => {
    expect(drawsDockIcon(host({ macOS: 26 }))).toBe(false);
    expect(drawsDockIcon(host({ macOS: 27 }))).toBe(false);
    expect(drawsDockIcon(host({ platform: 'win32' }))).toBe(false);
    expect(drawsDockIcon(host({ platform: 'linux', packaged: false }))).toBe(false);
  });

  it('draws it on older macOS and in a dev run', () => {
    expect(drawsDockIcon(host({ macOS: 15 }))).toBe(true);
    expect(drawsDockIcon(host({ macOS: 26, packaged: false }))).toBe(true);
  });
});

describe('dockIcon', () => {
  it('older macOS: the dark picture in dark mode, the bundle’s own icon in light mode', () => {
    expect(dockIcon(host({ dark: true }))).toBe(DARK);
    expect(dockIcon(host({ dark: false }))).toBeNull();
  });

  it('older macOS has no icon style: only dark mode counts', () => {
    expect(dockIcon(host({ dark: false, style: 'RegularDark' }))).toBeNull();
  });

  it('a dev run: our icon, light or dark, never Electron’s', () => {
    expect(dockIcon(host({ packaged: false, dark: false }))).toBe(LIGHT);
    expect(dockIcon(host({ packaged: false, dark: true }))).toBe(DARK);
  });

  it('a dev run on macOS 26+ follows the icon style, as the bundle would', () => {
    expect(dockIcon(host({ packaged: false, macOS: 26, dark: true }))).toBe(LIGHT);
    expect(dockIcon(host({ packaged: false, macOS: 26, dark: true, style: 'RegularAutomatic' }))).toBe(DARK);
    expect(dockIcon(host({ packaged: false, macOS: 26, dark: false, style: 'RegularDark' }))).toBe(DARK);
  });
});

function harness(over: Partial<DockIconHost> = {}) {
  const mode = { dark: false };
  let changed: (() => void) | null = null;
  const dock: (string | null)[] = [];
  const stop = followDockIcon((fn) => { changed = fn; return () => { changed = null; }; }, {
    ...host(), darkMode: () => mode.dark, setDock: (f) => { dock.push(f); }, ...over,
  });
  const turn = (dark: boolean) => { mode.dark = dark; changed?.(); };
  return { dock, turn, stop, listening: () => changed !== null };
}

describe('followDockIcon', () => {
  it('leaves the bundle’s own icon alone at launch in light mode', () => {
    expect(harness().dock).toEqual([]);
  });

  it('turns dark with the system, and back', () => {
    const h = harness();
    h.turn(true);
    h.turn(true);
    h.turn(false);
    expect(h.dock).toEqual([DARK, null]);
  });

  it('gives a dev run’s Dock our icon at launch', () => {
    expect(harness({ packaged: false }).dock).toEqual([LIGHT]);
  });

  it('does nothing where the system draws the icon', () => {
    const h = harness({ macOS: 26 });
    h.turn(true);
    expect(h.dock).toEqual([]);
    expect(h.listening()).toBe(false);
  });

  it('stops listening when stopped', () => {
    const h = harness();
    h.stop();
    expect(h.listening()).toBe(false);
  });
});

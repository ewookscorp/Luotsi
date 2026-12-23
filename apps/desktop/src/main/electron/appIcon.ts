/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
/**
 * The Dock's icon follows the system: the orange tile when it is light, the near-black one when it is dark. On macOS 26+
 * the packaged app's own icon (resources/Luotsi.icon in Assets.car) does that by itself in every icon style (Default,
 * Dark, Clear, Tinted), so it is left alone there. Older macOS shows one icon only, so the Dock gets the dark picture
 * while the system is in dark mode; and a dev run, which is Electron's own app, gets ours, following the icon style on
 * macOS 26+ and dark mode before it. Windows and Linux keep the light icon: their app icons don't follow the theme.
 */
import { join } from 'node:path';
import { app, nativeTheme, systemPreferences } from 'electron';

/**
 * Whether macOS 26+ draws app icons dark: System Settings › Appearance › Icon & widget style (`AppleIconAppearanceTheme`,
 * absent for Default), its Auto settings following the system's dark mode. The Clear and Tinted styles count by their
 * light or dark side, the nearest a picture can come.
 */
export function darkIconStyle(theme: string | undefined, darkMode: boolean): boolean {
  if (!theme) return false;
  if (theme.endsWith('Dark')) return true;
  return theme.endsWith('Automatic') && darkMode;
}

export interface DockIconHost {
  platform: NodeJS.Platform;
  packaged: boolean;
  /** the macOS major version (26 for Tahoe) */
  macOS: number;
  /** the app's resources folder, packaged or not */
  resources: string;
  /** the system is in dark mode (not the app's own theme) */
  darkMode(): boolean;
  /** `AppleIconAppearanceTheme` (macOS 26+'s icon style) */
  iconStyle(): string | undefined;
  /** null puts the bundle's own icon back */
  setDock(file: string | null): void;
}

/** Whether this Mac's Dock icon is ours to draw: on macOS before 26 and in a dev run; elsewhere the system draws it. */
export const drawsDockIcon = (host: Pick<DockIconHost, 'platform' | 'packaged' | 'macOS'>): boolean =>
  host.platform === 'darwin' && (!host.packaged || host.macOS < 26);

/** The Dock picture now (null: the bundle's own icon), for a host that `drawsDockIcon`. */
export function dockIcon(host: DockIconHost): string | null {
  const dark = host.macOS >= 26 ? darkIconStyle(host.iconStyle(), host.darkMode()) : host.darkMode();
  if (dark) return join(host.resources, 'dock-icon-dark.png');
  return host.packaged ? null : join(host.resources, 'dock-icon.png');
}

/**
 * Draws the Dock icon now and again on `onChange` when it differs. At launch the bundle's own icon is left as it is;
 * a dev run's Dock would show Electron's, so it always gets ours.
 */
export function followDockIcon(onChange: (fn: () => void) => () => void, host: DockIconHost): () => void {
  if (!drawsDockIcon(host)) return () => undefined;
  let last: string | null | undefined;
  const check = (): void => {
    const file = dockIcon(host);
    if (file === last) return;
    const first = last === undefined;
    last = file;
    if (first && file === null) return;
    host.setDock(file);
  };
  check();
  return onChange(check);
}

const resourcesDir = (): string => (app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources', 'luotsi'));

/** Follows the system's dark mode (and on macOS 26+ its icon style) in the Dock, where the app draws the icon. */
export function startDockIcon(): () => void {
  return followDockIcon(
    (fn) => {
      // the system's appearance turning, its Auto setting included, and coming back to the app after changing the icon
      // style in System Settings
      const id = systemPreferences.subscribeNotification('AppleInterfaceThemeChangedNotification', fn);
      nativeTheme.on('updated', fn);
      app.on('did-become-active', fn);
      return () => { systemPreferences.unsubscribeNotification(id); nativeTheme.off('updated', fn); app.off('did-become-active', fn); };
    },
    {
      platform: process.platform,
      packaged: app.isPackaged,
      macOS: Number(process.getSystemVersion().split('.')[0]) || 0,
      resources: resourcesDir(),
      // the system's own setting, not the app's theme (which sets nativeTheme.themeSource); while the app follows the
      // system, nativeTheme also tells Auto's turns
      darkMode: () => systemPreferences.getUserDefault('AppleInterfaceStyle', 'string') === 'Dark' || (nativeTheme.themeSource === 'system' && nativeTheme.shouldUseDarkColors),
      iconStyle: () => systemPreferences.getUserDefault('AppleIconAppearanceTheme', 'string') || undefined,
      // null puts the bundle's own icon back (Electron's types only list a picture or a path)
      setDock: (file) => app.dock?.setIcon(file as string),
    },
  );
}

/**
 * macOS: the glass behind the main window's frame (the rail and the sidebar; the chat and every page on it are
 * solid). The window always has the system's sidebar vibrancy behind its page (window.ts); on macOS 26 and later our
 * native module (native/appubot-helper/Sources/appubot-glass) lays Liquid Glass (NSGlassEffectView) over that, flush
 * with the window's edges, while the page asks for it (`appubot:windowGlass`, renderer lib/windowGlass.ts). The glass
 * only shows what is in the window, so it never goes without the vibrancy under it. The page lets them show through
 * only while its translucent sidebar is on and the window is in front (renderer lib/appearance.ts): the window's
 * focus and the system's Reduce transparency are passed on to it as they change.
 */
import { join, resolve } from 'node:path';
import { BrowserWindow, app, ipcMain, nativeTheme } from 'electron';
import { mainWindow, onMainWindow } from './window';

interface GlassModule {
  available(): boolean;
  place(handle: Buffer, radius: number): boolean;
  remove(handle: Buffer): void;
}

/** the window's corners on macOS 26, in points; none in full screen */
export const WINDOW_RADIUS = 16;
export const glassRadius = (fullScreen: boolean): number => (fullScreen ? 0 : WINDOW_RADIUS);

let loaded: GlassModule | null | undefined;
function glassModule(): GlassModule | null {
  if (loaded !== undefined) return loaded;
  loaded = null;
  if (process.platform !== 'darwin') return null;
  const file = app.isPackaged
    ? join(process.resourcesPath, 'bin', 'appubot-glass.node')
    : resolve(app.getAppPath(), '../..', 'native', 'appubot-helper', '.build', 'release', 'libappubot-glass.dylib');
  try {
    const m = { exports: {} as GlassModule };
    process.dlopen(m, file);
    if (m.exports.available()) loaded = m.exports;
  } catch { /* a build without it (dev before `swift build`): the vibrancy alone */ }
  return loaded;
}

export function registerWindowGlass(): void {
  /** whether the page asked for the glass, so going in and out of full screen redraws its corners */
  const wanted = new WeakSet<BrowserWindow>();
  const place = (win: BrowserWindow): boolean => {
    const glass = glassModule();
    if (!glass || win.isDestroyed()) return false;
    const handle = win.getNativeWindowHandle();
    if (!wanted.has(win)) { glass.remove(handle); return false; }
    return glass.place(handle, glassRadius(win.isFullScreen()));
  };
  ipcMain.handle('appubot:windowGlass', (e, on: unknown) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || win !== mainWindow()) return false;
    if (on === true) wanted.add(win); else wanted.delete(win);
    return place(win);
  });
  ipcMain.handle('appubot:windowActive', (e) => BrowserWindow.fromWebContents(e.sender)?.isFocused() ?? true);
  onMainWindow((win) => {
    const tell = (active: boolean): void => { if (!win.isDestroyed()) win.webContents.send('appubot:windowActive', active); };
    win.on('focus', () => tell(true));
    win.on('blur', () => tell(false));
    win.on('enter-full-screen', () => { if (wanted.has(win)) place(win); });
    win.on('leave-full-screen', () => { if (wanted.has(win)) place(win); });
  });
  ipcMain.handle('appubot:reducedTransparency', () => nativeTheme.prefersReducedTransparency);
  let reduced = nativeTheme.prefersReducedTransparency;
  nativeTheme.on('updated', () => {
    if (nativeTheme.prefersReducedTransparency === reduced) return;
    reduced = nativeTheme.prefersReducedTransparency;
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('appubot:reducedTransparency', reduced);
  });
}

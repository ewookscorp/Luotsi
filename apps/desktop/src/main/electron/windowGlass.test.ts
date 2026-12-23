import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (e: unknown, ...args: unknown[]) => unknown>();
const theme = Object.assign(new EventEmitter(), { prefersReducedTransparency: false });
const sent: unknown[][] = [];
const win = Object.assign(new EventEmitter(), {
  isDestroyed: () => false, isFocused: () => true,
  webContents: { send: (...a: unknown[]) => sent.push(a) },
});
let watcher: ((w: typeof win) => void) | null = null;
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/repo/apps/desktop' },
  ipcMain: { handle: (ch: string, fn: (e: unknown, ...args: unknown[]) => unknown) => handlers.set(ch, fn) },
  nativeTheme: theme,
  BrowserWindow: { getAllWindows: () => [win], fromWebContents: () => win },
}));
vi.mock('./window', () => ({ mainWindow: () => win, onMainWindow: (fn: (w: typeof win) => void) => { watcher = fn; } }));
const { WINDOW_RADIUS, glassRadius, registerWindowGlass } = await import('./windowGlass');

describe('glassRadius', () => {
  it('follows the window’s corners, square in full screen', () => {
    expect(glassRadius(false)).toBe(WINDOW_RADIUS);
    expect(glassRadius(true)).toBe(0);
  });
});

describe('registerWindowGlass', () => {
  registerWindowGlass();
  watcher?.(win);

  it('off this Mac (no module, as on Linux here): no glass, the vibrancy alone', async () => {
    expect(await handlers.get('appubot:windowGlass')!({}, true)).toBe(false);
  });

  it('tells the page when the window goes behind another and comes back', async () => {
    expect(await handlers.get('appubot:windowActive')!({})).toBe(true);
    sent.length = 0;
    win.emit('blur');
    win.emit('focus');
    expect(sent).toEqual([['appubot:windowActive', false], ['appubot:windowActive', true]]);
  });

  it('answers the system’s Reduce transparency and tells every window when it changes', () => {
    sent.length = 0;
    expect(handlers.get('appubot:reducedTransparency')!({})).toBe(false);
    theme.prefersReducedTransparency = true;
    theme.emit('updated');
    theme.emit('updated');
    expect(sent).toEqual([['appubot:reducedTransparency', true]]);
  });
});

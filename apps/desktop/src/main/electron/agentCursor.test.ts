/**
 * The agent cursor's window follows every workspace and full-screen app without Electron turning the app into a UI
 * element on macOS (which takes its Dock icon away while the bot uses the computer).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const display = { id: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 } };
const workspaces: unknown[][] = [];
class FakeWindow {
  webContents = { executeJavaScript: async () => undefined };
  on() { return this; }
  setIgnoreMouseEvents() {}
  setContentProtection() {}
  setAlwaysOnTop() {}
  setVisibleOnAllWorkspaces(...a: unknown[]) { workspaces.push(a); }
  setBounds() {}
  getBounds() { return display.bounds; }
  getContentBounds() { return display.bounds; }
  isDestroyed() { return false; }
  isVisible() { return true; }
  showInactive() {}
  loadURL() { return Promise.resolve(); }
}
vi.mock('electron', () => ({
  BrowserWindow: FakeWindow,
  screen: {
    getPrimaryDisplay: () => display, getDisplayNearestPoint: () => display, getCursorScreenPoint: () => ({ x: 10, y: 10 }),
    screenToDipPoint: (p: unknown) => p, on() {},
  },
}));

const platform = process.platform;
afterEach(() => { Object.defineProperty(process, 'platform', { value: platform }); workspaces.length = 0; });

describe('the agent cursor window', () => {
  it('follows every workspace and keeps the Dock icon on macOS', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    const { createAgentCursorHost } = await import('./agentCursor');
    createAgentCursorHost().show({ figure: 'blob', color: '#f80', seed: 0 } as never);
    expect(workspaces).toEqual([[true, { visibleOnFullScreen: true, skipTransformProcessType: true }]]);
  });
});

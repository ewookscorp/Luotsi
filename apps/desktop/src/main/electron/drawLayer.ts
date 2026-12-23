/**
 * Hey Appu's drawings on the screen (renderer `features/floating/draw/DrawApp.tsx`): one see-through, frameless window
 * over each whole display, above ordinary windows at the agent cursor's level, never taking the keyboard and kept out
 * of screen captures (content protection), so a frame the planner reads never shows its own drawings. Clicks go
 * through it everywhere but a drawing's line and its words: the page hit-tests them and says when the pointer is on
 * one (`appubot:drawHit`); Linux forwards no pointer moves to a click-through window, so main reads the pointer for
 * it instead (`appubot:drawPointer`). A page shows its window only while it has drawings (`appubot:floatShow`).
 * The windows exist only while `settings.heyAppu.enabled` is on.
 */
import { ipcMain, screen, type BrowserWindow, type Display } from 'electron';
import { t } from '../core/i18n';
import { createFloatingWindow } from './floating';

/** Linux: how often main reads the pointer for a page with drawings */
const POINTER_MS = 50;

/** by display id */
const layers = new Map<number, BrowserWindow>();
let on = false;
let ipcReady = false;
let pointerTimer: NodeJS.Timeout | null = null;

const boundsOf = (d: Display) => ({ x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height });
const layerOf = (e: Electron.IpcMainEvent): BrowserWindow | undefined => [...layers.values()].find((w) => !w.isDestroyed() && w.webContents === e.sender);

function create(d: Display): void {
  const w = createFloatingWindow({
    view: 'draw',
    query: { displayId: String(d.id) },
    title: t('floating.draw.title'),
    bounds: boundsOf(d),
    anchor: 'top',
    max: { width: d.bounds.width, height: d.bounds.height },
    focusable: false,
    onClosed: () => { if (layers.get(d.id) === w) layers.delete(d.id); },
  });
  w.setAlwaysOnTop(true, 'screen-saver');
  w.setContentProtection(true);
  w.setIgnoreMouseEvents(true, { forward: true });
  layers.set(d.id, w);
}

/** One window per display: new displays get one, gone ones lose theirs, the rest cover their display again. */
function sync(): void {
  if (!on) return;
  const displays = screen.getAllDisplays();
  const ids = new Set(displays.map((d) => d.id));
  for (const [id, w] of layers) if (!ids.has(id)) { layers.delete(id); if (!w.isDestroyed()) w.destroy(); }
  for (const d of displays) {
    const w = layers.get(d.id);
    if (!w || w.isDestroyed()) create(d);
    else w.setBounds(boundsOf(d));
  }
}

function registerIpc(): void {
  if (ipcReady) return;
  ipcReady = true;
  ipcMain.on('appubot:drawHit', (e, hit: boolean) => {
    const w = layerOf(e);
    if (!w) return;
    if (hit) w.setIgnoreMouseEvents(false);
    else w.setIgnoreMouseEvents(true, { forward: true });
  });
}

function start(): void {
  registerIpc();
  screen.on('display-added', sync);
  screen.on('display-removed', sync);
  screen.on('display-metrics-changed', sync);
  if (process.platform === 'linux') {
    pointerTimer = setInterval(() => {
      const p = screen.getCursorScreenPoint();
      for (const w of layers.values()) {
        if (w.isDestroyed() || !w.isVisible()) continue;
        const b = w.getBounds();
        w.webContents.send('appubot:drawPointer', { x: p.x - b.x, y: p.y - b.y });
      }
    }, POINTER_MS);
  }
  sync();
}

function stop(): void {
  screen.off('display-added', sync);
  screen.off('display-removed', sync);
  screen.off('display-metrics-changed', sync);
  if (pointerTimer) { clearInterval(pointerTimer); pointerTimer = null; }
  for (const w of layers.values()) if (!w.isDestroyed()) w.destroy();
  layers.clear();
}

/** Puts the drawing windows up while Hey Appu is on, and takes them down when it goes off. */
export function applyDrawLayer(enabled: boolean): void {
  if (enabled === on) return;
  on = enabled;
  if (on) start(); else stop();
}

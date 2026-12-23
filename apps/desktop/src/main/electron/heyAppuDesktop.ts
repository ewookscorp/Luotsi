/**
 * What Hey Appu needs on Windows and Linux from Electron and the global hooks (`CoreDeps.heyAppuDesktop`; the core
 * side is `core/services/heyAppu/desktop/`):
 * - screens and the pointer in points (DIPs); the system's own pixels (Cua, UI Automation, X11) converted both ways:
 *   on Windows through Electron's own DIP conversion, on Linux by the screen's scale;
 * - a display captured as raw pixels (`desktopCapturer`), so password fields are blacked out before anything is
 *   encoded, and the JPEG made after;
 * - uiohook-napi's global hooks, shared with teach mode (`inputWatch.ts`: they run while either holds them), with
 *   points in DIPs as `inputWatch.ts` reads them.
 */
import { ClipboardItem, clipboard, desktopCapturer, nativeImage, screen } from 'electron';
import type { DesktopHost } from '../core/services/heyAppu/desktop/ports';
import type { RawInput } from '../core/services/heyAppu/desktop/tap';
import { linuxSessionProblem } from '../core/services/inputRecorder';
import { errMsg, type Logger } from '../core/util';
import { holdHooks, loadHooks, loadProblem } from './inputWatch';

const windows = process.platform === 'win32';

/** the scale the X server's pixels have to Electron's points (one for every screen on X11) */
const linuxScale = (): number => screen.getPrimaryDisplay().scaleFactor || 1;

function hookPoint(x: number, y: number): { x: number; y: number } {
  if (windows) return screen.screenToDipPoint({ x, y });
  // X11: libuiohook shifts points by its first CRTC's origin when there are several; the pointer is where it is
  return screen.getCursorScreenPoint();
}

export function createHeyAppuDesktop(log: Logger): DesktopHost {
  return {
    screen: {
      displays: () => screen.getAllDisplays().map((d) => ({ id: d.id, bounds: { x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height }, scaleFactor: d.scaleFactor })),
      pointer: () => screen.getCursorScreenPoint(),
      async capture(displayId, size) {
        try {
          const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size, fetchWindowIcons: false });
          const src = sources.find((s) => s.display_id === String(displayId)) ?? (sources.length === 1 ? sources[0] : undefined);
          if (!src || src.thumbnail.isEmpty()) return null;
          const got = src.thumbnail.getSize();
          const data = src.thumbnail.toBitmap();
          return { width: got.width, height: got.height, stride: got.width * 4, data: new Uint8Array(data.buffer, data.byteOffset, data.length) };
        } catch (e) {
          log.debug('heyAppu: capture failed', errMsg(e));
          return null;
        }
      },
      encode(b, quality) {
        const packed = b.stride === b.width * 4 ? Buffer.from(b.data.buffer, b.data.byteOffset, b.width * b.height * 4) : Buffer.concat(Array.from({ length: b.height }, (_, y) => Buffer.from(b.data.subarray(y * b.stride, y * b.stride + b.width * 4))));
        return new Uint8Array(nativeImage.createFromBitmap(packed, { width: b.width, height: b.height }).toJPEG(quality));
      },
      toPoints(r) {
        if (windows) {
          const d = screen.screenToDipRect(null, { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) });
          return { x: d.x, y: d.y, width: d.width, height: d.height };
        }
        const k = linuxScale();
        return { x: r.x / k, y: r.y / k, width: r.width / k, height: r.height / k };
      },
      toPixels(p) {
        if (windows) return screen.dipToScreenPoint({ x: Math.round(p.x), y: Math.round(p.y) });
        const k = linuxScale();
        return { x: p.x * k, y: p.y * k };
      },
      async copyImage(jpeg) {
        const png = nativeImage.createFromBuffer(Buffer.from(jpeg)).toPNG();
        await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })]);
      },
    },
    hooks: {
      async available() {
        if (process.platform === 'linux') {
          const why = linuxSessionProblem(process.env);
          if (why) return { ok: false, reason: why };
        }
        return (await loadHooks(log)) ? { ok: true } : { ok: false, reason: loadProblem() };
      },
      async start(onInput) {
        const m = await loadHooks(log);
        if (!m) throw new Error(loadProblem());
        const h = m.uIOhook;
        const at = () => Date.now();
        const send = (e: RawInput): void => { try { onInput(e); } catch (x) { log.debug('heyAppu: tap input failed', errMsg(x)); } };
        const key = (kind: 'keydown' | 'keyup') => (e: { keycode: number }): void => send({ kind, time: at(), keycode: e.keycode });
        const mouse = (kind: 'mousedown' | 'mouseup' | 'mousemove' | 'wheel') => (e: { x: number; y: number }): void => send({ kind, time: at(), ...hookPoint(e.x, e.y) });
        const handlers = { keydown: key('keydown'), keyup: key('keyup'), mousedown: mouse('mousedown'), mouseup: mouse('mouseup'), mousemove: mouse('mousemove'), wheel: mouse('wheel') };
        for (const [name, fn] of Object.entries(handlers)) h.on(name as 'keydown', fn as never);
        let letGo: () => void;
        try {
          letGo = holdHooks(m);
        } catch (e) {
          for (const [name, fn] of Object.entries(handlers)) h.off(name as 'keydown', fn as never);
          throw e;
        }
        return () => {
          for (const [name, fn] of Object.entries(handlers)) h.off(name as 'keydown', fn as never);
          letGo();
        };
      },
    },
  };
}

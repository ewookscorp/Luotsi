/**
 * What Hey Appu's helper on Windows and Linux needs from the desktop around it: Electron for the screens, frames and
 * the clipboard, uiohook-napi for the global hooks (`electron/heyAppuDesktop.ts` in the app), and Cua's driver for
 * windows, element walks and input (computer use's own, through `ComputerService`). Tests pass fakes.
 */
import type { Bitmap, ScreenRect } from './screen';
import type { RawInput } from './tap';

export interface DesktopDisplay { id: number; bounds: ScreenRect; scaleFactor: number }

export interface DesktopScreen {
  displays(): DesktopDisplay[];
  /** the pointer, in points */
  pointer(): { x: number; y: number };
  /** the whole display, scaled to `size` pixels; null when it can't be captured */
  capture(displayId: number, size: { width: number; height: number }): Promise<Bitmap | null>;
  /** a bitmap as a JPEG (quality 0–100) */
  encode(bitmap: Bitmap, quality: number): Uint8Array;
  /** a rectangle in the system's own screen pixels (Cua, UI Automation, X11) as points */
  toPoints(r: ScreenRect): ScreenRect;
  /** a point in points as the system's own screen pixels */
  toPixels(p: { x: number; y: number }): { x: number; y: number };
  /** a JPEG on the clipboard as a picture */
  copyImage(jpeg: Uint8Array): Promise<void>;
}

/** The global hooks: points in points. Several users may hold them at once (teach mode, Hey Appu). */
export interface DesktopHooks {
  /** whether they can run here (Wayland can't) */
  available(): Promise<{ ok: true } | { ok: false; reason: string }>;
  start(onInput: (e: RawInput) => void): Promise<() => void>;
}

export class CuaCallError extends Error {
  constructor(message: string, readonly code?: string) { super(message); }
}

/** One Cua driver call: its structured answer, rejecting with `CuaCallError` (Cua's error code) when it failed. */
export type CuaCall = (name: string, args: Record<string, unknown>) => Promise<{ text: string; structured?: Record<string, unknown> }>;

/** What the app hands Hey Appu on Windows and Linux (`CoreDeps.heyAppuDesktop`). */
export interface DesktopHost {
  screen: DesktopScreen;
  hooks: DesktopHooks;
}

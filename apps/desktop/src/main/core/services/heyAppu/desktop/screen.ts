/**
 * Hey Appu's frame work on Windows and Linux, on raw pixels (32-bit BGRA, as Electron's nativeImage gives them): the
 * change gate, the pace frames go out at, where a screen rectangle falls in a frame, and blacking out what a frame
 * must not show (password fields; in Private mode, everything but the shared app's windows).
 */
import type { HeyAppuRect } from '@appubot/protocol';

/** A frame's pixels before it is encoded: rows of `width` BGRA pixels, `stride` bytes apart. */
export interface Bitmap { width: number; height: number; stride: number; data: Uint8Array }

/** A rectangle on the screen, in points (top-left origin). */
export interface ScreenRect { x: number; y: number; width: number; height: number }

export const GRID_COLS = 256;
export const GRID_ROWS = 160;

/** The luma of each cell's centre pixel, a 256 x 160 grid (one sample every ~5 px of a 1280 px frame). */
export function lumaGrid(b: Bitmap): Uint8Array {
  const out = new Uint8Array(GRID_COLS * GRID_ROWS);
  if (b.width <= 0 || b.height <= 0) return out;
  const xs = Array.from({ length: GRID_COLS }, (_, c) => Math.min(b.width - 1, Math.floor((c * b.width + b.width / 2) / GRID_COLS)) * 4);
  for (let r = 0; r < GRID_ROWS; r++) {
    const row = Math.min(b.height - 1, Math.floor((r * b.height + b.height / 2) / GRID_ROWS)) * b.stride;
    for (let c = 0; c < GRID_COLS; c++) {
      const o = row + xs[c]!;
      // BGRA: Rec. 601 weights in 1/256ths
      out[r * GRID_COLS + c] = (b.data[o]! * 29 + b.data[o + 1]! * 150 + b.data[o + 2]! * 77) >> 8;
    }
  }
  return out;
}

/**
 * Tells a changed frame from an unchanged one: grids compared point by point with a threshold of 6 levels, against
 * the last grid reported, so a slow fade still adds up to a change. A changed frame gives the rectangle that changed.
 */
export class ChangeGate {
  private reported?: Uint8Array;
  constructor(private readonly threshold = 6) {}

  feed(grid: Uint8Array, width: number, height: number): HeyAppuRect | undefined {
    const prev = this.reported;
    if (!prev || prev.length !== grid.length) {
      this.reported = grid;
      return { x: 0, y: 0, w: width, h: height };
    }
    let minC = Infinity, minR = Infinity, maxC = -1, maxR = -1;
    for (let i = 0; i < grid.length; i++) {
      if (Math.abs(grid[i]! - prev[i]!) <= this.threshold) continue;
      const r = Math.floor(i / GRID_COLS), c = i % GRID_COLS;
      if (c < minC) minC = c;
      if (c > maxC) maxC = c;
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
    }
    if (maxC < 0) return undefined;
    this.reported = grid;
    const cw = width / GRID_COLS, rh = height / GRID_ROWS;
    const x = Math.floor(minC * cw), y = Math.floor(minR * rh);
    return { x, y, w: Math.min(width, Math.ceil((maxC + 1) * cw)) - x, h: Math.min(height, Math.ceil((maxR + 1) * rh)) - y };
  }

  /** the next frame is a whole change (the area or its size changed) */
  reset(): void { this.reported = undefined; }
}

/** A changed frame at most `fps` times a second; an unchanged one only as a heartbeat after `heartbeatMs`. */
export class FramePace {
  private last?: number;
  constructor(readonly fps = 4, readonly heartbeatMs = 1_000) {}

  decide(changed: boolean, now: number): 'no' | 'changed' | 'heartbeat' {
    if (this.last === undefined) return 'changed';
    const gap = now - this.last;
    if (changed) return gap >= 1_000 / Math.max(this.fps, 0.1) - 0.5 ? 'changed' : 'no';
    return gap >= this.heartbeatMs ? 'heartbeat' : 'no';
  }

  sent(at: number): void { this.last = at; }
  reset(): void { this.last = undefined; }
}

/** The part of the screen a frame shows (points) and the frame's size in pixels. */
export interface FrameArea { x: number; y: number; width: number; height: number; pixelsWide: number; pixelsHigh: number }

/** The frame's size for an area of `width` x `height` points at `backing` pixels per point, the long edge at most `maxEdge`. */
export function frameSize(width: number, height: number, backing: number, maxEdge: number): { width: number; height: number } {
  let w = width * Math.max(backing, 1), h = height * Math.max(backing, 1);
  const long = Math.max(w, h);
  if (long > maxEdge && long > 0) { w *= maxEdge / long; h *= maxEdge / long; }
  return { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) };
}

const usable = (r: ScreenRect): boolean => [r.x, r.y, r.width, r.height].every(Number.isFinite) && r.width > 0 && r.height > 0;

/**
 * A screen rectangle as frame pixels, rounded outward, grown by `margin` pixels and clipped to the frame. Undefined
 * when it doesn't touch the frame.
 */
export function pixelsOf(area: FrameArea, r: ScreenRect, margin = 0): HeyAppuRect | undefined {
  if (area.width <= 0 || area.height <= 0 || !usable(r)) return undefined;
  const sx = area.pixelsWide / area.width, sy = area.pixelsHigh / area.height;
  const x0 = Math.floor((r.x - area.x) * sx) - margin, y0 = Math.floor((r.y - area.y) * sy) - margin;
  const x1 = Math.ceil((r.x + r.width - area.x) * sx) + margin, y1 = Math.ceil((r.y + r.height - area.y) * sy) + margin;
  const cx0 = Math.max(0, x0), cy0 = Math.max(0, y0), cx1 = Math.min(area.pixelsWide, x1), cy1 = Math.min(area.pixelsHigh, y1);
  return cx1 > cx0 && cy1 > cy0 ? { x: cx0, y: cy0, w: cx1 - cx0, h: cy1 - cy0 } : undefined;
}

/** Paints rectangles of the bitmap black (opaque). */
export function blackOut(b: Bitmap, rects: readonly HeyAppuRect[]): void {
  for (const r of rects) {
    const x0 = Math.max(0, Math.floor(r.x)), y0 = Math.max(0, Math.floor(r.y));
    const x1 = Math.min(b.width, Math.ceil(r.x + r.w)), y1 = Math.min(b.height, Math.ceil(r.y + r.h));
    if (x1 <= x0 || y1 <= y0) continue;
    for (let y = y0; y < y1; y++) {
      const row = y * b.stride;
      b.data.fill(0, row + x0 * 4, row + x1 * 4);
      for (let x = x0; x < x1; x++) b.data[row + x * 4 + 3] = 255;
    }
  }
}

/** Paints everything outside `keep` black: Private mode's frame, its app's windows only. */
export function keepOnly(b: Bitmap, keep: readonly HeyAppuRect[]): void {
  const inside = new Uint8Array(b.width * b.height);
  for (const r of keep) {
    const x0 = Math.max(0, r.x), y0 = Math.max(0, r.y), x1 = Math.min(b.width, r.x + r.w), y1 = Math.min(b.height, r.y + r.h);
    for (let y = y0; y < y1; y++) inside.fill(1, y * b.width + x0, y * b.width + x1);
  }
  for (let y = 0; y < b.height; y++) {
    for (let x = 0; x < b.width; x++) {
      if (inside[y * b.width + x]) continue;
      const o = y * b.stride + x * 4;
      b.data[o] = 0; b.data[o + 1] = 0; b.data[o + 2] = 0; b.data[o + 3] = 255;
    }
  }
}

/** The box around Private mode's windows on a display, `pad` points wider, clipped to it; undefined without one there. */
export function privateCrop(windows: readonly ScreenRect[], display: ScreenRect, pad = 8): ScreenRect | undefined {
  const on = windows.filter((w) => usable(w) && w.x < display.x + display.width && w.x + w.width > display.x && w.y < display.y + display.height && w.y + w.height > display.y);
  if (!on.length) return undefined;
  const x0 = Math.max(display.x, Math.floor(Math.min(...on.map((w) => w.x)) - pad));
  const y0 = Math.max(display.y, Math.floor(Math.min(...on.map((w) => w.y)) - pad));
  const x1 = Math.min(display.x + display.width, Math.ceil(Math.max(...on.map((w) => w.x + w.width)) + pad));
  const y1 = Math.min(display.y + display.height, Math.ceil(Math.max(...on.map((w) => w.y + w.height)) + pad));
  return x1 - x0 >= 16 && y1 - y0 >= 16 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : undefined;
}

export const contains = (r: ScreenRect, p: { x: number; y: number }): boolean => p.x >= r.x && p.y >= r.y && p.x < r.x + r.width && p.y < r.y + r.height;

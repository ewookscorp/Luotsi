import { describe, expect, it } from 'vitest';
import { ChangeGate, FramePace, blackOut, frameSize, keepOnly, lumaGrid, pixelsOf, privateCrop, type Bitmap } from './screen';

const bitmap = (width: number, height: number, fill = 200): Bitmap => ({ width, height, stride: width * 4, data: new Uint8Array(width * height * 4).fill(fill) });
const px = (b: Bitmap, x: number, y: number) => Array.from(b.data.subarray(y * b.stride + x * 4, y * b.stride + x * 4 + 4));

describe('frames on Windows and Linux', () => {
  it('reports only what changed, in frame pixels', () => {
    const gate = new ChangeGate();
    const b = bitmap(1280, 800);
    expect(gate.feed(lumaGrid(b), 1280, 800)).toEqual({ x: 0, y: 0, w: 1280, h: 800 });
    expect(gate.feed(lumaGrid(b), 1280, 800)).toBeUndefined();
    blackOut(b, [{ x: 100, y: 100, w: 50, h: 20 }]);
    const r = gate.feed(lumaGrid(b), 1280, 800)!;
    expect(r.x).toBeLessThanOrEqual(100);
    expect(r.y).toBeLessThanOrEqual(100);
    expect(r.x + r.w).toBeGreaterThanOrEqual(150);
    expect(r.w).toBeLessThan(80);
  });

  it('adds up a slow fade against the last frame reported', () => {
    const gate = new ChangeGate();
    let level = 100;
    gate.feed(lumaGrid(bitmap(256, 160, level)), 256, 160);
    let changes = 0;
    for (let i = 0; i < 5; i++) { level += 3; if (gate.feed(lumaGrid(bitmap(256, 160, level)), 256, 160)) changes++; }
    expect(changes).toBeGreaterThan(0);
  });

  it('paces changed frames to four a second and idle ones to a heartbeat', () => {
    const pace = new FramePace();
    expect(pace.decide(true, 0)).toBe('changed');
    pace.sent(0);
    expect(pace.decide(true, 100)).toBe('no');
    expect(pace.decide(true, 250)).toBe('changed');
    expect(pace.decide(false, 900)).toBe('no');
    expect(pace.decide(false, 1_000)).toBe('heartbeat');
  });

  it('blacks out a password field and keeps only Private mode\'s windows', () => {
    const b = bitmap(100, 100);
    blackOut(b, [{ x: 10, y: 10, w: 5, h: 5 }]);
    expect(px(b, 12, 12)).toEqual([0, 0, 0, 255]);
    expect(px(b, 20, 20)).toEqual([200, 200, 200, 200]);
    keepOnly(b, [{ x: 50, y: 50, w: 10, h: 10 }]);
    expect(px(b, 20, 20)).toEqual([0, 0, 0, 255]);
    expect(px(b, 55, 55)).toEqual([200, 200, 200, 200]);
  });

  it('maps screen points to frame pixels, outward and clipped', () => {
    const area = { x: 100, y: 0, width: 1000, height: 500, pixelsWide: 500, pixelsHigh: 250 };
    expect(pixelsOf(area, { x: 101, y: 1, width: 10, height: 10 })).toEqual({ x: 0, y: 0, w: 6, h: 6 });
    expect(pixelsOf(area, { x: 101, y: 1, width: 10, height: 10 }, 2)).toEqual({ x: 0, y: 0, w: 8, h: 8 });
    expect(pixelsOf(area, { x: 0, y: 0, width: 50, height: 50 })).toBeUndefined();
    expect(pixelsOf(area, { x: 200, y: 100, width: Number.NaN, height: 5 })).toBeUndefined();
    expect(frameSize(1920, 1080, 1.5, 1280)).toEqual({ width: 1280, height: 720 });
  });

  it('crops Private mode to its windows with a margin, and to nothing without one', () => {
    const display = { x: 0, y: 0, width: 1920, height: 1080 };
    expect(privateCrop([{ x: 100, y: 100, width: 400, height: 300 }], display)).toEqual({ x: 92, y: 92, width: 416, height: 316 });
    expect(privateCrop([{ x: 3000, y: 100, width: 400, height: 300 }], display)).toBeUndefined();
    expect(privateCrop([], display)).toBeUndefined();
  });
});

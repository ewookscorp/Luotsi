import { describe, expect, it } from 'vitest';
import { GLASS_MAP_SCALE, bezelOf, edgeOf, lensPixels, lensShiftOf, rimPixels, type GlassShape } from './liquidGlass';

const orb: GlassShape = { width: 54, height: 54, radius: 27 };
const pill: GlassShape = { width: 120, height: 35, radius: 17.5 };

/** the lens's pull at a CSS point from the top left, in CSS pixels */
function pullAt(s: GlassShape, x: number, y: number): { dx: number; dy: number } {
  const px = lensPixels(s);
  const i = (Math.floor(y * GLASS_MAP_SCALE) * px.width + Math.floor(x * GLASS_MAP_SCALE)) * 4;
  const scale = lensShiftOf(s) * 2;
  return { dx: ((px.data[i] ?? 128) / 255 - 0.5) * scale, dy: ((px.data[i + 1] ?? 128) / 255 - 0.5) * scale };
}

describe('liquid glass', () => {
  it('finds the edge of a circle and of a capsule', () => {
    expect(edgeOf(0, -27, orb)).toMatchObject({ depth: 0, nx: 0, ny: -1 });
    expect(edgeOf(0, 0, orb).depth).toBe(27);
    expect(edgeOf(0, 0, pill)).toMatchObject({ depth: 17.5 });
    // the capsule's straight top
    expect(edgeOf(10, -15, pill)).toMatchObject({ depth: 2.5, nx: 0, ny: -1 });
    // its round end
    const end = edgeOf(60, 0, pill);
    expect(end.depth).toBeCloseTo(0);
    expect(end.nx).toBeCloseTo(1);
  });

  it('leaves the middle clear and bends the edge toward the middle', () => {
    const mid = pullAt(orb, 27, 27);
    expect(Math.abs(mid.dx)).toBeLessThan(0.2);
    expect(Math.abs(mid.dy)).toBeLessThan(0.2);
    // near the top edge it shows what is further down, near the left what is further right
    expect(pullAt(orb, 27, 2).dy).toBeGreaterThan(1);
    expect(pullAt(orb, 2, 27).dx).toBeGreaterThan(1);
    expect(pullAt(pill, 60, 33).dy).toBeLessThan(-1);
    // blue is unused
    const px = lensPixels(pill);
    for (let i = 0; i < px.data.length; i += 4) expect(px.data[i + 2]).toBe(128);
  });

  it('keeps the bent band inside small shapes', () => {
    expect(bezelOf({ width: 30, height: 30, radius: 15 })).toBeLessThan(15);
    expect(bezelOf(orb)).toBeLessThanOrEqual(16);
  });

  it('lights the rim most where it faces up', () => {
    const px = rimPixels(orb);
    const a = (x: number, y: number): number => px.data[(Math.floor(y * GLASS_MAP_SCALE) * px.width + Math.floor(x * GLASS_MAP_SCALE)) * 4 + 3] ?? 0;
    expect(a(27, 0.5)).toBeGreaterThan(a(27, 53.5));
    expect(a(27, 53.5)).toBeGreaterThan(0);
    expect(a(27, 27)).toBe(0);
    // nothing outside the outline
    expect(a(1, 1)).toBe(0);
  });
});

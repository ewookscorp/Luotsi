/* Modified for Luotsi on 2026-12-21: independent identity and local desktop operation. */
/**
 * The menu bar glyph: the app icon ("Appu", scripts/make-icon.mjs) as a one-colour template image. The tile is solid
 * and the two pill eyes are cut out of it, so it reads like the icon in black or white. Pure (no electron import):
 * BGRA pixels, black with alpha, antialiased by supersampling.
 */

// the icon's geometry in tile units (make-icon.mjs: 1024 = the tile edge to edge); the eyes are bolder and sit on
// whole pixels at 18px (64 units to a pixel there: each eye 2 by 4, 2 apart), so they stay crisp
const TILE = { c: 512, half: 512 };
function filled(x: number, y: number): boolean {
  const dx = x - 512, dy = y - 512;
  const radius = Math.hypot(dx, dy);
  const ring = radius >= 330 && radius <= 425;
  const u = (dx - dy) / Math.SQRT2, v = (dx + dy) / Math.SQRT2;
  const needle = Math.abs(u) / 370 + Math.abs(v) / 120 <= 1;
  return ring || needle;
}

/** The glyph at `size`×`size` pixels (BGRA, black with alpha): the tile fills it but for a one-pixel margin (a whole
 *  pixel, so its edges stay crisp at 1x), centred. */
export function drawGlyph(size: number): Buffer {
  const buf = Buffer.alloc(size * size * 4);
  const pad = Math.max(1, Math.round(size / 36));
  const k = (size - 2 * pad) / (2 * TILE.half); // pixels per tile unit
  const SS = 4;
  for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
    let hits = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const x = TILE.c + (px + (sx + 0.5) / SS - size / 2) / k;
      const y = TILE.c + (py + (sy + 0.5) / SS - size / 2) / k;
      if (filled(x, y)) hits++;
    }
    buf[(py * size + px) * 4 + 3] = Math.round((hits / (SS * SS)) * 255);
  }
  return buf;
}

// Glass for small floating controls (orbs, pills, round buttons over a scrolling page). Each shape gets a lens and a rim
// drawn for its own size and corner radius: the lens is a displacement map that a backdrop filter runs what is behind
// the control through, so it bends toward the middle along the edge and stays straight in the middle; the rim is the
// light along its outline, brightest where it faces up and to the left and dimmer opposite. The look and when it applies
// are in liquidGlass.css; elsewhere the control keeps its own surface.
import { useEffect, useState } from 'react';
import './liquidGlass.css';

export interface GlassShape { width: number; height: number; radius: number }

/** Map pixels per CSS pixel: sharp on a Retina screen, and scaled smoothly on others. */
export const GLASS_MAP_SCALE = 2;
/** Glass's refractive index; the bezel is as tall as it is wide. */
const IOR = 1.5;

/** Where a point sits in a rounded rectangle centred at 0,0: how far in from its edge (negative outside), and the
 *  outline's outward direction nearest it. */
export function edgeOf(x: number, y: number, s: GlassShape): { depth: number; nx: number; ny: number } {
  const r = Math.min(s.radius, s.width / 2, s.height / 2);
  const qx = Math.abs(x) - (s.width / 2 - r);
  const qy = Math.abs(y) - (s.height / 2 - r);
  const sx = x < 0 ? -1 : 1, sy = y < 0 ? -1 : 1;
  if (qx > 0 && qy > 0) {
    const len = Math.hypot(qx, qy);
    return { depth: r - len, nx: (qx / len) * sx, ny: (qy / len) * sy };
  }
  if (qx > qy) return { depth: r - qx, nx: sx, ny: 0 };
  return { depth: r - qy, nx: 0, ny: sy };
}

/** How wide the bent band along the edge is, in CSS pixels. */
export function bezelOf(s: GlassShape): number {
  const r = Math.min(s.radius, s.width / 2, s.height / 2);
  return Math.max(4, Math.min(r * 0.45, 12));
}

/** The convex bezel's height across it, 0 at the edge to 1 where the flat middle starts (a squircle's quarter). */
const surface = (t: number): number => Math.pow(1 - Math.pow(1 - t, 4), 1 / 4);

/** How far a ray that came in straight down is bent at `t` across the bezel, 0 at the flat middle (unscaled). */
function bend(t: number): number {
  const e = 1e-3;
  const slope = (surface(Math.min(1, t + e)) - surface(Math.max(0, t - e))) / (Math.min(1, t + e) - Math.max(0, t - e));
  const tilt = Math.atan(slope);
  const out = Math.asin(Math.sin(tilt) / IOR);
  return Math.tan(tilt - out) * (0.35 + 0.65 * surface(t));
}

let bendPeak = 0;
function peak(): number {
  if (!bendPeak) for (let i = 0; i <= 400; i++) bendPeak = Math.max(bendPeak, bend(i / 400));
  return bendPeak;
}

/** The furthest the lens moves anything, in CSS pixels: the displacement filter's scale is twice this. */
export const lensShiftOf = (s: GlassShape): number => Math.round(bezelOf(s) * 0.75 * 10) / 10;

/**
 * The lens as RGBA pixels (GLASS_MAP_SCALE per CSS pixel): red is the sideways pull and green the up-and-down one,
 * 128 for none, read by feDisplacementMap at a scale of twice lensShiftOf. Along the edge each point shows what is
 * further in, most strongly a little inside the edge; the flat middle shows what is right behind it.
 */
export function lensPixels(s: GlassShape): { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number } {
  const k = GLASS_MAP_SCALE;
  const width = Math.max(1, Math.round(s.width * k)), height = Math.max(1, Math.round(s.height * k));
  const data = new Uint8ClampedArray(width * height * 4);
  const bezel = bezelOf(s), shift = lensShiftOf(s), top = peak();
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const x = (px + 0.5) / k - s.width / 2, y = (py + 0.5) / k - s.height / 2;
      const { depth, nx, ny } = edgeOf(x, y, s);
      const t = depth <= 0 ? 0 : Math.min(1, depth / bezel);
      const m = depth <= 0 || t >= 1 ? 0 : (bend(t) / top) * shift;
      const i = (py * width + px) * 4;
      // pulls toward the middle: the opposite of the outline's outward direction
      data[i] = Math.round(128 - (nx * m / (2 * shift)) * 255);
      data[i + 1] = Math.round(128 - (ny * m / (2 * shift)) * 255);
      data[i + 2] = 128;
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

/**
 * The rim as RGBA pixels: white, its alpha the light caught by the outline. A hairline all round, strong where the
 * edge faces up and to the left (the light), weaker where it faces down and to the right (that light passing through
 * and caught by the far side), and a soft sheen just inside the lit edge.
 */
export function rimPixels(s: GlassShape): { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number } {
  const k = GLASS_MAP_SCALE;
  const width = Math.max(1, Math.round(s.width * k)), height = Math.max(1, Math.round(s.height * k));
  const data = new Uint8ClampedArray(width * height * 4);
  const bezel = bezelOf(s);
  const lx = -0.5, ly = -0.866;
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const x = (px + 0.5) / k - s.width / 2, y = (py + 0.5) / k - s.height / 2;
      const { depth, nx, ny } = edgeOf(x, y, s);
      const i = (py * width + px) * 4;
      if (depth <= -0.5 / k) continue;
      const lit = Math.max(0, nx * lx + ny * ly), back = Math.max(0, -(nx * lx + ny * ly));
      // a line about a pixel wide, softened on both sides
      const d = Math.max(0, depth);
      const line = Math.exp(-((d - 0.45) ** 2) / 0.32) * Math.min(1, (depth + 0.5 / k) * k);
      const sheen = Math.exp(-d / (bezel * 0.45)) * lit ** 3;
      const a = line * (0.22 + 0.78 * lit ** 1.6 + 0.45 * back ** 2) + 0.16 * sheen;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.round(Math.min(1, a) * 255);
    }
  }
  return { data, width, height };
}

/* ---------- in the page: one <filter> per shape, shared by every control of that shape ---------- */

interface Made { id: string; rim: string; users: number }
const made = new Map<string, Made>();
let defs: SVGDefsElement | null = null;
const SVG = 'http://www.w3.org/2000/svg';

function picture(px: { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number }): string {
  const c = document.createElement('canvas');
  c.width = px.width; c.height = px.height;
  c.getContext('2d')!.putImageData(new ImageData(px.data, px.width, px.height), 0, 0);
  return c.toDataURL('image/png');
}

function host(): SVGDefsElement {
  if (defs?.isConnected) return defs;
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  // laid out but empty: a filter inside display:none isn't found
  svg.setAttribute('style', 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none');
  defs = document.createElementNS(SVG, 'defs');
  svg.appendChild(defs);
  document.body.appendChild(svg);
  return defs;
}

const keyOf = (s: GlassShape): string => `${s.width}x${s.height}r${s.radius}`;

function take(s: GlassShape): Made {
  const key = keyOf(s);
  let m = made.get(key);
  if (!m) {
    const id = `ab-glass-${key.replace(/\./g, '_')}`;
    const f = document.createElementNS(SVG, 'filter');
    f.id = id;
    for (const [k, v] of Object.entries({ x: '0', y: '0', width: String(s.width), height: String(s.height), filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' })) f.setAttribute(k, v);
    const img = document.createElementNS(SVG, 'feImage');
    for (const [k, v] of Object.entries({ href: picture(lensPixels(s)), x: '0', y: '0', width: String(s.width), height: String(s.height), preserveAspectRatio: 'none', result: 'lens' })) img.setAttribute(k, v);
    const move = document.createElementNS(SVG, 'feDisplacementMap');
    for (const [k, v] of Object.entries({ in: 'SourceGraphic', in2: 'lens', scale: String(lensShiftOf(s) * 2), xChannelSelector: 'R', yChannelSelector: 'G' })) move.setAttribute(k, v);
    f.append(img, move);
    host().appendChild(f);
    m = { id, rim: picture(rimPixels(s)), users: 0 };
    made.set(key, m);
  }
  m.users++;
  return m;
}

function give(s: GlassShape): void {
  const key = keyOf(s);
  const m = made.get(key);
  if (!m || --m.users > 0) return;
  made.delete(key);
  document.getElementById(m.id)?.remove();
}

/** The control's shape as drawn: its border box (half-pixel steps) and its corner radius, at most half its side. */
function shapeOf(el: HTMLElement): GlassShape | null {
  const width = Math.round(el.offsetWidth * 2) / 2, height = Math.round(el.offsetHeight * 2) / 2;
  if (!width || !height) return null;
  const r = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
  return { width, height, radius: Math.min(r, width / 2, height / 2) };
}

/**
 * Makes the element (class `liquid-glass`, positioned) glass of its own shape, redrawn when its size changes. Pass the
 * returned ref to it.
 */
export function useLiquidGlass<T extends HTMLElement>(): (el: T | null) => void {
  const [el, setEl] = useState<T | null>(null);
  useEffect(() => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    let shape: GlassShape | null = null;
    const fit = (): void => {
      const next = shapeOf(el);
      if (next && shape && keyOf(next) === keyOf(shape)) return;
      if (shape) give(shape);
      shape = next;
      if (!next) { el.style.removeProperty('--lg-lens'); el.style.removeProperty('--lg-rim'); return; }
      const m = take(next);
      el.style.setProperty('--lg-lens', `url(#${m.id})`);
      el.style.setProperty('--lg-rim', `url("${m.rim}")`);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (shape) give(shape);
      el.style.removeProperty('--lg-lens');
      el.style.removeProperty('--lg-rim');
    };
  }, [el]);
  return setEl;
}

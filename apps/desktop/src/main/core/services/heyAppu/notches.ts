/**
 * How far a scroll goes. A notch (a scroll line's DX or DY) is one wheel click. On a Mac one click moves a list about
 * 10 points, which is about 8 frame pixels on a 1,512–1,920 pt wide display; on Windows and Linux one click moves about
 * three lines. Spoken amounts ("scroll down", "a bit", "5") are steps of about 120 frame pixels, whatever a notch is.
 */
import type { HeyAppuPlatform } from '@appubot/protocol';

export const NOTCH_PX: Readonly<Record<HeyAppuPlatform, number>> = { mac: 8, windows: 120, linux: 120 };
export const STEP_PX = 120;
/** Steps for a plain "scroll down". */
export const DEFAULT_STEPS = 3;

/** Notches that move about `steps` steps, at least one the same way. */
export function stepsToNotches(steps: number, platform: HeyAppuPlatform): number {
  if (!steps) return 0;
  return Math.sign(steps) * Math.max(1, Math.round((Math.abs(steps) * STEP_PX) / NOTCH_PX[platform]));
}

/** Notches that move about `px` frame pixels, at least one the same way. */
export function pxToNotches(px: number, platform: HeyAppuPlatform): number {
  if (!px) return 0;
  return Math.sign(px) * Math.max(1, Math.round(Math.abs(px) / NOTCH_PX[platform]));
}

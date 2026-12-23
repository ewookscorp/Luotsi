/**
 * Shortcuts the system handles rather than the app in front. In Background, keys go to one app's process, so these
 * would do nothing there or reach the system: they are refused, and the session skips the rest of that turn. Private
 * Drive refuses them too, and on a Mac the screenshot chords, which would copy more than the shared app.
 */
import type { HeyAppuLine, HeyAppuPlatform } from '@appubot/protocol';
import { heldKeys } from './chords';

type Combos = readonly (readonly string[])[];
const GLOBAL: Readonly<Record<HeyAppuPlatform, Combos>> = {
  mac: [['cmd', 'space'], ['cmd', 'alt', 'space'], ['cmd', 'tab'], ['cmd', 'shift', 'tab']],
  windows: [['cmd'], ['cmd', 's'], ['cmd', 'r'], ['cmd', 'tab'], ['ctrl', 'escape'], ['alt', 'tab'], ['alt', 'shift', 'tab']],
  linux: [['cmd'], ['cmd', 'space'], ['cmd', 'tab'], ['alt', 'tab'], ['alt', 'shift', 'tab'], ['alt', 'f2']],
};
/** Screenshot and screen-recording chords on a Mac. */
const MAC_SCREENSHOTS: Combos = [
  ['cmd', 'shift', '3'], ['cmd', 'shift', '4'], ['cmd', 'shift', '5'], ['cmd', 'shift', '6'],
  ['cmd', 'ctrl', 'shift', '3'], ['cmd', 'ctrl', 'shift', '4'], ['cmd', 'ctrl', 'shift', '5'],
];
const PC_SCREENSHOTS: Combos = [['cmd', 'shift', 's']];

const same = (keys: ReadonlySet<string>, combo: readonly string[]) => keys.size === combo.length && combo.every((k) => keys.has(k));

function pressed(line: HeyAppuLine, held: readonly string[]): Set<string> | undefined {
  if (line.verb === 'press') return new Set([...line.keys, ...heldKeys(held)]);
  if (line.verb === 'hold' && line.key !== 'mouse') return new Set([line.key, ...heldKeys(held)]);
  return undefined;
}

/** A system-wide shortcut on this system (cmd+space on a Mac, Win or Alt+Tab on Windows). */
export function globalShortcut(line: HeyAppuLine, held: readonly string[], platform: HeyAppuPlatform): boolean {
  const keys = pressed(line, held);
  return !!keys && GLOBAL[platform].some((c) => same(keys, c));
}

/** What Private Drive refuses: a system-wide shortcut, or a screenshot chord. */
export function privateShortcut(line: HeyAppuLine, held: readonly string[], platform: HeyAppuPlatform): boolean {
  if (globalShortcut(line, held, platform)) return true;
  const keys = pressed(line, held);
  const shots = platform === 'mac' ? MAC_SCREENSHOTS : PC_SCREENSHOTS;
  return !!keys && shots.some((c) => same(keys, c));
}

/** How many chords each refuses, per system (for the tests and the docs). */
export const COMBO_COUNTS = {
  global: { mac: GLOBAL.mac.length, windows: GLOBAL.windows.length, linux: GLOBAL.linux.length },
  private: { mac: GLOBAL.mac.length + MAC_SCREENSHOTS.length },
} as const;

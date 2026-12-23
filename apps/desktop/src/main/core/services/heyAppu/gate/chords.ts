/**
 * Key chords that always ask, per system: deleting files, quitting or closing (these ask even with confirmations off),
 * sending, and on Windows the Run box and locking. A chord matches inside everything that is down at once: the keys a
 * line presses plus the keys earlier lines still hold, so `hold shift` then `press cmd+q` is still a quit. Text typed
 * under a held Command, Control or Option is chords too, one per character.
 */
import type { HeyAppuLine, HeyAppuPlatform } from '@appubot/protocol';
import { isModifier } from '../keys';
import { LINE_BREAKS } from './deny';

export type ChordReason = 'chord-delete' | 'chord-quit' | 'chord-send' | 'chord-run';

type Chords = readonly (readonly string[])[];
const MAC: Readonly<Record<ChordReason, Chords>> = {
  'chord-delete': [['cmd', 'delete'], ['cmd', 'forwarddelete']],
  'chord-quit': [['cmd', 'q'], ['cmd', 'w']],
  'chord-send': [['cmd', 'return'], ['cmd', 'shift', 'd']],
  'chord-run': [],
};
const PC: Readonly<Record<ChordReason, Chords>> = {
  'chord-delete': [['shift', 'forwarddelete']],
  'chord-quit': [['alt', 'f4'], ['ctrl', 'f4'], ['ctrl', 'w'], ['ctrl', 'q']],
  'chord-send': [['ctrl', 'return'], ['alt', 's']],
  'chord-run': [],
};
const WINDOWS: Readonly<Record<ChordReason, Chords>> = { ...PC, 'chord-run': [['cmd', 'r'], ['cmd', 'l']] };
const ORDER: readonly ChordReason[] = ['chord-delete', 'chord-quit', 'chord-send', 'chord-run'];

const chordsFor = (platform: HeyAppuPlatform) => (platform === 'mac' ? MAC : platform === 'windows' ? WINDOWS : PC);

/** Modifiers that make a typed character a chord. */
export const CHORD_MODIFIERS: ReadonlySet<string> = new Set(['cmd', 'ctrl', 'alt']);

/** Held keys, without the mouse button. */
export const heldKeys = (held: readonly string[]): Set<string> => new Set(held.filter((k) => k !== 'mouse'));
export const mouseHeld = (held: readonly string[]): boolean => held.includes('mouse');

/** The key a typed character goes down as. */
export function typedKey(ch: string): string {
  if (LINE_BREAKS.includes(ch)) return 'return';
  if (ch === ' ') return 'space';
  if (ch === '\t') return 'tab';
  return ch.toLowerCase();
}

/** What a line puts down at once with what is held; empty for lines that press no key. */
export function keysDown(line: HeyAppuLine, held: readonly string[]): Set<string> {
  if (line.verb === 'press') return new Set([...line.keys, ...heldKeys(held)]);
  if (line.verb === 'hold' && line.key !== 'mouse') return new Set([line.key, ...heldKeys(held)]);
  return new Set();
}

/** The always-ask reason for keys that are down together, if any. A modifier alone fires nothing yet. */
export function chordReason(keys: ReadonlySet<string>, platform: HeyAppuPlatform): ChordReason | undefined {
  if (![...keys].some((k) => !isModifier(k))) return undefined;
  const table = chordsFor(platform);
  return ORDER.find((reason) => table[reason].some((c) => c.every((k) => keys.has(k))));
}

/** Every chord a line makes: its keys with the held ones, or each typed character under a held chord modifier. */
export function chordsOf(line: HeyAppuLine, held: readonly string[]): Set<string>[] {
  const down = keysDown(line, held);
  if (down.size) return [down];
  if (line.verb === 'type' || line.verb === 'elType') {
    const h = heldKeys(held);
    if (![...h].some((k) => CHORD_MODIFIERS.has(k))) return [];
    return [...new Set(line.text)].map((ch) => new Set([...h, typedKey(ch)]));
  }
  return [];
}

/** The first always-ask chord a line makes, if any. */
export function lineChord(line: HeyAppuLine, held: readonly string[], platform: HeyAppuPlatform): ChordReason | undefined {
  for (const keys of chordsOf(line, held)) {
    const reason = chordReason(keys, platform);
    if (reason) return reason;
  }
  return undefined;
}

/** Whether the line quits an app or closes a window or tab (it asks even with confirmations off). */
export const quits = (line: HeyAppuLine, held: readonly string[], platform: HeyAppuPlatform): boolean =>
  chordsOf(line, held).some((keys) => [...keys].some((k) => !isModifier(k)) && chordsFor(platform)['chord-quit'].some((c) => c.every((k) => keys.has(k))));

/** Text with a character that types as Return. */
export const hasLineBreak = (text: string): boolean => [...text].some((c) => LINE_BREAKS.includes(c));

/** Control+M is a carriage return and Control+J a line feed in a terminal: both run the line. */
const RETURN_CHORDS: readonly (readonly string[])[] = [['ctrl', 'm'], ['ctrl', 'j']];

/** The line runs what was typed: Return goes down (pressed, held, or typed), or Control+M or Control+J. */
export function entersLine(line: HeyAppuLine, held: readonly string[]): boolean {
  if (line.verb === 'type' || line.verb === 'elType') {
    if (heldKeys(held).has('ctrl')) return [...line.text].some((c) => ['m', 'j', 'return'].includes(typedKey(c)));
    return hasLineBreak(line.text);
  }
  const keys = keysDown(line, held);
  if (keys.has('return')) return true;
  return RETURN_CHORDS.some((c) => c.every((k) => keys.has(k)));
}
